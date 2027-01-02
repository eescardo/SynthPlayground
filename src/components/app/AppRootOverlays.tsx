"use client";

import { AudioDebugPanel } from "./AudioDebugPanel";
import { BrowserCompatibilityDialog } from "./BrowserCompatibilityDialog";
import type { useWasmReadiness } from "@/hooks/app/useWasmReadiness";

export function AppRootOverlays({
  wasmReady,
  browserCompatibilityIssue,
  setBrowserCompatibilityIssue
}: ReturnType<typeof useWasmReadiness>) {
  const rendererLabel = wasmReady ? "wasm" : "wasm (loading)";
  const showDebugOverlay = process.env.NODE_ENV === "development";
  return (
    <>
      {showDebugOverlay && <AudioDebugPanel rendererLabel={rendererLabel} />}

      <BrowserCompatibilityDialog
        issue={browserCompatibilityIssue}
        onClose={() => setBrowserCompatibilityIssue(null)}
      />
    </>
  );
}
