import type {
  PluginScreenProps,
  PluginSurfaceProps,
  PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { useSettings, useWorkspace } from "@getpaseo/plugin/client";
import {
  Icon,
  Loading,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { boardsSettings } from "../shared/boards";
import { BoardConfigModal } from "./BoardConfigModal";
import { BoardView } from "./BoardView";
import {
  useBoardsActions,
  useBoardsSnapshot,
  useResolveWorkspaceBoard,
} from "./useBoardsData";

export function GlobalBoardsScreen({ theme, layout }: PluginScreenProps) {
  return <BoardView scopedBoardSlug={null} theme={theme} compact={layout.compact} />;
}

export function WorkspaceBoardPanel({ workspaceId, theme, layout }: PluginWorkspacePanelProps) {
  const toast = useToast();
  const workspace = useWorkspace(workspaceId);
  const directory = workspace?.projectRootPath || workspace?.directory;
  const resolved = useResolveWorkspaceBoard(directory, workspace?.projectDisplayName);
  const snapshot = useBoardsSnapshot(false);
  const actions = useBoardsActions();
  const [createModalOpen, setCreateModalOpen] = useState(false);

  if (!workspace || resolved.isLoading || snapshot.isLoading) {
    return <Loading />;
  }

  if (resolved.data?.matchedSlug) {
    return (
      <BoardView
        scopedBoardSlug={resolved.data.matchedSlug}
        theme={theme}
        compact={layout.compact}
      />
    );
  }

  const suggestion = resolved.data;
  const existingBoards = snapshot.data?.boards ?? [];

  const handleLinkExisting = async (slug: string) => {
    const board = existingBoards.find((b) => b.slug === slug);
    if (!board) return;
    const matcher = suggestion?.normalizedRepo || directory;
    if (!matcher) return;
    try {
      await actions.updateBoard.mutateAsync({
        slug: board.slug,
        repos: [...board.repos, matcher],
      });
      toast.show(`Linked workspace to ${board.name}`, { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to link board.");
    }
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.colors.surface0,
        padding: 24,
        justifyContent: "center",
        alignItems: "center",
        gap: 14,
      }}
    >
      <Icon name="Kanban" size={32} color={theme.colors.accent} />
      <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "700" }}>
        No board linked to {suggestion?.suggestedName ?? workspace.projectDisplayName}
      </Text>
      <Text
        style={{
          color: theme.colors.foregroundMuted,
          fontSize: 13,
          textAlign: "center",
          maxWidth: 420,
        }}
      >
        Create a dedicated Markdown board for this project (prefix{" "}
        {suggestion?.suggestedPrefix ?? "TASK"}) or link it to an existing board.
      </Text>

      <Pressable
        onPress={() => setCreateModalOpen(true)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 14,
          paddingVertical: 9,
          borderRadius: 8,
          backgroundColor: theme.colors.accent,
        }}
      >
        <Icon name="Plus" size={14} color={theme.colors.accentForeground} />
        <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "700" }}>
          Create board for {suggestion?.suggestedName ?? workspace.projectDisplayName}
        </Text>
      </Pressable>

      {existingBoards.length > 0 ? (
        <View style={{ alignItems: "center", gap: 8, marginTop: 8, maxWidth: 460 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            Or link to an existing board:
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6 }}>
            {existingBoards.map((board) => (
              <Pressable
                key={board.slug}
                onPress={() => void handleLinkExisting(board.slug)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                }}
              >
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: board.color,
                  }}
                />
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                  {board.name} ({board.prefix})
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <BoardConfigModal
        open={createModalOpen}
        editingBoard={null}
        defaults={{
          name: suggestion?.suggestedName ?? workspace.projectDisplayName,
          prefix: suggestion?.suggestedPrefix,
          color: suggestion?.suggestedColor,
          repos: suggestion?.normalizedRepo
            ? [suggestion.normalizedRepo]
            : directory
              ? [directory]
              : [],
        }}
        theme={theme}
        saving={actions.createBoard.isPending}
        onClose={() => setCreateModalOpen(false)}
        onSubmit={async (values) => {
          const { board } = await actions.createBoard.mutateAsync({
            name: values.name,
            prefix: values.prefix,
            color: values.color,
            repos: values.repos,
          });
          toast.show(`Created board "${board.name}" (${board.prefix})`, { variant: "success" });
        }}
      />
    </View>
  );
}

export function BoardsSettingsScreen({ theme }: PluginSurfaceProps) {
  const toast = useToast();
  const settings = useSettings(boardsSettings);
  const snapshot = useBoardsSnapshot(false);
  const actions = useBoardsActions();
  const [dirDraft, setDirDraft] = useState<string | null>(null);

  if (settings.status === "loading") {
    return <Loading />;
  }

  if (settings.status !== "ready") {
    return (
      <View style={{ flex: 1, padding: 20, backgroundColor: theme.colors.surface0 }}>
        <Text style={{ color: theme.colors.statusDanger }}>
          Could not load settings: {settings.error}
        </Text>
      </View>
    );
  }

  const currentDir = dirDraft ?? settings.values.boardsDir;
  const gitStatus = snapshot.data?.gitStatus;

  const saveSettings = async (patch: Partial<typeof settings.values>) => {
    const ok = await settings.save(
      {
        ...settings.values,
        ...patch,
      },
      settings.revision,
    );
    if (ok) {
      toast.show("Saved Boards of Paseo settings", { variant: "success" });
    } else {
      toast.error(settings.saveError ?? "Failed to save settings.");
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: 20, gap: 18, maxWidth: 680 }}
    >
      <SettingsSection title="Storage">
        <SettingsCard>
          <SettingsInput
            label="Boards directory"
            hint={`Leave blank for default (~/.paseo-boards). Currently resolved: ${snapshot.data?.boardsDir ?? "~/.paseo-boards"}`}
            initialValue={currentDir}
            placeholder="~/.paseo-boards"
            onChangeText={setDirDraft}
          />
          <SettingsAction
            label="Apply directory"
            hint="Save the boards folder path on this Paseo host."
            actionLabel={settings.saving ? "Saving..." : "Save path"}
            disabled={settings.saving}
            onPress={() => void saveSettings({ boardsDir: currentDir.trim() })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="AI Agent Integration">
        <SettingsCard>
          <SettingsSwitch
            label="Expose board context & tools to Paseo agents"
            hint="Automatically tells agent sessions about your boards and adds boards_get_card, boards_list_cards, boards_update_card, and boards_create_card tools."
            value={settings.values.injectAgentContext}
            disabled={settings.saving}
            onValueChange={(value) => void saveSettings({ injectAgentContext: value })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Git Backup">
        <SettingsCard>
          <SettingsRow
            label="Repository status"
            hint={
              gitStatus?.isGitRepo
                ? `Branch: ${gitStatus.branch ?? "(unborn)"} · Dirty files: ${gitStatus.dirtyCount} · Remote: ${gitStatus.hasRemote ? "configured" : "none"}`
                : "Not initialized as a Git repository yet."
            }
          />
          {!gitStatus?.isGitRepo ? (
            <SettingsAction
              label="Initialize Git repository"
              hint="Runs git init in the boards folder so you can attach a private remote."
              actionLabel="Init Git"
              disabled={actions.gitSync.isPending}
              onPress={async () => {
                const res = await actions.gitSync.mutateAsync({ action: "init" });
                toast.show(res.summary, { variant: res.ok ? "success" : "error" });
              }}
            />
          ) : (
            <>
              <SettingsAction
                label="Commit & push backup"
                hint="Stages all board and card Markdown files, commits, and pushes if a remote is configured."
                actionLabel="Backup now"
                disabled={actions.gitSync.isPending}
                onPress={async () => {
                  const res = await actions.gitSync.mutateAsync({ action: "backup" });
                  toast.show(res.summary, { variant: res.ok ? "success" : "error" });
                }}
              />
              {gitStatus.hasRemote ? (
                <SettingsAction
                  label="Pull latest from remote"
                  hint="Runs git pull --rebase --autostash when switching machines."
                  actionLabel="Pull"
                  disabled={actions.gitSync.isPending}
                  onPress={async () => {
                    const res = await actions.gitSync.mutateAsync({ action: "pull" });
                    toast.show(res.summary, { variant: res.ok ? "success" : "error" });
                  }}
                />
              ) : null}
            </>
          )}
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
