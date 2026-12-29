/* eslint-disable max-len */
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import * as util from 'util';
import compress from '@fastify/compress';
import dayjs from 'dayjs';
import qs from 'qs';
import { z } from 'zod';
import type { RequestBudget } from '@monitorss/contracts';
import logger from '../utils/logger';
import type { FeedFetcherService } from '../feed-fetcher/feed-fetcher';
import {
  type FetchFeedDetails,
  fetchFeedInputSchema,
  fetchFeedDeliveryPreviewInputSchema,
  getFeedRequestsQuerySchema,
  parseWithMessages,
} from '../feed-fetcher/schemas';
import { createFetchFeedFlow } from '../feed-fetcher/fetch-feed';
import { RequestStatus } from '../feed-fetcher/types';
import type { PartitionedRequestsStore } from '../stores/postgres/partitioned-requests-store';
import type { HostRateLimiterService } from '../host-rate-limiter/host-rate-limiter';
import calculateResponseFreshnessLifetime from '../feed-fetcher/calculate-response-freshness-lifetime';

// Reproduces the three log records the pre-migration AllExceptionsFilter
// emitted for every HttpException (guard 403s, not-found, validation 400s);
// log-based alerting may match on them. Winston merges the meta object's own
// enumerable props into the record and appends meta.message/meta.stack, so
// the synthetic error carries the HttpException instance's fields.
function logHttpException(
  request: FastifyRequest,
  exception: {
    name: string;
    message: string | string[];
    response: Record<string, unknown>;
  },
) {
  const exceptionMeta = Object.assign(new Error(String(exception.message)), {
    name: exception.name,
    response: exception.response,
    status: exception.response.statusCode,
  });

  logger.error(exception.message as string, exceptionMeta);
  logger.error(`HTTP Exception - ${exception.message}`, {
    exception: exceptionMeta.stack || exceptionMeta,
    http: {
      method: request.method,
      url: request.url,
      res: exception.response,
    },
  });
  logger.error(`HTTP Exception: ${exception.message}`, exceptionMeta);
}

// Mirrors the pre-migration Nest BaseExceptionFilter's isHttpError: only
// Fastify errors, http-errors signatures, and non-Error http-shaped values
// keep their own status code; every other error is a 500.
function getErrorStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }

  const error = err as FastifyError & {
    status?: unknown;
    expose?: unknown;
    message?: unknown;
  };

  if (
    error.constructor?.name === 'FastifyError' &&
    typeof error.code === 'string' &&
    typeof error.statusCode === 'number'
  ) {
    return error.statusCode;
  }

  if (
    typeof error.expose === 'boolean' &&
    typeof error.statusCode === 'number' &&
    error.status === error.statusCode &&
    err instanceof Error
  ) {
    return error.statusCode;
  }

  if (
    !(err instanceof Error) &&
    Number.isInteger(error.statusCode) &&
    (error.statusCode as number) >= 400 &&
    (error.statusCode as number) < 600 &&
    typeof error.message === 'string' &&
    error.message !== ''
  ) {
    return error.statusCode;
  }

  return undefined;
}

export interface HttpAppDeps {
  apiKey: string;
  feedFetcher: FeedFetcherService;
  partitionedRequestsStore: PartitionedRequestsStore;
  hostRateLimiter: HostRateLimiterService;
  discoveryHints?: unknown[];
  requestBudgetLimiter?: {
    reserve(
      scope: Extract<RequestBudget, { mode: 'limited' }>,
    ): Promise<{ retryAfterSeconds: number }>;
  };
  // The same matcher the fetch path routes with, so backend-api's premium
  // gating keys on exactly what would be served through a provider.
  isPlatformUrl: (url: string) => boolean;
  // Canonical destination form of a natural platform URL, or null when the
  // URL is non-platform or has no provider equivalent (the caller keeps the
  // raw input there). Feed creation stores the canonical form so identical
  // sources dedupe into one provider fetch.
  resolvePlatformUrl: (url: string) => string | null;
}

const FEED_MEDIA_TYPE = 'application/vnd.monitorss.feed.deflate';

function explicitQuality(header: string | undefined, token: string) {
  for (const part of header?.toLowerCase().split(',') ?? []) {
    const [value, ...params] = part.trim().split(';');

    if (value.trim() !== token) {
      continue;
    }

    if (!params.length) {
      return 1;
    }

    const match = /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(
      params.join(';').trim(),
    );

    return match ? Number(match[1]) : 0;
  }

  return 0;
}

function acceptsDeflatedFeed(headers: FastifyRequest['headers']) {
  const quality = explicitQuality(headers.accept, FEED_MEDIA_TYPE);

  return (
    quality > 0 &&
    quality >= explicitQuality(headers.accept, 'application/json') &&
    explicitQuality(headers['accept-encoding'], 'deflate') > 0
  );
}

async function sendFeedResponse(
  request: FastifyRequest,
  reply: FastifyReply,
  result: FetchFeedDetails,
) {
  reply.header('Vary', 'Accept, Accept-Encoding');

  if (result.requestStatus !== 'SUCCESS') {
    return result;
  }

  const { hash, statusCode, content, readText } = result.response;

  if (
    content &&
    hash &&
    /^[0-9a-f]{40}$/.test(hash) &&
    ((statusCode >= 200 && statusCode < 300) || statusCode === 304) &&
    acceptsDeflatedFeed(request.headers)
  ) {
    return reply
      .type(FEED_MEDIA_TYPE)
      .header('Cache-Control', 'no-transform')
      .header('X-Feed-Hash', hash)
      .header('X-Feed-Status', statusCode)
      .send(Buffer.from(content, 'base64'));
  }

  return {
    requestStatus: result.requestStatus,
    response: { hash, statusCode, body: (await readText()) ?? '' },
  };
}

// Keeps a classification batch (backend scopes: all feed URLs of a user or
// workspace) within one cheap request.
const MAX_CLASSIFY_URLS = 500;
const classifyUrlsInputSchema = z.object({
  urls: z.array(z.string().min(1)).min(1).max(MAX_CLASSIFY_URLS),
});

export function createApp(deps: HttpAppDeps): FastifyInstance {
  const app = Fastify({
    logger: false,
  });

  void app.register(compress, {
    encodings: ['gzip', 'deflate'],
  });

  const fetchFeedFlow = createFetchFeedFlow({
    feedFetcher: deps.feedFetcher,
    partitionedRequestsStore: deps.partitionedRequestsStore,
    requestBudgetLimiter: deps.requestBudgetLimiter,
    cacheNamespaceSecret: deps.apiKey,
  });

  const requireApiKey = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    if (request.headers['api-key'] !== deps.apiKey) {
      const response = {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      };

      logHttpException(request, {
        name: 'ForbiddenException',
        message: response.message,
        response,
      });

      return reply.code(403).send(response);
    }
  };

  app.get(
    '/v1/platform/discovery-hints',
    { preHandler: requireApiKey },
    async () => ({
      hints: deps.discoveryHints ?? [],
    }),
  );

  app.setNotFoundHandler((request, reply) => {
    const response = {
      statusCode: 404,
      message: `Cannot ${request.method} ${request.url}`,
      error: 'Not Found',
    };

    logHttpException(request, {
      name: 'NotFoundException',
      message: response.message,
      response,
    });

    reply.code(404).send(response);
  });

  app.setErrorHandler((err, request, reply) => {
    const error = err as Error;

    logger.error(`Unhandled error - ${error.message || util.inspect(error)}`, {
      exception: error.stack || error,
    });

    const statusCode = getErrorStatusCode(err);

    if (statusCode !== undefined) {
      const retryAfterSeconds = (err as { retryAfterSeconds?: number })
        .retryAfterSeconds;

      if (statusCode === 429 && retryAfterSeconds) {
        reply.header('Retry-After', String(retryAfterSeconds));
      }

      // Fastify body-parser failures (malformed JSON, oversized bodies, wrong
      // media types) keep their own status code and message, matching the
      // pre-migration BaseExceptionFilter's handling of http-shaped errors.
      return reply.code(statusCode).send({
        statusCode,
        message: error.message,
        ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
      });
    }

    return reply.code(500).send({
      statusCode: 500,
      message: 'Internal server error',
    });
  });

  app.get('/v1/feed-requests/health', async () => {
    return {
      ok: 1,
    };
  });

  app.get(
    '/v1/feed-requests',
    {
      preHandler: requireApiKey,
    },
    async (request, reply) => {
      // Query parsing semantics (nested objects via qs) must match the
      // pre-migration nested-query decorator, which parsed the raw query
      // string off the url.
      const queryString = request.url.split('?')[1];
      const parsedQuery = parseWithMessages(
        getFeedRequestsQuerySchema,
        qs.parse(queryString),
      );

      if (!parsedQuery.success) {
        const response = {
          statusCode: 400,
          message: parsedQuery.messages,
          error: 'Bad Request',
        };

        logHttpException(request, {
          name: 'BadRequestException',
          message: parsedQuery.messages,
          response,
        });

        return reply.code(400).send(response);
      }

      const dto = parsedQuery.data;
      const requests = await deps.partitionedRequestsStore.getRequests(dto);

      const nextRetryDate =
        requests[0] && requests[0].status !== RequestStatus.OK
          ? await deps.partitionedRequestsStore.getLatestNextRetryDate(
              dto.lookupKey || dto.url,
            )
          : null;

      const globalRateLimit = deps.hostRateLimiter.getLimitForUrl(dto.url);

      return {
        result: {
          requests: requests.map((r) => ({
            createdAt: dayjs(r.createdAt).unix(),
            finishedAtIso: r.finishedAt.toISOString(),
            createdAtIso: r.createdAt.toISOString(),
            id: r.id,
            url: r.url,
            status: r.status,
            headers: r.fetchOptions?.headers,
            nextRetryAtIso: r.nextRetryDate
              ? dayjs(r.nextRetryDate).toISOString()
              : null,
            response: {
              statusCode: r.response?.statusCode,
              headers: r.response?.headers,
            },
            freshnessLifetimeMs: calculateResponseFreshnessLifetime({
              headers: r.response?.headers || {},
            }).capped,
          })),
          // unix timestamp in seconds
          nextRetryTimestamp: nextRetryDate
            ? dayjs(nextRetryDate).unix()
            : null,
          feedHostGlobalRateLimit: globalRateLimit
            ? {
                intervalSec: globalRateLimit.data.intervalSec,
                requestLimit: globalRateLimit.data.requestLimit,
              }
            : null,
        },
      };
    },
  );

  app.post(
    '/v1/feed-requests',
    {
      preHandler: requireApiKey,
    },
    async (request, reply) => {
      const parsedBody = parseWithMessages(fetchFeedInputSchema, request.body);

      if (!parsedBody.success) {
        const response = {
          statusCode: 400,
          message: parsedBody.messages,
          error: 'Bad Request',
        };

        logHttpException(request, {
          name: 'BadRequestException',
          message: parsedBody.messages,
          response,
        });

        return reply.code(400).send(response);
      }

      return sendFeedResponse(
        request,
        reply,
        await fetchFeedFlow.fetchFeed(parsedBody.data),
      );
    },
  );
  app.post(
    '/v1/feed-requests/external-content',
    { preHandler: requireApiKey },
    async (request, reply) => {
      const parsed = parseWithMessages(fetchFeedInputSchema, request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          statusCode: 400,
          message: parsed.messages,
          error: 'Bad Request',
        });
      }

      return sendFeedResponse(
        request,
        reply,
        await fetchFeedFlow.fetchExternalContent(parsed.data),
      );
    },
  );

  app.post(
    '/v1/feed-requests/delivery-preview',
    {
      preHandler: requireApiKey,
    },
    async (request, reply) => {
      const parsedBody = parseWithMessages(
        fetchFeedDeliveryPreviewInputSchema,
        request.body,
      );

      if (!parsedBody.success) {
        const response = {
          statusCode: 400,
          message: parsedBody.messages,
          error: 'Bad Request',
        };

        logHttpException(request, {
          name: 'BadRequestException',
          message: parsedBody.messages,
          response,
        });

        return reply.code(400).send(response);
      }

      return sendFeedResponse(
        request,
        reply,
        await fetchFeedFlow.fetchFeedDeliveryPreview(parsedBody.data),
      );
    },
  );
  app.post(
    '/v1/platform/classify-urls',
    {
      preHandler: requireApiKey,
    },
    async (request, reply) => {
      const parsedBody = parseWithMessages(
        classifyUrlsInputSchema,
        request.body,
      );

      if (!parsedBody.success) {
        const response = {
          statusCode: 400,
          message: parsedBody.messages,
          error: 'Bad Request',
        };

        logHttpException(request, {
          name: 'BadRequestException',
          message: parsedBody.messages,
          response,
        });

        return reply.code(400).send(response);
      }

      return {
        results: parsedBody.data.urls.map((url) => deps.isPlatformUrl(url)),
      };
    },
  );

  app.post(
    '/v1/platform/resolve-urls',
    {
      preHandler: requireApiKey,
    },
    async (request, reply) => {
      const parsedBody = parseWithMessages(
        classifyUrlsInputSchema,
        request.body,
      );

      if (!parsedBody.success) {
        const response = {
          statusCode: 400,
          message: parsedBody.messages,
          error: 'Bad Request',
        };

        logHttpException(request, {
          name: 'BadRequestException',
          message: parsedBody.messages,
          response,
        });

        return reply.code(400).send(response);
      }

      return {
        results: parsedBody.data.urls.map((url) =>
          deps.resolvePlatformUrl(url),
        ),
      };
    },
  );

  return app;
}
