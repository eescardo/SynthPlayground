"use client";

import Image from "next/image";
import { RefObject, useCallback, useRef, useState } from "react";
import { ProjectsPopover } from "@/components/composer/ProjectsPopover";
import { useDismissiblePopover } from "@/hooks/useDismissiblePopover";
import { RecentProjectSnapshot } from "@/lib/persistence";
import { brandSproutIconSrc } from "@/resources/images";

export interface ProjectMenuModel {
  projectName: string;
  cloneDisabled: boolean;
  switching: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  cloneOpen: boolean;
  onOpenMenu: () => void;
  onRequestClone: () => void;
  onRetryRecentProjects?: () => Promise<void>;
  importInputRef: RefObject<HTMLInputElement | null>;
  recentProjects: RecentProjectSnapshot[];
  onNewProject: () => void;
  onExportJson: () => void;
  onImportJson: () => void;
  onOpenRecentProject: (projectId: string) => void;
  onResetToDefaultProject: () => void;
  onImportFile: (file: File) => void;
}

interface ProjectsMenuProps extends ProjectMenuModel {
  iconOnly?: boolean;
  triggerLabel?: string;
  className?: string;
}

export function ProjectsMenu({ iconOnly = false, triggerLabel = "Projects", className, ...menu }: ProjectsMenuProps) {
  const [open, setOpen] = useState(false);
  const spaceTarget = useRef<EventTarget | null>(null);
  const dismiss = useCallback(() => setOpen(false), []);
  useDismissiblePopover({
    active: open,
    popoverSelector: ".projects-popover, .projects-menu",
    onDismiss: dismiss
  });

  return (
    <div
      className={["projects-menu", className].filter(Boolean).join(" ")}
      onKeyDown={(event) => {
        // Keep native button activation and text editing out of the global editor shortcuts.
        if (!open && event.key !== "Enter" && event.key !== " ") return;
        if (event.key === " " && !event.repeat) spaceTarget.current = event.target;
        event.stopPropagation();
        if (event.key === "Escape" && open && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
          menu.triggerRef.current?.focus();
        }
      }}
      onKeyUp={(event) => {
        // Space held before tabbing here still belongs to the patch preview.
        if (event.key !== " ") return;
        if (spaceTarget.current === event.target) event.stopPropagation();
        spaceTarget.current = null;
      }}
      onBlur={() => {
        spaceTarget.current = null;
      }}
      onCopy={(event) => open && event.stopPropagation()}
      onCut={(event) => open && event.stopPropagation()}
      onPaste={(event) => open && event.stopPropagation()}
    >
      <button
        type="button"
        className={iconOnly ? "projects-menu-trigger projects-menu-trigger-icon" : "projects-menu-trigger"}
        aria-expanded={open || menu.cloneOpen}
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        title={triggerLabel}
        ref={menu.triggerRef}
        disabled={menu.switching}
        onClick={() => {
          if (!open) menu.onOpenMenu();
          setOpen(!open);
        }}
      >
        {iconOnly ? (
          <Image
            className="projects-menu-brand-mark"
            src={brandSproutIconSrc}
            alt=""
            aria-hidden="true"
            width={32}
            height={32}
            unoptimized
          />
        ) : (
          "Projects"
        )}
      </button>
      {open && <ProjectsPopover {...menu} onClose={dismiss} />}
    </div>
  );
}
