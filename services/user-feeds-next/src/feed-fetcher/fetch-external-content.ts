import { fetchExternalPage } from "./feed-fetcher";
import { FeedResponseRequestStatus } from "./types";
import { FeedRequestBadStatusCodeException } from "./exceptions";

export async function fetchExternalContent(
  url: string,
  serviceHost: string,
  fetchFn: typeof fetchExternalPage = fetchExternalPage,
): Promise<{ body: string | null; statusCode?: number }> {
  try {
    const response = await fetchFn(url, {
      executeFetchIfNotInCache: true,
      retries: 3,
      serviceHost,
    });
    if (response.requestStatus === FeedResponseRequestStatus.Success) {
      return { body: response.body, statusCode: 200 };
    }
  } catch (error) {
    if (error instanceof FeedRequestBadStatusCodeException) {
      return { body: null, statusCode: error.statusCode };
    }
    return { body: null };
  }
  return { body: null };
}
