"use client";

import { createContext, useContext } from "react";
import type { ComposerControllerProps } from "./ComposerController";
import type { UsePatchWorkspaceControllerOptions } from "@/hooks/patch/usePatchWorkspaceController";

interface ProjectEditorContextValue {
  composerControllerProps: ComposerControllerProps;
  patchWorkspaceControllerProps: UsePatchWorkspaceControllerOptions;
}

export const ProjectEditorContext = createContext<ProjectEditorContextValue | null>(null);

export const useProjectEditor = () => {
  const context = useContext(ProjectEditorContext);
  if (!context) {
    throw new Error("useProjectEditor must be used within ProjectEditor.");
  }
  return context;
};
