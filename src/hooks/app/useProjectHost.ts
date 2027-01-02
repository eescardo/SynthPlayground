"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useComposerInteraction } from "@/components/app/ComposerInteraction";
import { createRecordingStartGate } from "@/lib/recordingStartGate";
import { DEFAULT_NOTE_PITCH } from "@/lib/noteDefaults";
import { getProjectTimelineEndBeat } from "@/lib/macroAutomation";
import { reportSproutErrorToConsole } from "@/lib/sproutErrors";
import { toAudioProject } from "@/audio/audioProject";
import { AudioEngine } from "@/audio/engine";
import { useProjectMenu } from "@/components/composer/useProjectMenu";
import { downloadJsonFile } from "@/lib/browserDownloads";
import { exportProjectToJson } from "@/lib/projectSerde";
import { useNoteClipboard } from "@/hooks/useNoteClipboard";
import { usePlaybackController } from "@/hooks/usePlaybackController";
import { useProjectLifecycleActions } from "@/hooks/useProjectLifecycleActions";
import { useProjectRecents } from "@/hooks/useProjectRecents";
import { useAppBootstrap, useProjectAutosave } from "@/hooks/app/useAppBootstrap";
import { useWasmReadiness } from "@/hooks/app/useWasmReadiness";
import { useAppProjectChanges } from "@/hooks/app/useAppProjectChanges";
import { useProjectAudioActions } from "@/hooks/useProjectAudioActions";

interface EditorHandle {
  stopRecordSession: (finalBeat?: number) => void;
  handlePlayheadBeat: (beat: number) => void;
  releaseHeldNotes: () => void;
  clearTransientComposerUi: () => void;
}

// Lives in the shared workspace layout. Switching projects must never dispose
// the audio engine, interrupt the command that initiated the switch or close Clone early.
export function useProjectHost() {
  const { mode, interaction } = useComposerInteraction();
  const clipboard = useNoteClipboard();
  const previewPitchState = useState(DEFAULT_NOTE_PITCH);
  const { recentProjects, setRecentProjects, refreshRecentProjects, refreshFailed, setRefreshFailed } =
    useProjectRecents();
  const session = useAppBootstrap({ setRecentProjects, setRefreshFailed });
  const {
    project,
    projectAssets,
    ready,
    runtimeError,
    resetProjectState,
    setProjectHistory,
    setRuntimeError,
    setSelectedTrackId
  } = session;
  const wasm = useWasmReadiness({
    ready,
    setRuntimeError
  });

  const { wasmReady } = wasm;
  useEffect(() => {
    if (!runtimeError) {
      return;
    }
    reportSproutErrorToConsole(runtimeError);
  }, [runtimeError]);

  const audioEngineRef = useRef<AudioEngine | null>(null);
  const flushPatchZoomRef = useRef<(() => void) | null>(null);
  const editorRef = useRef<EditorHandle | null>(null);
  const { commitProjectChange } = useAppProjectChanges({ project, setProjectHistory });

  // A late recording start can still stop the shared engine after its editor unmounts.
  const recordingStartGateRef = useRef(createRecordingStartGate());
  const [playing, setPlaying] = useState(false);
  const [playheadBeat, setPlayheadBeat] = useState(0);
  const [userCueBeat, setUserCueBeat] = useState(0);
  const audioProject = useMemo(() => toAudioProject(project), [project]);
  const renderProject = useMemo(
    () => ({ project: audioProject, runtimeAssets: projectAssets }),
    [audioProject, projectAssets]
  );
  const playbackEndBeat = useMemo(() => {
    return getProjectTimelineEndBeat(project);
  }, [project]);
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
    onStopRecordingSession: (finalBeat: number | undefined) => editorRef.current?.stopRecordSession(finalBeat),
    onHandleRecordingBeat: (beat: number) => editorRef.current?.handlePlayheadBeat(beat)
  });

  useEffect(() => {
    setPlayheadBeat((current) => Math.min(current, playbackEndBeat));
    setUserCueBeat((current) => Math.min(current, playbackEndBeat));
  }, [playbackEndBeat]);

  const audioActions = useProjectAudioActions({
    project,
    projectAssets,
    audioEngineRef,
    commitProjectChange,
    setRuntimeError
  });

  const exportJson = () => {
    downloadJsonFile(
      exportProjectToJson(project, projectAssets),
      `${project.name.replace(/\s+/g, "_").toLowerCase()}.json`
    );
  };

  const { clearCurrentProject, ...projectLifecycle } = useProjectLifecycleActions({
    project,
    projectAssets,
    recentProjects,
    audioEngineRef,
    playback,
    finishEditing: () => {
      // Inline renames commit on blur. Include them and held placements in the outgoing snapshot.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      editorRef.current?.releaseHeldNotes();
      flushPatchZoomRef.current?.();
    },
    setWriteLocked: session.setWriteLocked,
    commitProjectChange,
    resetProjectState,
    refreshRecentProjects,
    refreshFailed,
    setRefreshFailed,
    setRecentProjects,
    setSelectedTrackId,
    setRuntimeError,
    clearTransientComposerUi: () => editorRef.current?.clearTransientComposerUi()
  });
  useProjectAutosave(project, projectAssets, ready && !projectLifecycle.autosavePaused);
  const { projectMenuProps, cloneDialog } = useProjectMenu({
    ...projectLifecycle,
    projectName: project.name,
    cloneDisabled: mode === "recording",
    releaseHeldNotes: () => editorRef.current?.releaseHeldNotes(),
    recentProjects,
    exportJson
  });

  useEffect(() => () => interaction.cancelReorder(), [interaction, session.revision]);

  return {
    session,
    editorRef,
    flushPatchZoomRef,
    audioEngineRef,
    audioActions,
    wasm,
    clipboard,
    previewPitchState,
    transport: {
      recordingStartGateRef,
      playing,
      setPlaying,
      playheadBeat,
      setPlayheadBeat,
      userCueBeat,
      setUserCueBeat,
      playback,
      playbackEndBeat
    },
    projectMenuProps,
    projectImportSignal: projectLifecycle.projectImportSignal,
    cloneDialog,
    clearCurrentProject,
    commitProjectChange
  };
}
