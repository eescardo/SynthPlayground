import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectAssetLibrary } from "@/types/assets";
import { Project } from "@/types/music";

const { openDBMock } = vi.hoisted(() => ({
  openDBMock: vi.fn()
}));

vi.mock("idb", () => ({
  openDB: openDBMock
}));

type StoreName = "projects" | "project_assets" | "project_meta";

const createProject = (overrides: Partial<Project> = {}): Project => ({
  id: "project_1",
  name: "Project One",
  global: {
    sampleRate: 48000,
    tempo: 122,
    meter: "4/4",
    gridBeats: 0.25,
    loop: []
  },
  tracks: [],
  patches: [],
  masterFx: {
    compressorEnabled: false,
    limiterEnabled: true,
    makeupGain: 0
  },
  ui: {
    patchWorkspace: {
      tabs: []
    }
  },
  createdAt: 1,
  updatedAt: 1,
  ...overrides
});

const createAssets = (overrides: Partial<ProjectAssetLibrary> = {}): ProjectAssetLibrary => ({
  samplePlayerById: {
    sampleAsset_1: {
      version: 2,
      name: "sample.wav",
      sampleRate: 48000,
      samples: new Float32Array([0, 0.5])
    },
    ...overrides.samplePlayerById
  }
});

const createMockDb = (failKey?: string, onPut?: () => void) => {
  const stores: Record<StoreName, Map<string, unknown>> = {
    projects: new Map(),
    project_assets: new Map(),
    project_meta: new Map()
  };

  const db = {
    stores,
    put: vi.fn(async (store: StoreName, value: unknown, key: string) => {
      stores[store].set(key, value);
      return key;
    }),
    get: vi.fn(async (store: StoreName, key: string) => stores[store].get(key)),
    delete: vi.fn(async (store: StoreName, key: string) => {
      stores[store].delete(key);
    }),
    transaction: vi.fn((storeNames: StoreName[]) => {
      const staged = structuredClone(stores);
      let aborted = false;
      return {
        objectStore: (store: StoreName) => ({
          get: async (key: string) => staged[store].get(key),
          delete: async (key: string) => staged[store].delete(key),
          put: (value: unknown, key: string) => {
            if (key === failKey) throw new Error("Simulated write failure");
            staged[store].set(key, value);
            onPut?.();
            return Promise.resolve(key);
          }
        }),
        abort: vi.fn(() => {
          aborted = true;
        }),
        get done() {
          if (aborted) return Promise.reject(new Error("Aborted"));
          for (const store of storeNames) stores[store] = staged[store];
          return Promise.resolve();
        }
      };
    })
  };
  return db;
};

describe("persistence", () => {
  beforeEach(() => {
    vi.resetModules();
    openDBMock.mockReset();
  });

  it("saves the active project without rewriting active assets", async () => {
    const db = createMockDb();
    openDBMock.mockResolvedValue(db);
    const { saveActiveProject } = await import("@/lib/persistence");
    const project = createProject();

    await saveActiveProject(project);

    expect(db.put).toHaveBeenCalledOnce();
    expect(db.put).toHaveBeenCalledWith("projects", project, "active");
    expect(db.stores.projects.get("active")).toBe(project);
    expect(db.stores.project_assets.has("active_assets")).toBe(false);
  });

  it("saves active assets without rewriting the active project", async () => {
    const db = createMockDb();
    openDBMock.mockResolvedValue(db);
    const { saveActiveProjectAssets } = await import("@/lib/persistence");
    const assets = createAssets();

    await saveActiveProjectAssets(assets, new AbortController().signal);

    expect(db.transaction).toHaveBeenCalledWith(["project_assets"], "readwrite");
    expect(db.stores.project_assets.get("active_assets")).toBe(assets);
    expect(db.stores.projects.has("active")).toBe(false);
  });

  it("cancels both queued and in-flight asset writes when the switch starts", async () => {
    const active = new AbortController();
    const db = createMockDb(undefined, () => active.abort());
    openDBMock.mockResolvedValue(db);
    const { saveActiveProjectAssets } = await import("@/lib/persistence");
    const queued = new AbortController();
    const pending = saveActiveProjectAssets(createAssets(), queued.signal);
    queued.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(db.transaction).not.toHaveBeenCalled();

    await expect(saveActiveProjectAssets(createAssets(), active.signal)).rejects.toThrow("Aborted");
    expect(db.stores.project_assets.has("active_assets")).toBe(false);
  });

  it("keeps the combined active save and load behavior", async () => {
    const db = createMockDb();
    openDBMock.mockResolvedValue(db);
    const { loadProjectState, saveProjectState } = await import("@/lib/persistence");
    const project = createProject();
    const assets = createAssets();

    await saveProjectState(project, assets);

    expect(db.transaction).toHaveBeenCalledWith(["projects", "project_assets"], "readwrite");
    expect(db.stores.projects.get("active")).toEqual(project);
    expect(db.stores.project_assets.get("active_assets")).toEqual(assets);
    await expect(loadProjectState()).resolves.toEqual({ project, assets });
  });

  const snapshot = (id: string) => ({ project: createProject({ id, name: id }), assets: createAssets() });
  const seedFullRecents = (db: ReturnType<typeof createMockDb>) => {
    const entries = Array.from({ length: 8 }, (_, i) => snapshot("p" + i));
    for (const entry of entries) {
      db.stores.projects.set("recent:" + entry.project.id, entry.project);
      db.stores.project_assets.set("recent:" + entry.project.id, entry.assets);
    }
    db.stores.project_meta.set(
      "recent_projects",
      entries.map(({ project: { id, name, updatedAt } }) => ({ id, name, updatedAt }))
    );
    db.stores.projects.set("active", snapshot("source").project);
    db.stores.project_assets.set("active_assets", createAssets());
  };

  it.each(["recent:source", "recent_projects", "active", "active_assets"])(
    "rolls back every store if %s fails with eight recents",
    async (failKey) => {
      const db = createMockDb(failKey);
      seedFullRecents(db);
      const before = structuredClone(db.stores);
      openDBMock.mockResolvedValue(db);
      const { saveProjectSwitch, loadRecentProjectSnapshots } = await import("@/lib/persistence");
      await expect(saveProjectSwitch(() => snapshot("source"), snapshot("clone"))).rejects.toThrow(
        "Simulated write failure"
      );
      expect(db.transaction.mock.results[0].value.abort).toHaveBeenCalledOnce();
      expect(db.stores).toEqual(before);
      expect(await loadRecentProjectSnapshots()).toHaveLength(8);
    }
  );

  it("includes edits made while writing the incoming project in the outgoing snapshot", async () => {
    let source = snapshot("source");
    const db = createMockDb(undefined, () => {
      source = { ...source, project: { ...source.project, name: "Edited while switching" } };
    });
    openDBMock.mockResolvedValue(db);
    const { saveProjectSwitch, loadRecentProjectSnapshots } = await import("@/lib/persistence");
    await saveProjectSwitch(() => source, snapshot("destination"));
    expect(await loadRecentProjectSnapshots()).toEqual([source]);
  });

  it.each(["clone", "p3"])("only evicts when necessary while activating %s", async (id) => {
    const db = createMockDb();
    seedFullRecents(db);
    openDBMock.mockResolvedValue(db);
    const { saveProjectSwitch, loadRecentProjectSnapshots, loadProjectState } = await import("@/lib/persistence");
    await saveProjectSwitch(() => snapshot("source"), snapshot(id));
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(await loadProjectState()).toEqual(snapshot(id));
    const recent = await loadRecentProjectSnapshots();
    expect(recent.map((entry) => entry.project.id)).toEqual(
      ["source", "p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"].filter((x) => x !== id).slice(0, 8)
    );
    const removed = id === "clone" ? "p7" : id;
    expect(db.stores.projects.has("recent:" + removed)).toBe(false);
    expect(db.stores.project_assets.has("recent:" + removed)).toBe(false);
    expect(recent[0]).toEqual(snapshot("source"));
  });
});
