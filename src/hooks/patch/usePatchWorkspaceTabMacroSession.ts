"use client";

import { useEffect, useState } from "react";
import { tabMacroSessionKey, pruneTabMacroValues, parseTabMacroValues } from "@/hooks/patch/patchWorkspaceStateUtils";

export function usePatchWorkspaceTabMacroSession(projectId: string, tabIds: string[]) {
  const storageKey = tabMacroSessionKey(projectId);
  const [loadedKey, setLoadedKey] = useState<string>();
  const [tabMacroValuesById, setTabMacroValuesById] = useState<Record<string, Record<string, number>>>({});

  useEffect(() => {
    setTabMacroValuesById(parseTabMacroValues(window.sessionStorage.getItem(storageKey)));
    setLoadedKey(storageKey);
  }, [storageKey]);

  useEffect(() => {
    // A switch renders once with the outgoing project's state before the new session loads.
    if (loadedKey !== storageKey) return;
    if (Object.keys(tabMacroValuesById).length === 0) {
      window.sessionStorage.removeItem(storageKey);
    } else {
      window.sessionStorage.setItem(storageKey, JSON.stringify(tabMacroValuesById));
    }
  }, [loadedKey, storageKey, tabMacroValuesById]);

  useEffect(() => {
    if (loadedKey !== storageKey) return;
    setTabMacroValuesById((current) => {
      const next = pruneTabMacroValues(current, tabIds);
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [loadedKey, storageKey, tabIds]);

  return {
    tabMacroValuesById: loadedKey === storageKey ? tabMacroValuesById : {},
    setTabMacroValuesById
  };
}
