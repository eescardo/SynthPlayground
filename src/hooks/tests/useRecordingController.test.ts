import { cloneElement, createElement } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import type { AudioEngine } from "@/audio/engine";
import { ComposerInteractionProvider, useComposerInteraction } from "@/components/app/ComposerInteraction";
import { useRecordingController } from "@/hooks/useRecordingController";
import { createDefaultProject } from "@/lib/patch/presets";
import { createRecordingStartGate } from "@/lib/recordingStartGate";
import { mountHook } from "./mountHook";

it.each(["recording", "playback", "preview", "none", "stale error", "current error"])(
  "only lets current recording starts update the shared transport and errors (%s)",
  async (replacement) => {
    let now = 0;
    let tick!: () => void;
    vi.stubGlobal("performance", { now: () => now });
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      tick = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const engine = { previewNote: vi.fn(), stop: vi.fn(), setRecordingTrack: vi.fn() };
    const audioEngineRef = { current: engine as unknown as AudioEngine };
    const recordingStartGateRef = { current: createRecordingStartGate() };
    const setPlaying = vi.fn();
    const setRuntimeError = vi.fn();
    let finishFirst!: () => void;
    let failFirst!: (error: Error) => void;
    const first = new Promise<void>((resolve, reject) => {
      failFirst = reject;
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
          setRuntimeError,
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
    if (replacement === "current error") {
      failFirst(new Error("Cannot resume"));
      await vi.waitFor(() =>
        expect(setRuntimeError).toHaveBeenCalledWith(expect.objectContaining({ code: "start_playback_failed" }))
      );
      expect(hook.current.interaction.getMode()).toBe("editing");
      return;
    }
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
    } else if (replacement === "preview") {
      await engine.previewNote(project.tracks[0].id, 0, 1);
    }

    if (replacement === "stale error") failFirst(new Error("Old project failed"));
    else finishFirst();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(engine.stop).not.toHaveBeenCalled();
    expect(setRuntimeError).not.toHaveBeenCalled();
    if (replacement === "recording") expect(setPlaying).toHaveBeenCalledExactlyOnceWith(true);
    else expect(setPlaying).not.toHaveBeenCalled();
  }
);
