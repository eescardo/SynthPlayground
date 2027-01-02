"use client";

import { Dispatch, SetStateAction, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { createProjectSnapshot, hydrateProjectSnapshot } from "@/lib/projectLifecycle";
import { useActiveProject } from "./useActiveProject";
import { createDefaultProject } from "@/lib/patch/presets";
import {
  loadProjectState,
  loadRecentProjectSnapshots,
  RecentProjectSnapshot,
  saveProjectState
} from "@/lib/persistence";
import { createEmptyProjectAssetLibrary } from "@/lib/sampleAssetLibrary";
import { createSproutError, SproutError, SproutErrorSetter, toError } from "@/lib/sproutErrors";
import { ProjectAssetLibrary } from "@/types/assets";
import { Project } from "@/types/music";

export async function loadBootstrapState() {
  // A Recents outage must never put the default project on the active autosave path.
  const [savedState, recents] = await Promise.all([loadProjectState(), loadRecentProjectSnapshots().catch(toError)]);
  const migratedState = savedState
    ? hydrateProjectSnapshot(savedState.project, savedState.assets)
    : { project: createDefaultProject(), assets: createEmptyProjectAssetLibrary() };
  return {
    migratedState,
    hasSavedProject: Boolean(savedState),
    recentProjects:
      recents instanceof Error ? [] : recents.filter(({ project }) => project.id !== migratedState.project.id),
    recentsError: recents instanceof Error ? recents : null
  };
}

export function useAppBootstrap({
  setRecentProjects,
  setRefreshFailed
}: {
  setRefreshFailed: (failed: boolean) => void;
  setRecentProjects: Dispatch<SetStateAction<RecentProjectSnapshot[]>>;
}) {
  const [runtimeError, setRuntimeErrorState] = useState<SproutError | null>(null);
  const activeProject = useActiveProject();
  const { resetProjectState } = activeProject;
  const setRuntimeError = useCallback<SproutErrorSetter>((value) => {
    setRuntimeErrorState((previous) => (typeof value === "function" ? value(previous) : value));
  }, []);

  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        const { migratedState, hasSavedProject, recentProjects, recentsError } = await loadBootstrapState();
        if (cancelled) {
          return;
        }
        if (hasSavedProject) {
          saveProjectState(migratedState.project, migratedState.assets).catch(() => {
            // ignore migration save failures
          });
        }
        resetProjectState(migratedState.project, migratedState.assets);
        setRecentProjects(recentProjects);
        setRefreshFailed(Boolean(recentsError));
        if (recentsError) {
          setRuntimeError(
            createSproutError({
              source: "project_bootstrap",
              code: "recents_refresh_failed",
              severity: "warning",
              message: "Couldn’t load recent projects. Retry from the Projects menu.",
              error: recentsError
            })
          );
        }
      } catch (error) {
        const cause = toError(error);
        if (cancelled) {
          return;
        }
        resetProjectState(createDefaultProject());
        setRecentProjects([]);
        setRuntimeError(
          createSproutError({
            source: "project_bootstrap",
            code: "load_saved_project_failed",
            severity: "error",
            message: `Failed to load the saved project. Loaded the default project instead. ${cause.message}`,
            error: cause,
            details: { phase: "load_saved_project" }
          })
        );
      }
    };

    void boot();

    return () => {
      cancelled = true;
    };
  }, [resetProjectState, setRecentProjects, setRefreshFailed, setRuntimeError]);

  return {
    ...activeProject,
    ready: activeProject.revision > 0,
    runtimeError,
    setRuntimeError
  };
}

// Cancel the outgoing project's delayed write before a switch and resume even after a failed switch.
export function useProjectAutosave(project: Project, assets: ProjectAssetLibrary, enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      saveProjectState(createProjectSnapshot(project), assets).catch(() => {
        // ignore autosave errors
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [project, assets, enabled]);
}
