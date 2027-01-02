import { Dispatch, MutableRefObject, SetStateAction, useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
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
import { RecentProjectSnapshot, saveProjectSwitch } from "@/lib/persistence";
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
  finishEditing: () => void;
  setWriteLocked: (locked: boolean) => void;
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
  finishEditing,
  setWriteLocked,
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
  // Project and node IDs can be reused on a round trip. Invalidate the actual import session
  // before starting a switch, even if storage later rejects it.
  const [importController, setImportController] = useState(() => new AbortController());
  const [pending, setPending] = useState<"switch" | "busy" | null>(null);
  const runExclusive = useCallback(
    async (operation: () => Promise<void>) => {
      if (commandInFlight.current) return;
      commandInFlight.current = true;
      setPending("busy");
      try {
        await operation();
      } catch (error) {
        const cause = toError(error);
        setRuntimeError(
          createSproutError({
            source: "project_lifecycle",
            code: "project_switch_failed",
            severity: "error",
            message: `Failed to switch projects. ${cause.message}`,
            error: cause
          })
        );
      } finally {
        commandInFlight.current = false;
        setPending(null);
      }
    },
    [setRuntimeError]
  );

  const refreshRecents = useCallback(
    async (activeId: string, previous?: RecentProjectSnapshot) => {
      try {
        await refreshRecentProjects(activeId);
        setRefreshFailed(false);
        setRuntimeError((current) =>
          current?.code === "recents_refresh_failed" || current?.code === "project_switch_failed" ? null : current
        );
      } catch (error) {
        // The active project is already saved. Keep its predecessor reachable even if the read fails.
        if (previous) {
          setRecentProjects((current) =>
            [previous, ...current.filter((entry) => entry.project.id !== previous.project.id)]
              .filter((entry) => entry.project.id !== activeId)
              .slice(0, RECENT_PROJECT_LIMIT)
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
      resetProjectState(nextProject, nextAssets);
      audioEngineRef.current?.replaceProject({ project: toAudioProject(nextProject), runtimeAssets: nextAssets });
    },
    [audioEngineRef, resetProjectState]
  );

  // Editing stays available during file reads and while the transaction waits
  // for IndexedDB. Snapshot the last committed render once storage is ready.
  const source = useRef({ project, assets: projectAssets });
  useLayoutEffect(() => {
    source.current = { project, assets: projectAssets };
  }, [project, projectAssets]);

  const switchToProject = useCallback(
    async (nextProject: Project, nextAssets: ProjectAssetLibrary = createEmptyProjectAssetLibrary()) => {
      setPending("switch");
      playback.stopPlayback();
      let previous: RecentProjectSnapshot;
      const activeProject = createProjectSnapshot(nextProject);
      importController.abort();
      try {
        previous = await saveProjectSwitch(
          () => {
            // Transport and editing can restart while IndexedDB waits. Finalize those edits
            // before sealing this session for the rest of the transaction.
            flushSync(() => {
              finishEditing();
              playback.stopPlayback();
            });
            // Blur can update local tab state. Let its effect queue the workspace
            // change before the lock enters the same project update queue.
            flushSync(() => setWriteLocked(true));
            return { project: createProjectSnapshot(source.current.project), assets: source.current.assets };
          },
          { project: activeProject, assets: nextAssets }
        );
        activateProjectSnapshot(activeProject, nextAssets);
      } finally {
        setWriteLocked(false);
        setImportController(new AbortController());
      }
      // Allow edits and imports in the incoming project while Recents is refreshing.
      setPending("busy");
      await refreshRecents(activeProject.id, previous);
    },
    [activateProjectSnapshot, finishEditing, importController, playback, refreshRecents, setWriteLocked]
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
    importController.abort();
    setImportController(new AbortController());
    const nextProject = createClearedProject(project);

    clearTransientComposerUi();
    commitProjectChange(() => nextProject, { actionKey: "project:clear" });
    setSelectedTrackId(nextProject.tracks[0]?.id);
  }, [clearTransientComposerUi, commitProjectChange, importController, playback, project, setSelectedTrackId]);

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

          await switchToProject(migratedState.project, migratedState.assets);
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

  const importJson = useCallback(
    (file: File) =>
      runExclusive(async () => {
        try {
          const text = await file.text();
          const importedBundle = importProjectBundleFromJson(text);
          const migratedState = hydrateProjectSnapshot(importedBundle.project, importedBundle.assets);
          const importedProject = prepareImportedProject(migratedState.project);

          setRuntimeError(null);
          // The read resumed outside the input event. Cancel any pending autosave before starting the write.
          flushSync(() => setPending("switch"));
          await switchToProject(importedProject, migratedState.assets);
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
    [runExclusive, setRuntimeError, switchToProject]
  );

  return {
    projectImportSignal: importController.signal,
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
