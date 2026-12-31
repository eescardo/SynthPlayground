import { Dispatch, MutableRefObject, SetStateAction, useCallback, useLayoutEffect, useRef, useState } from "react";
import { toAudioProject } from "@/audio/audioProject";
import { AudioEngine } from "@/audio/engine";
import {
  createClearedProject,
  createClonedProject,
  createNamedEmptyProject,
  createProjectFromDefaultTemplate,
  createProjectSnapshot,
  hydrateProjectSnapshot,
  prepareImportedProject
} from "@/lib/projectLifecycle";
import {
  RecentProjectSnapshot,
  removeRecentProjectSnapshot,
  saveProjectState,
  saveRecentProjectSnapshot
} from "@/lib/persistence";
import { RECENT_PROJECT_LIMIT } from "@/lib/projectManagement";
import { importProjectBundleFromJson } from "@/lib/projectSerde";
import { createEmptyProjectAssetLibrary } from "@/lib/sampleAssetLibrary";
import { createSproutError, SproutErrorSetter, toError } from "@/lib/sproutErrors";
import { ProjectAssetLibrary } from "@/types/assets";
import { Project } from "@/types/music";

type CommitProjectChange = (
  updater: (current: Project) => Project,
  options?: { actionKey?: string; coalesce?: boolean; skipHistory?: boolean }
) => void;

interface UseProjectLifecycleActionsArgs {
  project: Project;
  projectAssets: ProjectAssetLibrary;
  recentProjects: RecentProjectSnapshot[];
  setRecentProjects: Dispatch<SetStateAction<RecentProjectSnapshot[]>>;
  audioEngineRef: MutableRefObject<AudioEngine | null>;
  playback: {
    stopPlayback: () => void;
  };
  commitProjectChange: CommitProjectChange;
  resetProjectState: (nextProject: Project, nextAssets?: ProjectAssetLibrary) => void;
  refreshFailed: boolean;
  setRefreshFailed: (failed: boolean) => void;
  refreshRecentProjects: (activeProjectId?: string) => Promise<void>;
  setSelectedTrackId: Dispatch<SetStateAction<string | undefined>>;
  setRuntimeError: SproutErrorSetter;
  clearTransientComposerUi: () => void;
}

export const useProjectLifecycleActions = ({
  project,
  projectAssets,
  recentProjects,
  setRecentProjects,
  audioEngineRef,
  playback,
  commitProjectChange,
  resetProjectState,
  refreshRecentProjects,
  refreshFailed,
  setRefreshFailed,
  setSelectedTrackId,
  setRuntimeError,
  clearTransientComposerUi
}: UseProjectLifecycleActionsArgs) => {
  // The ref also covers a second command arriving before React renders the disabled controls.
  const commandInFlight = useRef(false);
  const [pending, setPending] = useState<"switch" | "busy" | null>(null);
  const runExclusive = useCallback(async (operation: () => Promise<void>) => {
    if (commandInFlight.current) return;
    commandInFlight.current = true;
    setPending("busy");
    try {
      await operation();
    } finally {
      commandInFlight.current = false;
      setPending(null);
    }
  }, []);

  const refreshRecents = useCallback(
    async (activeId: string, previous?: RecentProjectSnapshot) => {
      try {
        await refreshRecentProjects(activeId);
        setRefreshFailed(false);
        setRuntimeError((current) => (current?.code === "recents_refresh_failed" ? null : current));
      } catch (error) {
        // The active project is already saved. Keep its predecessor reachable even if the read fails.
        if (previous) {
          setRecentProjects((current) =>
            [previous, ...current.filter((entry) => entry.project.id !== previous.project.id)]
              .slice(0, RECENT_PROJECT_LIMIT)
              .filter((entry) => entry.project.id !== activeId)
          );
        }
        setRefreshFailed(true);
        setRuntimeError(
          createSproutError({
            source: "project_lifecycle",
            code: "recents_refresh_failed",
            severity: "warning",
            message: `${previous ? "Project saved. " : ""}Couldn’t refresh recent projects. Retry from the Projects menu.`,
            error: toError(error)
          })
        );
      }
    },
    [refreshRecentProjects, setRecentProjects, setRefreshFailed, setRuntimeError]
  );

  const activateProjectSnapshot = useCallback(
    (nextProject: Project, nextAssets: ProjectAssetLibrary = createEmptyProjectAssetLibrary()) => {
      clearTransientComposerUi();
      resetProjectState(nextProject, nextAssets);
      setSelectedTrackId(nextProject.tracks[0]?.id);
      audioEngineRef.current?.replaceProject({ project: toAudioProject(nextProject), runtimeAssets: nextAssets });
    },
    [audioEngineRef, clearTransientComposerUi, resetProjectState, setSelectedTrackId]
  );

  const switchToProject = useCallback(
    async (
      nextProject: Project,
      nextAssets: ProjectAssetLibrary = createEmptyProjectAssetLibrary(),
      removeRecentId?: string
    ) => {
      setPending("switch");
      playback.stopPlayback();
      const previous = { project: createProjectSnapshot(project), assets: projectAssets };
      await saveRecentProjectSnapshot(previous.project, previous.assets);
      if (removeRecentId) await removeRecentProjectSnapshot(removeRecentId);
      const activeProject = createProjectSnapshot(nextProject);
      await saveProjectState(activeProject, nextAssets);
      activateProjectSnapshot(activeProject, nextAssets);
      // Edits now belong to the incoming project. Only project commands still need the lock.
      setPending("busy");
      await refreshRecents(activeProject.id, previous);
    },
    [activateProjectSnapshot, playback, project, projectAssets, refreshRecents]
  );

  const createNewProject = useCallback(
    () =>
      runExclusive(async () => {
        const nextProject = createNamedEmptyProject([
          project.name,
          ...recentProjects.map(({ project: recentProject }) => recentProject.name)
        ]);
        await switchToProject(nextProject);
      }),
    [project.name, recentProjects, runExclusive, switchToProject]
  );

  const cloneProject = useCallback(
    (name: string) =>
      runExclusive(async () => {
        if (!name.trim()) return;
        try {
          setRuntimeError(null);
          await switchToProject(createClonedProject(project, name), projectAssets);
        } catch (error) {
          const cause = toError(error);
          setRuntimeError(
            createSproutError({
              source: "project_lifecycle",
              code: "clone_failed",
              severity: "error",
              message: `Failed to clone project. ${cause.message}`,
              error: cause
            })
          );
        }
      }),
    [project, projectAssets, runExclusive, setRuntimeError, switchToProject]
  );

  const clearCurrentProject = useCallback(() => {
    if (commandInFlight.current) return;
    playback.stopPlayback();
    const nextProject = createClearedProject(project);

    clearTransientComposerUi();
    commitProjectChange(() => nextProject, { actionKey: "project:clear" });
    setSelectedTrackId(nextProject.tracks[0]?.id);
  }, [clearTransientComposerUi, commitProjectChange, playback, project, setSelectedTrackId]);

  const createDefaultTemplateProject = useCallback(
    () => runExclusive(() => switchToProject(createProjectFromDefaultTemplate())),
    [runExclusive, switchToProject]
  );

  const openRecentProject = useCallback(
    (projectId: string) =>
      runExclusive(async () => {
        const recentProject = recentProjects.find(({ project: candidate }) => candidate.id === projectId);
        if (!recentProject) {
          return;
        }

        try {
          const migratedState = hydrateProjectSnapshot(recentProject.project, recentProject.assets);

          await switchToProject(migratedState.project, migratedState.assets, projectId);
        } catch (error) {
          const cause = toError(error);
          setRuntimeError(
            createSproutError({
              source: "project_lifecycle",
              code: "open_recent_failed",
              severity: "error",
              message: `Failed to open recent project. ${cause.message}`,
              error: cause,
              details: { phase: "open_recent_project" }
            })
          );
        }
      }),
    [recentProjects, runExclusive, setRuntimeError, switchToProject]
  );

  // The editor stays live while file.text() runs. Switch from the latest committed render.
  const latestSwitch = useRef(switchToProject);
  useLayoutEffect(() => {
    latestSwitch.current = switchToProject;
  }, [switchToProject]);

  const importJson = useCallback(
    (file: File) =>
      runExclusive(async () => {
        try {
          const text = await file.text();
          const importedBundle = importProjectBundleFromJson(text);
          const migratedState = hydrateProjectSnapshot(importedBundle.project, importedBundle.assets);
          const importedProject = prepareImportedProject(migratedState.project);

          setRuntimeError(null);
          await latestSwitch.current(importedProject, migratedState.assets);
        } catch (error) {
          const cause = toError(error);
          const message = cause.message || "Unknown error.";
          setRuntimeError(
            createSproutError({
              source: "project_lifecycle",
              code: "import_failed",
              severity: "error",
              message: `Failed to import project "${file.name}". ${message}`,
              error: cause,
              details: { fileName: file.name, phase: "import_project" }
            })
          );
        }
      }),
    [runExclusive, setRuntimeError]
  );

  return {
    switching: pending !== null,
    autosavePaused: pending === "switch",
    retryRecentProjects: refreshFailed ? () => runExclusive(() => refreshRecents(project.id)) : undefined,
    clearCurrentProject,
    cloneProject,
    createNewProject,
    importJson,
    openRecentProject,
    resetToDefaultProject: createDefaultTemplateProject
  };
};
