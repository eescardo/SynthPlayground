"use client";

import { useCallback, useState } from "react";
import type { BeatRange } from "@/lib/clipboard";
import type {
  SelectionExplodeMode,
  SelectionExplodeScope,
  useSelectionClipboardActions
} from "@/hooks/useSelectionClipboardActions";

interface ExplodeSelectionDialogState {
  countText: string;
  mode: SelectionExplodeMode;
  scope: SelectionExplodeScope;
  selectionKind: "note" | "timeline";
}

interface UseExplodeSelectionDialogParams {
  explodeSelection: ReturnType<typeof useSelectionClipboardActions>["explodeSelection"];
  selectionBeatRange: BeatRange | null;
  selectionKind: "none" | "note" | "timeline";
  onCollapseSelectionActionPopover: () => void;
}

export function useExplodeSelectionDialog({
  explodeSelection,
  selectionBeatRange,
  selectionKind,
  onCollapseSelectionActionPopover
}: UseExplodeSelectionDialogParams) {
  const [dialog, setDialog] = useState<ExplodeSelectionDialogState | null>(null);

  const closeExplodeSelectionDialog = useCallback(() => {
    setDialog(null);
  }, []);

  const openExplodeSelectionDialog = useCallback(() => {
    if (!selectionBeatRange || selectionKind === "none") {
      return;
    }

    onCollapseSelectionActionPopover();
    setDialog({
      countText: "2",
      mode: "insert",
      scope: selectionKind === "timeline" ? "all-tracks" : "selected-tracks",
      selectionKind: selectionKind === "timeline" ? "timeline" : "note"
    });
  }, [onCollapseSelectionActionPopover, selectionBeatRange, selectionKind]);

  const confirm = () => {
    if (!dialog) return;
    const { countText, mode, scope, selectionKind } = dialog;
    const iterations = Number.parseInt(countText, 10);
    if (!Number.isInteger(iterations) || iterations <= 0) return;

    explodeSelection({ iterations, mode, scope: selectionKind === "timeline" ? "all-tracks" : scope });
    closeExplodeSelectionDialog();
  };

  const update = (patch: Partial<ExplodeSelectionDialogState>) => {
    setDialog((current) => (current ? { ...current, ...patch } : current));
  };

  return {
    closeExplodeSelectionDialog,
    openExplodeSelectionDialog,
    dialogProps: {
      open: Boolean(dialog),
      selectionKind: dialog?.selectionKind ?? "note",
      countText: dialog?.countText ?? "2",
      scope: dialog?.scope ?? "selected-tracks",
      mode: dialog?.mode ?? "insert",
      onClose: closeExplodeSelectionDialog,
      onConfirm: confirm,
      onCountTextChange: (countText: string) => update({ countText }),
      onScopeChange: (scope: SelectionExplodeScope) => update({ scope }),
      onModeChange: (mode: SelectionExplodeMode) => update({ mode })
    }
  };
}
