import { injectExternalContent } from "../../articles/parser";
import type {
  Article,
  ExternalContentError,
  ExternalFeedProperty,
  ExternalFetchFn,
} from "../../articles/parser";
import { INJECTED_ARTICLE_PLACEHOLDER_PREFIX, MAX_ARTICLE_INJECTION_ARTICLE_COUNT } from "../../shared/constants";
import { chunkArray } from "../../shared/utils";

export async function enrichExternalContent(
  articles: Article[],
  properties: ExternalFeedProperty[],
  fetchContent: ExternalFetchFn,
  options: { mode: "preview" | "delivery"; includeHtmlInErrors?: boolean },
): Promise<{ articles: Article[]; errors: ExternalContentError[] }> {
  if (
    !properties.length ||
    (options.mode === "delivery" &&
      articles.length > MAX_ARTICLE_INJECTION_ARTICLE_COUNT)
  ) {
    return { articles, errors: [] };
  }

  const enriched = articles.map((article) => ({
    ...article,
    flattened: Object.fromEntries(
      Object.entries(article.flattened).filter(([key]) => !key.startsWith(INJECTED_ARTICLE_PLACEHOLDER_PREFIX)),
    ) as Article["flattened"],
  }));

  if (options.mode === "preview") {
    const errors = await injectExternalContent(enriched, properties, fetchContent, {
      includeHtmlInErrors: options.includeHtmlInErrors,
    });
    return { articles: enriched, errors };
  }

  const errors: ExternalContentError[] = [];
  for (const chunk of chunkArray(enriched, 25)) {
    errors.push(
      ...(await injectExternalContent(chunk, properties, fetchContent)),
    );
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { articles: enriched, errors };
}
