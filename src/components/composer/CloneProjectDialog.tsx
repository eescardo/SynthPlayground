"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ProjectMenuModel } from "@/components/composer/ProjectsMenu";
import { createAvailableProjectName } from "@/lib/projectManagement";

interface CloneProjectDialogProps extends Pick<
  ProjectMenuModel,
  "projectName" | "recentProjects" | "cloneDisabled" | "switching" | "onCloneProject"
> {
  onClose: () => void;
}

export function CloneProjectDialog({
  projectName,
  recentProjects,
  cloneDisabled,
  switching,
  onCloneProject,
  onClose
}: CloneProjectDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(() =>
    createAvailableProjectName(
      recentProjects.map(({ project }) => project.name),
      `${projectName} (Copy)`
    )
  );

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const anchor = dialog.parentElement!;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      dialog.style.left = `${Math.max(0, Math.min(rect.left, window.innerWidth - dialog.offsetWidth))}px`;
      dialog.style.top = `calc(${rect.bottom}px + 0.45rem)`;
    };
    // Native modal behavior makes both workspaces inert, including overlays outside the menu.
    dialog.showModal();
    position();
    nameRef.current?.select();
    window.addEventListener("resize", position);
    // When all form controls are disabled, keyboard events can target the document itself.
    const blockOutside = (event: Event) => {
      if (event.target instanceof Node && dialog.contains(event.target)) return;
      event.stopImmediatePropagation();
    };
    const events = ["keydown", "keyup", "copy", "cut", "paste"];
    for (const type of events) window.addEventListener(type, blockOutside, true);
    return () => {
      window.removeEventListener("resize", position);
      for (const type of events) window.removeEventListener(type, blockOutside, true);
      dialog.close();
    };
  }, []);

  const disabled = switching || cloneDisabled || !name.trim();
  return (
    <dialog
      ref={dialogRef}
      className="projects-popover projects-clone"
      aria-label="Clone project"
      aria-busy={switching}
      onCancel={(event) => {
        event.preventDefault();
        if (!switching) onClose();
      }}
      onClick={(event) => {
        if (!switching && event.target === event.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (disabled) return;
          await onCloneProject(name.trim());
          onClose();
        }}
      >
        <label className="projects-popover-title" htmlFor="clone-name">
          Name your clone
        </label>
        <input
          ref={nameRef}
          id="clone-name"
          disabled={switching}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="projects-clone-actions">
          <button type="button" className="secondary-action" onClick={onClose} disabled={switching}>
            Cancel
          </button>
          <button type="submit" disabled={disabled}>
            {switching ? "Cloning…" : "Clone"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
