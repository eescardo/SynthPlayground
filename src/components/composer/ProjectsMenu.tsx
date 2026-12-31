"use client";

import Image from "next/image";
import { RefObject, useCallback, useState } from "react";
import { ProjectsPopover } from "@/components/composer/ProjectsPopover";
import { useDismissiblePopover } from "@/hooks/useDismissiblePopover";
import { RecentProjectSnapshot } from "@/lib/persistence";
import { brandSproutIconSrc } from "@/resources/images";

export interface ProjectMenuModel {
  projectName: string;
  cloneDisabled: boolean;
  onCloneProject: (name: string) => void;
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

  const closeProjectsPopover = useCallback(() => {
    setOpen(false);
  }, []);

  useDismissiblePopover({
    active: open,
    popoverSelector: ".projects-popover, .projects-menu",
    onDismiss: closeProjectsPopover
  });

  return (
    <div className={["projects-menu", className].filter(Boolean).join(" ")}>
      <button
        type="button"
        className={iconOnly ? "projects-menu-trigger projects-menu-trigger-icon" : "projects-menu-trigger"}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        title={triggerLabel}
        onClick={() => setOpen((current) => !current)}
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
      {open && <ProjectsPopover {...menu} onClose={closeProjectsPopover} />}
    </div>
  );
}
