import { createElement, useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import type { AudioEngine } from "@/audio/engine";
import { RealAudioEngineBackend } from "@/audio/engineBackends";
import { ComposerInteractionProvider } from "@/components/app/ComposerInteraction";
import { useTrackMacroAutomationActions } from "@/hooks/tracks/useTrackMacroAutomationActions";
import { useComposerHardwareNavigation } from "@/hooks/useComposerHardwareNavigation";
import type { ActiveKeyboardPlacement } from "@/hooks/useHardwareNavigationTypes";
import { createDefaultProject } from "@/lib/patch/presets";
import { mountHook } from "./mountHook";

const flushPromises = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup() {
  const project = createDefaultProject();
  const engine = new RealAudioEngineBackend();
  const postMessage = vi.fn();
  engine.syncProjectSnapshot({ project });
  Object.assign(engine, { context: { currentTime: 0 }, worklet: { port: { postMessage } } });
  const audioEngineRef = { current: engine as unknown as AudioEngine };
  const setRuntimeError = vi.fn();
  let resume!: () => void;
  let fail!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resume = resolve;
    fail = reject;
  });
  const ensureRunning = vi.spyOn(engine, "ensureRunning").mockResolvedValue(undefined).mockReturnValueOnce(ready);
  return { project, engine, audioEngineRef, setRuntimeError, resume, fail, ensureRunning, postMessage };
}

it.each(["current", "stopped", "replaced", "failed after stop", "started then replaced"])(
  "keeps placement release with the preview that started it (%s)",
  async (scenario) => {
    const { project, engine, audioEngineRef, setRuntimeError, resume, fail, ensureRunning, postMessage } = setup();
    vi.stubGlobal("document", { activeElement: null, querySelector: () => null });
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const hook = mountHook(
      () => {
        const [activePlacement, setActivePlacement] = useState<ActiveKeyboardPlacement | null>(null);
        return useComposerHardwareNavigation({
          activePlacement,
          setActivePlacement,
          view: "composer",
          projectGridBeats: 0.25,
          projectTempo: 120,
          projectMeter: project.global.meter,
          tracks: project.tracks,
          selectedTrack: project.tracks[0],
          playheadBeat: 0,
          playbackEndBeat: 32,
          recordPhase: "idle",
          defaultPitch: "C4",
          selectionKind: "none",
          contentSelection: { noteKeys: [], automationKeyframeSelectionKeys: [] },
          commitProjectChange: vi.fn(),
          audioEngineRef,
          setRuntimeError,
          isPlaying: false,
          pitchPickerOpen: false,
          previewPitchPickerOpen: false,
          pitchPreviewPitch: "C4",
          selectionActionPopoverCollapsed: false,
          setPitchPreviewPitch: vi.fn(),
          setSelectedTrackId: vi.fn(),
          setPlayheadBeatFromUser: vi.fn(),
          setPlayheadBeatPreservingSelection: vi.fn(),
          requestTimelineActionsPopover: vi.fn(),
          setContentSelection: vi.fn(),
          expandSelectionActionPopover: vi.fn(),
          toggleTrackMacroPanel: vi.fn(),
          deleteNote: vi.fn(),
          releaseHeldDefaultPitchPreview: vi.fn(),
          startHeldDefaultPitchPreview: vi.fn(),
          onComposerPlay: vi.fn(),
          onComposerStop: vi.fn(),
          base: {
            playheadNavigationFocused: true,
            selectedContentTabStopFocusToken: 0,
            returnSelectionFocusToPlayhead: vi.fn(),
            setPlayheadNavigationFocused: vi.fn(),
            focusSelectedContentTabStop: vi.fn(),
            setSingleNoteSelection: vi.fn(),
            focusLastTrackChromeTabStop: vi.fn()
          }
        });
      },
      (child) => createElement(ComposerInteractionProvider, null, child)
    );
    onTestFinished(() => engine.stop());
    Object.assign(window, { dataset: {}, closest: () => null });
    flushSync(() => {
      window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Enter" }));
    });
    expect(ensureRunning).toHaveBeenCalledOnce();
    if (scenario === "started then replaced") {
      resume();
      await flushPromises();
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "PREVIEW" }));
      engine.replaceProject({ project });
    }
    postMessage.mockClear();
    flushSync(() => hook.current.releasePlacement());
    if (scenario === "stopped" || scenario === "failed after stop") engine.stop();
    if (scenario === "replaced") {
      engine.replaceProject({ project });
      await engine.play();
    }
    if (scenario === "stopped" || scenario === "replaced" || scenario === "failed after stop") postMessage.mockClear();
    if (scenario === "failed after stop") fail(new Error("stale"));
    else resume();
    await flushPromises();
    expect(setRuntimeError).not.toHaveBeenCalled();
    if (scenario === "current") {
      const [[preview], [release]] = postMessage.mock.calls;
      expect(preview.type).toBe("PREVIEW");
      expect(release).toMatchObject({ type: "PREVIEW_RELEASE", previewId: preview.previewId, sampleTime: 6000 });
    } else {
      expect(postMessage).not.toHaveBeenCalled();
    }
  }
);

it.each(["before timer", "stopped", "replaced", "failed after replacement", "current", "playing"])(
  "keeps deferred macro, volume and pan changes with their transport (%s)",
  async (scenario) => {
    const { project, engine, audioEngineRef, setRuntimeError, resume, fail, ensureRunning, postMessage } = setup();
    const hook = mountHook(() =>
      useTrackMacroAutomationActions({
        audioEngineRef,
        previewPitch: "C4",
        resolveTrackPreviewStateAtBeat: () => ({ macroValues: { tone: 0.5 }, volumeNormalized: 1, panNormalized: 0 }),
        setRuntimeError,
        commitProjectChange: vi.fn()
      })
    );
    onTestFinished(() => engine.stop());
    if (scenario === "playing") {
      resume();
      await engine.play();
    }
    const trackId = project.tracks[0].id;
    hook.current.previewTrackMacroAutomation(trackId, "tone", 0.5, { retrigger: true, beat: 0 });
    if (scenario === "before timer") engine.replaceProject({ project });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (scenario === "before timer") expect(ensureRunning).not.toHaveBeenCalled();
    else expect(ensureRunning).toHaveBeenCalledOnce();
    if (scenario === "stopped") engine.stop();
    if (scenario === "replaced" || scenario === "failed after replacement") {
      engine.replaceProject({ project });
      await engine.play();
    }
    if (scenario === "failed after replacement") fail(new Error("stale"));
    else resume();
    await flushPromises();
    expect(setRuntimeError).not.toHaveBeenCalled();
    const messages = postMessage.mock.calls.map(([message]) => message.type);
    expect(messages.filter((type) => type === "PREVIEW")).toHaveLength(scenario === "current" ? 1 : 0);
    expect(messages.filter((type) => type === "MACRO")).toHaveLength(
      scenario === "current" || scenario === "playing" ? 3 : 0
    );
  }
);
