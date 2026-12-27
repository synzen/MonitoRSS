import dayjs from 'dayjs';
import { createHash, createHmac } from 'node:crypto';
import type { RequestBudget } from '@monitorss/contracts';
import logger from '../utils/logger';
import type { FeedFetcherService } from './feed-fetcher';
import type {
  FetchFeedDeliveryPreviewInput,
  FetchFeedDetails,
  FetchFeedInput,
} from './schemas';
import { RequestStatus } from './types';
import type { PartitionedRequestsStore } from '../stores/postgres/partitioned-requests-store';

const HTTP_STATUS_NOT_MODIFIED = 304;

const DEFAULT_STALENESS_THRESHOLD_SECONDS = 1800;

const isStaleSince = (createdAt: Date, thresholdSeconds: number) =>
  dayjs().diff(createdAt, 'second') > thresholdSeconds;

/**
 * Maps a request status and response to FetchFeedDetails.
 * Shared between delivery preview and regular feed request flows.
 */
function mapStatusToResponse(
  status: RequestStatus,
  response: { textHash?: string | null; statusCode: number } | null,
  body: string,
): FetchFeedDetails {
  if (status === RequestStatus.INVALID_SSL_CERTIFICATE) {
    return { requestStatus: 'INVALID_SSL_CERTIFICATE' as const };
  }

  if (status === RequestStatus.REFUSED_LARGE_FEED) {
    return { requestStatus: 'REFUSED_LARGE_FEED' as const };
  }

  if (status === RequestStatus.FETCH_TIMEOUT) {
    return { requestStatus: 'FETCH_TIMEOUT' as const };
  }

  if (status === RequestStatus.FETCH_ERROR || !response) {
    return { requestStatus: 'FETCH_ERROR' as const };
  }

  if (status === RequestStatus.OK) {
    return {
      requestStatus: 'SUCCESS' as const,
      response: {
        hash: response.textHash,
        body,
        statusCode: response.statusCode,
      },
    };
  }

  if (status === RequestStatus.PARSE_ERROR) {
    return {
      requestStatus: 'PARSE_ERROR' as const,
      response: { statusCode: response.statusCode },
    };
  }

  if (status === RequestStatus.INTERNAL_ERROR) {
    return { requestStatus: 'INTERNAL_ERROR' as const };
  }

  if (status === RequestStatus.BAD_STATUS_CODE) {
    return {
      requestStatus: 'BAD_STATUS_CODE' as const,
      response: { statusCode: response.statusCode },
    };
  }

  throw new Error(`Unhandled request status: ${status}`);
}

function buildFetchAndSaveOptions(
  data: {
    debug?: boolean;
    lookupDetails?: { key: string; headers?: Record<string, unknown> };
    usePlatformProvider?: boolean;
  },
  headers = data.lookupDetails?.headers,
  purpose: 'feed' | 'external' = 'feed',
) {
  return {
    saveResponseToObjectStorage: data.debug,
    lookupDetails: data.lookupDetails,
    source: undefined,
    usePlatformProvider: data.usePlatformProvider,
    outboundPurpose: purpose,
    headers: headers as Record<string, string> | undefined,
  };
}

async function fetchAndFlush(
  deps: {
    feedFetcher: Pick<FeedFetcherService, 'fetchAndSaveResponse'>;
    partitionedRequestsStore: Pick<PartitionedRequestsStore, 'flushInserts'>;
  },
  url: string,
  options?: Parameters<FeedFetcherService['fetchAndSaveResponse']>[1],
) {
  const result = await deps.feedFetcher.fetchAndSaveResponse(url, options);

  await deps.partitionedRequestsStore.flushInserts([result.request]);

  return result;
}

export interface FetchFeedFlow {
  fetchFeed(data: FetchFeedInput): Promise<FetchFeedDetails>;
  fetchExternalContent(data: FetchFeedInput): Promise<FetchFeedDetails>;
  fetchFeedDeliveryPreview(
    data: FetchFeedDeliveryPreviewInput,
  ): Promise<FetchFeedDetails>;
}

export function createFetchFeedFlow({
  feedFetcher,
  partitionedRequestsStore,
  requestBudgetLimiter,
  cacheNamespaceSecret,
}: {
  cacheNamespaceSecret: string;
  feedFetcher: Pick<
    FeedFetcherService,
    | 'fetchAndSaveResponse'
    | 'getLatestRequest'
    | 'getLatestRequestNon304'
    | 'decodeResponseContent'
    | 'canReuseCachedResponse'
  >;
  partitionedRequestsStore: Pick<
    PartitionedRequestsStore,
    | 'flushInserts'
    | 'getLatestRequestAnyStatus'
    | 'getLatestRequestWithResponseBody'
  >;
  requestBudgetLimiter?: {
    reserve(
      scope: Extract<RequestBudget, { mode: 'limited' }>,
    ): Promise<{ retryAfterSeconds: number }>;
  };
}): FetchFeedFlow {
  const deps = { feedFetcher, partitionedRequestsStore };
  const inFlight = new Map<string, ReturnType<typeof fetchAndFlush>>();

  async function reserve(scope?: Extract<RequestBudget, { mode: 'limited' }>) {
    if (!scope) {
      return;
    }

    if (!requestBudgetLimiter) {
      throw new Error('Request budget unavailable');
    }

    const { retryAfterSeconds } = await requestBudgetLimiter.reserve(scope);

    if (retryAfterSeconds > 0) {
      throw Object.assign(new Error('Request budget exhausted'), {
        statusCode: 429,
        status: 429,
        expose: true,
        retryAfterSeconds,
      });
    }
  }

  async function fetchBudgeted(
    url: string,
    scope: RequestBudget | undefined,
    options: NonNullable<
      Parameters<FeedFetcherService['fetchAndSaveResponse']>[1]
    >,
  ) {
    if (!scope || scope.mode === 'unlimited') {
      return fetchAndFlush(deps, url, options);
    }

    const key = createHash('sha256')
      .update(JSON.stringify({ url, scope, options }))
      .digest('hex');
    const existing = inFlight.get(key);

    if (existing) {
      return existing;
    }

    const pending = (async () => {
      return fetchAndFlush(deps, url, {
        ...options,
        beforePlatformFetch: () => reserve(scope),
      });
    })();
    inFlight.set(key, pending);

    try {
      return await pending;
    } finally {
      inFlight.delete(key);
    }
  }

  async function fetchFeedWithPurpose(
    data: FetchFeedInput,
    purpose: 'feed' | 'external',
  ): Promise<FetchFeedDetails> {
    if (purpose === 'external') {
      const urlHash = createHmac('sha256', cacheNamespaceSecret)
        .update(data.url)
        .digest('hex');

      data = {
        ...data,
        lookupDetails: {
          key: `external:v3:${urlHash}`,
          headers: undefined,
        },
        usePlatformProvider: false,
      };
    }

    if (data.executeFetch) {
      try {
        await fetchBudgeted(
          data.url,
          data.requestBudget,
          buildFetchAndSaveOptions(data, undefined, purpose),
        );
      } catch (err) {
        logger.error(`Failed to fetch and save response of feed ${data.url}`, {
          stack: (err as Error).stack,
        });

        throw err;
      }
    }

    const lookupParams = {
      url: data.url,
      lookupKey: data.lookupDetails?.key,
      hashToCompare: data.hashToCompare,
    };

    const getLatestRequest = async () => {
      const result = await feedFetcher.getLatestRequest(lookupParams);

      return result &&
        feedFetcher.canReuseCachedResponse(result.request, purpose)
        ? result
        : null;
    };

    const getLatestRequestNon304 = async () => {
      const result = await feedFetcher.getLatestRequestNon304(lookupParams);

      return result &&
        feedFetcher.canReuseCachedResponse(result.request, purpose)
        ? result
        : null;
    };

    let latestRequest: {
      request: {
        response: {
          textHash?: string | null;
          statusCode: number;
          redisCacheKey?: string | null;
        } | null;
        status: RequestStatus;
        createdAt: Date;
      };
      decodedResponseText?: string | null;
    } | null = await getLatestRequest();

    const stalenessThresholdSeconds =
      data.stalenessThresholdSeconds ?? DEFAULT_STALENESS_THRESHOLD_SECONDS;
    const isStale =
      latestRequest &&
      isStaleSince(latestRequest.request.createdAt, stalenessThresholdSeconds);

    if (data.executeFetchIfStale && isStale) {
      await fetchBudgeted(
        data.url,
        data.requestBudget,
        buildFetchAndSaveOptions(data, undefined, purpose),
      );
      latestRequest = await getLatestRequest();
    }

    // If there's no request with a response body, try to get latest non-304 request
    // (this will return errors like SSL certificate issues to the user)
    if (!latestRequest) {
      latestRequest = await getLatestRequestNon304();

      // Check staleness on error records too - a stale error should not prevent
      // a fresh fetch attempt (e.g. a transient network error days ago)
      if (latestRequest && data.executeFetchIfStale) {
        const isErrorStale = isStaleSince(
          latestRequest.request.createdAt,
          stalenessThresholdSeconds,
        );

        if (isErrorStale) {
          await fetchBudgeted(
            data.url,
            data.requestBudget,
            buildFetchAndSaveOptions(data, undefined, purpose),
          );

          // Try to get a request with body first (in case the re-fetch succeeded)
          latestRequest = await getLatestRequest();

          if (!latestRequest) {
            latestRequest = await getLatestRequestNon304();
          }
        }
      }
    }

    // Only fetch fresh if there's no non-304 request
    // (meaning either all requests are 304, or there are no requests at all)
    if (!latestRequest) {
      const savedData = await fetchBudgeted(
        data.url,
        data.requestBudget,
        buildFetchAndSaveOptions(data, undefined, purpose),
      );

      latestRequest = {
        request: { ...savedData.request },
        decodedResponseText: savedData.responseText,
      };
    }

    // Check for hash match before mapping status
    if (
      data.hashToCompare &&
      latestRequest.request.response?.textHash &&
      data.hashToCompare === latestRequest.request.response?.textHash
    ) {
      return {
        requestStatus: 'MATCHED_HASH' as const,
      };
    }

    return mapStatusToResponse(
      latestRequest.request.status,
      latestRequest.request.response,
      latestRequest.decodedResponseText ?? '',
    );
  }

  async function fetchFeedDeliveryPreview(
    data: FetchFeedDeliveryPreviewInput,
  ): Promise<FetchFeedDetails> {
    const lookupKey = data.lookupKey || data.url;

    // 1. Get latest request (any status, including errors)
    let latestRequest =
      await partitionedRequestsStore.getLatestRequestAnyStatus(
        lookupKey,
        data.hashToCompare,
      );

    if (
      latestRequest &&
      !feedFetcher.canReuseCachedResponse(latestRequest, 'feed')
    ) {
      latestRequest = null;
    }

    // 2. Check staleness
    const threshold =
      data.stalenessThresholdSeconds ?? DEFAULT_STALENESS_THRESHOLD_SECONDS;
    const isStale =
      !latestRequest || isStaleSince(latestRequest.createdAt, threshold);

    // 3. If stale, fetch new
    if (isStale) {
      await fetchBudgeted(
        data.url,
        data.requestBudget,
        buildFetchAndSaveOptions(
          {
            debug: undefined,
            lookupDetails: data.lookupKey ? { key: data.lookupKey } : undefined,
            usePlatformProvider: data.usePlatformProvider,
          },
          data.headers,
        ),
      );

      // Re-fetch latest
      latestRequest = await partitionedRequestsStore.getLatestRequestAnyStatus(
        lookupKey,
        data.hashToCompare,
      );

      if (
        latestRequest &&
        !feedFetcher.canReuseCachedResponse(latestRequest, 'feed')
      ) {
        latestRequest = null;
      }
    }

    // 4. Map to response
    if (!latestRequest) {
      return { requestStatus: 'FETCH_ERROR' as const };
    }

    // Check for hash match before mapping status
    if (
      data.hashToCompare &&
      latestRequest.response?.textHash &&
      data.hashToCompare === latestRequest.response.textHash
    ) {
      return { requestStatus: 'MATCHED_HASH' as const };
    }

    // Handle 304 Not Modified - get body from last successful request with content
    if (latestRequest.response?.statusCode === HTTP_STATUS_NOT_MODIFIED) {
      const lastWithBody =
        await partitionedRequestsStore.getLatestRequestWithResponseBody(
          lookupKey,
        );

      if (
        lastWithBody?.response?.content &&
        feedFetcher.canReuseCachedResponse(lastWithBody, 'feed')
      ) {
        latestRequest = {
          ...latestRequest,
          response: {
            ...latestRequest.response,
            content: lastWithBody.response.content,
            textHash: lastWithBody.response.textHash,
          },
        };
      } else {
        return { requestStatus: 'FETCH_ERROR' };
      }
    }

    const decodedBody = await feedFetcher.decodeResponseContent(
      latestRequest.response?.content,
    );

    return mapStatusToResponse(
      latestRequest.status,
      latestRequest.response,
      decodedBody,
    );
  }

  return {
    fetchFeed: (data) => fetchFeedWithPurpose(data, 'feed'),
    fetchExternalContent: (data) => fetchFeedWithPurpose(data, 'external'),
    fetchFeedDeliveryPreview,
  };
}
