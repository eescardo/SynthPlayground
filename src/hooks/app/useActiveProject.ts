"use client";

import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import { createHistory, type HistoryState } from "@/lib/history";
import { createEmptyProject } from "@/lib/patch/presets";
import { freezeProjectSnapshot } from "@/lib/projectImmutability";
import { createEmptyProjectAssetLibrary } from "@/lib/sampleAssetLibrary";
import type { ProjectAssetLibrary } from "@/types/assets";
import type { Project } from "@/types/music";

interface Session {
  revision: number;
  writeLocked: boolean;
  history: HistoryState<Project>;
  assets: ProjectAssetLibrary;
  selectedTrackId: string | undefined;
}

function openSession(revision: number, project: Project, assets: ProjectAssetLibrary): Session {
  const history = createHistory(project);
  return {
    revision,
    writeLocked: false,
    history: { ...history, current: freezeProjectSnapshot(history.current) },
    assets,
    selectedTrackId: project.tracks[0]?.id
  };
}

// Compare inside the state update. Even an already queued update, a cleanup
// function or a callback from a previous visit to the same project can run late.
function useSessionSetter<K extends Exclude<keyof Session, "revision">>(
  setSession: Dispatch<SetStateAction<Session>>,
  revision: number,
  field: K
): Dispatch<SetStateAction<Session[K]>> {
  return useCallback(
    (update) => {
      setSession((current) => {
        if (current.revision !== revision || (current.writeLocked && field !== "writeLocked")) return current;
        const next = typeof update === "function" ? update(current[field]) : update;
        return Object.is(next, current[field]) ? current : { ...current, [field]: next };
      });
    },
    [field, revision, setSession]
  );
}

export function useActiveProject() {
  const [session, setSession] = useState(() => openSession(0, createEmptyProject(), createEmptyProjectAssetLibrary()));
  const resetProjectState = useCallback((project: Project, assets = createEmptyProjectAssetLibrary()) => {
    setSession((previous) => openSession(previous.revision + 1, project, assets));
  }, []);

  return {
    revision: session.revision,
    writeLocked: session.writeLocked,
    setWriteLocked: useSessionSetter(setSession, session.revision, "writeLocked"),
    project: session.history.current,
    projectAssets: session.assets,
    selectedTrackId: session.selectedTrackId,
    setProjectHistory: useSessionSetter(setSession, session.revision, "history"),
    setProjectAssets: useSessionSetter(setSession, session.revision, "assets"),
    setSelectedTrackId: useSessionSetter(setSession, session.revision, "selectedTrackId"),
    resetProjectState
  };
}
