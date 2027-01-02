"use client";

import type { RefObject } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toAudioProject } from "@/audio/audioProject";
import { AudioEngine } from "@/audio/engine";
import { resolvePatchWorkspaceMacroValues } from "@/hooks/patch/usePatchWorkspaceMacroValues";
import { createId } from "@/lib/ids";
import { DEFAULT_NOTE_PITCH } from "@/lib/noteDefaults";
import { pitchToVoct } from "@/lib/pitch";
import { createSproutError, SproutErrorSetter, toError } from "@/lib/sproutErrors";
import { HOST_PORT_IDS } from "@/lib/patch/constants";
import { mergeSpectrumGrid } from "@/lib/patch/spectrumCaptureMerge";
import { buildOutputSignalHealthCaptureRequests } from "@/lib/patch/signalHealth";
import { Patch } from "@/types/patch";
import { Project, Track } from "@/types/music";
import { AudioProject } from "@/types/audio";
import { PatchWorkspaceProbeState, PreviewProbeCapture, PreviewProbeRequest } from "@/types/probes";
import { ProjectAssetLibrary } from "@/types/assets";

const PREVIEW_DURATION_BEATS = 1;
const HELD_PREVIEW_DURATION_BEATS = 120;
const MAX_PROBE_CAPTURE_SECONDS = 4;
const PREVIEW_PROGRESS_TICK_MS = 33;

export const hasHostGateConnection = (patch: Patch): boolean =>
  patch.connections.some((connection) => connection.from.nodeId === HOST_PORT_IDS.gate);

export const resolvePatchPreviewCaptureDurationBeats = (holdUntilReleased: boolean | undefined, tempo: number) => {
  if (!holdUntilReleased) {
    return PREVIEW_DURATION_BEATS;
  }
  const maxCaptureBeats = (MAX_PROBE_CAPTURE_SECONDS * Math.max(tempo, 1)) / 60;
  return Math.min(HELD_PREVIEW_DURATION_BEATS, maxCaptureBeats);
};

export const buildPatchedPreviewProject = (
  project: AudioProject,
  sourceTrack: Track,
  patch: Patch,
  macroValues?: Record<string, number>
): AudioProject => {
  const patchMacroIds = new Set(patch.ui.macros.map((macro) => macro.id));
  const nonPatchMacroValues = Object.fromEntries(
    Object.entries(sourceTrack.macroValues).filter(([macroId]) => !patchMacroIds.has(macroId))
  );
  const previewMacroValues = macroValues
    ? {
        ...nonPatchMacroValues,
        ...resolvePatchWorkspaceMacroValues(patch, macroValues)
      }
    : sourceTrack.macroValues;

  return {
    ...project,
    patches: project.patches.map((entry) => (entry.id === patch.id ? patch : entry)),
    tracks: project.tracks.map((track) =>
      track.id === sourceTrack.id
        ? {
            ...track,
            instrumentPatchId: patch.id,
            macroValues: previewMacroValues
          }
        : track
    )
  };
};

interface UsePatchWorkspacePreviewOptions {
  previewPitch?: string;
  project: Project;
  projectAssets: ProjectAssetLibrary;
  selectedPatch?: Patch;
  selectedTrack?: Track;
  probes?: PatchWorkspaceProbeState[];
  audioEngineRef: RefObject<AudioEngine | null>;
  playing: boolean;
  setRuntimeError: SproutErrorSetter;
}

export function usePatchWorkspacePreview(options: UsePatchWorkspacePreviewOptions) {
  const {
    project,
    projectAssets,
    selectedPatch,
    selectedTrack,
    probes = [],
    audioEngineRef,
    playing,
    setRuntimeError
  } = options;
  const audioProject = toAudioProject(project);
  const previewPitch = options.previewPitch ?? DEFAULT_NOTE_PITCH;
  const [previewPitchPickerOpen, setPreviewPitchPickerOpen] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<{
    patchId: string;
    nonce: number;
    patchOverride?: Patch;
    macroValues?: Record<string, number>;
  } | null>(null);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [previewCaptureByProbeId, setPreviewCaptureByProbeId] = useState<Record<string, PreviewProbeCapture>>({});
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const latestPreviewIdRef = useRef<string | null>(null);
  const heldReleaseRef = useRef<(() => void) | null>(null);
  const captureRequests = useMemo<PreviewProbeRequest[]>(
    () =>
      probes.flatMap((probe) =>
        probe.target
          ? [
              {
                probeId: probe.id,
                kind: probe.kind,
                target: probe.target,
                spectrumWindowSize: probe.spectrumWindowSize
              }
            ]
          : []
      ),
    [probes]
  );

  const schedulePatchPreview = useCallback(
    (patchId: string, patchOverride?: Patch, macroValues?: Record<string, number>) => {
      setPendingPreview({ patchId, nonce: Date.now(), patchOverride, macroValues });
    },
    []
  );

  useEffect(() => {
    const engine = audioEngineRef.current;
    if (!engine) {
      return;
    }
    engine.setPreviewCaptureListener((previewId, captures) => {
      // The engine outlives the editor. A new listener can still receive a
      // frame from the previous project before its own first audition.
      if (!previewId || previewId !== latestPreviewIdRef.current) {
        return;
      }
      setPreviewCaptureByProbeId((current) =>
        Object.fromEntries(
          captures.map((capture) => [capture.probeId, mergePreviewProbeCapture(current[capture.probeId], capture)])
        )
      );
    });
    return () => engine.setPreviewCaptureListener(null);
  }, [activePreviewId, audioEngineRef]);

  useEffect(() => {
    if (!activePreviewId) {
      setPreviewProgress(0);
      return;
    }
    const startedAt = performance.now();
    const durationMs = (PREVIEW_DURATION_BEATS * 60 * 1000) / Math.max(project.global.tempo, 1);
    const tick = () => {
      const nextProgress = Math.min(1, (performance.now() - startedAt) / durationMs);
      setPreviewProgress(nextProgress);
      if (nextProgress >= 1) {
        setActivePreviewId(null);
      }
    };
    tick();
    const timer = window.setInterval(tick, PREVIEW_PROGRESS_TICK_MS);
    return () => window.clearInterval(timer);
  }, [activePreviewId, project.global.tempo]);

  const previewPatchById = useCallback(
    (
      patchId: string,
      pitch = previewPitch,
      macroValues?: Record<string, number>,
      patchOverride?: Patch,
      options?: { holdUntilReleased?: boolean }
    ) => {
      if (playing) {
        return null;
      }
      const engine = audioEngineRef.current;
      const patch = patchOverride ?? audioProject.patches.find((entry) => entry.id === patchId);
      if (!engine || !patch) {
        return null;
      }

      const assignedTrack = audioProject.tracks.find((track) => track.instrumentPatchId === patchId);
      const previewTrack = assignedTrack ?? selectedTrack ?? audioProject.tracks[0];
      if (!previewTrack) {
        return null;
      }

      const resolvedMacroValues = macroValues;
      const needsTemporaryBinding = previewTrack.instrumentPatchId !== patchId;
      const needsTemporaryProject =
        needsTemporaryBinding || Boolean(resolvedMacroValues && Object.keys(resolvedMacroValues).length > 0);
      const previewProject = needsTemporaryProject
        ? buildPatchedPreviewProject(audioProject, previewTrack, patch, resolvedMacroValues)
        : undefined;
      const previewRenderProject = previewProject
        ? { project: previewProject, runtimeAssets: projectAssets }
        : { project: audioProject, runtimeAssets: projectAssets };
      const previewId = createId("preview");
      const previewCaptureRequests = [...buildOutputSignalHealthCaptureRequests(patch), ...captureRequests];
      latestPreviewIdRef.current = previewId;
      setActivePreviewId(previewId);
      setPreviewProgress(0);
      setPreviewCaptureByProbeId({});

      const started = engine
        .previewNote(
          previewTrack.id,
          pitchToVoct(pitch),
          options?.holdUntilReleased ? HELD_PREVIEW_DURATION_BEATS : PREVIEW_DURATION_BEATS,
          0.9,
          {
            renderProjectOverride: previewRenderProject,
            captureProbes: previewCaptureRequests,
            captureDurationBeats: resolvePatchPreviewCaptureDurationBeats(
              options?.holdUntilReleased,
              previewProject?.global.tempo ?? audioProject.global.tempo
            ),
            previewId,
            holdUntilReleased: options?.holdUntilReleased
          }
        )
        .then(() => true)
        .catch((error) => {
          const previewError = toError(error);
          setRuntimeError(
            createSproutError({
              source: "patch_workspace",
              code: "preview_failed",
              severity: "error",
              message: `Patch preview failed: ${previewError.message}`,
              error: previewError,
              details: { phase: "preview_patch", trackId: previewTrack.id, previewId }
            })
          );
          return false;
        });
      if (!options?.holdUntilReleased) return null;
      const forceStop = !hasHostGateConnection(patch);
      // A cold engine may still be starting at keyup. Release on the same engine after PREVIEW is posted.
      return () => {
        void started.then((success) => {
          if (success) engine.releasePreviewNote(previewTrack.id, previewId, { forceStop });
        });
      };
    },
    [
      audioEngineRef,
      audioProject,
      captureRequests,
      playing,
      previewPitch,
      projectAssets,
      selectedTrack,
      setRuntimeError
    ]
  );

  useEffect(() => {
    if (!pendingPreview || playing) {
      return;
    }
    previewPatchById(pendingPreview.patchId, previewPitch, pendingPreview.macroValues, pendingPreview.patchOverride);
    setPendingPreview(null);
  }, [pendingPreview, playing, previewPatchById, previewPitch]);

  const previewSelectedPatchNow = useCallback(
    (pitch = previewPitch, macroValues?: Record<string, number>) => {
      if (!selectedPatch) {
        return;
      }
      previewPatchById(selectedPatch.id, pitch, macroValues, selectedPatch);
    },
    [previewPatchById, previewPitch, selectedPatch]
  );

  const releaseHeldPatchPreview = useCallback(() => {
    const release = heldReleaseRef.current;
    heldReleaseRef.current = null;
    release?.();
  }, []);

  const startHeldPatchPreview = useCallback(
    (pitch = previewPitch, macroValues?: Record<string, number>) => {
      if (!selectedPatch) {
        return;
      }
      releaseHeldPatchPreview();
      heldReleaseRef.current = previewPatchById(selectedPatch.id, pitch, macroValues, selectedPatch, {
        holdUntilReleased: true
      });
    },
    [previewPatchById, previewPitch, releaseHeldPatchPreview, selectedPatch]
  );

  useEffect(() => releaseHeldPatchPreview, [releaseHeldPatchPreview]);

  return {
    previewCaptureByProbeId,
    previewProgress,
    previewPatchById,
    previewPitchPickerOpen,
    releaseHeldPatchPreview,
    previewSelectedPatchNow,
    schedulePatchPreview,
    setPreviewPitchPickerOpen,
    startHeldPatchPreview
  };
}

export function mergePreviewProbeCapture(
  previous: PreviewProbeCapture | undefined,
  capture: PreviewProbeCapture
): PreviewProbeCapture {
  const spectrumFrames =
    capture.spectrumFrames && previous?.spectrumFrames
      ? mergeSpectrumGrid(previous.spectrumFrames, capture.spectrumFrames)
      : capture.spectrumFrames;

  const finalSpectrum =
    capture.finalSpectrum && previous?.finalSpectrum
      ? {
          ...mergeSpectrumGrid(previous.finalSpectrum, capture.finalSpectrum),
          binFrequencies: capture.finalSpectrum.binFrequencies?.length
            ? capture.finalSpectrum.binFrequencies
            : previous.finalSpectrum.binFrequencies
        }
      : capture.finalSpectrum;

  return {
    ...capture,
    spectrumFrames,
    finalSpectrum
  };
}
