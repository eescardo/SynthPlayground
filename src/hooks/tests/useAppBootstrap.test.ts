import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { loadBootstrapState, useProjectAutosave } from "@/hooks/app/useAppBootstrap";
import { createDefaultProject } from "@/lib/patch/presets";
import { loadProjectState, loadRecentProjectSnapshots, saveProjectState } from "@/lib/persistence";
import { createClonedProject } from "@/lib/projectLifecycle";
import type { ProjectAssetLibrary } from "@/types/assets";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useLayoutEffect: (effect: () => void) => effect()
}));

vi.mock("@/lib/persistence", () => ({
  loadProjectState: vi.fn(),
  loadRecentProjectSnapshots: vi.fn(),
  saveProjectState: vi.fn()
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps the active clone and its samples through reload and autosave while Recents is unavailable", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { setTimeout, clearTimeout });
  const original = createDefaultProject();
  const project = createClonedProject(original, "Alternate mix");
  const assets: ProjectAssetLibrary = {
    samplePlayerById: {
      kick: { version: 2, name: "kick.wav", sampleRate: 48000, samples: new Float32Array([0, 0.5]) }
    }
  };
  vi.mocked(loadProjectState).mockResolvedValue({ project, assets });
  vi.mocked(loadRecentProjectSnapshots).mockRejectedValueOnce(new Error("Recents offline"));
  vi.mocked(saveProjectState).mockResolvedValue(undefined);

  const boot = await loadBootstrapState();
  expect(boot.recentsError?.message).toBe("Recents offline");
  expect(boot.recentProjects).toEqual([]);
  expect(boot.hasSavedProject).toBe(true);
  function Probe() {
    useProjectAutosave(boot.migratedState.project, boot.migratedState.assets, true);
    return null;
  }
  renderToString(createElement(Probe));
  await vi.advanceTimersByTimeAsync(300);
  expect(saveProjectState).toHaveBeenCalledWith(
    expect.objectContaining({ id: project.id, name: project.name }),
    assets
  );

  const previous = { project: original, assets };
  vi.mocked(loadRecentProjectSnapshots).mockResolvedValueOnce([previous, { project, assets }]);
  const recovered = await loadBootstrapState();
  expect(recovered.recentsError).toBeNull();
  expect(recovered.recentProjects).toEqual([previous]);
});
