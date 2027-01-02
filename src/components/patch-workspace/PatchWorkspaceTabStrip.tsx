"use client";

import { useEffect, useRef, useState } from "react";
import { usePanelScroll } from "@/hooks/app/useCanvasViewport";
import { useInlineRename } from "@/hooks/useInlineRename";
import { useRenameActivation } from "@/hooks/useRenameActivation";
import styles from "./PatchWorkspaceTabStrip.module.css";

export interface PatchWorkspaceTabViewModel {
  id: string;
  name: string;
  patchId: string;
  hasBaseline: boolean;
  hasPatchDiff: boolean;
}

interface PatchWorkspaceTabStripProps {
  tabs: PatchWorkspaceTabViewModel[];
  activeTabId?: string;
  canCreateTab?: boolean;
  onActivateTab: (tabId: string) => void;
  onCreateTab: () => void;
  onCloseTab: (tabId: string) => void;
  onRenameTab: (tabId: string, name: string) => void;
}

export function PatchWorkspaceTabStrip(props: PatchWorkspaceTabStripProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  usePanelScroll(scrollRef, "tabs");
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const renameActivation = useRenameActivation<string>();
  const activeTab = props.tabs.find((tab) => tab.id === props.activeTabId);
  const rename = useInlineRename({
    value: activeTab?.name ?? "",
    onCommit: (nextName) => {
      if (renamingTabId) {
        props.onRenameTab(renamingTabId, nextName);
      }
    }
  });
  const { cancel, commit, draft, setDraft, setEditing } = rename;

  useEffect(() => {
    if (renamingTabId === props.activeTabId && activeTab) {
      setDraft(activeTab.name);
    }
  }, [activeTab, props.activeTabId, renamingTabId, setDraft]);

  const startRename = (tabId: string, currentName: string) => {
    props.onActivateTab(tabId);
    setRenamingTabId(tabId);
    setDraft(currentName);
    setEditing(true);
  };

  const stopRenaming = () => {
    setRenamingTabId(null);
    setEditing(false);
  };

  return (
    <div className={styles.tabs} data-ui="patch-workspace-tabs" role="tablist" aria-label="Open instrument tabs">
      {props.canCreateTab !== false && (
        <button
          type="button"
          className={styles.add}
          data-ui="patch-workspace-tab-add"
          aria-label="New instrument tab"
          onClick={props.onCreateTab}
        >
          +
        </button>
      )}
      <div ref={scrollRef} className={styles.list} data-ui="patch-workspace-tab-list">
        {props.tabs.map((tab) => {
          const active = tab.id === props.activeTabId;
          const editing = renamingTabId === tab.id;
          const tabClassName = [styles.tab, active ? styles.tabActive : ""].filter(Boolean).join(" ");
          const baselineClassName = [styles.baselineIndicator, tab.hasPatchDiff ? styles.baselineChanged : ""]
            .filter(Boolean)
            .join(" ");
          const nameClassName = [styles.name, renameActivation.isArmed(tab.id) ? styles.renameArmed : ""]
            .filter(Boolean)
            .join(" ");

          return (
            <div
              key={tab.id}
              className={tabClassName}
              data-ui="patch-workspace-tab"
              role="tab"
              tabIndex={active ? 0 : -1}
              aria-selected={active}
              onClick={() => props.onActivateTab(tab.id)}
            >
              {tab.hasBaseline && (
                <span
                  className={baselineClassName}
                  data-ui="patch-workspace-tab-baseline-indicator"
                  title={tab.hasPatchDiff ? "Has changes relative to baseline patch" : "Has baseline patch"}
                  aria-hidden="true"
                />
              )}
              {editing ? (
                <input
                  className={styles.nameInput}
                  data-ui="patch-workspace-tab-name-input"
                  aria-label="Tab name"
                  autoFocus
                  size={Math.max(1, draft.length)}
                  value={draft}
                  onBlur={() => {
                    commit();
                    stopRenaming();
                  }}
                  onChange={(event) => setDraft(event.target.value)}
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commit();
                      stopRenaming();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      cancel();
                      stopRenaming();
                    }
                    event.stopPropagation();
                  }}
                />
              ) : (
                <>
                  <span
                    className={nameClassName}
                    data-ui="patch-workspace-tab-name"
                    role="button"
                    tabIndex={0}
                    {...renameActivation.getRenameTriggerProps({
                      id: tab.id,
                      onStartRename: () => startRename(tab.id, tab.name)
                    })}
                  >
                    {tab.name}
                  </span>
                  {props.tabs.length > 1 && (
                    <button
                      type="button"
                      className={styles.close}
                      data-ui="patch-workspace-tab-close"
                      aria-label={`Close ${tab.name} tab`}
                      onClick={(event) => {
                        event.stopPropagation();
                        props.onCloseTab(tab.id);
                      }}
                    >
                      x
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
