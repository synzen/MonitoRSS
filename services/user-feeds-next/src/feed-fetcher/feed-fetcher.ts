import { promisify } from "node:util";
import { inflate } from "node:zlib";
import type { RequestBudget } from "@monitorss/contracts";
import pRetry from "p-retry";
import {
  FeedRequestBadStatusCodeException,
  FeedRequestFetchException,
  FeedRequestInternalException,
  FeedRequestInvalidSslCertificateException,
  FeedRequestNetworkException,
  FeedRequestParseException,
  FeedRequestServerStatusException,
  FeedRequestTimedOutException,
  RequestBudgetExceededException,
} from "./exceptions";
import {
  type FeedRequestLookupDetails,
  type FeedResponse,
  FeedResponseRequestStatus,
  type FetchFeedResult,
} from "./types";

const inflateFeed = promisify(inflate);
const FEED_MEDIA_TYPE = "application/vnd.monitorss.feed.deflate";
const API_KEY = process.env.USER_FEEDS_FEED_REQUESTS_API_KEY || "";

interface FeedFetchContext {
  lookupDetails?: FeedRequestLookupDetails | null;
  usePlatformProvider?: boolean;
  requestBudget?: RequestBudget;
}

interface FeedFetchOptions extends FeedFetchContext {
  serviceHost: string;
  executeFetch?: boolean;
  executeFetchIfNotInCache?: boolean;
  executeFetchIfStale?: boolean;
  stalenessThresholdSeconds?: number;
  retries?: number;
  hashToCompare?: string;
}

function getFetchContext(options: FeedFetchOptions): FeedFetchContext {
  return {
    lookupDetails: options.lookupDetails,
    usePlatformProvider: options.usePlatformProvider,
    requestBudget: options.requestBudget,
  };
}

function getErrorDetails(err: unknown): string {
  const parts: string[] = [];
  let current = err;

  while (current instanceof Error) {
    const e = current as Error & { code?: string };
    let part = e.message;

    if (e.code) {
      part += ` [${e.code}]`;
    }

    parts.push(part);
    current = e.cause;
  }

  if (current !== undefined && !(current instanceof Error)) {
    parts.push(String(current));
  }

  return parts.join(" -> ");
}

export async function fetchFeed(
  url: string,
  options: FeedFetchOptions,
): Promise<FetchFeedResult> {
  return fetchFeedFromEndpoint(url, options, "");
}

export async function fetchExternalPage(
  url: string,
  options: FeedFetchOptions,
): Promise<FetchFeedResult> {
  return fetchFeedFromEndpoint(url, options, "/external-content");
}

function fetchFeedFromEndpoint(
  url: string,
  options: FeedFetchOptions,
  path: "" | "/external-content",
): Promise<FetchFeedResult> {
  const requestBody = {
    url,
    executeFetchIfNotExists: options?.executeFetchIfNotInCache ?? false,
    executeFetch: options?.executeFetch ?? false,
    executeFetchIfStale: options?.executeFetchIfStale ?? false,
    stalenessThresholdSeconds: options?.stalenessThresholdSeconds,
    hashToCompare: options?.hashToCompare || undefined,
    ...getFetchContext(options),
  };
  return postFeedRequest(
    options.serviceHost,
    path,
    requestBody,
    options.retries,
  );
}

async function postFeedRequest(
  serviceHost: string,
  path: "" | "/external-content" | "/delivery-preview",
  requestBody: object,
  retries = 2,
): Promise<FetchFeedResult> {
  const endpoint = serviceHost.replace(/\/$/, "") + path;
  let response: Response;
  try {
    response = await pRetry(
      async () =>
        fetch(endpoint, {
          method: "POST",
          body: JSON.stringify(requestBody),
          headers: {
            "content-type": "application/json",
            accept: FEED_MEDIA_TYPE + ", application/json;q=0.9",
            "accept-encoding": "gzip, deflate",
            "api-key": API_KEY,
          },
        } as RequestInit),
      {
        retries,
        randomize: true,
      },
    );
  } catch (err) {
    throw new FeedRequestNetworkException(
      `Failed to execute request to feed requests API: ${getErrorDetails(err)}`,
    );
  }

  if (
    response.status === 200 &&
    response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase() === FEED_MEDIA_TYPE
  ) {
    return readCompressedFeed(response);
  }

  return handleFetchResponse({
    statusCode: response.status,
    json: response.json.bind(response),
  });
}

async function readCompressedFeed(
  response: Response,
): Promise<FetchFeedResult> {
  const hash = response.headers.get("x-feed-hash");
  const status = response.headers.get("x-feed-status");

  if (
    !hash ||
    !/^[0-9a-f]{40}$/.test(hash) ||
    !status ||
    !/^(?:2\d\d|304)$/.test(status) ||
    !response.body
  ) {
    await response.body?.cancel();
    throw new FeedRequestInternalException("Invalid stored feed metadata");
  }

  // Fetch's automatic HTTP deflate decoder accepts truncated streams. Verify
  // the zlib trailer before the parser can use the feed or advance its hash.
  try {
    const body = await inflateFeed(await response.bytes(), {
      chunkSize: 128 * 1024,
    });

    return {
      requestStatus: FeedResponseRequestStatus.Success,
      body: body.toString("utf8"),
      bodyHash: hash,
    };
  } catch {
    throw new FeedRequestInternalException("Invalid compressed feed body");
  }
}

async function handleFetchResponse({
  statusCode,
  json,
}: {
  statusCode: number;
  json: () => Promise<unknown>;
}): Promise<FetchFeedResult> {
  if (statusCode < 200 || statusCode >= 300) {
    let bodyJson: unknown = {};

    try {
      bodyJson = await json();
    } catch (err) {
      // Ignore JSON parse errors for error responses
    }

    if (statusCode === 429) {
      const retry = (bodyJson as { retryAfterSeconds?: unknown })
        .retryAfterSeconds;
      throw new RequestBudgetExceededException(
        typeof retry === "number" ? retry : 60,
      );
    }

    throw new FeedRequestServerStatusException(
      `Bad status code for feed requests API (${statusCode}) (${JSON.stringify(bodyJson)}).`,
    );
  }

  const response = (await json()) as FeedResponse;
  const { requestStatus } = response;

  if (requestStatus === FeedResponseRequestStatus.InternalError) {
    throw new FeedRequestInternalException(
      `Feed requests service encountered internal error while fetching feed`,
    );
  }

  if (requestStatus === FeedResponseRequestStatus.ParseError) {
    throw new FeedRequestParseException(`Invalid feed`);
  }

  if (requestStatus === FeedResponseRequestStatus.FetchError) {
    throw new FeedRequestFetchException(
      "Fetch on user feeds service failed, likely a network error",
    );
  }

  if (requestStatus === FeedResponseRequestStatus.BadStatusCode) {
    throw new FeedRequestBadStatusCodeException(
      `Bad status code received for feed request (${response.response.statusCode})`,
      response.response.statusCode,
    );
  }

  if (requestStatus === FeedResponseRequestStatus.InvalidSslCertificate) {
    throw new FeedRequestInvalidSslCertificateException(
      "Feed server has an invalid SSL certificate",
    );
  }

  if (requestStatus === FeedResponseRequestStatus.MatchedHash) {
    return { requestStatus };
  }

  if (requestStatus === FeedResponseRequestStatus.Success) {
    return {
      requestStatus,
      body: response.response.body,
      bodyHash: response.response.hash,
    };
  }

  if (requestStatus === FeedResponseRequestStatus.FetchTimeout) {
    throw new FeedRequestTimedOutException(`Feed request timed out`);
  }

  throw new Error(
    `Unexpected feed request status in response: ${requestStatus}`,
  );
}

/**
 * Fetch feed for delivery preview using the dedicated endpoint.
 * This endpoint checks staleness based on ANY request status (including errors),
 * preventing duplicate fetches when only error records exist.
 *
 * Compatible with fetchFeed signature so it can be passed to fetchAndParseFeed.
 */
export async function fetchFeedForDeliveryPreview(
  url: string,
  options: FeedFetchOptions,
): Promise<FetchFeedResult> {
  const { lookupDetails, ...context } = getFetchContext(options);
  const requestBody = {
    url,
    lookupKey: lookupDetails?.key,
    headers: lookupDetails?.headers,
    stalenessThresholdSeconds: options.stalenessThresholdSeconds,
    hashToCompare: options.hashToCompare,
    ...context,
  };

  return postFeedRequest(options.serviceHost, "/delivery-preview", requestBody);
}
