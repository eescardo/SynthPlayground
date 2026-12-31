"use client";

import type { ProjectMenuModel } from "@/components/composer/ProjectsMenu";

interface ProjectsPopoverProps extends ProjectMenuModel {
  onRequestClone: () => void;
  onClose: () => void;
}

export function ProjectsPopover({
  cloneDisabled,
  onRequestClone,
  onRetryRecentProjects,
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
  const runAction = (action: () => void) => {
    action();
    onClose();
  };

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
        onClick={onRequestClone}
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
      {onRetryRecentProjects && (
        <button type="button" onClick={() => runAction(onRetryRecentProjects)}>
          Retry loading recent projects
        </button>
      )}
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
