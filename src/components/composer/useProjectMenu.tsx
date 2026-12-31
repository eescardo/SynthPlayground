"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { CloneProjectDialog } from "@/components/composer/CloneProjectDialog";
import type { ProjectMenuModel } from "@/components/composer/ProjectsMenu";
import type { RecentProjectSnapshot } from "@/lib/persistence";

interface ProjectMenuOptions {
  releaseHeldNotes: () => void;
  recentProjects: RecentProjectSnapshot[];
  projectName: string;
  cloneDisabled: boolean;
  switching: boolean;
  retryRecentProjects?: () => Promise<void>;
  cloneProject: (name: string) => Promise<void>;
  createNewProject: () => Promise<void>;
  exportJson: () => void;
  openRecentProject: (projectId: string) => Promise<void>;
  resetToDefaultProject: () => Promise<void>;
  importJson: (file: File) => Promise<void>;
}

// AppRoot outlives both workspace routes. Keep the modal and its shortcut guard here
// so history navigation can replace the trigger without interrupting a pending clone.
export function useProjectMenu(options: ProjectMenuOptions) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [cloneOpen, setCloneOpen] = useState(false);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!cloneOpen && restoreFocus.current) {
      restoreFocus.current = false;
      triggerRef.current?.focus();
    }
  }, [cloneOpen]);

  const projectMenuProps: ProjectMenuModel = {
    triggerRef,
    importInputRef,
    cloneOpen,
    onOpenMenu: options.releaseHeldNotes,
    onRequestClone: () => {
      options.releaseHeldNotes();
      setCloneOpen(true);
    },
    recentProjects: options.recentProjects,
    projectName: options.projectName,
    cloneDisabled: options.cloneDisabled,
    switching: options.switching,
    onRetryRecentProjects: options.retryRecentProjects,
    onNewProject: options.createNewProject,
    onExportJson: options.exportJson,
    onImportJson: () => importInputRef.current?.click(),
    onOpenRecentProject: options.openRecentProject,
    onResetToDefaultProject: options.resetToDefaultProject,
    onImportFile: options.importJson
  };
  const cloneDialog = cloneOpen && (
    <CloneProjectDialog
      triggerRef={triggerRef}
      projectName={options.projectName}
      recentProjects={options.recentProjects}
      cloneDisabled={options.cloneDisabled}
      switching={options.switching}
      onCloneProject={options.cloneProject}
      onClose={() => {
        restoreFocus.current = true;
        setCloneOpen(false);
      }}
    />
  );
  return { projectMenuProps, cloneDialog };
}
