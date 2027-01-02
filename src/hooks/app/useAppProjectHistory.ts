"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import { redoHistory, undoHistory, type HistoryState } from "@/lib/history";
import { freezeProjectSnapshot } from "@/lib/projectImmutability";
import type { Project } from "@/types/music";

interface UseAppProjectHistoryOptions {
  setProjectHistory: Dispatch<SetStateAction<HistoryState<Project>>>;
}

export function useAppProjectHistory({ setProjectHistory }: UseAppProjectHistoryOptions) {
  const undoProject = useCallback(() => {
    setProjectHistory((prev) => {
      const next = undoHistory(prev);
      if (next === prev) {
        return prev;
      }
      return {
        ...next,
        current: freezeProjectSnapshot({
          ...next.current,
          ui: {
            ...prev.current.ui,
            patchWorkspace: next.current.ui.patchWorkspace
          }
        })
      };
    });
  }, [setProjectHistory]);

  const redoProject = useCallback(() => {
    setProjectHistory((prev) => {
      const next = redoHistory(prev);
      if (next === prev) {
        return prev;
      }
      return {
        ...next,
        current: freezeProjectSnapshot({
          ...next.current,
          ui: {
            ...prev.current.ui,
            patchWorkspace: next.current.ui.patchWorkspace
          }
        })
      };
    });
  }, [setProjectHistory]);

  return { undoProject, redoProject };
}
