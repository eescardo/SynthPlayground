import { createElement, Fragment } from "react";
import { renderToString } from "react-dom/server";
import type { AudioEngine } from "@/audio/engine";
import { describe, expect, it, vi } from "vitest";

import {
  usePatchWorkspacePreview,
  buildPatchedPreviewProject,
  hasHostGateConnection,
  mergePreviewProbeCapture,
  resolvePatchPreviewCaptureDurationBeats
} from "@/hooks/patch/usePatchWorkspacePreview";
import { flushSync } from "react-dom";
import { mountHook } from "@/hooks/tests/mountHook";
import { HOST_PORT_IDS } from "@/lib/patch/constants";
import { resolvePatchWorkspaceMacroValues } from "@/hooks/patch/usePatchWorkspaceMacroValues";
import { createClearPatch, createDefaultProject } from "@/lib/patch/presets";
import type { AudioProject } from "@/types/audio";
import type { Track } from "@/types/music";
import type { PreviewProbeCapture } from "@/types/probes";

function setupHeldPreview(gated = false) {
  const project = createDefaultProject();
  const selectedPatch = createClearPatch({ id: project.tracks[0].instrumentPatchId, name: "Preview" });
  if (gated) {
    selectedPatch.connections.push({
      id: "gate_to_env",
      from: { nodeId: HOST_PORT_IDS.gate, portId: "out" },
      to: { nodeId: "env1", portId: "gate" }
    });
  }
  const previewNote = vi.fn<AudioEngine["previewNote"]>();
  const releasePreviewNote = vi.fn();
  const setRuntimeError = vi.fn();
  let preview!: ReturnType<typeof usePatchWorkspacePreview>;
  function Probe() {
    preview = usePatchWorkspacePreview({
      project,
      projectAssets: { samplePlayerById: {} },
      selectedPatch,
      playing: false,
      setRuntimeError,
      audioEngineRef: { current: { previewNote, releasePreviewNote } as unknown as AudioEngine }
    });
    return null;
  }
  renderToString(createElement(Probe));
  return { ...preview, previewNote, releasePreviewNote, setRuntimeError };
}

describe("held preview release", () => {
  it.each([false, true])("releases only the matching preview after a cold start (gated %s)", async (gated) => {
    const preview = setupHeldPreview(gated);
    let start!: () => void;
    preview.previewNote
      .mockReturnValueOnce(
        new Promise<void>((resolve) => {
          start = resolve;
        })
      )
      .mockResolvedValue(undefined);
    preview.startHeldPatchPreview();
    preview.releaseHeldPatchPreview();
    preview.releaseHeldPatchPreview();
    preview.startHeldPatchPreview();
    const [firstCall, nextCall] = preview.previewNote.mock.calls;
    const first = firstCall[4];
    const next = nextCall[4];
    expect(first?.previewId).not.toBe(next?.previewId);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(preview.releasePreviewNote).not.toHaveBeenCalled();
    start();
    await vi.waitFor(() => expect(preview.releasePreviewNote).toHaveBeenCalledOnce());
    expect(preview.releasePreviewNote).toHaveBeenCalledWith(firstCall[0], first?.previewId, { forceStop: !gated });
  });

  it("reports failed starts without releasing an unstarted preview", async () => {
    const preview = setupHeldPreview();
    preview.previewNote.mockRejectedValueOnce(new Error("engine unavailable"));
    preview.startHeldPatchPreview();
    preview.releaseHeldPatchPreview();
    await vi.waitFor(() =>
      expect(preview.setRuntimeError).toHaveBeenCalledWith(expect.objectContaining({ code: "preview_failed" }))
    );
    expect(preview.releasePreviewNote).not.toHaveBeenCalled();
  });
});

describe("patch workspace preview", () => {
  it("keeps probe capture open for held previews", () => {
    expect(resolvePatchPreviewCaptureDurationBeats(false, 120)).toBe(1);
    expect(resolvePatchPreviewCaptureDurationBeats(true, 120)).toBe(8);
  });

  it("caps held preview probe capture to a short diagnostic window", () => {
    expect(resolvePatchPreviewCaptureDurationBeats(true, 60)).toBe(4);
    expect(resolvePatchPreviewCaptureDurationBeats(true, 240)).toBe(16);
  });

  it("detects whether a patch uses the host gate for held preview release", () => {
    const patch = createClearPatch({ id: "patch_a", name: "Lead" });
    expect(hasHostGateConnection(patch)).toBe(false);

    patch.connections.push({
      id: "gate_to_env",
      from: { nodeId: HOST_PORT_IDS.gate, portId: "out" },
      to: { nodeId: "env1", portId: "gate" }
    });

    expect(hasHostGateConnection(patch)).toBe(true);
  });

  it("replaces patch macro values with a complete workspace macro set", () => {
    const patch = createClearPatch({ id: "patch_a", name: "Lead" });
    patch.ui.macros = [
      {
        id: "macro_cutoff",
        name: "Cutoff",
        keyframeCount: 2,
        defaultNormalized: 0.5,
        bindings: []
      },
      {
        id: "macro_decay",
        name: "Pop/Slap",
        keyframeCount: 3,
        defaultNormalized: 0.25,
        bindings: []
      }
    ];
    const track: Track = {
      id: "track_a",
      name: "Bass",
      instrumentPatchId: patch.id,
      notes: [],
      volume: 1,
      pan: 0.5,
      mute: false,
      solo: false,
      macroValues: {
        macro_cutoff: 0.1,
        macro_decay: 0.9,
        track_only_macro: 0.7
      },
      macroAutomations: {},
      macroPanelExpanded: false,
      fx: {
        delayEnabled: false,
        reverbEnabled: false,
        saturationEnabled: false,
        compressorEnabled: false,
        delayMix: 0,
        reverbMix: 0,
        drive: 0,
        compression: 0
      }
    };
    const project: AudioProject = {
      global: { tempo: 120, sampleRate: 48000, meter: "4/4", gridBeats: 0.25, loop: [] },
      tracks: [track],
      patches: [patch],
      masterFx: {
        compressorEnabled: false,
        limiterEnabled: true,
        makeupGain: 0
      }
    };

    const previewProject = buildPatchedPreviewProject(project, track, patch, { macro_decay: 0 });

    expect(previewProject.tracks[0].macroValues).toEqual({
      macro_cutoff: 0.5,
      macro_decay: 0,
      track_only_macro: 0.7
    });
  });

  it("uses patch macro defaults for workspace previews when no session override has loaded", () => {
    const patch = createClearPatch({ id: "patch_a", name: "Lead" });
    patch.ui.macros = [
      {
        id: "macro_shape",
        name: "Shape",
        keyframeCount: 2,
        defaultNormalized: 0.72,
        bindings: []
      }
    ];
    const track: Track = {
      id: "track_a",
      name: "Bass",
      instrumentPatchId: patch.id,
      notes: [],
      volume: 1,
      pan: 0.5,
      mute: false,
      solo: false,
      macroValues: {
        macro_shape: 0.1,
        track_only_macro: 0.7
      },
      macroAutomations: {},
      macroPanelExpanded: false,
      fx: {
        delayEnabled: false,
        reverbEnabled: false,
        saturationEnabled: false,
        compressorEnabled: false,
        delayMix: 0,
        reverbMix: 0,
        drive: 0,
        compression: 0
      }
    };
    const project: AudioProject = {
      global: { tempo: 120, sampleRate: 48000, meter: "4/4", gridBeats: 0.25, loop: [] },
      tracks: [track],
      patches: [patch],
      masterFx: {
        compressorEnabled: false,
        limiterEnabled: true,
        makeupGain: 0
      }
    };

    const previewProject = buildPatchedPreviewProject(project, track, patch, resolvePatchWorkspaceMacroValues(patch));

    expect(previewProject.tracks[0].macroValues).toEqual({
      macro_shape: 0.72,
      track_only_macro: 0.7
    });
  });

  it("clears probe readings on project change and rejects late audio from the same probe ID", () => {
    const captures: PreviewProbeCapture[] = [
      {
        probeId: "probe",
        kind: "spectrum",
        target: { kind: "connection", connectionId: "wire" },
        sampleRate: 48000,
        durationSamples: 1,
        capturedSamples: 1,
        samples: [0.5]
      }
    ];
    let project = createDefaultProject();
    let receive!: NonNullable<Parameters<AudioEngine["setPreviewCaptureListener"]>[0]>;
    const previewNote = vi.fn<AudioEngine["previewNote"]>().mockResolvedValue(undefined);
    const audioEngineRef = {
      current: {
        previewNote,
        setPreviewCaptureListener(listener: typeof receive) {
          receive = listener;
        }
      } as unknown as AudioEngine
    };
    const hook = mountHook(
      () => {
        const preview = usePatchWorkspacePreview({
          project,
          projectAssets: { samplePlayerById: {} },
          selectedPatch: project.patches[0],
          playing: false,
          audioEngineRef,
          setRuntimeError: vi.fn()
        });
        return { preview, readings: preview.previewCaptureByProbeId };
      },
      (child) => createElement(Fragment, { key: project.id }, child)
    );
    const start = () => {
      flushSync(() => hook.current.preview.previewSelectedPatchNow());
      return previewNote.mock.lastCall![4]!.previewId!;
    };
    const send = (id?: string) => flushSync(() => receive(id, captures));
    const original = start();
    send(original);
    expect(hook.current.readings.probe.samples).toEqual([0.5]);
    project = { ...project, name: "Renamed" };
    hook.render();
    expect(hook.current.readings.probe.samples).toEqual([0.5]);
    project = { ...project, id: "copy" };
    hook.render();
    expect(hook.current.readings).toEqual({});
    send(original);
    expect(hook.current.readings).toEqual({});
    const copy = start();
    send(original);
    send(undefined);
    expect(hook.current.readings).toEqual({});
    send(copy);
    expect(hook.current.readings.probe.samples).toEqual([0.5]);
  });

  it("merges chunked final spectrum captures while retaining first-chunk frequencies", () => {
    const target = { kind: "connection" as const, connectionId: "conn_1" };
    const firstCapture: PreviewProbeCapture = {
      probeId: "probe_spectrum",
      kind: "spectrum",
      target,
      sampleRate: 48000,
      durationSamples: 4096,
      capturedSamples: 2048,
      samples: [],
      finalSpectrum: {
        values: [0.1, 0.2, 0.3, 0.4],
        rowCount: 2,
        columnCount: 2,
        startColumn: 0,
        binFrequencies: [120, 240],
        complete: false,
        frameSize: 2048,
        sampleRate: 48000,
        capturedSamples: 2048,
        requestedTimeColumns: 512,
        requestedFrequencyBins: 1025,
        sourceColumnCount: 4
      }
    };
    const secondCapture: PreviewProbeCapture = {
      ...firstCapture,
      capturedSamples: 4096,
      finalSpectrum: {
        values: [0.5, 0.6, 0.7, 0.8],
        rowCount: 2,
        columnCount: 2,
        startColumn: 2,
        binFrequencies: [],
        complete: true,
        frameSize: 2048,
        sampleRate: 48000,
        capturedSamples: 4096,
        requestedTimeColumns: 512,
        requestedFrequencyBins: 1025,
        sourceColumnCount: 4
      }
    };

    const afterFirstMessage = mergePreviewProbeCapture(undefined, firstCapture);
    const afterSecondMessage = mergePreviewProbeCapture(afterFirstMessage, secondCapture);

    expect(afterSecondMessage.finalSpectrum).toMatchObject({
      values: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8],
      rowCount: 2,
      columnCount: 4,
      startColumn: 0,
      binFrequencies: [120, 240],
      complete: true
    });
    expect(afterSecondMessage.finalSpectrum?.columns).toBeUndefined();
  });
});
