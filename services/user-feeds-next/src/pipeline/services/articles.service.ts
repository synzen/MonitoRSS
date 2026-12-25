import type { RequestBudget } from "@monitorss/contracts";
import { fetchExternalContent } from "../../feed-fetcher/fetch-external-content";
import { enrichExternalContent } from "./enrich-external-content";
/**
 * Articles service for fetching and parsing RSS articles.
 * Matches user-feeds ArticlesService behavior.
 */

import { fetchFeed, FeedResponseRequestStatus } from "../../feed-fetcher";
import {
  InvalidFeedException,
  parseArticlesFromXml,
  type Article,
  type UserFeedFormatOptions,
  type ExternalFeedProperty,
  type ExternalContentError,
} from "../../articles/parser";
import { FeedArticleNotFoundException } from "../../feed-fetcher/exceptions";
import { parse as parseHtml, valid as isValidHtml } from "node-html-parser";
import {
  getFeedArticlesFromCache,
  setFeedArticlesInCache,
} from "../../stores/parsed-articles-cache-helpers";
import type {
  ParsedArticlesCacheStore,
  CacheKeyOptions,
} from "../../stores/interfaces/parsed-articles-cache";

export interface FetchFeedArticleOptions {
  formatOptions?: UserFeedFormatOptions;
  externalFeedProperties?: ExternalFeedProperty[];
  /** Include raw HTML in NO_SELECTOR_MATCH errors for troubleshooting (preview mode only) */
  includeHtmlInErrors?: boolean;
  usePlatformProvider?: boolean;
  requestBudget?: RequestBudget;
  requestLookupDetails?: {
    key: string;
    url?: string;
    headers?: Record<string, string>;
  } | null;
  feedRequestsServiceHost: string;
  parsedArticlesCacheStore: ParsedArticlesCacheStore;
}

export interface FindOrFetchFeedArticlesOptions extends FetchFeedArticleOptions {
  findRssFromHtml?: boolean;
  executeFetch?: boolean;
  executeFetchIfStale?: boolean;
  lightweight?: boolean;
}

export interface FetchFeedArticlesResult {
  output: {
    articles: Article[];
    feed: {
      title?: string;
    };
    externalContentErrors?: ExternalContentError[];
  };
  url: string;
  attemptedToResolveFromHtml: boolean;
}

/**
 * Extract RSS feed URL from HTML page by looking for link tags.
 */
function extractRssFromHtml(html: string): string | null {
  if (!isValidHtml(html)) {
    return null;
  }

  const root = parseHtml(html);
  const elem = root.querySelector('link[type="application/rss+xml"]');

  if (!elem) {
    return null;
  }

  return elem.getAttribute("href") || null;
}

/**
 * Fetch and parse articles from a feed URL.
 */
export async function findOrFetchFeedArticles(
  inputUrl: string,
  inputOptions: FindOrFetchFeedArticlesOptions,
): Promise<FetchFeedArticlesResult> {
  // Reddit destination URLs are passed through unchanged: feed-requests owns
  // platform detection and routes them to provider adapters. Legacy reddit
  // .rss URLs likewise pass through and take the normal fetch path.
  const url = inputUrl;
  const options = inputOptions;

  const { parsedArticlesCacheStore } = options;

  const cacheKeyOptions: CacheKeyOptions = {
    formatOptions: {
      dateFormat: options.formatOptions?.dateFormat,
      dateTimezone: options.formatOptions?.dateTimezone,
      dateLocale: options.formatOptions?.dateLocale,
    },
    externalFeedProperties: options.lightweight
      ? undefined
      : options.externalFeedProperties,
    requestLookupDetails: options.requestLookupDetails ?? undefined,
    lightweight: options.lightweight,
  };

  // Check cache first
  const cachedArticles = await getFeedArticlesFromCache(
    parsedArticlesCacheStore,
    {
      url,
      options: cacheKeyOptions,
    },
  );

  if (cachedArticles) {
    const enriched = await enrichExternalContent(
      cachedArticles.articles,
      options.lightweight ? [] : options.externalFeedProperties ?? [],
      (articleUrl) => fetchExternalContent(articleUrl, options.feedRequestsServiceHost),
      { mode: "preview", includeHtmlInErrors: options.includeHtmlInErrors },
    );
    // Deliberately do NOT slide the TTL on read. The cache entry must expire
    // relative to when it was written so the listing cannot be pinned to a stale
    // snapshot indefinitely by repeated reads (e.g. reopening the article
    // selector), which would keep surfacing articles that have since rolled off
    // the feed and fail the "does this article exist" lookup in preview/delivery.
    return {
      output: {
        articles: enriched.articles,
        feed: cachedArticles.feed ?? {},
        externalContentErrors: enriched.errors.length ? enriched.errors : undefined,
      },
      url,
      attemptedToResolveFromHtml: false,
    };
  }

  // Credentialed feeds (reddit) fetch with the owner's grant (the
  // requestLookupDetails Authorization header feeds the provider adapter),
  // exactly like the delivery pipeline does in shared-processing. The
  // original url remains the feed's display/cache identity.
  const result = await fetchFeed(options.requestLookupDetails?.url || url, {
    executeFetch: options.executeFetch,
    executeFetchIfNotInCache: true,
    executeFetchIfStale: options.executeFetchIfStale,
    lookupDetails: options.requestLookupDetails,
    usePlatformProvider: options.usePlatformProvider,
    requestBudget: options.requestBudget,
    serviceHost: options.feedRequestsServiceHost,
  });

  if (result.requestStatus !== FeedResponseRequestStatus.Success) {
    // Feed not ready, return empty
    return {
      output: {
        articles: [],
        feed: {},
      },
      url,
      attemptedToResolveFromHtml: false,
    };
  }

  let articles: Article[];
  let feed: { title?: string };
  let resolvedUrl = url;
  let attemptedToResolveFromHtml = false;

  try {
    const parsed = await parseArticlesFromXml(result.body, {
      formatOptions: options.formatOptions,
      lightweight: options.lightweight,
    });
    articles = parsed.articles;
    feed = parsed.feed;
  } catch (err) {
    if (err instanceof InvalidFeedException && options.findRssFromHtml) {
      attemptedToResolveFromHtml = true;

      // Try to extract RSS URL from HTML link tags
      const rssUrl = extractRssFromHtml(result.body);

      if (rssUrl) {
        const absoluteRssUrl = rssUrl.startsWith("/")
          ? new URL(url).origin + rssUrl
          : rssUrl;

        return findOrFetchFeedArticles(absoluteRssUrl, {
          ...options,
          findRssFromHtml: false,
        });
      }
    }

    throw err;
  }

  const parsedArticles = articles;
  // Inject external content if external properties are specified (skip in lightweight mode)
  let externalContentErrors: ExternalContentError[] = [];
  if (!options.lightweight && options.externalFeedProperties?.length) {
    const enriched = await enrichExternalContent(
      articles,
      options.externalFeedProperties,
      (articleUrl) =>
        fetchExternalContent(articleUrl, options.feedRequestsServiceHost),
      { mode: "preview", includeHtmlInErrors: options.includeHtmlInErrors },
    );
    articles = enriched.articles;
    externalContentErrors = enriched.errors;
  }

  // Store in cache for future requests
  await setFeedArticlesInCache(parsedArticlesCacheStore, {
    url: resolvedUrl,
    options: cacheKeyOptions,
    data: { articles: parsedArticles, feed },
  });

  return {
    output: {
      articles,
      feed,
      externalContentErrors:
        externalContentErrors.length > 0 ? externalContentErrors : undefined,
    },
    url: resolvedUrl,
    attemptedToResolveFromHtml,
  };
}

/**
 * Fetch a specific article by ID.
 */
export async function fetchFeedArticle(
  url: string,
  articleId: string,
  options: FetchFeedArticleOptions,
): Promise<Article | null> {
  const { output } = await findOrFetchFeedArticles(url, options);

  const article = output.articles.find((a) => a.flattened.id === articleId);

  if (!article) {
    throw new FeedArticleNotFoundException(
      `Article with ID "${articleId}" not found in feed`,
    );
  }

  return article;
}

/**
 * Fetch a random article from a feed.
 */
export async function fetchRandomFeedArticle(
  url: string,
  options: FetchFeedArticleOptions,
): Promise<Article | null> {
  const { output } = await findOrFetchFeedArticles(url, options);

  if (!output.articles.length) {
    return null;
  }

  const randomIndex = Math.floor(Math.random() * output.articles.length);
  return output.articles[randomIndex] ?? null;
}
