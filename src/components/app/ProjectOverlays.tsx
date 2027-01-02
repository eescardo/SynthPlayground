"use client";

import type { ComponentProps } from "react";
import { PatchRemovalDialogModal } from "@/components/composer/PatchRemovalDialogModal";
import { PresetUpdateDialogModal } from "@/components/composer/PresetUpdateDialogModal";
import { PitchPickerModal } from "@/components/composer/PitchPickerModal";
import { ExplodeSelectionDialog } from "@/components/ExplodeSelectionDialog";
import { LoopConflictDialog } from "@/components/LoopConflictDialog";
import type { usePitchPickerDialogs } from "@/hooks/app/useAppPitchPicker";
import type { useAppPresetUpdates } from "@/hooks/app/useAppPresetUpdates";

interface ProjectOverlaysProps {
  loopConflict: ComponentProps<typeof LoopConflictDialog> | null;
  explodeSelection: ComponentProps<typeof ExplodeSelectionDialog>;
  pitchPickers: ReturnType<typeof usePitchPickerDialogs>;
  workspaceView: "composer" | "patch-workspace";
  patchRemoval: ComponentProps<typeof PatchRemovalDialogModal>;
  presetUpdates: ReturnType<typeof useAppPresetUpdates>;
}

export function ProjectOverlays({
  loopConflict,
  explodeSelection,
  pitchPickers,
  workspaceView,
  patchRemoval,
  presetUpdates
}: ProjectOverlaysProps) {
  return (
    <>
      {loopConflict && <LoopConflictDialog {...loopConflict} />}
      <ExplodeSelectionDialog {...explodeSelection} />

      <PitchPickerModal
        {...pitchPickers.note}
        title="Pick Pitch"
        description="Select a key from C1 to C7. QWERTY-mapped keys are shown on each note."
      />

      <PitchPickerModal
        {...pitchPickers.preview}
        title={workspaceView === "composer" ? "Placement Pitch" : "Default Pitch"}
        description={
          workspaceView === "composer"
            ? "Select the pitch used for keyboard note placement."
            : "Select the shared default pitch used for patch preview and keyboard note placement."
        }
      />

      <PatchRemovalDialogModal {...patchRemoval} />
      <PresetUpdateDialogModal
        open={presetUpdates.showPresetUpdatePrompt}
        summary={presetUpdates.presetUpdateSummary}
        onCancel={presetUpdates.dismissPresetUpdatePrompt}
        onUpdateAll={presetUpdates.updateAllPresetUpdates}
      />
    </>
  );
}
