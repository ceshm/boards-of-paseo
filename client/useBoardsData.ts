import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  archiveCardsRpc,
  boardsChangedSub,
  boardsSnapshotRpc,
  createBoardRpc,
  createCardRpc,
  deleteCardRpc,
  gitSyncRpc,
  reorderCardRpc,
  resolveWorkspaceBoardRpc,
  updateBoardRpc,
  updateCardRpc,
} from "../shared/boards";

export const BOARDS_QUERY_KEY = ["boards-of-paseo", "snapshot"] as const;

export function useBoardsSnapshot(includeArchived: boolean) {
  const queryClient = useQueryClient();
  const fetchSnapshot = useRpc(boardsSnapshotRpc);

  useSubscription(boardsChangedSub, {}, () => {
    void queryClient.invalidateQueries({ queryKey: ["boards-of-paseo"] });
  });

  return useQuery({
    queryKey: [...BOARDS_QUERY_KEY, includeArchived],
    queryFn: () => fetchSnapshot({ includeArchived }),
    staleTime: 10_000,
  });
}

export function useResolveWorkspaceBoard(directory: string | undefined, projectDisplayName?: string) {
  const resolveWorkspace = useRpc(resolveWorkspaceBoardRpc);
  return useQuery({
    queryKey: ["boards-of-paseo", "resolve", directory ?? ""],
    queryFn: () =>
      resolveWorkspace({
        directory: directory ?? "",
        projectDisplayName,
      }),
    enabled: Boolean(directory),
    staleTime: 10_000,
  });
}

export function useBoardsActions() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["boards-of-paseo"] });

  const createBoardFn = useRpc(createBoardRpc);
  const updateBoardFn = useRpc(updateBoardRpc);
  const createCardFn = useRpc(createCardRpc);
  const updateCardFn = useRpc(updateCardRpc);
  const reorderCardFn = useRpc(reorderCardRpc);
  const archiveCardsFn = useRpc(archiveCardsRpc);
  const deleteCardFn = useRpc(deleteCardRpc);
  const gitSyncFn = useRpc(gitSyncRpc);

  const createBoard = useMutation({
    mutationFn: createBoardFn,
    onSuccess: invalidate,
  });

  const updateBoard = useMutation({
    mutationFn: updateBoardFn,
    onSuccess: invalidate,
  });

  const createCard = useMutation({
    mutationFn: createCardFn,
    onSuccess: invalidate,
  });

  const updateCard = useMutation({
    mutationFn: updateCardFn,
    onSuccess: invalidate,
  });

  const reorderCard = useMutation({
    mutationFn: reorderCardFn,
    onSuccess: invalidate,
  });

  const archiveCards = useMutation({
    mutationFn: archiveCardsFn,
    onSuccess: invalidate,
  });

  const deleteCard = useMutation({
    mutationFn: deleteCardFn,
    onSuccess: invalidate,
  });

  const gitSync = useMutation({
    mutationFn: gitSyncFn,
    onSuccess: invalidate,
  });

  return {
    createBoard,
    updateBoard,
    createCard,
    updateCard,
    reorderCard,
    archiveCards,
    deleteCard,
    gitSync,
  };
}
