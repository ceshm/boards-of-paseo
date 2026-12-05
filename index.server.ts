import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  archiveCardsRpc,
  boardsChangedSub,
  boardsSettings,
  boardsSnapshotRpc,
  createBoardRpc,
  createCardRpc,
  deleteCardRpc,
  gitSyncRpc,
  reorderCardRpc,
  resolveWorkspaceBoardRpc,
  updateBoardRpc,
  updateCardRpc,
  type BoardsSettingsValues,
} from "./shared/boards";
import { registerBoardsAgentHook } from "./server/agent-integration";
import {
  backupBoardsGitRepo,
  getBoardsGitStatus,
  initBoardsGitRepo,
  pullBoardsGitRepo,
} from "./server/git";
import { BoardsStore } from "./server/store";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(boardsSettings);
  const store = new BoardsStore();

  const readSettings = async (): Promise<BoardsSettingsValues> => {
    try {
      const state = await settings.read();
      if (state.status === "ready") return state.values;
    } catch {
      // Fall back to defaults
    }
    return { boardsDir: "", injectAgentContext: true };
  };

  void readSettings().then(async (values) => {
    await store.setBoardsDir(values.boardsDir);
    await store.start();
  });

  const unsubscribeSettings = settings.subscribe(async (state) => {
    if (state.status === "ready") {
      await store.setBoardsDir(state.values.boardsDir);
    }
  });

  const agentIntegration = registerBoardsAgentHook(
    server,
    store,
    async () => (await readSettings()).injectAgentContext,
  );

  server.handle(boardsSnapshotRpc, async ({ includeArchived }, context) => {
    agentIntegration.notifyPaseo(context.paseo);
    const values = await readSettings();
    await store.setBoardsDir(values.boardsDir);
    const snapshot = await store.getSnapshot(includeArchived ?? false);
    return { ...snapshot, agentTurnCardKeys: agentIntegration.getAgentTurnCardKeys() };
  });

  server.handle(resolveWorkspaceBoardRpc, async (input) => {
    const values = await readSettings();
    await store.setBoardsDir(values.boardsDir);
    return store.resolveWorkspaceBoard(input);
  });

  server.handle(createBoardRpc, async (input) => {
    const board = await store.createBoard(input);
    return { board };
  });

  server.handle(updateBoardRpc, async (input) => {
    const board = await store.updateBoard(input);
    return { board };
  });

  server.handle(createCardRpc, async (input) => {
    const card = await store.createCard(input);
    return { card };
  });

  server.handle(updateCardRpc, async (input) => {
    const card = await store.updateCard(input);
    return { card };
  });

  server.handle(reorderCardRpc, async (input) => {
    const card = await store.reorderCard(input);
    return { card };
  });

  server.handle(archiveCardsRpc, async ({ cards, archived }) => {
    const count = await store.archiveCards(cards, archived);
    return { count };
  });

  server.handle(deleteCardRpc, async ({ boardSlug, id }) => {
    const deleted = await store.deleteCard(boardSlug, id);
    return { deleted };
  });

  server.handle(gitSyncRpc, async ({ action, message }) => {
    const values = await readSettings();
    await store.setBoardsDir(values.boardsDir);
    const dir = store.getBoardsDir();
    if (action === "status") {
      const gitStatus = await getBoardsGitStatus(dir);
      return { ok: true, summary: "Checked Git status.", gitStatus };
    }
    if (action === "init") {
      return initBoardsGitRepo(dir);
    }
    if (action === "pull") {
      const result = await pullBoardsGitRepo(dir);
      return result;
    }
    return backupBoardsGitRepo(dir, message);
  });

  server.handle(boardsChangedSub, (_input, context) => {
    const unsubscribe = store.subscribe((event) => {
      void context.push(event);
    });
    context.signal.addEventListener("abort", () => {
      unsubscribe();
    });
  });

  return () => {
    unsubscribeSettings();
    agentIntegration.dispose();
    store.dispose();
  };
}
