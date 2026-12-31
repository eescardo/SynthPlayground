"use client";

import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toAudioProject } from "@/audio/audioProject";
import { AudioEngine } from "@/audio/engine";
import { ComposerControllerProps } from "@/components/app/ComposerController";
import {
  createComposerPrimaryActions,
  createComposerControllerProps,
  createComposerTimelineActions,
  createPatchWorkspaceControllerProps,
  createTrackCanvasActionGroups
} from "@/components/app/appRootViewModels";
import { useProjectMenu } from "@/components/composer/useProjectMenu";
import { downloadJsonFile } from "@/lib/browserDownloads";
import { getProjectTimelineEndBeat, getTrackPreviewStateAtBeat } from "@/lib/macroAutomation";
import {
  BeatRange,
  clearEditorSelection,
  ContentSelection,
  createEmptyEditorSelection,
  hasContentSelection,
  setEditorContentSelection,
  setEditorSelectionActionScopePreview,
  setEditorSelectionMarqueeActive,
  setEditorTimelineSelection
} from "@/lib/clipboard";
import { getSingleSelectedTrackNote } from "@/lib/composerKeyboardNavigation";
import { compilePatchPlan, validatePatch } from "@/lib/patch/validation";
import { renameProjectInProject } from "@/lib/projectManagement";
import { useAppPresetUpdates } from "@/hooks/app/useAppPresetUpdates";
import { saveActiveProjectAssets } from "@/lib/persistence";
import { exportProjectToJson } from "@/lib/projectSerde";
import { createSproutError, reportSproutErrorToConsole, toError } from "@/lib/sproutErrors";
import { buildMissingSampleAssetIssues, upsertSamplePlayerAssetData } from "@/lib/sampleAssetLibrary";
import { useNoteEditor } from "@/hooks/useNoteEditor";
import { useLoopSettings } from "@/hooks/useLoopSettings";
import { useExplodeSelectionDialog } from "@/hooks/useExplodeSelectionDialog";
import { useEditorClipboardEvents } from "@/hooks/useEditorClipboardEvents";
import { useEditActionKeyboardShortcuts } from "@/hooks/useEditActionKeyboardShortcuts";
import { useDismissiblePopover } from "@/hooks/useDismissiblePopover";
import { useComposerTransientUi } from "@/hooks/useComposerTransientUi";
import { useNoteClipboard } from "@/hooks/useNoteClipboard";
import { usePlatformShortcuts } from "@/hooks/usePlatformShortcuts";
import { usePlaybackController } from "@/hooks/usePlaybackController";
import { useProjectLifecycleActions } from "@/hooks/useProjectLifecycleActions";
import { useProjectRecents } from "@/hooks/useProjectRecents";
import { useProjectAudioActions } from "@/hooks/useProjectAudioActions";
import { useTrackMacroPanelState } from "@/hooks/useTrackMacroPanelState";
import { useRecordingController } from "@/hooks/useRecordingController";
import { useSelectionClipboardActions } from "@/hooks/useSelectionClipboardActions";
import { useComposerTimelineActionsPopover } from "@/hooks/useComposerTimelineActionsPopover";
import { useAppPitchPickerActions, useAppPitchPickerHotkeys } from "@/hooks/app/useAppPitchPicker";
import { useHardwareNavigation } from "@/hooks/useHardwareNavigation";
import { useHardwareNavigationPreview } from "@/hooks/useHardwareNavigationPreview";
import { useAppBootstrap, useProjectAutosave } from "@/hooks/app/useAppBootstrap";
import { useWasmReadiness } from "@/hooks/app/useWasmReadiness";
import { UsePatchWorkspaceControllerOptions } from "@/hooks/patch/usePatchWorkspaceController";
import { usePatchWorkspaceState } from "@/hooks/patch/usePatchWorkspaceState";
import { useTrackMacroAutomationActions } from "@/hooks/tracks/useTrackMacroAutomationActions";
import { useTrackHostAutomationActions } from "@/hooks/tracks/useTrackHostAutomationActions";
import { SamplePlayerAssetData } from "@/types/assets";
import { PatchValidationIssue } from "@/types/patch";
import { useAppProjectHistory } from "@/hooks/app/useAppProjectHistory";
import { useAppProjectChanges } from "@/hooks/app/useAppProjectChanges";
import { useAppTrackEditing } from "@/hooks/app/useAppTrackEditing";
import { useAppSelectionModel, useAppSelectionEffects } from "@/hooks/app/useAppSelectionModel";
import { AppRootOverlays } from "@/components/app/AppRootOverlays";
import { ComposerInteractionProvider, useComposerInteraction } from "@/components/app/ComposerInteraction";

interface AppRootContextValue {
  composerControllerProps: ComposerControllerProps;
  patchWorkspaceControllerProps: UsePatchWorkspaceControllerOptions;
}

const AppRootContext = createContext<AppRootContextValue | null>(null);

export const useAppRoot = () => {
  const context = useContext(AppRootContext);
  if (!context) {
    throw new Error("useAppRoot must be used within AppRoot.");
  }
  return context;
};

export function AppRoot({ children }: { children: ReactNode }) {
  return (
    <ComposerInteractionProvider>
      <AppRootState>{children}</AppRootState>
    </ComposerInteractionProvider>
  );
}

function AppRootState({ children }: { children: ReactNode }) {
  const { interaction } = useComposerInteraction();
  const [playing, setPlaying] = useState(false);
  const [playheadBeat, setPlayheadBeat] = useState(0);
  const [userCueBeat, setUserCueBeat] = useState(0);
  const [editorSelection, setEditorSelection] = useState(createEmptyEditorSelection);
  const clearEditorSelectionState = useCallback(() => {
    setEditorSelection(clearEditorSelection());
  }, []);
  const { recentProjects, setRecentProjects, refreshRecentProjects, refreshFailed, setRefreshFailed } =
    useProjectRecents();
  const {
    clearTransientComposerUi,
    patchRemovalDialog,
    pitchPicker,
    selectionActionPopoverMode,
    setPatchRemovalDialog,
    setPitchPicker,
    setSelectionActionPopoverMode,
    setTimelineActionsPopover,
    timelineActionsPopover
  } = useComposerTransientUi({
    onClearEditorSelection: clearEditorSelectionState
  });
  const {
    project,
    projectAssets,
    ready,
    runtimeError,
    selectedTrackId,
    setProjectAssets,
    setProjectHistory,
    setRuntimeError,
    setSelectedTrackId
  } = useAppBootstrap({ setRecentProjects, setRefreshFailed });
  const { browserCompatibilityIssue, setBrowserCompatibilityIssue, wasmReady } = useWasmReadiness({
    ready,
    setRuntimeError
  });

  useEffect(() => {
    if (!runtimeError) {
      return;
    }
    reportSproutErrorToConsole(runtimeError);
  }, [runtimeError]);

  const router = useRouter();
  const pathname = usePathname();
  const audioEngineRef = useRef<AudioEngine | null>(null);
  const recordingStopSessionRef = useRef<(finalBeat?: number) => void>(() => {});
  const recordingHandleBeatRef = useRef<(beat: number) => void>(() => {});
  const keepSelectionPopoverCollapsedRef = useRef(false);
  const audioProject = useMemo(() => toAudioProject(project), [project]);
  const renderProject = useMemo(
    () => ({ project: audioProject, runtimeAssets: projectAssets }),
    [audioProject, projectAssets]
  );
  const {
    noteClipboardPayload,
    setNoteClipboardPayload,
    writeClipboardPayload,
    clearNoteClipboard,
    syncNoteClipboardPayload
  } = useNoteClipboard();
  const { isDeleteShortcutKey } = usePlatformShortcuts();
  const selectedTrack = useMemo(
    () => project.tracks.find((track) => track.id === selectedTrackId) ?? project.tracks[0],
    [project.tracks, selectedTrackId]
  );
  const selectedTrackPatch = useMemo(
    () => project.patches.find((patch) => patch.id === selectedTrack?.instrumentPatchId) ?? project.patches[0],
    [project.patches, selectedTrack?.instrumentPatchId]
  );
  const {
    selectedContent,
    noteSelectionSourceTrackId,
    hasTimelineRangeSelection,
    canvasSelection,
    selectionBeatRange
  } = useAppSelectionModel(project, editorSelection);
  const trackNameById = useMemo(
    () => new Map(project.tracks.map((track) => [track.id, track.name] as const)),
    [project.tracks]
  );

  const patchValidationById = useMemo(() => {
    const next = new Map<string, PatchValidationIssue[]>();
    for (const patch of project.patches) {
      next.set(patch.id, [...validatePatch(patch).issues, ...buildMissingSampleAssetIssues(patch, projectAssets)]);
    }
    return next;
  }, [project.patches, projectAssets]);
  const invalidPatchIds = useMemo(
    () =>
      new Set(
        project.patches
          .filter((patch) => (patchValidationById.get(patch.id) ?? []).some((issue) => issue.level === "error"))
          .map((patch) => patch.id)
      ),
    [patchValidationById, project.patches]
  );

  const { resetProjectState, undoProject, redoProject } = useAppProjectHistory({
    setProjectHistory,
    setProjectAssets
  });
  const { commitProjectChange } = useAppProjectChanges({ project, setProjectHistory });

  const { presetUpdateSummary, showPresetUpdatePrompt, dismissPresetUpdatePrompt, updateAllPresetUpdates } =
    useAppPresetUpdates({ project, ready, commitProjectChange });

  const upsertWorkspaceSamplePlayerAssetData = useCallback(
    async (sampleData: SamplePlayerAssetData, existingAssetId?: string | null) => {
      const nextState = upsertSamplePlayerAssetData(projectAssets, sampleData, existingAssetId);
      setProjectAssets(nextState.assets);
      await saveActiveProjectAssets(nextState.assets);
      return nextState.assetId;
    },
    [projectAssets, setProjectAssets]
  );

  const patchWorkspace = usePatchWorkspaceState({
    project,
    projectAssets,
    selectedTrack,
    validationIssuesByPatchId: patchValidationById,
    commitProjectChange,
    audioEngineRef,
    playing,
    router,
    setRuntimeError,
    setPatchRemovalDialog
  });
  const selectedPatch = patchWorkspace.selectedPatch;
  const validationIssues = patchWorkspace.validationIssues;
  const selectedPatchHasErrors = patchWorkspace.selectedPatchHasErrors;

  const playbackEndBeat = useMemo(() => {
    return getProjectTimelineEndBeat(project);
  }, [project]);
  const clampTimelineBeat = useCallback(
    (beat: number) => Math.min(playbackEndBeat, Math.max(0, beat)),
    [playbackEndBeat]
  );

  const resolveTrackPreviewStateAtBeat = useCallback(
    (trackId: string, beat: number, override: { macroId: string; normalized: number }) => {
      const track = project.tracks.find((entry) => entry.id === trackId);
      if (!track) {
        return null;
      }
      const patch = project.patches.find((entry) => entry.id === track.instrumentPatchId);
      if (!patch) {
        return null;
      }
      return getTrackPreviewStateAtBeat(track, patch, beat, playbackEndBeat, override);
    },
    [playbackEndBeat, project.patches, project.tracks]
  );

  const {
    bindTrackMacroToAutomation,
    unbindTrackMacroFromAutomation,
    toggleTrackMacroAutomationLane,
    upsertTrackMacroAutomationKeyframe,
    splitTrackMacroAutomationKeyframe,
    updateTrackMacroAutomationKeyframeSide,
    deleteTrackMacroAutomationKeyframeSide,
    previewTrackMacroAutomation
  } = useTrackMacroAutomationActions({
    audioEngineRef,
    commitProjectChange,
    previewPitch: patchWorkspace.previewPitch,
    resolveTrackPreviewStateAtBeat,
    setRuntimeError
  });
  const {
    bindTrackVolumeToAutomation,
    unbindTrackVolumeFromAutomation,
    toggleTrackVolumeAutomationLane,
    bindTrackPanToAutomation,
    unbindTrackPanFromAutomation,
    toggleTrackPanAutomationLane,
    previewTrackPan,
    previewTrackVolume
  } = useTrackHostAutomationActions({
    audioEngineRef,
    commitProjectChange,
    previewPitch: patchWorkspace.previewPitch,
    setRuntimeError
  });

  useEffect(() => {
    if (!selectedPatch || selectedPatchHasErrors) return;
    try {
      compilePatchPlan(selectedPatch);
    } catch {
      // compile errors are reflected by validation issues
    }
  }, [selectedPatch, selectedPatchHasErrors, validationIssues]);

  useEffect(() => {
    if (!ready) return;
    if (!audioEngineRef.current) {
      audioEngineRef.current = new AudioEngine();
    }
    audioEngineRef.current.setRuntimeErrorListener(setRuntimeError);
    audioEngineRef.current.syncProjectSnapshot(renderProject, { syncToWorklet: !playing });
  }, [playing, ready, renderProject, setRuntimeError]);

  useEffect(() => {
    return () => {
      audioEngineRef.current?.dispose();
      audioEngineRef.current = null;
    };
  }, []);

  useAppSelectionEffects({
    project,
    editorSelection,
    setEditorSelection,
    pitchPicker,
    canvasSelection,
    noteSelectionSourceTrackId,
    selectionBeatRange,
    setSelectedTrackId,
    setSelectionActionPopoverMode,
    keepSelectionPopoverCollapsedRef,
    selectedContent
  });

  const { upsertNote, updateNote, deleteNote } = useNoteEditor({ commitProjectChange });

  const playback = usePlaybackController({
    project,
    renderProject,
    playbackEndBeat,
    userCueBeat,
    playheadBeat,
    wasmReady,
    audioEngineRef,
    setPlaying,
    setPlayheadBeat,
    setRuntimeError,
    onStopRecordingSession: (finalBeat: number | undefined) => recordingStopSessionRef.current(finalBeat),
    onHandleRecordingBeat: (beat: number) => recordingHandleBeatRef.current(beat)
  });

  const recording = useRecordingController({
    composerActive: !pathname.endsWith("/patch-workspace"),
    project,
    selectedTrack,
    playheadBeat,
    userCueBeat,
    pitchPickerOpen: Boolean(pitchPicker),
    previewPitchPickerOpen: patchWorkspace.previewPitchPickerOpen,
    wasmReady,
    audioEngineRef,
    commitProjectChange,
    upsertNote,
    updateNote,
    setPlaying,
    setPlayheadBeat,
    setRuntimeError,
    onBeginRecordingPlayback: async (trackId, cueBeat) => {
      await playback.beginPlaybackAtBeat(cueBeat, { recordingTrackId: trackId });
    }
  });

  recordingStopSessionRef.current = recording.stopRecordSession;
  recordingHandleBeatRef.current = recording.handlePlayheadBeat;

  // Browser history can bypass the disabled Workspace button and navigation guard.
  // Never leave a recording session alive without its composer controls.
  const { stopPlayback } = playback;
  useEffect(() => {
    if (pathname.endsWith("/patch-workspace") && recording.recordingActive) stopPlayback();
  }, [pathname, stopPlayback, recording.recordingActive]);

  const { exportingAudio, exportAudio, setTrackVolume, setTrackPan } = useProjectAudioActions({
    project,
    projectAssets,
    audioEngineRef,
    commitProjectChange,
    setRuntimeError
  });

  const { previewNoteForPitchPicker, openPitchPicker, closePitchPicker } = useAppPitchPickerActions({
    project,
    playing,
    setPitchPicker,
    audioEngineRef,
    setRuntimeError
  });

  const setPlayheadFromUser = useCallback(
    (beat: number) => {
      const clampedBeat = clampTimelineBeat(beat);
      setUserCueBeat(clampedBeat);
      setPlayheadBeat(clampedBeat);
      setEditorSelection(clearEditorSelection());
      setPitchPicker(null);
      if (playing) {
        void playback.seekPlaybackToBeat(clampedBeat).catch((error) => {
          const cause = toError(error);
          setRuntimeError(
            createSproutError({
              source: "audio_playback",
              code: "seek_failed",
              severity: "error",
              message: cause.message,
              error: cause,
              details: { phase: "seek" }
            })
          );
        });
      }
    },
    [clampTimelineBeat, playback, playing, setPitchPicker, setRuntimeError]
  );
  const setPlayheadPreservingSelection = useCallback(
    (beat: number) => {
      const clampedBeat = clampTimelineBeat(beat);
      setUserCueBeat(clampedBeat);
      setPlayheadBeat(clampedBeat);
      setPitchPicker(null);
    },
    [clampTimelineBeat, setPitchPicker]
  );
  useEffect(() => {
    setPlayheadBeat((current) => Math.min(current, playbackEndBeat));
    setUserCueBeat((current) => Math.min(current, playbackEndBeat));
  }, [playbackEndBeat]);

  const setContentSelectionWithPopoverBehavior = useCallback(
    (selection: ContentSelection, options?: { keepCollapsed?: boolean }) => {
      keepSelectionPopoverCollapsedRef.current = Boolean(options?.keepCollapsed);
      if (options?.keepCollapsed) {
        setSelectionActionPopoverMode("collapsed");
      }
      setEditorSelection((current) => setEditorContentSelection(current, selection));
    },
    [setSelectionActionPopoverMode]
  );
  const {
    applyNoteClipboardPaste,
    copyAllTracksInSelection,
    copySelectedNotes,
    cutAllTracksInSelection,
    cutSelectedNotes,
    deleteAllTracksInSelection,
    deleteSelectedNoteSelection,
    explodeSelection,
    insertTimeInSelection,
    deleteSelectedNotes
  } = useSelectionClipboardActions({
    clearNoteClipboard,
    closeTimelineActionsPopover: () => setTimelineActionsPopover(null),
    commitProjectChange,
    contentSelection: selectedContent,
    noteClipboardPayload,
    project,
    selectedTrackId: selectedTrack?.id,
    selectionBeatRange,
    setPlayheadFromUser,
    setContentSelection: (selection: ContentSelection) => {
      setContentSelectionWithPopoverBehavior(selection);
    },
    writeClipboardPayload
  });
  const {
    applyLoopSettings,
    addLoopBoundary,
    updateLoopRepeatCount,
    removeLoopBoundary,
    loopConflictDialog,
    clearLoopConflictDialog
  } = useLoopSettings({
    project,
    commitProjectChange,
    onCloseLoopPopover: () => setTimelineActionsPopover(null)
  });

  useDismissiblePopover({
    active: Boolean(timelineActionsPopover),
    popoverSelector: ".timeline-actions-popover",
    onDismiss: useCallback(() => setTimelineActionsPopover(null), [setTimelineActionsPopover])
  });

  const selectionActionPopoverAvailable = Boolean(
    selectionBeatRange && !editorSelection.marqueeActive && !pitchPicker && !timelineActionsPopover
  );
  const selectionActionPopoverVisible = selectionActionPopoverAvailable;
  const selectionActionPopoverCollapsed = selectionActionPopoverMode === "collapsed";

  const collapseSelectionActionPopover = useCallback(() => {
    setSelectionActionPopoverMode("collapsed");
    setEditorSelection((current) => setEditorSelectionActionScopePreview(current, "source"));
  }, [setSelectionActionPopoverMode]);

  const {
    explodeSelectionDialogState,
    setExplodeSelectionDialogState,
    closeExplodeSelectionDialog,
    openExplodeSelectionDialog
  } = useExplodeSelectionDialog({
    selectionBeatRange,
    selectionKind: editorSelection.kind === "content" ? "note" : editorSelection.kind,
    onCollapseSelectionActionPopover: () => setSelectionActionPopoverMode("collapsed")
  });

  useDismissiblePopover({
    active: selectionActionPopoverAvailable && !selectionActionPopoverCollapsed,
    popoverSelector: ".selection-actions-popover",
    onDismiss: collapseSelectionActionPopover
  });

  const {
    endMarkerAtTimelineBeat,
    expandableLoopRegion,
    expandSelectedLoopToNotes,
    requestTimelineActionsPopover,
    startMarkerAtTimelineBeat,
    toggleCompositionEndFollow,
    updateCompositionEndBeat
  } = useComposerTimelineActionsPopover({
    closeExplodeSelectionDialog,
    commitProjectChange,
    playbackEndBeat,
    project,
    setEditorSelection,
    setPitchPicker,
    setSelectionActionPopoverMode,
    setTimelineActionsPopover,
    syncNoteClipboardPayload,
    timelineActionsPopover
  });

  const clearCanvasSelection = useCallback(() => {
    setEditorSelection(clearEditorSelection());
    setSelectionActionPopoverMode("expanded");
    closeExplodeSelectionDialog();
  }, [closeExplodeSelectionDialog, setSelectionActionPopoverMode]);

  const confirmExplodeSelection = useCallback(() => {
    if (!explodeSelectionDialogState) {
      return;
    }

    const iterations = Number.parseInt(explodeSelectionDialogState.countText, 10);
    if (!Number.isInteger(iterations) || iterations <= 0) {
      return;
    }

    explodeSelection({
      iterations,
      mode: explodeSelectionDialogState.mode,
      scope: explodeSelectionDialogState.selectionKind === "timeline" ? "all-tracks" : explodeSelectionDialogState.scope
    });
    setExplodeSelectionDialogState(null);
  }, [explodeSelection, explodeSelectionDialogState, setExplodeSelectionDialogState]);

  const setContentSelectionFromCanvas = useCallback(
    (selection: ContentSelection) => {
      setTimelineActionsPopover(null);
      setContentSelectionWithPopoverBehavior(selection);
    },
    [setContentSelectionWithPopoverBehavior, setTimelineActionsPopover]
  );

  const setTimelineSelectionFromCanvas = useCallback(
    (range: BeatRange | null) => {
      setTimelineActionsPopover(null);
      setPitchPicker(null);
      setEditorSelection((current) => setEditorTimelineSelection(current, range));
    },
    [setPitchPicker, setTimelineActionsPopover]
  );

  useEditActionKeyboardShortcuts({
    applyNoteClipboardPaste,
    copyAllTracksInSelection,
    cutAllTracksInSelection,
    deletePrimarySelection: hasTimelineRangeSelection ? deleteAllTracksInSelection : deleteSelectedNoteSelection,
    deleteAllTracksInSelection,
    hasPrimarySelection: hasTimelineRangeSelection || hasContentSelection(selectedContent),
    isDeleteShortcutKey,
    onCloseTransientUi: () => {
      if (pitchPicker) {
        setPitchPicker(null);
        return;
      }
      if (patchWorkspace.previewPitchPickerOpen) {
        patchWorkspace.setPreviewPitchPickerOpen(false);
        return;
      }
      if (patchRemovalDialog) {
        setPatchRemovalDialog(null);
        return;
      }
      if (timelineActionsPopover) {
        setTimelineActionsPopover(null);
        return;
      }
      if (selectionActionPopoverAvailable && !selectionActionPopoverCollapsed) {
        collapseSelectionActionPopover();
        return;
      }
      if (selectionBeatRange) {
        clearCanvasSelection();
      }
    },
    playheadBeat,
    redoProject,
    undoProject
  });

  useEditorClipboardEvents({
    commitProjectChange,
    contentSelection: selectedContent,
    cutAllTracksInSelection,
    deleteSelectedNotes,
    hasTimelineRangeSelection,
    playheadBeat,
    project,
    selectionBeatRange,
    selectedTrackId: selectedTrack?.id,
    setNoteClipboardPayload,
    setContentSelection: (selection: ContentSelection) => {
      setContentSelectionWithPopoverBehavior(selection);
    }
  });

  useAppPitchPickerHotkeys({
    pitchPicker,
    updateNote,
    previewNoteForPitchPicker,
    closePitchPicker,
    patchWorkspace
  });

  const exportJson = () => {
    downloadJsonFile(
      exportProjectToJson(project, projectAssets),
      `${project.name.replace(/\s+/g, "_").toLowerCase()}.json`
    );
  };

  const {
    addTrack,
    renameTrack,
    removeSelectedTrack,
    duplicatePatchForSelectedTrack,
    requestRemoveSelectedTrackPatch,
    confirmRemovePatch,
    updateTrackPatch,
    toggleTrackMute,
    changeTrackMacro,
    previewPlacedNote,
    moveTrack
  } = useAppTrackEditing({
    project,
    selectedTrack,
    selectedTrackPatch,
    selectedTrackId,
    setSelectedNodeId: patchWorkspace.setSelectedNodeId,
    previewPatchById: patchWorkspace.previewPatchById,
    patchRemovalDialog,
    setPatchRemovalDialog,
    setSelectedTrackId,
    setRuntimeError,
    audioEngineRef,
    commitProjectChange
  });

  const renameProject = useCallback(
    (name: string) => {
      commitProjectChange((current) => renameProjectInProject(current, name), { actionKey: "project:rename" });
    },
    [commitProjectChange]
  );

  const { setTrackMacroPanelExpanded, toggleTrackMacroPanel } = useTrackMacroPanelState({
    tracks: project.tracks,
    commitProjectChange
  });

  const pitchPickerTrack = pitchPicker ? project.tracks.find((track) => track.id === pitchPicker.trackId) : undefined;
  const pitchPickerNote = pitchPickerTrack?.notes.find((note) => note.id === pitchPicker?.noteId);
  const { clearCurrentProject, ...projectLifecycle } = useProjectLifecycleActions({
    project,
    projectAssets,
    recentProjects,
    audioEngineRef,
    playback,
    commitProjectChange,
    resetProjectState,
    refreshRecentProjects,
    refreshFailed,
    setRefreshFailed,
    setRecentProjects,
    setSelectedTrackId,
    setRuntimeError,
    clearTransientComposerUi
  });
  useProjectAutosave(project, projectAssets, ready && !projectLifecycle.autosavePaused);
  const workspaceView = pathname.endsWith("/patch-workspace") ? "patch-workspace" : "composer";
  const selectedPitchPreviewNote = useMemo(
    () => (workspaceView === "composer" ? getSingleSelectedTrackNote(project.tracks, selectedContent) : null),
    [project.tracks, selectedContent, workspaceView]
  );
  const pitchPreviewMode = selectedPitchPreviewNote ? "selection" : "placement";
  const pitchPreviewPitch = selectedPitchPreviewNote?.note.pitchStr ?? patchWorkspace.previewPitch;
  const { previewDefaultPitchNow, releaseHeldPatchPreview, startHeldDefaultPitchPreview } =
    useHardwareNavigationPreview({
      view: workspaceView,
      selectedTrack,
      defaultPitch: patchWorkspace.previewPitch,
      isPlaying: playing,
      audioEngineRef,
      previewSelectedPatchNow: patchWorkspace.previewSelectedPatchNow,
      releaseHeldPatchPreview: patchWorkspace.releaseHeldPatchPreview,
      startHeldPatchPreview: patchWorkspace.startHeldPatchPreview,
      setRuntimeError
    });
  const setPitchPreviewPitch = useCallback(
    (pitch: string) => {
      if (interaction.getMode() !== "editing") return;
      if (selectedPitchPreviewNote) {
        updateNote(
          selectedPitchPreviewNote.track.id,
          selectedPitchPreviewNote.note.id,
          { pitchStr: pitch },
          {
            actionKey: `track:${selectedPitchPreviewNote.track.id}:pitch:${selectedPitchPreviewNote.note.id}`
          }
        );
        previewNoteForPitchPicker(selectedPitchPreviewNote.track.id, selectedPitchPreviewNote.note.id, pitch);
        return;
      }

      patchWorkspace.setPreviewPitch(pitch);
      previewDefaultPitchNow(pitch);
    },
    [
      interaction,
      patchWorkspace,
      previewDefaultPitchNow,
      previewNoteForPitchPicker,
      selectedPitchPreviewNote,
      updateNote
    ]
  );
  const openPitchPreviewPicker = useCallback(() => {
    if (interaction.getMode() !== "editing") return;
    if (selectedPitchPreviewNote) {
      openPitchPicker(selectedPitchPreviewNote.track.id, selectedPitchPreviewNote.note.id);
      return;
    }
    patchWorkspace.setPreviewPitchPickerOpen(true);
  }, [interaction, openPitchPicker, patchWorkspace, selectedPitchPreviewNote]);
  const hardwareNavigation = useHardwareNavigation({
    view: workspaceView,
    projectGridBeats: project.global.gridBeats,
    projectMeter: project.global.meter,
    projectTempo: project.global.tempo,
    tracks: project.tracks,
    selectedTrack,
    playheadBeat,
    playbackEndBeat,
    isPlaying: playing,
    recordPhase: recording.recordPhase,
    pitchPickerOpen: Boolean(pitchPicker),
    previewPitchPickerOpen: patchWorkspace.previewPitchPickerOpen,
    defaultPitch: patchWorkspace.previewPitch,
    pitchPreviewPitch,
    selectionKind: editorSelection.kind,
    contentSelection: selectedContent,
    selectionActionPopoverCollapsed,
    setPitchPreviewPitch,
    setSelectedTrackId,
    setPlayheadBeatFromUser: setPlayheadFromUser,
    setPlayheadBeatPreservingSelection: setPlayheadPreservingSelection,
    requestTimelineActionsPopover,
    setContentSelection: setContentSelectionWithPopoverBehavior,
    expandSelectionActionPopover: () => setSelectionActionPopoverMode("expanded"),
    toggleTrackMacroPanel: setTrackMacroPanelExpanded,
    deleteNote,
    commitProjectChange,
    audioEngineRef,
    releaseHeldDefaultPitchPreview: releaseHeldPatchPreview,
    startHeldDefaultPitchPreview,
    onComposerPlay: playback.startPlayback,
    onComposerStop: () => playback.stopPlayback(),
    setRuntimeError
  });

  const { projectMenuProps, cloneDialog } = useProjectMenu({
    ...projectLifecycle,
    projectName: project.name,
    cloneDisabled: recording.recordingActive,
    releaseHeldNotes: () => {
      hardwareNavigation.releaseHeldNotes();
      recording.releaseRecordedNotes();
    },
    recentProjects,
    exportJson
  });
  if (!ready || !selectedTrack || !selectedPatch) return <main className="loading">Loading...</main>;
  const trackCanvasActionGroups = createTrackCanvasActionGroups({
    selectedTrack: {
      instrumentPatchId: selectedTrack.instrumentPatchId,
      patch: selectedTrackPatch
    },
    patchWorkspace,
    selectionState: {
      hasTimelineRangeSelection,
      actionPopoverCollapsed: selectionActionPopoverCollapsed
    },
    trackActions: {
      onSelectTrack: setSelectedTrackId,
      onRenameTrack: renameTrack,
      onMoveTrack: moveTrack,
      onToggleTrackMute: toggleTrackMute,
      onSetTrackVolume: setTrackVolume,
      onSetTrackPan: setTrackPan,
      onPreviewTrackVolume: previewTrackVolume,
      onPreviewTrackPan: previewTrackPan,
      onBindTrackVolumeToAutomation: bindTrackVolumeToAutomation,
      onUnbindTrackVolumeFromAutomation: unbindTrackVolumeFromAutomation,
      onToggleTrackVolumeAutomationLane: toggleTrackVolumeAutomationLane,
      onBindTrackPanToAutomation: bindTrackPanToAutomation,
      onUnbindTrackPanFromAutomation: unbindTrackPanFromAutomation,
      onToggleTrackPanAutomationLane: toggleTrackPanAutomationLane,
      onUpdateTrackPatch: updateTrackPatch,
      onToggleTrackMacroPanel: toggleTrackMacroPanel
    },
    patchActions: {
      onDuplicateSelectedPatch: duplicatePatchForSelectedTrack,
      onRequestRemoveSelectedPatch: requestRemoveSelectedTrackPatch
    },
    automationActions: {
      onChangeTrackMacro: changeTrackMacro,
      onBindTrackMacroToAutomation: bindTrackMacroToAutomation,
      onUnbindTrackMacroFromAutomation: unbindTrackMacroFromAutomation,
      onToggleTrackMacroAutomationLane: toggleTrackMacroAutomationLane,
      onUpsertTrackMacroAutomationKeyframe: upsertTrackMacroAutomationKeyframe,
      onSplitTrackMacroAutomationKeyframe: splitTrackMacroAutomationKeyframe,
      onUpdateTrackMacroAutomationKeyframeSide: updateTrackMacroAutomationKeyframeSide,
      onDeleteTrackMacroAutomationKeyframeSide: deleteTrackMacroAutomationKeyframeSide,
      onPreviewTrackMacroAutomation: previewTrackMacroAutomation
    },
    noteActions: {
      onOpenPitchPicker: openPitchPicker,
      onPreviewPlacedNote: previewPlacedNote,
      onUpsertNote: upsertNote,
      onUpdateNote: updateNote,
      onDeleteNote: deleteNote
    },
    selectionActions: {
      onSetContentSelection: setContentSelectionFromCanvas,
      onSetTimelineSelectionBeatRange: setTimelineSelectionFromCanvas,
      onSetSelectionMarqueeActive: (active: boolean) => {
        setEditorSelection((current) => setEditorSelectionMarqueeActive(current, active));
      },
      onPreviewSelectionActionScopeChange: (scope: "source" | "all-tracks") => {
        setEditorSelection((current) => setEditorSelectionActionScopePreview(current, scope));
      },
      onExpandSelectionActionPopover: () => setSelectionActionPopoverMode("expanded"),
      onDismissSelectionActionPopover: clearCanvasSelection,
      onInsertTimeInSelection: insertTimeInSelection,
      onOpenExplodeSelectionDialog: openExplodeSelectionDialog,
      onDeleteAllTracksInSelection: deleteAllTracksInSelection,
      copyAllTracksInSelection,
      copySelectedNotes,
      cutAllTracksInSelection,
      cutSelectedNotes,
      deleteSelectedNoteSelection
    }
  });
  const runtimeErrorDisplayMessage =
    runtimeError?.severity === "error" || runtimeError?.code === "recents_refresh_failed" ? runtimeError.message : null;

  const composerControllerProps: ComposerControllerProps = createComposerControllerProps({
    clipboard: writeClipboardPayload,
    projectMenuProps,
    projectState: {
      project,
      selectedTrackId: selectedTrack.id,
      pitchPreviewMode,
      pitchPreviewPitch,
      selectedTrackPatch,
      selectedTrackInstrumentPatchId: selectedTrack.instrumentPatchId,
      invalidPatchIds,
      canvasSelection
    },
    runtimeState: {
      playheadBeat,
      playing,
      recording,
      playback,
      hardwareNavigation,
      patchWorkspace
    },
    runtimeErrorMessage: runtimeErrorDisplayMessage,
    timelineState: {
      timeline: {
        timelineActionsPopover,
        noteClipboardPayload,
        startMarkerAtTimelineBeat,
        endMarkerAtTimelineBeat,
        compositionEndAtTimelineBeat:
          timelineActionsPopover?.anchor === "composition-end" ||
          (timelineActionsPopover !== null && Math.abs(timelineActionsPopover.beat - playbackEndBeat) < 1e-9),
        compositionEndFollowsLastNote: !project.global.compositionEnd,
        compositionEndBeat: playbackEndBeat,
        expandableLoopRegion: Boolean(expandableLoopRegion)
      },
      canvasPreview: {
        selectionActionPopoverVisible,
        selectionMarqueeActive: editorSelection.marqueeActive
      }
    },
    exportingAudio,
    primaryActions: createComposerPrimaryActions({
      clearCurrentProject,
      renameProject,
      openPitchPreviewPicker,
      exportAudio,
      commitProjectChange,
      addTrack,
      removeSelectedTrack,
      setPlayheadFromUser
    }),
    timelineActions: createComposerTimelineActions({
      requestTimelineActionsPopover,
      setTimelineActionsPopover,
      applyNoteClipboardPaste,
      addLoopBoundary,
      expandSelectedLoopToNotes,
      endMarkerAtTimelineBeat,
      updateLoopRepeatCount,
      removeLoopBoundary,
      toggleCompositionEndFollow,
      updateCompositionEndBeat
    }),
    ...trackCanvasActionGroups
  });

  const patchWorkspaceControllerProps: UsePatchWorkspaceControllerOptions = createPatchWorkspaceControllerProps({
    project,
    projectAssets,
    playheadBeat,
    selectedPatch,
    projectMenuProps,
    validationIssues,
    selectedPatchHasErrors,
    patchWorkspace,
    runtimeErrorMessage: runtimeErrorDisplayMessage,
    onWriteClipboardPayload: writeClipboardPayload,
    onUpsertSamplePlayerAssetData: upsertWorkspaceSamplePlayerAssetData,
    commitProjectChange,
    setProjectAssets,
    setRuntimeError
  });

  const contextValue: AppRootContextValue = {
    composerControllerProps,
    patchWorkspaceControllerProps
  };
  return (
    <AppRootContext.Provider value={contextValue}>
      <main className="app">
        {children}
        {cloneDialog}
        <AppRootOverlays
          wasmReady={wasmReady}
          browserCompatibilityIssue={browserCompatibilityIssue}
          setBrowserCompatibilityIssue={setBrowserCompatibilityIssue}
          loopConflictDialog={loopConflictDialog}
          trackNameById={trackNameById}
          clearLoopConflictDialog={clearLoopConflictDialog}
          applyLoopSettings={applyLoopSettings}
          explodeSelectionDialogState={explodeSelectionDialogState}
          setExplodeSelectionDialogState={setExplodeSelectionDialogState}
          closeExplodeSelectionDialog={closeExplodeSelectionDialog}
          confirmExplodeSelection={confirmExplodeSelection}
          pitchPicker={pitchPicker}
          pitchPickerNote={pitchPickerNote}
          patchWorkspace={patchWorkspace}
          workspaceView={workspaceView}
          closePitchPicker={closePitchPicker}
          updateNote={updateNote}
          previewNoteForPitchPicker={previewNoteForPitchPicker}
          patchRemovalDialog={patchRemovalDialog}
          project={project}
          setPatchRemovalDialog={setPatchRemovalDialog}
          confirmRemovePatch={confirmRemovePatch}
          showPresetUpdatePrompt={showPresetUpdatePrompt}
          presetUpdateSummary={presetUpdateSummary}
          dismissPresetUpdatePrompt={dismissPresetUpdatePrompt}
          updateAllPresetUpdates={updateAllPresetUpdates}
        />
      </main>
    </AppRootContext.Provider>
  );
}
