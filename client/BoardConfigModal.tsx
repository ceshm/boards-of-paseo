import type { PluginTheme } from "@getpaseo/plugin";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { BOARD_PALETTE, suggestPrefix, type BoardConfig } from "../shared/boards";

interface BoardConfigModalProps {
  open: boolean;
  editingBoard: BoardConfig | null;
  defaults?: {
    name?: string;
    prefix?: string;
    color?: string;
    repos?: string[];
  };
  theme: PluginTheme;
  saving: boolean;
  onClose: () => void;
  onSubmit: (values: {
    slug?: string;
    name: string;
    prefix: string;
    color: string;
    repos: string[];
  }) => Promise<void>;
}

export function BoardConfigModal({
  open,
  editingBoard,
  defaults,
  theme,
  saving,
  onClose,
  onSubmit,
}: BoardConfigModalProps) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [prefixTouched, setPrefixTouched] = useState(false);
  const [color, setColor] = useState<string>(BOARD_PALETTE[0]);
  const [reposText, setReposText] = useState("");

  useEffect(() => {
    if (!open) return;
    if (editingBoard) {
      setName(editingBoard.name);
      setPrefix(editingBoard.prefix);
      setPrefixTouched(true);
      setColor(editingBoard.color);
      setReposText(editingBoard.repos.join("\n"));
    } else {
      const nextName = defaults?.name ?? "";
      setName(nextName);
      setPrefix(defaults?.prefix ?? (nextName ? suggestPrefix(nextName) : ""));
      setPrefixTouched(Boolean(defaults?.prefix));
      setColor(defaults?.color ?? BOARD_PALETTE[0]);
      setReposText((defaults?.repos ?? []).join("\n"));
    }
  }, [open, editingBoard, defaults]);

  const handleNameChange = (value: string) => {
    setName(value);
    if (!editingBoard && !prefixTouched) {
      setPrefix(suggestPrefix(value));
    }
  };

  const handleSubmit = async () => {
    const cleanName = name.trim();
    const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
    if (!cleanName) {
      toast.error("Project name is required.");
      return;
    }
    if (!cleanPrefix) {
      toast.error("Card ID prefix is required (e.g. CAIM).");
      return;
    }
    const repos = reposText
      .split(/\n|,/)
      .map((line) => line.trim())
      .filter(Boolean);

    await onSubmit({
      slug: editingBoard?.slug,
      name: cleanName,
      prefix: cleanPrefix,
      color,
      repos,
    });
    onClose();
  };

  return (
    <Modal
      title={editingBoard ? `Edit board · ${editingBoard.name}` : "New project board"}
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content>
        <View style={{ gap: 14 }}>
          <View style={{ gap: 5 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              Board name
            </Text>
            <TextInput
              value={name}
              onChangeText={handleNameChange}
              placeholder="e.g. Caim, Ancana API, Personal"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                fontSize: 14,
              }}
            />
          </View>

          <View style={{ gap: 5 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              Card ID prefix {editingBoard ? "(fixed after creation)" : "(e.g. CAIM -> CAIM-1)"}
            </Text>
            <TextInput
              value={prefix}
              editable={!editingBoard}
              onChangeText={(value) => {
                setPrefixTouched(true);
                setPrefix(value.toUpperCase());
              }}
              placeholder="CAIM"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: editingBoard ? theme.colors.foregroundMuted : theme.colors.foreground,
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                fontSize: 14,
                fontWeight: "700",
                opacity: editingBoard ? 0.65 : 1,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              Badge color
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {BOARD_PALETTE.map((swatch) => {
                const selected = color.toLowerCase() === swatch.toLowerCase();
                return (
                  <Pressable
                    key={swatch}
                    onPress={() => setColor(swatch)}
                    accessibilityRole="button"
                    accessibilityLabel={`Select color ${swatch}`}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      backgroundColor: swatch,
                      borderWidth: selected ? 3 : 1,
                      borderColor: selected ? theme.colors.foreground : theme.colors.border,
                    }}
                  />
                );
              })}
            </View>
          </View>

          <View style={{ gap: 5 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              Git remotes / repo matchers (optional, one per line)
            </Text>
            <TextInput
              value={reposText}
              onChangeText={setReposText}
              multiline
              placeholder="github.com/org/repo"
              placeholderTextColor={theme.colors.foregroundMuted}
              textAlignVertical="top"
              style={{
                minHeight: 72,
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                fontSize: 12,
              }}
            />
          </View>

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 6 }}>
            <Pressable
              onPress={onClose}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
                Cancel
              </Text>
            </Pressable>
            <Pressable
              disabled={saving}
              onPress={() => void handleSubmit()}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 7,
                backgroundColor: theme.colors.accent,
                opacity: saving ? 0.6 : 1,
              }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "700" }}>
                {saving ? "Saving..." : editingBoard ? "Save board" : "Create board"}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
