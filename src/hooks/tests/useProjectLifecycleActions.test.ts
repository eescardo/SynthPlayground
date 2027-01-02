import { createElement, useState } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectAutosave } from "@/hooks/app/useAppBootstrap";
import { useProjectLifecycleActions } from "@/hooks/useProjectLifecycleActions";
import { createComposerInteraction } from "@/lib/composerInteraction";
import { createDefaultProject } from "@/lib/patch/presets";
import { saveProjectState, saveRecentProjectSnapshot, type RecentProjectSnapshot } from "@/lib/persistence";
import { exportProjectToJson } from "@/lib/projectSerde";
import type { ProjectAssetLibrary } from "@/types/assets";

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return { ...react, useState: vi.fn(react.useState), useLayoutEffect: (effect: () => void) => effect() };
});

vi.mock("@/lib/persistence", () => ({
  saveProjectState: vi.fn(),
  saveRecentProjectSnapshot: vi.fn()
}));

function setup(
  refreshFailed = false,
  start?: (actions: ReturnType<typeof useProjectLifecycleActions>, refresh: ReturnType<typeof vi.fn>) => void,
  editWhilePending?: (source: RecentProjectSnapshot) => RecentProjectSnapshot
) {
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
    commitProjectChange: vi.fn(),
    resetProjectState: vi.fn(),
    refreshFailed,
    setRefreshFailed: vi.fn(),
    refreshRecentProjects: vi.fn(),
    setSelectedTrackId: vi.fn(),
    setRuntimeError: vi.fn(),
    clearTransientComposerUi: vi.fn()
  };
  let actions!: ReturnType<typeof useProjectLifecycleActions>;
  function Probe({ edit }: { edit?: RecentProjectSnapshot }) {
    // Start once during render so the server probe observes pending state on the resulting rerender.
    const firstRender = !actions;
    if (!firstRender && editWhilePending) edit = editWhilePending({ project, assets: projectAssets });
    const active = edit ? { ...options, project: edit.project, projectAssets: edit.assets } : options;
    actions = useProjectLifecycleActions(active);
    useProjectAutosave(active.project, active.projectAssets, !!edit && !actions.autosavePaused);
    if (firstRender) start?.(actions, options.refreshRecentProjects);
    return null;
  }
  const render = (edit?: RecentProjectSnapshot) => {
    renderToString(createElement(Probe, { edit }));
    return actions;
  };
  return { ...options, ...render(), render };
}

describe("clone project", () => {
  beforeEach(() => vi.clearAllMocks());

  it("saves the live composition and samples in recents before activating the copy with fresh history", async () => {
    const { project, projectAssets, cloneProject, resetProjectState, refreshRecentProjects } = setup();
    await cloneProject("  Alternate mix  ");

    expect(saveRecentProjectSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: project.id, name: project.name, global: project.global }),
      projectAssets
    );
    expect(saveRecentProjectSnapshot).toHaveBeenCalledBefore(vi.mocked(saveProjectState));
    const [copy, assets] = vi.mocked(saveProjectState).mock.calls[0]!;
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
    await actions.retryRecentProjects!();
    expect(actions.setRefreshFailed).toHaveBeenLastCalledWith(true);
    expect(actions.setRuntimeError.mock.calls[0][0].message).not.toContain("Project saved");
    await actions.retryRecentProjects!();
    expect(actions.refreshRecentProjects).toHaveBeenCalledWith(actions.project.id);
    expect(actions.setRefreshFailed).toHaveBeenLastCalledWith(false);
    expect(actions.resetProjectState).not.toHaveBeenCalled();
  });

  it("keeps autosave enabled but excludes other project commands during a slow retry", async () => {
    let finishRead!: () => void;
    let retry!: Promise<void>;
    const actions = setup(true, (initial, refresh) => {
      refresh.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishRead = resolve;
        })
      );
      retry = initial.retryRecentProjects!();
    });
    expect(actions.switching).toBe(true);
    expect(actions.autosavePaused).toBe(false);
    await actions.cloneProject("Duplicate");
    await actions.retryRecentProjects!();
    expect(actions.refreshRecentProjects).toHaveBeenCalledOnce();
    expect(saveRecentProjectSnapshot).not.toHaveBeenCalled();
    finishRead();
    await retry;
    await actions.cloneProject("Variation");
    expect(saveProjectState).toHaveBeenCalledOnce();
  });

  it("autosaves edits during a slow file read and switches from the latest composition and samples", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    try {
      const file = new File([], "song.json");
      let finishRead!: (text: string) => void;
      vi.spyOn(file, "text").mockReturnValue(
        new Promise<string>((resolve) => {
          finishRead = resolve;
        })
      );
      vi.mocked(saveProjectState).mockResolvedValueOnce(undefined);
      let importing!: Promise<void>;
      const actions = setup(
        false,
        (initial) => {
          importing = initial.importJson(file);
        },
        ({ project }) => ({
          project: { ...project, global: { ...project.global, tempo: 154 } },
          assets: { samplePlayerById: {} }
        })
      );

      expect(actions.switching).toBe(true);
      await actions.cloneProject("Duplicate");
      expect(saveRecentProjectSnapshot).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      const latest = expect.objectContaining({
        id: actions.project.id,
        global: { ...actions.project.global, tempo: 154 }
      });
      const assets = { samplePlayerById: {} };
      expect(saveProjectState).toHaveBeenCalledWith(latest, assets);

      finishRead(exportProjectToJson({ ...actions.project, name: "Imported" }));
      await importing;
      expect(saveRecentProjectSnapshot).toHaveBeenCalledWith(latest, assets);
      expect(saveProjectState).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: "Imported" }),
        expect.anything()
      );
      expect(saveProjectState).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("autosaves edits to a new project while its Recents refresh still excludes project commands", async () => {
    // Server rendering has no async rerenders. Retain the lifecycle state between probes.
    let pending: unknown = null;
    const setPending = (next: unknown) => {
      pending = next;
    };
    vi.mocked(useState).mockImplementation(() => [pending, setPending]);
    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    try {
      vi.mocked(saveProjectState).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
      const actions = setup();
      let releaseRefresh!: () => void;
      actions.refreshRecentProjects.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          releaseRefresh = resolve;
        })
      );
      const switching = actions.createNewProject();
      expect(actions.render().autosavePaused).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(actions.refreshRecentProjects).toHaveBeenCalledOnce();
      const [incoming, assets] = actions.resetProjectState.mock.calls[0]!;
      const edited = { ...incoming, global: { ...incoming.global, tempo: 147 } };
      const refreshing = actions.render({ project: edited, assets });
      expect(refreshing.switching).toBe(true);
      await actions.cloneProject("Duplicate");
      expect(saveRecentProjectSnapshot).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(300);
      expect(saveProjectState).toHaveBeenCalledTimes(2);
      expect(saveProjectState).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: incoming.id, global: edited.global }),
        assets
      );
      releaseRefresh();
      await switching;
      expect(actions.render().switching).toBe(false);
    } finally {
      vi.mocked(useState).mockReset();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("stops transport started during a delayed write before replacing the editor", async () => {
    const actions = setup();
    const interaction = createComposerInteraction();
    let releaseWrite!: () => void;
    vi.mocked(saveRecentProjectSnapshot).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        releaseWrite = resolve;
      })
    );
    const pending = actions.createNewProject();
    expect(actions.playback.stopPlayback).toHaveBeenCalledOnce();
    expect(interaction.startTransport("recording")).toBe(true);
    actions.playback.stopPlayback.mockImplementation(() => interaction.finishTransport("recording"));
    actions.resetProjectState.mockImplementation(() => expect(interaction.getMode()).toBe("editing"));
    releaseWrite();
    await pending;
    expect(actions.resetProjectState).toHaveBeenCalledOnce();
    expect(interaction.startTransport("recording")).toBe(true);
  });

  it("pauses autosave while cloning", async () => {
    let clone!: Promise<void>;
    const actions = setup(false, (initial) => {
      clone = initial.cloneProject("Variation");
    });
    expect(actions.autosavePaused).toBe(true);
    await clone;
  });

  it("rejects overlapping commands from the first write through refresh and releases the lock", async () => {
    const actions = setup();
    let releaseWrite!: () => void;
    let releaseRefresh!: () => void;
    const write = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const refresh = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    vi.mocked(saveRecentProjectSnapshot).mockReturnValueOnce(write);
    actions.refreshRecentProjects.mockReturnValueOnce(refresh);
    const pending = actions.cloneProject("Variation");
    const file = new File(["{}"], "song.json");
    const read = vi.spyOn(file, "text");
    await Promise.all([
      actions.cloneProject("Duplicate"),
      actions.createNewProject(),
      actions.openRecentProject("old"),
      actions.importJson(file)
    ]);
    actions.clearCurrentProject();
    expect(read).not.toHaveBeenCalled();
    expect(actions.commitProjectChange).not.toHaveBeenCalled();
    expect(saveRecentProjectSnapshot).toHaveBeenCalledOnce();
    expect(saveProjectState).not.toHaveBeenCalled();
    releaseWrite();
    await vi.waitFor(() => expect(actions.refreshRecentProjects).toHaveBeenCalledOnce());
    await actions.resetToDefaultProject();
    expect(saveProjectState).toHaveBeenCalledOnce();
    expect(actions.resetProjectState).toHaveBeenCalledOnce();
    releaseRefresh();
    await pending;
    await actions.createNewProject();
    expect(saveProjectState).toHaveBeenCalledTimes(2);
  });

  it("keeps the saved clone active and the original available when refreshing recents fails", async () => {
    const actions = setup();
    actions.refreshRecentProjects.mockRejectedValueOnce(new Error("read failed"));
    await actions.cloneProject("Variation");
    const [copy] = vi.mocked(saveProjectState).mock.calls[0]!;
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
    vi.mocked(saveProjectState).mockRejectedValueOnce(new Error("Storage full"));
    await actions.cloneProject("Variation");
    expect(actions.resetProjectState).not.toHaveBeenCalled();
    expect(actions.playback.stopPlayback).toHaveBeenCalledOnce();
    expect(actions.refreshRecentProjects).not.toHaveBeenCalled();
    expect(actions.setRuntimeError).toHaveBeenLastCalledWith(expect.objectContaining({ code: "clone_failed" }));
    await actions.cloneProject("Variation");
    expect(actions.resetProjectState).toHaveBeenCalledOnce();
  });

  it("leaves the original active if it cannot be saved to recents", async () => {
    const { cloneProject, resetProjectState, setRuntimeError } = setup();
    vi.mocked(saveRecentProjectSnapshot).mockRejectedValueOnce(new Error("Storage full"));
    await cloneProject("Alternate mix");
    expect(saveProjectState).not.toHaveBeenCalled();
    expect(resetProjectState).not.toHaveBeenCalled();
    expect(setRuntimeError).toHaveBeenCalledWith(expect.objectContaining({ code: "clone_failed" }));
  });
});
