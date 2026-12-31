"use client";

import Image from "next/image";
import { RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { CloneProjectDialog } from "@/components/composer/CloneProjectDialog";
import { ProjectsPopover } from "@/components/composer/ProjectsPopover";
import { useDismissiblePopover } from "@/hooks/useDismissiblePopover";
import { RecentProjectSnapshot } from "@/lib/persistence";
import { brandSproutIconSrc } from "@/resources/images";

export interface ProjectMenuModel {
  projectName: string;
  cloneDisabled: boolean;
  switching: boolean;
  onCloneProject: (name: string) => Promise<void>;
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
  const [panel, setPanel] = useState<"actions" | "clone" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const open = panel !== null;
  const dismiss = useCallback(() => setPanel(null), []);
  const close = () => {
    restoreFocus.current = true;
    dismiss();
  };
  useLayoutEffect(() => {
    if (!open && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [open]);

  useDismissiblePopover({
    active: panel === "actions",
    popoverSelector: ".projects-popover, .projects-menu",
    onDismiss: dismiss
  });

  return (
    <div
      className={["projects-menu", className].filter(Boolean).join(" ")}
      onKeyDown={(event) => {
        // Keep native button activation and text editing out of the global editor shortcuts.
        if (!open && event.key !== "Enter" && event.key !== " ") return;
        event.stopPropagation();
        if (event.key === "Escape" && open && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!menu.switching) close();
        }
      }}
      onKeyUp={(event) => {
        if (open || event.key === "Enter" || event.key === " ") event.stopPropagation();
      }}
      onCopy={(event) => open && event.stopPropagation()}
      onCut={(event) => open && event.stopPropagation()}
      onPaste={(event) => open && event.stopPropagation()}
    >
      <button
        type="button"
        className={iconOnly ? "projects-menu-trigger projects-menu-trigger-icon" : "projects-menu-trigger"}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        title={triggerLabel}
        ref={trigger}
        disabled={menu.switching}
        onClick={() => setPanel(open ? null : "actions")}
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
      {panel === "actions" && <ProjectsPopover {...menu} onRequestClone={() => setPanel("clone")} onClose={dismiss} />}
      {panel === "clone" && <CloneProjectDialog {...menu} onClose={close} />}
    </div>
  );
}
