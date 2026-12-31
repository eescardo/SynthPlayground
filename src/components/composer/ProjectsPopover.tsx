"use client";

import { useState } from "react";
import type { ProjectMenuModel } from "@/components/composer/ProjectsMenu";
import { createAvailableProjectName } from "@/lib/projectManagement";

interface ProjectsPopoverProps extends ProjectMenuModel {
  onClose: () => void;
}

export function ProjectsPopover({
  projectName,
  cloneDisabled,
  onCloneProject,
  importInputRef,
  recentProjects,
  onNewProject,
  onExportJson,
  onImportJson,
  onOpenRecentProject,
  onResetToDefaultProject,
  onImportFile,
  onClose
}: ProjectsPopoverProps) {
  const [cloneName, setCloneName] = useState<string | null>(null);
  const runAction = (action: () => void) => {
    action();
    onClose();
  };

  if (cloneName !== null) {
    return (
      <form
        className="projects-popover projects-clone"
        role="dialog"
        aria-label="Clone project"
        onPointerDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (cloneName.trim() && !cloneDisabled) runAction(() => onCloneProject(cloneName.trim()));
        }}
      >
        <label className="projects-popover-title" htmlFor="clone-name">
          Name your clone
        </label>
        <input
          id="clone-name"
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          value={cloneName}
          onChange={(event) => setCloneName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") event.stopPropagation();
          }}
        />
        <div className="projects-clone-actions">
          <button type="button" className="secondary-action" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!cloneName.trim() || cloneDisabled}>
            Clone
          </button>
        </div>
      </form>
    );
  }

  return (
    <div
      className="projects-popover"
      role="dialog"
      aria-label="Project actions"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span className="projects-popover-title">Sprout Projects</span>
      <button type="button" onClick={() => runAction(onNewProject)}>
        New
      </button>
      <button type="button" onClick={() => runAction(onResetToDefaultProject)}>
        New From Template
      </button>
      <button
        type="button"
        disabled={cloneDisabled}
        title={cloneDisabled ? "Stop recording before cloning" : undefined}
        onClick={() => {
          const names = recentProjects.map(({ project }) => project.name);
          setCloneName(createAvailableProjectName(names, `${projectName} (Copy)`));
        }}
      >
        Clone
      </button>
      <div className="timeline-actions-popover-divider" aria-hidden="true" />
      <button type="button" onClick={() => runAction(onExportJson)}>
        Export
      </button>
      <button type="button" onClick={onImportJson}>
        Import
      </button>
      {recentProjects.length > 0 && (
        <>
          <div className="timeline-actions-popover-divider" aria-hidden="true" />
          <div className="projects-popover-recent-list" aria-label="Recent projects">
            {recentProjects.map(({ project }) => (
              <span
                key={project.id}
                className="projects-popover-recent-label"
                role="button"
                tabIndex={0}
                title={project.name}
                onClick={() => runAction(() => onOpenRecentProject(project.id))}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    runAction(() => onOpenRecentProject(project.id));
                  }
                }}
              >
                {project.name}
              </span>
            ))}
          </div>
        </>
      )}
      <input
        ref={importInputRef}
        type="file"
        accept="application/json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            onImportFile(file);
            onClose();
          }
          event.currentTarget.value = "";
        }}
      />
    </div>
  );
}
