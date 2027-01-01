import { useMemo } from "react";
import {
  ProjectWorkspaceProviderProps,
  ProjectWorkspaceTransportContextValue
} from "@/components/ProjectWorkspaceContext";
import {
  PatchWorkspaceInstrumentContextValue,
  PatchWorkspaceSampleAssetsContextValue
} from "@/components/patch/PatchWorkspaceContext";
import { PatchWorkspaceView } from "@/components/app/PatchWorkspaceView";
import { NoteClipboardPayload } from "@/lib/clipboard";
import type { ProjectMenuModel } from "@/components/composer/ProjectsMenu";
import { isPatchRemovable } from "@/lib/patch/source";
import { MAX_PATCH_WORKSPACE_TABS } from "@/hooks/patch/patchWorkspaceStateUtils";
import { buildPatchDiff } from "@/lib/patch/diff";
import type { usePatchFiles } from "@/hooks/patch/usePatchFiles";
import type { usePatchWorkspaceState } from "@/hooks/patch/usePatchWorkspaceState";
import { Project } from "@/types/music";

export interface UsePatchWorkspaceControllerOptions {
  project: Project;
  playheadBeat: number;
  projectMenu: ProjectMenuModel;
  patchWorkspace: ReturnType<typeof usePatchWorkspaceState>;
  patchFiles: ReturnType<typeof usePatchFiles>;
  runtimeErrorMessage?: string | null;
  onWriteClipboardPayload?: (payload: NoteClipboardPayload) => Promise<void>;
}

export function usePatchWorkspaceController(options: UsePatchWorkspaceControllerOptions): {
  clipboard: ProjectWorkspaceProviderProps["clipboard"];
  transport: ProjectWorkspaceTransportContextValue;
  sampleAssets: PatchWorkspaceSampleAssetsContextValue;
  instrument: PatchWorkspaceInstrumentContextValue;
  viewProps: React.ComponentProps<typeof PatchWorkspaceView>;
} {
  const {
    projectMenu,
    onWriteClipboardPayload,
    patchWorkspace,
    patchFiles,
    playheadBeat,
    project,
    runtimeErrorMessage
  } = options;
  const { selectedPatch, selectedPatchHasErrors, validationIssues } = patchWorkspace;
  const { exportPatchJson, importPatchFile, sampleAssets } = patchFiles;
  const canRemovePatch = isPatchRemovable(selectedPatch);

  const transport = useMemo<ProjectWorkspaceTransportContextValue>(
    () => ({
      tempo: project.global.tempo,
      meter: project.global.meter,
      gridBeats: project.global.gridBeats,
      playheadBeat
    }),
    [project.global.gridBeats, playheadBeat, project.global.meter, project.global.tempo]
  );

  const instrument = useMemo<PatchWorkspaceInstrumentContextValue>(
    () => ({
      patches: project.patches,
      canRemovePatch,
      renamePatch: patchWorkspace.renameSelectedPatch,
      selectPatch: patchWorkspace.selectPatchInWorkspace,
      duplicatePatch: patchWorkspace.duplicateSelectedPatchInWorkspace,
      duplicatePatchToNewTab: patchWorkspace.duplicateSelectedPatchToNewTab,
      exportPatchJson,
      importPatchFile,
      updatePreset: patchWorkspace.updatePresetToLatest,
      requestRemovePatch: patchWorkspace.requestRemoveSelectedPatch
    }),
    [
      canRemovePatch,
      exportPatchJson,
      importPatchFile,
      patchWorkspace.duplicateSelectedPatchInWorkspace,
      patchWorkspace.duplicateSelectedPatchToNewTab,
      patchWorkspace.renameSelectedPatch,
      patchWorkspace.requestRemoveSelectedPatch,
      patchWorkspace.selectPatchInWorkspace,
      patchWorkspace.updatePresetToLatest,
      project.patches
    ]
  );

  const viewProps: React.ComponentProps<typeof PatchWorkspaceView> = {
    patch: selectedPatch,
    baselineDiff: {
      baselinePatch: patchWorkspace.baselinePatch,
      patchDiff: patchWorkspace.patchDiff,
      availablePatches: project.patches,
      onSelectBaselinePatch: patchWorkspace.setBaselinePatchFromPatchId,
      onClearBaselinePatch: patchWorkspace.clearCurrentPatchBaseline
    },
    projectMenu,
    probeState: {
      probes: patchWorkspace.probes,
      selectedProbeId: patchWorkspace.selectedProbeId,
      previewCaptureByProbeId: patchWorkspace.previewCaptureByProbeId,
      previewProgress: patchWorkspace.previewProgress
    },
    tabs: patchWorkspace.tabs.map((tab) => ({
      id: tab.id,
      name: tab.name,
      patchId: tab.patchId,
      hasBaseline: Boolean(tab.baselinePatch),
      hasPatchDiff: buildPatchDiff(
        project.patches.find((patch) => patch.id === tab.patchId),
        tab.baselinePatch
      ).hasChanges
    })),
    activeTabId: patchWorkspace.activeTabId,
    macroValues: patchWorkspace.workspaceMacroValues,
    previewPitch: patchWorkspace.previewPitch,
    migrationNotice: patchWorkspace.migrationNotice,
    runtimeErrorMessage,
    patchEditError: patchWorkspace.patchEditError,
    selectedNodeId: patchWorkspace.selectedNodeId,
    selectedMacroId: patchWorkspace.selectedMacroId,
    expandedNodeId: patchWorkspace.expandedNodeId,
    validationIssues,
    invalid: selectedPatchHasErrors,
    onBackToComposer: patchWorkspace.closePatchWorkspace,
    onActivateTab: patchWorkspace.activateWorkspaceTab,
    canCreateTab: patchWorkspace.tabs.length < MAX_PATCH_WORKSPACE_TABS,
    onCreateTab: patchWorkspace.createWorkspaceTabFromCurrent,
    onCloseTab: patchWorkspace.closeWorkspaceTab,
    onRenameTab: patchWorkspace.renameWorkspaceTab,
    onOpenPreviewPitchPicker: () => patchWorkspace.setPreviewPitchPickerOpen(true),
    onPreviewNow: () => patchWorkspace.previewSelectedPatchNow(),
    onInstrumentEditorReady: patchWorkspace.handleInstrumentEditorReady,
    onSelectNode: patchWorkspace.setSelectedNodeId,
    onSelectMacro: patchWorkspace.setSelectedMacroId,
    onSetExpandedNode: patchWorkspace.setExpandedNodeId,
    onClearSelectedMacro: patchWorkspace.clearSelectedMacro,
    onClearPatch: patchWorkspace.clearSelectedPatchCircuit,
    onApplyOp: patchWorkspace.applyPatchOp,
    probeActions: {
      addProbe: patchWorkspace.addProbeToWorkspace,
      moveProbe: patchWorkspace.moveProbe,
      selectProbe: patchWorkspace.setSelectedProbeId,
      updateTarget: patchWorkspace.updateProbeTarget,
      updateSpectrumWindow: patchWorkspace.updateProbeSpectrumWindow,
      updateFrequencyView: (probeId, maxHz) => patchWorkspace.updateProbeFrequencyView(probeId, { maxHz }),
      toggleExpanded: patchWorkspace.toggleProbeExpanded,
      deleteSelected: patchWorkspace.removeSelectedProbe
    },
    onExposeMacro: patchWorkspace.exposePatchMacro,
    onAddMacro: patchWorkspace.addPatchMacro,
    onRemoveMacro: patchWorkspace.removePatchMacro,
    onRenameMacro: patchWorkspace.renamePatchMacro,
    onSetMacroKeyframeCount: patchWorkspace.setPatchMacroKeyframeCount,
    onChangeMacroValue: patchWorkspace.changePatchMacroValue
  };

  return {
    clipboard: onWriteClipboardPayload,
    transport,
    sampleAssets,
    instrument,
    viewProps
  };
}
