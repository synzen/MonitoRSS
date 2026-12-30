import { useMutation, useQueryClient } from "@tanstack/react-query";
import ApiAdapterError from "@/utils/ApiAdapterError";
import { updateWorkspace, UpdateWorkspaceInput, UpdateWorkspaceOutput } from "../api";

export const useUpdateWorkspace = () => {
  const queryClient = useQueryClient();

  const { mutateAsync, status, error, reset } = useMutation<
    UpdateWorkspaceOutput,
    ApiAdapterError,
    UpdateWorkspaceInput
  >({
    mutationFn: (input) => updateWorkspace(input),
    onSuccess: ({ result }, { workspaceSlug }) => {
      if (result.slug !== workspaceSlug) {
        queryClient.resetQueries({ queryKey: ["user-feed"] });
      }

      queryClient.invalidateQueries({ queryKey: ["workspaces"], exact: false });
      queryClient.invalidateQueries({ queryKey: ["workspace", { workspaceSlug }] });
    },
  });

  return {
    mutateAsync,
    status,
    error,
    reset,
  };
};
