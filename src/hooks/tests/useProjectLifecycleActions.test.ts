import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectLifecycleActions } from "@/hooks/useProjectLifecycleActions";
import { createDefaultProject } from "@/lib/patch/presets";
import { saveProjectState, saveRecentProjectSnapshot } from "@/lib/persistence";
import type { ProjectAssetLibrary } from "@/types/assets";

vi.mock("@/lib/persistence", () => ({
  saveProjectState: vi.fn(),
  saveRecentProjectSnapshot: vi.fn()
}));

function setup() {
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
    recentProjects: [],
    audioEngineRef: { current: null },
    playback: { stopPlayback: vi.fn() },
    commitProjectChange: vi.fn(),
    resetProjectState: vi.fn(),
    refreshRecentProjects: vi.fn(),
    setSelectedTrackId: vi.fn(),
    setRuntimeError: vi.fn(),
    clearTransientComposerUi: vi.fn()
  };
  let actions!: ReturnType<typeof useProjectLifecycleActions>;
  function Probe() {
    actions = useProjectLifecycleActions(options);
    return null;
  }
  renderToString(createElement(Probe));
  return { ...options, ...actions };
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

  it("leaves the original active if it cannot be saved to recents", async () => {
    const { cloneProject, resetProjectState, setRuntimeError } = setup();
    vi.mocked(saveRecentProjectSnapshot).mockRejectedValueOnce(new Error("Storage full"));
    await cloneProject("Alternate mix");
    expect(saveProjectState).not.toHaveBeenCalled();
    expect(resetProjectState).not.toHaveBeenCalled();
    expect(setRuntimeError).toHaveBeenCalledWith(expect.objectContaining({ code: "clone_failed" }));
  });
});
