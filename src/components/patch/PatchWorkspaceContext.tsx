"use client";

import { createContext, useContext } from "react";
import type { usePatchFiles } from "@/hooks/patch/usePatchFiles";
import { Patch } from "@/types/patch";

export type PatchWorkspaceSampleAssetsContextValue = ReturnType<typeof usePatchFiles>["sampleAssets"];

export interface PatchWorkspaceInstrumentContextValue {
  patches: Patch[];
  canRemovePatch: boolean;
  renamePatch: (name: string) => void;
  selectPatch: (patchId: string) => void;
  duplicatePatch: () => void;
  duplicatePatchToNewTab: () => void;
  exportPatchJson: () => void;
  importPatchFile: (file: File) => void;
  updatePreset: () => void;
  requestRemovePatch: () => void;
}

export interface PatchWorkspaceProviderProps {
  sampleAssets: PatchWorkspaceSampleAssetsContextValue;
  instrument: PatchWorkspaceInstrumentContextValue;
  children: React.ReactNode;
}

const PatchWorkspaceSampleAssetsContext = createContext<PatchWorkspaceSampleAssetsContextValue | null>(null);
const PatchWorkspaceInstrumentContext = createContext<PatchWorkspaceInstrumentContextValue>({
  patches: [],
  canRemovePatch: false,
  renamePatch: () => {},
  selectPatch: () => {},
  duplicatePatch: () => {},
  duplicatePatchToNewTab: () => {},
  exportPatchJson: () => {},
  importPatchFile: () => {},
  updatePreset: () => {},
  requestRemovePatch: () => {}
});

export function PatchWorkspaceProvider(props: PatchWorkspaceProviderProps) {
  return (
    <PatchWorkspaceSampleAssetsContext.Provider value={props.sampleAssets}>
      <PatchWorkspaceInstrumentContext.Provider value={props.instrument}>
        {props.children}
      </PatchWorkspaceInstrumentContext.Provider>
    </PatchWorkspaceSampleAssetsContext.Provider>
  );
}

export function usePatchWorkspaceSampleAssets() {
  const value = useContext(PatchWorkspaceSampleAssetsContext);
  if (!value) throw new Error("Sample assets require a PatchWorkspaceProvider.");
  return value;
}

export function usePatchWorkspaceInstrument() {
  return useContext(PatchWorkspaceInstrumentContext);
}
