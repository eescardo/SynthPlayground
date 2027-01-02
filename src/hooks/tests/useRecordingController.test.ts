import { cloneElement, createElement } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import type { AudioEngine } from "@/audio/engine";
import { ComposerInteractionProvider, useComposerInteraction } from "@/components/app/ComposerInteraction";
import { useRecordingController } from "@/hooks/useRecordingController";
import { createDefaultProject } from "@/lib/patch/presets";
import { createRecordingStartGate } from "@/lib/recordingStartGate";
import { mountHook } from "./mountHook";

it.each(["recording", "playback", "none"])(
  "stops canceled startup only if no new editor claimed playback (replacement: %s)",
  async (replacement) => {
    let now = 0;
    let tick!: () => void;
    vi.stubGlobal("performance", { now: () => now });
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      tick = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const engine = { stop: vi.fn(), setRecordingTrack: vi.fn() };
    const audioEngineRef = { current: engine as unknown as AudioEngine };
    const recordingStartGateRef = { current: createRecordingStartGate() };
    const setPlaying = vi.fn();
    let finishFirst!: () => void;
    const first = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    const begin = vi.fn(async () => {}).mockReturnValueOnce(first);
    let project = createDefaultProject();
    let revision = 0;
    const hook = mountHook(
      () => ({
        ...useComposerInteraction(),
        ...useRecordingController({
          composerActive: true,
          project,
          selectedTrack: project.tracks[0],
          playheadBeat: 0,
          userCueBeat: 0,
          pitchPickerOpen: false,
          previewPitchPickerOpen: false,
          wasmReady: true,
          audioEngineRef,
          recordingStartGateRef,
          commitProjectChange: vi.fn(),
          upsertNote: vi.fn(),
          updateNote: vi.fn(),
          setPlaying,
          setPlayheadBeat: vi.fn(),
          setRuntimeError: vi.fn(),
          onBeginRecordingPlayback: begin
        })
      }),
      (child) => createElement(ComposerInteractionProvider, null, cloneElement(child, { key: revision }))
    );
    function finishCountIn() {
      flushSync(() => void hook.current.startRecordMode());
      now += 3000;
      flushSync(() => tick());
    }

    finishCountIn();
    expect(begin).toHaveBeenCalledOnce();
    flushSync(() => hook.current.stopRecordSession());
    project = createDefaultProject();
    revision++;
    hook.render();
    if (replacement === "recording") {
      finishCountIn();
      await Promise.resolve();
      expect(begin).toHaveBeenCalledTimes(2);
      expect(setPlaying).toHaveBeenCalledWith(true);
    } else if (replacement === "playback") {
      flushSync(() => hook.current.interaction.startTransport("playback"));
    }

    finishFirst();
    await first;
    expect(engine.stop).toHaveBeenCalledTimes(replacement === "none" ? 1 : 0);
    if (replacement === "playback") expect(setPlaying).not.toHaveBeenCalled();
    else expect(setPlaying).toHaveBeenCalledExactlyOnceWith(replacement === "recording");
  }
);
