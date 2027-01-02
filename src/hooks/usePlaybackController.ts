"use client";

import { RefObject, useCallback, useEffect, useRef, useState } from "react";
import { AudioEngine } from "@/audio/engine";
import { AudioEnginePlayOptions } from "@/audio/engineBackends";
import { getLoopPlaybackEndBeat } from "@/lib/looping";
import { createSproutError, SproutErrorSetter } from "@/lib/sproutErrors";
import { Project } from "@/types/music";
import { AudioRenderProject } from "@/types/audio";
import { useComposerInteraction } from "@/components/app/ComposerInteraction";

interface UsePlaybackControllerArgs {
  project: Project;
  renderProject: AudioRenderProject;
  playbackEndBeat: number;
  userCueBeat: number;
  playheadBeat: number;
  wasmReady: boolean;
  audioEngineRef: RefObject<AudioEngine | null>;
  setPlaying: (value: boolean) => void;
  setPlayheadBeat: (value: number) => void;
  setRuntimeError: SproutErrorSetter;
  onStopRecordingSession: (finalBeat?: number) => void;
  onHandleRecordingBeat: (beat: number) => void;
}

export type PlaybackStopMode = "reset" | "continue";

export const shouldResetPlayheadOnStop = (playbackStopMode: PlaybackStopMode, options?: { resetToCue?: boolean }) =>
  options?.resetToCue ?? playbackStopMode === "reset";

export function usePlaybackController(args: UsePlaybackControllerArgs) {
  const { interaction } = useComposerInteraction();
  const {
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
    onStopRecordingSession,
    onHandleRecordingBeat
  } = args;

  const rafRef = useRef<number | null>(null);
  const [playbackStopMode, setPlaybackStopMode] = useState<PlaybackStopMode>("reset");
  const playbackStopModeRef = useRef<PlaybackStopMode>("reset");
  const playbackEndBeatRef = useRef(playbackEndBeat);
  const projectRef = useRef(project);
  const userCueBeatRef = useRef(userCueBeat);
  const stopRecordingSessionRef = useRef(onStopRecordingSession);
  const handleRecordingBeatRef = useRef(onHandleRecordingBeat);
  const playbackStartAttemptRef = useRef(0);

  playbackStopModeRef.current = playbackStopMode;
  playbackEndBeatRef.current = playbackEndBeat;
  projectRef.current = project;
  userCueBeatRef.current = userCueBeat;
  stopRecordingSessionRef.current = onStopRecordingSession;
  handleRecordingBeatRef.current = onHandleRecordingBeat;

  const stopPlayback = useCallback(
    (options?: { resetToCue?: boolean }) => {
      playbackStartAttemptRef.current += 1;
      stopRecordingSessionRef.current();
      audioEngineRef.current?.stop();
      setPlaying(false);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      interaction.finishTransport("playback");
      const resetToCue = shouldResetPlayheadOnStop(playbackStopModeRef.current, options);
      if (resetToCue) {
        setPlayheadBeat(userCueBeatRef.current);
      }
    },
    [audioEngineRef, interaction, setPlaying, setPlayheadBeat]
  );

  const tickPlayhead = useCallback(() => {
    if (!audioEngineRef.current) return;
    const beat = audioEngineRef.current.getPlayheadBeat();
    const clampedBeat = Math.min(beat, playbackEndBeatRef.current);
    setPlayheadBeat(clampedBeat);
    handleRecordingBeatRef.current(clampedBeat);

    const cueBeat = userCueBeatRef.current;
    const playbackStopBeat = getLoopPlaybackEndBeat(projectRef.current, cueBeat, playbackEndBeatRef.current) - cueBeat;
    if (
      clampedBeat >= playbackEndBeatRef.current - 0.0001 ||
      (playbackStopBeat > 0 && audioEngineRef.current.getElapsedPlaybackBeat() >= playbackStopBeat - 0.0001)
    ) {
      stopPlayback({ resetToCue: true });
      return;
    }

    rafRef.current = window.requestAnimationFrame(tickPlayhead);
  }, [audioEngineRef, setPlayheadBeat, stopPlayback]);

  const beginPlaybackAtBeat = useCallback(
    async (cueBeat: number, options?: AudioEnginePlayOptions) => {
      const attempt = ++playbackStartAttemptRef.current;
      const clampedCueBeat = Math.min(Math.max(0, cueBeat), playbackEndBeatRef.current);
      userCueBeatRef.current = clampedCueBeat;
      setPlayheadBeat(clampedCueBeat);
      if (clampedCueBeat >= playbackEndBeatRef.current - 0.0001) {
        stopPlayback({ resetToCue: false });
        return;
      }
      if (!audioEngineRef.current) {
        audioEngineRef.current = new AudioEngine();
      }
      audioEngineRef.current.setRuntimeErrorListener(setRuntimeError);
      audioEngineRef.current.syncProjectSnapshot(renderProject, { syncToWorklet: true });
      await audioEngineRef.current.play(clampedCueBeat, { recordingTrackId: options?.recordingTrackId ?? null });
      if (attempt !== playbackStartAttemptRef.current) return;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = requestAnimationFrame(tickPlayhead);
    },
    [audioEngineRef, renderProject, setPlayheadBeat, setRuntimeError, stopPlayback, tickPlayhead]
  );

  const seekPlaybackToBeat = useCallback(
    async (cueBeat: number) => {
      userCueBeatRef.current = cueBeat;
      await beginPlaybackAtBeat(cueBeat);
    },
    [beginPlaybackAtBeat]
  );

  const startPlayback = useCallback(async () => {
    if (interaction.getMode() !== "editing") return;
    if (!wasmReady) {
      setRuntimeError(
        createSproutError({
          source: "audio_playback",
          code: "renderer_not_ready",
          severity: "error",
          message: "The default WASM renderer is not ready.",
          error: new Error("The default WASM renderer is not ready."),
          details: { phase: "start" }
        })
      );
      return;
    }
    const clampedPlayheadBeat = Math.min(Math.max(0, playheadBeat), playbackEndBeat);
    if (clampedPlayheadBeat >= playbackEndBeat - 0.0001) {
      setPlayheadBeat(clampedPlayheadBeat);
      setPlaying(false);
      return;
    }
    if (!interaction.startTransport("playback")) return;
    setPlaying(true);
    const playbackStartPromise = beginPlaybackAtBeat(clampedPlayheadBeat);
    const playbackStartAttempt = playbackStartAttemptRef.current;
    try {
      await playbackStartPromise;
    } catch (error) {
      if (playbackStartAttemptRef.current === playbackStartAttempt && interaction.getMode() === "playback") {
        stopPlayback();
      }
      throw error;
    }
  }, [
    beginPlaybackAtBeat,
    interaction,
    playheadBeat,
    playbackEndBeat,
    setPlaying,
    setPlayheadBeat,
    setRuntimeError,
    stopPlayback,
    wasmReady
  ]);

  useEffect(() => {
    return () => {
      playbackStartAttemptRef.current += 1;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      audioEngineRef.current?.stop();
    };
  }, [audioEngineRef]);

  const togglePlaybackStopMode = useCallback(() => {
    setPlaybackStopMode((current) => (current === "reset" ? "continue" : "reset"));
  }, []);

  return {
    stopPlayback,
    beginPlaybackAtBeat,
    seekPlaybackToBeat,
    startPlayback,
    playbackStopMode,
    togglePlaybackStopMode
  };
}
