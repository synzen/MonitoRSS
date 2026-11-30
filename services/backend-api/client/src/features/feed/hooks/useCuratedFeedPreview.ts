import { useMutation } from "@tanstack/react-query";
import ApiAdapterError from "@/utils/ApiAdapterError";
import {
  getCuratedFeedPreview,
  GetCuratedFeedPreviewInput,
  GetCuratedFeedPreviewOutput,
} from "../api/getCuratedFeedPreview";
import { previewFeedByUrl } from "../api/previewFeedByUrl";
import { useFeedScope } from "../contexts/FeedScopeContext";

export const useCuratedFeedPreview = () => {
  const { workspaceId } = useFeedScope();
  const { mutateAsync, status, error, reset, data } = useMutation<
    GetCuratedFeedPreviewOutput,
    ApiAdapterError,
    GetCuratedFeedPreviewInput | { url: string }
  >({
    mutationFn: (details) =>
      "url" in details
        ? previewFeedByUrl(details.url, workspaceId)
        : getCuratedFeedPreview(details),
  });

  return {
    mutateAsync,
    status,
    error,
    reset,
    data,
  };
};
