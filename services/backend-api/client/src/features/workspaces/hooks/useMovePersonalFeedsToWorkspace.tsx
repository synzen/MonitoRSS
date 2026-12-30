import { useMutation, useQueryClient } from "@tanstack/react-query";
import ApiAdapterError from "@/utils/ApiAdapterError";
import { invalidateMovedFeeds } from "./invalidateMovedFeeds";
import { ApiErrorCode } from "@/utils/getStandardErrorCodeMessage";
import { movePersonalFeedsToWorkspace, type MovePersonalFeedsToWorkspaceOutput } from "../api";

export const useMovePersonalFeedsToWorkspace = () => {
  const queryClient = useQueryClient();

  return useMutation<
    MovePersonalFeedsToWorkspaceOutput,
    ApiAdapterError,
    { workspaceSlug: string; feedIds: string[] }
  >({
    mutationFn: (input) => movePersonalFeedsToWorkspace(input),
    onSuccess: (_, { feedIds }) => invalidateMovedFeeds(queryClient, feedIds),
    onError: async (error) => {
      await queryClient.invalidateQueries({ queryKey: ["user-feeds"] });

      if (error.errorCode === ApiErrorCode.WORKSPACE_PERSONAL_FEED_MOVE_CAPACITY_CHANGED) {
        await queryClient.invalidateQueries({ queryKey: ["workspace"] });
      }
    },
  });
};
