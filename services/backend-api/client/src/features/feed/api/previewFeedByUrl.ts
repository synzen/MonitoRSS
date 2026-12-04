import fetchRest from "@/utils/fetchRest";
import {
  GetCuratedFeedPreviewOutput,
  GetCuratedFeedPreviewOutputSchema,
} from "./getCuratedFeedPreview";

export const previewFeedByUrl = async (url: string, workspaceId?: string) => {
  return fetchRest("/api/v1/user-feeds/preview-by-url", {
    validateSchema: GetCuratedFeedPreviewOutputSchema,
    requestOptions: {
      method: "POST",
      body: JSON.stringify({ url, workspaceId }),
    },
  }) as Promise<GetCuratedFeedPreviewOutput>;
};
