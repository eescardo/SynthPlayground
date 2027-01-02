import { createElement, createRef, useState } from "react";
import { ComposerInteractionProvider } from "@/components/app/ComposerInteraction";
import { PatchZoomFlushContext, usePatchCanvasZoom } from "@/hooks/patch/usePatchCanvasZoom";
import { usePatchWorkspaceState } from "@/hooks/patch/usePatchWorkspaceState";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountHook } from "./mountHook";
import { usePatchWorkspaceTabState } from "@/hooks/patch/usePatchWorkspaceTabState";
import { useActiveProject } from "@/hooks/app/useActiveProject";
import { useAppProjectChanges } from "@/hooks/app/useAppProjectChanges";
import { useAppProjectHistory } from "@/hooks/app/useAppProjectHistory";
import { useProjectAutosave } from "@/hooks/app/useAppBootstrap";
import type { AudioEngine } from "@/audio/engine";
import { useNoteEditor } from "@/hooks/useNoteEditor";
import { useRecordingController } from "@/hooks/useRecordingController";
import { createRecordingStartGate } from "@/lib/recordingStartGate";
import { useProjectLifecycleActions } from "@/hooks/useProjectLifecycleActions";
import { createComposerInteraction } from "@/lib/composerInteraction";
import { createDefaultProject } from "@/lib/patch/presets";
import { saveProjectState, saveProjectSwitch, type RecentProjectSnapshot } from "@/lib/persistence";
import { exportProjectToJson } from "@/lib/projectSerde";
import type { ProjectAssetLibrary } from "@/types/assets";

vi.mock("@/lib/persistence", () => ({
  saveProjectState: vi.fn(),
  saveProjectSwitch: vi.fn()
}));

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function delayProjectSwitch(result: string) {
  const ready = deferred();
  const snapshot = deferred<RecentProjectSnapshot>();
  const complete = deferred();
  vi.mocked(saveProjectSwitch).mockImplementationOnce(async (getPrevious) => {
    await ready.promise;
    const previous = getPrevious();
    snapshot.resolve(previous);
    await complete.promise;
    if (result === "failure") throw new Error("Storage full");
    return previous;
  });
  return { ready, snapshot, complete };
}

function createOptions(refreshFailed = false) {
  const project = createDefaultProject();
  project.global.tempo = 139;
  const projectAssets: ProjectAssetLibrary = {
    samplePlayerById: {
      kick: { version: 2, name: "kick.wav", sampleRate: 48000, samples: new Float32Array([0, 0.5]) }
    }
  };
  const options = {
    project,
    projectAssets,
    recentProjects: [{ project: { ...project, id: "old" }, assets: projectAssets }],
    setRecentProjects: vi.fn(),
    audioEngineRef: { current: null },
    playback: { stopPlayback: vi.fn() },
    finishEditing: vi.fn(),
    setWriteLocked: vi.fn(),
    commitProjectChange: vi.fn(),
    resetProjectState: vi.fn(),
    refreshFailed,
    setRefreshFailed: vi.fn(),
    refreshRecentProjects: vi.fn(),
    setSelectedTrackId: vi.fn(),
    setRuntimeError: vi.fn(),
    clearTransientComposerUi: vi.fn()
  };
  return options;
}

function setup(refreshFailed = false) {
  const options = createOptions(refreshFailed);
  let active = options;
  const hook = mountHook(() => {
    const actions = useProjectLifecycleActions(active);
    useProjectAutosave(active.project, active.projectAssets, !actions.autosavePaused);
    return actions;
  });
  function edit({ project, assets }: RecentProjectSnapshot) {
    active = { ...options, project, projectAssets: assets };
    hook.render();
  }
  return {
    ...options,
    get current() {
      return hook.current;
    },
    edit
  };
}

describe("project lifecycle", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(saveProjectSwitch).mockImplementation(async (getPrevious) => getPrevious());
    vi.mocked(saveProjectState).mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves the live composition and samples in recents before activating the copy with fresh history", async () => {
    const { project, projectAssets, current, resetProjectState, refreshRecentProjects } = setup();
    await current.cloneProject("  Alternate mix  ");

    const [getPrevious, { project: copy, assets }] = vi.mocked(saveProjectSwitch).mock.calls[0]!;
    const previous = getPrevious();
    expect(previous.project).toMatchObject({ id: project.id, name: project.name, global: project.global });
    expect(previous.assets).toEqual(projectAssets);
    expect(saveProjectSwitch).toHaveBeenCalledBefore(resetProjectState);
    expect(copy.id).not.toBe(project.id);
    expect(copy.name).toBe("Alternate mix");
    expect(copy.tracks).toEqual(project.tracks);
    expect(copy.patches).toEqual(project.patches);
    expect(copy.global).toEqual(project.global);
    expect(assets).toEqual(projectAssets);
    expect(resetProjectState).toHaveBeenCalledWith(copy, projectAssets);
    expect(refreshRecentProjects).toHaveBeenCalledWith(copy.id);
  });

  it("retries a startup Recents failure without switching or claiming a save", async () => {
    const actions = setup(true);
    actions.refreshRecentProjects.mockRejectedValueOnce(new Error("still unavailable"));
    await actions.current.retryRecentProjects!();
    expect(actions.setRefreshFailed).toHaveBeenLastCalledWith(true);
    expect(actions.setRuntimeError.mock.calls[0][0].message).not.toContain("Project saved");
    await actions.current.retryRecentProjects!();
    expect(actions.refreshRecentProjects).toHaveBeenCalledWith(actions.project.id);
    expect(actions.setRefreshFailed).toHaveBeenLastCalledWith(false);
    expect(actions.resetProjectState).not.toHaveBeenCalled();
  });

  it("clears a failed open on successful activation, while a Recents retry only clears its warning", async () => {
    const actions = setup(true);
    vi.mocked(saveProjectSwitch).mockRejectedValueOnce(new Error("Storage full"));
    await actions.current.openRecentProject("old");
    const failure = actions.setRuntimeError.mock.lastCall![0];
    expect(failure.code).toBe("open_recent_failed");

    await actions.current.retryRecentProjects!();
    const clearWarning = actions.setRuntimeError.mock.lastCall![0];
    expect(clearWarning(failure)).toBe(failure);
    expect(clearWarning({ ...failure, code: "project_switch_failed" })).not.toBeNull();
    expect(clearWarning({ ...failure, code: "recents_refresh_failed" })).toBeNull();

    const refresh = deferred();
    actions.refreshRecentProjects.mockReturnValueOnce(refresh.promise);
    const retry = actions.current.openRecentProject("old");
    await vi.waitFor(() => expect(actions.resetProjectState).toHaveBeenCalledOnce());
    const clearFailure = actions.setRuntimeError.mock.lastCall![0];
    expect(clearFailure(failure)).toBeNull();
    const unrelated = { source: "audio_playback", code: "renderer_not_ready" };
    expect(clearFailure(unrelated)).toBe(unrelated);
    refresh.resolve();
    await retry;
  });

  it("keeps autosave enabled but excludes other project commands during a slow retry", async () => {
    const actions = setup(true);
    const read = deferred();
    actions.refreshRecentProjects.mockReturnValueOnce(read.promise);
    const retry = flushSync(() => actions.current.retryRecentProjects!());
    expect(actions.current.switching).toBe(true);
    expect(actions.current.autosavePaused).toBe(false);
    await actions.current.cloneProject("Duplicate");
    await actions.current.retryRecentProjects!();
    expect(actions.refreshRecentProjects).toHaveBeenCalledOnce();
    expect(saveProjectSwitch).not.toHaveBeenCalled();
    read.resolve();
    await retry;
    await actions.current.cloneProject("Variation");
    expect(saveProjectSwitch).toHaveBeenCalledOnce();
  });

  it("includes edits during a slow file read and while the switch waits for storage", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hook = setup();
    const { project, edit } = hook;
    const file = new File([], "song.json");
    const read = deferred<string>();
    const write = deferred();
    vi.spyOn(file, "text").mockReturnValue(read.promise);
    vi.mocked(saveProjectSwitch).mockImplementationOnce(async (getPrevious) => {
      await write.promise;
      return getPrevious();
    });
    const importing = flushSync(() => hook.current.importJson(file));
    const edited = { ...project, global: { ...project.global, tempo: 154 } };
    const assets = { samplePlayerById: {} };
    edit({ project: edited, assets });
    expect(hook.current.switching).toBe(true);
    await hook.current.cloneProject("Duplicate");
    expect(saveProjectSwitch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    const latest = expect.objectContaining({ id: project.id, global: edited.global });
    expect(saveProjectState).toHaveBeenCalledWith(latest, assets);

    read.resolve(exportProjectToJson({ ...project, name: "Imported" }));
    await vi.waitFor(() => expect(saveProjectSwitch).toHaveBeenCalledOnce());
    const renamed = { ...edited, name: "Final edit" };
    edit({ project: renamed, assets });
    write.resolve();
    await importing;
    const previous = await vi.mocked(saveProjectSwitch).mock.results[0].value;
    expect(previous.project.name).toBe(renamed.name);
    expect(previous.assets).toBe(assets);
    expect(saveProjectState).toHaveBeenCalledOnce();
  });

  it.each(["success", "failure"])("drains debounced patch zoom before the final write on %s", async (result) => {
    const options = createOptions();
    const { ready, snapshot, complete } = delayProjectSwitch(result);
    const flushZoom = createRef<() => void>();
    const canvas = {
      current: Object.assign(new EventTarget(), {
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        contains: () => true
      }) as unknown as HTMLDivElement
    };
    vi.stubGlobal("Node", EventTarget);
    const hook = mountHook(
      () => {
        Object.assign(window, {
          requestAnimationFrame: () => 1,
          sessionStorage: { getItem: () => null, removeItem: vi.fn(), setItem: vi.fn() }
        });
        const active = useActiveProject();
        const changes = useAppProjectChanges(active);
        const actions = useProjectLifecycleActions({ ...options, ...active, ...changes });
        const workspace = usePatchWorkspaceState({
          ...active,
          ...changes,
          playing: false,
          previewPitchState: useState("C4"),
          router: {} as Parameters<typeof usePatchWorkspaceState>[0]["router"],
          audioEngineRef: options.audioEngineRef,
          validationIssuesByPatchId: new Map(),
          setPatchRemovalDialog: vi.fn(),
          setRuntimeError: options.setRuntimeError
        });
        const patch = workspace.selectedPatch;
        const { zoom } = usePatchCanvasZoom({
          canvasSize: { width: 100, height: 100 },
          rootRef: canvas,
          scrollRef: canvas,
          patchId: patch.id,
          savedZoom: patch.ui.canvasZoom ?? 1,
          onZoomChange: (zoom) => workspace.applyPatchOp({ type: "setCanvasZoom", zoom })
        });
        return { ...active, ...changes, ...actions, patch, zoom };
      },
      (child) =>
        createElement(
          ComposerInteractionProvider,
          null,
          createElement(PatchZoomFlushContext.Provider, { value: flushZoom }, child)
        )
    );
    const switching = flushSync(() => hook.current.createNewProject());
    const { patch } = hook.current;
    options.finishEditing.mockImplementation(() => {
      hook.current.commitProjectChange((p) => ({
        ...p,
        patches: p.patches.map((item) => (item.id === patch.id ? { ...item, name: "Blur edit" } : item))
      }));
      flushZoom.current?.();
    });
    const timer = vi.spyOn(window, "setTimeout");
    const clearTimer = vi.spyOn(window, "clearTimeout");
    flushSync(() => canvas.current.dispatchEvent(Object.assign(new Event("wheel"), { ctrlKey: true, deltaY: -100 })));
    const zoomTimer = timer.mock.results.at(-1)?.value;
    const zoom = hook.current.zoom;
    expect(zoom).toBeGreaterThan(1);
    expect(hook.current.patch.ui.canvasZoom).toBe(patch.ui.canvasZoom);
    ready.resolve();
    const saved = await snapshot.promise;
    expect(saved.project.patches.find((item) => item.id === patch.id)).toMatchObject({
      name: "Blur edit",
      ui: { canvasZoom: zoom }
    });
    expect(clearTimer).toHaveBeenCalledWith(zoomTimer);
    expect(hook.current.writeLocked).toBe(true);
    complete.resolve();
    await switching;
    await vi.waitFor(() => expect(hook.current.writeLocked).toBe(false));
    expect(hook.current.patch.id).toBe(patch.id);
    if (result === "failure") {
      expect(hook.current.zoom).toBe(zoom);
      expect(hook.current.patch.ui.canvasZoom).toBe(zoom);
    } else expect(hook.current.patch.ui.canvasZoom).toBe(patch.ui.canvasZoom);
  });

  it.each(["success", "failure"])("keeps a held note through a delayed project switch on %s", async (result) => {
    const options = createOptions();
    options.project.tracks[0].notes = [];
    options.project.global.gridBeats = 0.25;
    const { ready, snapshot, complete } = delayProjectSwitch(result);
    let now = 0;
    let beat = 0;
    let tick!: () => void;
    vi.stubGlobal("performance", { now: () => now });
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      tick = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const engine = {
      getPlayheadBeat: () => beat,
      recordNoteOn: vi.fn(async () => {}),
      recordNoteOff: vi.fn(),
      setRecordingTrack: vi.fn(),
      replaceProject: vi.fn()
    };
    const audioEngineRef = { current: engine as unknown as AudioEngine };
    const recordingStartGateRef = { current: createRecordingStartGate() };
    const hook = mountHook(
      () => {
        const active = useActiveProject();
        const changes = useAppProjectChanges(active);
        const actions = useProjectLifecycleActions({ ...options, ...active, ...changes, audioEngineRef });
        const recording = useRecordingController({
          ...changes,
          ...useNoteEditor(changes),
          project: active.project,
          selectedTrack: active.project.tracks[0],
          composerActive: true,
          playheadBeat: 0,
          userCueBeat: 0,
          pitchPickerOpen: false,
          previewPitchPickerOpen: false,
          wasmReady: true,
          recordingStartGateRef,
          audioEngineRef,
          setPlaying: vi.fn(),
          setPlayheadBeat: vi.fn(),
          setRuntimeError: options.setRuntimeError,
          onBeginRecordingPlayback: async () => {}
        });
        return { ...active, ...actions, ...recording };
      },
      (child) => createElement(ComposerInteractionProvider, null, child)
    );
    flushSync(() => hook.current.resetProjectState(options.project, options.projectAssets));
    options.playback.stopPlayback.mockImplementation(() => hook.current.stopRecordSession());
    options.finishEditing.mockImplementation(() => hook.current.releaseRecordedNotes());
    const switching = flushSync(() => hook.current.createNewProject());
    flushSync(() => void hook.current.startRecordMode());
    now = 3000;
    flushSync(() => tick());
    await vi.waitFor(() => expect(hook.current.recordPhase).toBe("recording"));
    flushSync(() => hook.current.startRecordedNote("a", "C4"));
    const [note] = hook.current.project.tracks[0].notes;
    expect(note).toMatchObject({ pitchStr: "C4", startBeat: 0, durationBeats: 0.25 });
    flushSync(() => hook.current.handlePlayheadBeat(0.4));
    expect(hook.current.project.tracks[0].notes).toEqual([{ ...note, durationBeats: 0.4 }]);
    // Leave a playhead extension queued while the switch releases the key and stops the pass.
    hook.current.handlePlayheadBeat(0.7);
    beat = 1.03;
    ready.resolve();
    const saved = await snapshot.promise;
    complete.resolve();
    await switching;
    await vi.waitFor(() => expect(hook.current.writeLocked).toBe(false));
    expect(saved.project.tracks[0].notes).toEqual([{ ...note, durationBeats: 1 }]);
    expect(engine.recordNoteOff).toHaveBeenCalledExactlyOnceWith(options.project.tracks[0].id, note.id);
    if (result === "failure") {
      expect(hook.current.project.tracks[0].notes).toEqual(saved.project.tracks[0].notes);
    } else expect(hook.current.project.id).not.toBe(options.project.id);
  });

  it.each(["success", "failure"])("seals only the final snapshot and resumes editing on %s", async (result) => {
    const options = createOptions();
    const { ready, snapshot, complete } = delayProjectSwitch(result);
    const patchNameById = new Map<string, string>();
    const hook = mountHook(() => {
      const active = useActiveProject();
      const changes = useAppProjectChanges(active);
      const actions = useProjectLifecycleActions({ ...options, ...active, ...changes });
      const tabs = usePatchWorkspaceTabState({
        project: active.project,
        commitProjectChange: changes.commitProjectChange,
        patchNameById,
        router: {} as Parameters<typeof usePatchWorkspaceTabState>[0]["router"]
      });
      return { ...active, ...changes, ...actions, ...useAppProjectHistory(active), tabs };
    });
    flushSync(() => hook.current.resetProjectState(options.project, options.projectAssets));
    const source = hook.current;
    const switching = flushSync(() => source.createNewProject());
    expect(hook.current.writeLocked).toBe(false);
    flushSync(() => source.commitProjectChange((p) => ({ ...p, global: { ...p.global, tempo: 155 } })));
    // A focused rename can still commit on blur as the switch takes the snapshot.
    options.finishEditing.mockImplementation(() => {
      source.commitProjectChange((p) => ({ ...p, name: "Final edit" }));
      hook.current.tabs.updateActiveTab((tab) => ({ ...tab, name: "Final tab" }));
    });
    ready.resolve();
    const saved = await snapshot.promise;
    expect(saved.project.ui.patchWorkspace.tabs[0].name).toBe("Final tab");
    expect(saved.project.name).toBe("Final edit");
    expect(saved.project.global.tempo).toBe(155);
    expect(hook.current.writeLocked).toBe(true);
    const sealed = hook.current.project;
    expect(sealed.ui.patchWorkspace.tabs[0].name).toBe("Final tab");
    flushSync(() => {
      source.undoProject();
      source.commitProjectChange((p) => ({ ...p, name: "Late edit" }));
      source.setProjectAssets({ samplePlayerById: {} });
    });
    expect(hook.current.project).toBe(sealed);
    expect(hook.current.projectAssets).toBe(saved.assets);
    complete.resolve();
    await switching;
    await vi.waitFor(() => expect(hook.current.writeLocked).toBe(false));
    if (result === "failure") expect(hook.current.project).toBe(sealed);
    else expect(hook.current.project.id).not.toBe(source.project.id);
    flushSync(() => hook.current.commitProjectChange((p) => ({ ...p, name: "Editable" })));
    expect(hook.current.project.name).toBe("Editable");
  });

  it("autosaves edits to a new project while its Recents refresh still excludes project commands", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hook = setup();
    const { edit, refreshRecentProjects, resetProjectState } = hook;
    const original = hook.current.projectImportSignal;
    const refresh = deferred();
    refreshRecentProjects.mockReturnValueOnce(refresh.promise);
    const switching = flushSync(() => hook.current.createNewProject());
    expect(hook.current.autosavePaused).toBe(true);
    await vi.waitFor(() => expect(hook.current.autosavePaused).toBe(false));
    expect(refreshRecentProjects).toHaveBeenCalledOnce();
    const [incoming, assets] = resetProjectState.mock.calls[0]!;
    const edited = { ...incoming, global: { ...incoming.global, tempo: 147 } };
    edit({ project: edited, assets });
    expect(hook.current.switching).toBe(true);
    expect(original.aborted).toBe(true);
    expect(hook.current.projectImportSignal.aborted).toBe(false);
    await hook.current.cloneProject("Duplicate");
    expect(saveProjectSwitch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(300);
    expect(saveProjectState).toHaveBeenCalledOnce();
    expect(saveProjectState).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: incoming.id, global: edited.global }),
      assets
    );
    refresh.resolve();
    await switching;
    await vi.waitFor(() => expect(hook.current.switching).toBe(false));
  });

  it("stops transport started during a delayed write before replacing the editor", async () => {
    const actions = setup();
    const interaction = createComposerInteraction();
    const write = deferred();
    vi.mocked(saveProjectSwitch).mockImplementationOnce(async (getPrevious) => {
      await write.promise;
      return getPrevious();
    });
    const pending = actions.current.createNewProject();
    expect(actions.playback.stopPlayback).toHaveBeenCalledOnce();
    expect(interaction.startTransport("recording")).toBe(true);
    actions.playback.stopPlayback.mockImplementation(() => interaction.finishTransport("recording"));
    actions.resetProjectState.mockImplementation(() => expect(interaction.getMode()).toBe("editing"));
    write.resolve();
    await pending;
    expect(actions.resetProjectState).toHaveBeenCalledOnce();
    expect(interaction.startTransport("recording")).toBe(true);
  });

  it("cancels a pending autosave during a clone write and renews imports on failure", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hook = setup();
    const original = hook.current.projectImportSignal;
    const write = deferred();
    vi.mocked(saveProjectSwitch).mockImplementationOnce(async () => {
      await write.promise;
      throw new Error("Storage full");
    });
    await vi.advanceTimersByTimeAsync(299);
    const clone = flushSync(() => hook.current.cloneProject("Variation"));
    expect(hook.current.autosavePaused).toBe(true);
    expect(original.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(saveProjectState).not.toHaveBeenCalled();
    write.resolve();
    await clone;
    await vi.waitFor(() => expect(hook.current.switching).toBe(false));
    expect(hook.current.projectImportSignal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(saveProjectState).toHaveBeenCalledOnce();
  });

  it("rejects overlapping commands from the first write through refresh and releases the lock", async () => {
    const actions = setup();
    const write = deferred();
    const refresh = deferred();
    vi.mocked(saveProjectSwitch).mockImplementationOnce(async (getPrevious) => {
      await write.promise;
      return getPrevious();
    });
    actions.refreshRecentProjects.mockReturnValueOnce(refresh.promise);
    expect(actions.current.projectImportSignal.aborted).toBe(false);
    const pending = actions.current.cloneProject("Variation");
    expect(actions.current.projectImportSignal.aborted).toBe(true);
    const file = new File(["{}"], "song.json");
    const read = vi.spyOn(file, "text");
    await Promise.all([
      actions.current.cloneProject("Duplicate"),
      actions.current.createNewProject(),
      actions.current.openRecentProject("old"),
      actions.current.importJson(file)
    ]);
    actions.current.clearCurrentProject();
    expect(read).not.toHaveBeenCalled();
    expect(actions.commitProjectChange).not.toHaveBeenCalled();
    expect(saveProjectSwitch).toHaveBeenCalledOnce();
    expect(actions.resetProjectState).not.toHaveBeenCalled();
    write.resolve();
    await vi.waitFor(() => expect(actions.refreshRecentProjects).toHaveBeenCalledOnce());
    await actions.current.resetToDefaultProject();
    expect(saveProjectSwitch).toHaveBeenCalledOnce();
    expect(actions.resetProjectState).toHaveBeenCalledOnce();
    refresh.resolve();
    await pending;
    await actions.current.createNewProject();
    expect(saveProjectSwitch).toHaveBeenCalledTimes(2);
  });

  it("keeps the saved clone active and the original available when refreshing recents fails", async () => {
    const actions = setup();
    actions.refreshRecentProjects.mockRejectedValueOnce(new Error("read failed"));
    await actions.current.cloneProject("Variation");
    const [, { project: copy }] = vi.mocked(saveProjectSwitch).mock.calls[0]!;
    expect(actions.resetProjectState).toHaveBeenCalledWith(copy, actions.projectAssets);
    expect(actions.setRuntimeError).toHaveBeenLastCalledWith(
      expect.objectContaining({
        code: "recents_refresh_failed",
        severity: "warning"
      })
    );
    const fallback = actions.setRecentProjects.mock.calls[0]![0] as (
      current: RecentProjectSnapshot[]
    ) => RecentProjectSnapshot[];
    const restored = fallback(actions.recentProjects);
    expect(restored.map((entry) => entry.project.id)).toEqual([actions.project.id, "old"]);
    expect(restored[0].assets).toEqual(actions.projectAssets);
  });

  it("unlocks after the active save fails and allows a retry", async () => {
    const actions = setup();
    vi.mocked(saveProjectSwitch).mockRejectedValueOnce(new Error("Storage full"));
    await actions.current.cloneProject("Variation");
    expect(actions.resetProjectState).not.toHaveBeenCalled();
    expect(actions.playback.stopPlayback).toHaveBeenCalledOnce();
    expect(actions.refreshRecentProjects).not.toHaveBeenCalled();
    expect(actions.setRuntimeError).toHaveBeenLastCalledWith(expect.objectContaining({ code: "clone_failed" }));
    await actions.current.cloneProject("Variation");
    expect(actions.resetProjectState).toHaveBeenCalledOnce();
  });

  it("surfaces a failed template switch without activating or refreshing", async () => {
    const actions = setup();
    vi.mocked(saveProjectSwitch).mockRejectedValueOnce(new Error("Storage full"));
    await actions.current.resetToDefaultProject();
    expect(actions.resetProjectState).not.toHaveBeenCalled();
    expect(actions.refreshRecentProjects).not.toHaveBeenCalled();
    expect(actions.setRuntimeError).toHaveBeenCalledWith(expect.objectContaining({ code: "project_switch_failed" }));
  });
});
