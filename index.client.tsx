import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import {
  AGENT_CARDS_METADATA_KEY,
  AGENT_CARD_METADATA_KEY,
  boardsSnapshotRpc,
  extractAgentCardLinks,
  mergeAgentCardLinks,
  removeAgentCardLink,
} from "./shared/boards";
import { contributeComposerPills } from "./client/pills";
import {
  BoardsSettingsScreen,
  GlobalBoardsScreen,
  WorkspaceBoardPanel,
} from "./client/Surfaces";

function BoardsSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Kanban"
      label="Boards"
      active={currentScreen?.screenId === "boards"}
      onPress={() => openScreen({ screenId: "boards" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const cleanups = [
    client.addScreen({
      id: "boards",
      title: "Boards of Paseo",
      Component: GlobalBoardsScreen,
    }),
    client.addSidebarHeaderItem({
      id: "boards",
      title: "Boards",
      Component: BoardsSidebarItem,
    }),
    client.addWorkspacePanel({
      id: "project-board",
      title: "Board",
      icon: "Kanban",
      locations: ["workspace"],
      Component: WorkspaceBoardPanel,
    }),
    client.addSettingsScreen({
      id: "settings",
      title: "Boards of Paseo",
      icon: "Kanban",
      Component: BoardsSettingsScreen,
    }),
    client.addCommandCenterItem({
      id: "open-boards",
      title: "Open Boards of Paseo",
      icon: "Kanban",
      keywords: ["kanban", "tasks", "trello", "boards"],
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "boards" });
      },
    }),
    client.addSlashCommand({
      name: "card",
      description: "Link, remove, or clear Boards of Paseo cards on this agent session",
      argumentHint: "<CARD-ID... | -CARD-ID | off>",
      context: "agent",
      async onSubmit({ args, agent, paseo, rpc }) {
        const raw = args.trim();
        if (
          !raw ||
          raw.toLowerCase() === "off" ||
          raw.toLowerCase() === "clear" ||
          raw.toLowerCase() === "unlink"
        ) {
          await paseo.agents.ref(agent.id).setMetadata({
            [AGENT_CARDS_METADATA_KEY]: null,
            [AGENT_CARD_METADATA_KEY]: null,
          });
          return;
        }

        const existing = extractAgentCardLinks(agent.metadata);
        const removeMatch = raw.match(/^(?:remove|unlink|-)\s*([A-Za-z0-9]+-\d+)$/i);
        if (removeMatch) {
          const next = removeAgentCardLink(existing, { cardId: removeMatch[1] });
          await paseo.agents.ref(agent.id).setMetadata({
            [AGENT_CARDS_METADATA_KEY]: next.length > 0 ? next : null,
            [AGENT_CARD_METADATA_KEY]: null,
          });
          return;
        }

        const requestedIds = raw.split(/[\s,]+/).filter(Boolean);
        const snapshot = await rpc(boardsSnapshotRpc, { includeArchived: true });
        const additions = requestedIds.map((reqId) => {
          const target = snapshot.cards.find((c) => c.id.toLowerCase() === reqId.toLowerCase());
          if (!target) {
            throw new Error(`No board card found with ID "${reqId}".`);
          }
          return {
            boardSlug: target.boardSlug,
            cardId: target.id,
            pinned: true,
          };
        });

        const next = mergeAgentCardLinks(existing, additions);
        await paseo.agents.ref(agent.id).setMetadata({
          [AGENT_CARDS_METADATA_KEY]: next,
          [AGENT_CARD_METADATA_KEY]: null,
        });
      },
    }),
    contributeComposerPills(client),
  ];

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}
