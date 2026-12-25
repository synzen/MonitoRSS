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
  return fetchFeedFromEndpoint(
    url,
    options,
    `${options.serviceHost.replace(/\/$/, "")}/guarded`,
  );
}

export async function fetchExternalPage(
  url: string,
  options: FeedFetchOptions,
): Promise<FetchFeedResult> {
  const endpoint = `${options.serviceHost.replace(/\/$/, "")}/external-content`;
  return fetchFeedFromEndpoint(url, options, endpoint);
}

async function fetchFeedFromEndpoint(
  url: string,
  options: FeedFetchOptions,
  endpoint: string,
): Promise<FetchFeedResult> {
  let response: Response;

  try {
    const requestBody = {
      url,
      executeFetchIfNotExists: options?.executeFetchIfNotInCache ?? false,
      executeFetch: options?.executeFetch ?? false,
      executeFetchIfStale: options?.executeFetchIfStale ?? false,
      stalenessThresholdSeconds: options?.stalenessThresholdSeconds,
      hashToCompare: options?.hashToCompare || undefined,
      ...getFetchContext(options),
    };
    response = await pRetry(
      async () =>
        fetch(endpoint, {
          method: "POST",
          body: JSON.stringify(requestBody),
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            "api-key": API_KEY,
          },
        } as RequestInit),
      {
        retries: options?.retries ?? 2,
        randomize: true,
      },
    );
  } catch (err) {
    throw new FeedRequestNetworkException(
      `Failed to execute request to feed requests API: ${getErrorDetails(err)}`,
    );
  }

  return handleFetchResponse({
    statusCode: response.status,
    json: response.json.bind(response),
  });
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
  const serviceHost = options.serviceHost;
  let response: Response;

  try {
    const { lookupDetails, ...context } = getFetchContext(options);
    const requestBody = {
      url,
      lookupKey: lookupDetails?.key,
      headers: lookupDetails?.headers,
      stalenessThresholdSeconds: options.stalenessThresholdSeconds,
      hashToCompare: options.hashToCompare,
      ...context,
    };

    const endpointUrl = serviceHost.endsWith("/")
      ? `${serviceHost}guarded-delivery-preview`
      : `${serviceHost}/guarded-delivery-preview`;

    response = await pRetry(
      async () =>
        fetch(endpointUrl, {
          method: "POST",
          body: JSON.stringify(requestBody),
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            "api-key": API_KEY,
          },
        } as RequestInit),
      {
        retries: 2,
        randomize: true,
      },
    );
  } catch (err) {
    throw new FeedRequestNetworkException(
      `Failed to execute request to feed requests API: ${getErrorDetails(err)}`,
    );
  }

  return handleFetchResponse({
    statusCode: response.status,
    json: response.json.bind(response),
  });
}
