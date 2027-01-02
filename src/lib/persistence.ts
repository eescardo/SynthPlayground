import { openDB } from "idb";
import { RecentProjectSummary, removeRecentProjectSummary, upsertRecentProjectSummary } from "@/lib/projectManagement";
import { Project } from "@/types/music";
import { ProjectAssetLibrary } from "@/types/assets";
import { createEmptyProjectAssetLibrary } from "@/lib/sampleAssetLibrary";

const DB_NAME = "synth-playground";
const DB_VERSION = 3;
const PROJECT_STORE = "projects";
const ACTIVE_PROJECT_KEY = "active";
const ASSET_STORE = "project_assets";
const ACTIVE_PROJECT_ASSETS_KEY = "active_assets";
const PROJECT_META_STORE = "project_meta";
const RECENT_PROJECT_META_KEY = "recent_projects";

const recentProjectKey = (projectId: string) => `recent:${projectId}`;

export interface RecentProjectSnapshot {
  project: Project;
  assets: ProjectAssetLibrary;
}

interface SynthDb {
  projects: {
    key: string;
    value: Project;
  };
  project_assets: {
    key: string;
    value: ProjectAssetLibrary;
  };
  project_meta: {
    key: string;
    value: RecentProjectSummary[];
  };
}

let dbPromise: ReturnType<typeof openDB<SynthDb>> | null = null;

const getDb = () => {
  if (!dbPromise) {
    dbPromise = openDB<SynthDb>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(PROJECT_STORE)) {
          db.createObjectStore(PROJECT_STORE);
        }
        if (!db.objectStoreNames.contains(ASSET_STORE)) {
          db.createObjectStore(ASSET_STORE);
        }
        if (!db.objectStoreNames.contains(PROJECT_META_STORE)) {
          db.createObjectStore(PROJECT_META_STORE);
        }
      }
    });
  }
  return dbPromise;
};

const loadRecentProjectSummaries = async (db: Awaited<ReturnType<typeof getDb>>): Promise<RecentProjectSummary[]> => {
  return (await db.get(PROJECT_META_STORE, RECENT_PROJECT_META_KEY)) ?? [];
};

export const saveActiveProject = async (project: Project): Promise<void> => {
  const db = await getDb();
  await db.put(PROJECT_STORE, project, ACTIVE_PROJECT_KEY);
};

export const saveActiveProjectAssets = async (assets: ProjectAssetLibrary, signal: AbortSignal): Promise<void> => {
  const db = await getDb();
  if (signal.aborted) throw new DOMException("Import canceled", "AbortError");
  const tx = db.transaction([ASSET_STORE], "readwrite");
  const cancel = () => {
    try {
      tx.abort();
    } catch {
      // IndexedDB may already have committed before delivering the completion event.
    }
  };
  signal.addEventListener("abort", cancel);
  try {
    await Promise.all([tx.objectStore(ASSET_STORE).put(assets, ACTIVE_PROJECT_ASSETS_KEY), tx.done]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
};

export const saveProjectState = async (project: Project, assets: ProjectAssetLibrary): Promise<void> => {
  const db = await getDb();
  const tx = db.transaction([PROJECT_STORE, ASSET_STORE], "readwrite");
  await Promise.all([
    tx.objectStore(PROJECT_STORE).put(project, ACTIVE_PROJECT_KEY),
    tx.objectStore(ASSET_STORE).put(assets, ACTIVE_PROJECT_ASSETS_KEY),
    tx.done
  ]);
};

export const loadProjectState = async (): Promise<{ project: Project; assets: ProjectAssetLibrary } | null> => {
  const db = await getDb();
  const project = (await db.get(PROJECT_STORE, ACTIVE_PROJECT_KEY)) ?? null;
  if (!project) {
    return null;
  }
  const assets = (await db.get(ASSET_STORE, ACTIVE_PROJECT_ASSETS_KEY)) ?? createEmptyProjectAssetLibrary();
  return { project, assets };
};

export const loadRecentProjectSnapshots = async (): Promise<RecentProjectSnapshot[]> => {
  const db = await getDb();
  const summaries = await loadRecentProjectSummaries(db);
  const snapshots = await Promise.all(
    summaries.map(async (summary) => {
      const [project, assets] = await Promise.all([
        db.get(PROJECT_STORE, recentProjectKey(summary.id)),
        db.get(ASSET_STORE, recentProjectKey(summary.id))
      ]);

      if (!project) {
        return null;
      }

      return {
        project,
        assets: assets ?? createEmptyProjectAssetLibrary()
      };
    })
  );

  const validSnapshots = snapshots.filter((snapshot): snapshot is RecentProjectSnapshot => snapshot !== null);
  if (validSnapshots.length !== summaries.length) {
    await db.put(
      PROJECT_META_STORE,
      validSnapshots.map(({ project }) => ({ id: project.id, name: project.name, updatedAt: project.updatedAt })),
      RECENT_PROJECT_META_KEY
    );
  }

  return validSnapshots;
};

// Commit the switch, including any eviction, as one unit. A failed active write
// must leave the previous active project and every recent project recoverable.
export const saveProjectSwitch = async (
  getPrevious: () => RecentProjectSnapshot,
  active: RecentProjectSnapshot
): Promise<RecentProjectSnapshot> => {
  const db = await getDb();
  const tx = db.transaction([PROJECT_STORE, ASSET_STORE, PROJECT_META_STORE], "readwrite");
  const projects = tx.objectStore(PROJECT_STORE);
  const assets = tx.objectStore(ASSET_STORE);
  const meta = tx.objectStore(PROJECT_META_STORE);
  try {
    const current = (await meta.get(RECENT_PROJECT_META_KEY)) ?? [];
    // Stage potentially large incoming assets before taking the outgoing editor snapshot.
    await projects.put(active.project, ACTIVE_PROJECT_KEY);
    await assets.put(active.assets, ACTIVE_PROJECT_ASSETS_KEY);
    const previous = getPrevious();
    // Opening a recent frees its slot before the limit is applied.
    const next = upsertRecentProjectSummary(removeRecentProjectSummary(current, active.project.id), previous.project);
    const previousKey = recentProjectKey(previous.project.id);
    await projects.put(previous.project, previousKey);
    await assets.put(previous.assets, previousKey);
    await meta.put(next, RECENT_PROJECT_META_KEY);
    for (const entry of current) {
      if (next.some(({ id }) => id === entry.id)) continue;
      await projects.delete(recentProjectKey(entry.id));
      await assets.delete(recentProjectKey(entry.id));
    }
    await tx.done;
    return previous;
  } catch (error) {
    // Synchronous exceptions such as DataCloneError do not abort IndexedDB automatically.
    try {
      tx.abort();
    } catch {
      // The transaction may already have aborted on a failed request.
    }
    await tx.done.catch(() => undefined);
    throw error;
  }
};
