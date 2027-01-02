import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { createImportedWorkspacePatch } from "@/hooks/patch/patchWorkspacePatchHelpers";
import type { usePatchWorkspaceState } from "@/hooks/patch/usePatchWorkspaceState";
import { downloadJsonFile } from "@/lib/browserDownloads";
import { createId } from "@/lib/ids";
import { createSamplePlayerAssetData, decodeSamplePlayerFile, decodeSamplePlayerUrl } from "@/lib/patch/samplePlayer";
import { exportPatchToJson, importPatchBundleFromJson } from "@/lib/patch/serde";
import { saveActiveProjectAssets } from "@/lib/persistence";
import type { CommitProjectChange } from "@/lib/projectChanges";
import { mergeImportedPatchAssets, upsertSamplePlayerAssetData } from "@/lib/sampleAssetLibrary";
import { createSproutError, type SproutErrorSetter, toError } from "@/lib/sproutErrors";
import type { ProjectAssetLibrary } from "@/types/assets";
import type { Patch } from "@/types/patch";

interface PatchFileOptions {
  projectImportSignal: AbortSignal;
  assets: ProjectAssetLibrary;
  setProjectAssets: (assets: ProjectAssetLibrary) => void;
  patches: Patch[];
  workspace: Pick<
    ReturnType<typeof usePatchWorkspaceState>,
    "activeTabId" | "selectedPatch" | "selectPatchInWorkspace"
  >;
  commitProjectChange: CommitProjectChange;
  setRuntimeError: SproutErrorSetter;
}

const createAvailablePatchName = (existingNames: string[], baseName: string) => {
  const normalizedReservedNames = new Set(
    existingNames.map((name) => name.trim().toLocaleLowerCase()).filter((name) => name.length > 0)
  );

  if (!normalizedReservedNames.has(baseName.toLocaleLowerCase())) {
    return baseName;
  }

  let suffix = 2;
  while (normalizedReservedNames.has(`${baseName} ${suffix}`.toLocaleLowerCase())) {
    suffix += 1;
  }
  return `${baseName} ${suffix}`;
};

function checkImport(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Import canceled", "AbortError");
}

export function usePatchFiles({
  projectImportSignal,
  assets,
  setProjectAssets,
  patches,
  workspace,
  commitProjectChange,
  setRuntimeError
}: PatchFileOptions) {
  const { selectedPatch, activeTabId } = workspace;
  // Reserve IDs for selection until React commits the queued patch updates.
  const pendingIds = useRef(new Set<string>());
  useLayoutEffect(() => {
    pendingIds.current.clear();
  }, [projectImportSignal]);
  const latest = useRef({ patches, workspace });
  useLayoutEffect(() => {
    latest.current = { patches, workspace };
    if (pendingIds.current.size) {
      for (const patch of patches) pendingIds.current.delete(patch.id);
    }
  }, [patches, workspace]);

  // Imports can finish before React renders the preceding save. Merge against the
  // last successful write, including assets still needed by undo history.
  const library = useRef(assets);
  useLayoutEffect(() => {
    library.current = assets;
  }, [assets, projectImportSignal]);
  const storeAssets = useMemo(() => {
    let tail = Promise.resolve();
    return <T extends { assets: ProjectAssetLibrary }>(
      merge: (current: ProjectAssetLibrary) => T,
      signal = projectImportSignal
    ) => {
      const write = tail.then(async () => {
        checkImport(signal);
        const next = merge(library.current);
        await saveActiveProjectAssets(next.assets, signal);
        checkImport(signal);
        library.current = next.assets;
        setProjectAssets(next.assets);
        return next;
      });
      tail = write.then(
        () => undefined,
        () => undefined
      );
      return write;
    };
  }, [projectImportSignal, setProjectAssets]);

  const exportPatchJson = useCallback(() => {
    downloadJsonFile(
      exportPatchToJson(selectedPatch, assets),
      `${selectedPatch.name.replace(/\s+/g, "_").toLowerCase()}.patch.json`
    );
  }, [assets, selectedPatch]);

  const importPatchFile = useCallback(
    async (file: File) => {
      try {
        checkImport(projectImportSignal);
        const text = await file.text();
        checkImport(projectImportSignal);
        const importedBundle = importPatchBundleFromJson(text);
        const merged = await storeAssets((current) =>
          mergeImportedPatchAssets(importedBundle.patch, importedBundle.assets, current)
        );
        checkImport(projectImportSignal);
        const { patches, workspace: currentWorkspace } = latest.current;
        const importedPatch = createImportedWorkspacePatch(merged.patch);
        let id = importedPatch.id;
        while (pendingIds.current.has(id) || patches.some((patch) => patch.id === id)) id = createId("patch");
        pendingIds.current.add(id);
        commitProjectChange(
          (current) => {
            const name = createAvailablePatchName(
              current.patches.map((patch) => patch.name),
              importedPatch.name
            );
            return { ...current, patches: [...current.patches, { ...importedPatch, id, name }] };
          },
          { actionKey: `patch:import:${id}` }
        );
        if (currentWorkspace.activeTabId === activeTabId && currentWorkspace.selectedPatch?.id === selectedPatch?.id) {
          currentWorkspace.selectPatchInWorkspace(id);
        }
        setRuntimeError(null);
      } catch (error) {
        if (projectImportSignal.aborted) return;
        const cause = toError(error);
        setRuntimeError(
          createSproutError({
            source: "patch_workspace",
            code: "import_patch_failed",
            severity: "error",
            message: cause.message,
            error: cause,
            details: { phase: "import_patch" }
          })
        );
      }
    },
    [activeTabId, commitProjectChange, projectImportSignal, selectedPatch?.id, setRuntimeError, storeAssets]
  );

  // The signal can abort without changing identity or rendering the editor.
  const subscribe = useCallback(
    (notify: () => void) => {
      projectImportSignal.addEventListener("abort", notify);
      return () => projectImportSignal.removeEventListener("abort", notify);
    },
    [projectImportSignal]
  );
  const importsDisabled = useSyncExternalStore(
    subscribe,
    () => projectImportSignal.aborted,
    () => false
  );
  const sampleAssets = useMemo(
    () => ({
      assets,
      patchId: selectedPatch?.id,
      projectImportSignal,
      importsDisabled,
      async importSample(source: File | string, request?: AbortSignal) {
        const controller = request ? new AbortController() : undefined;
        const signal = controller?.signal ?? projectImportSignal;
        const cancel = () => controller?.abort();
        checkImport(projectImportSignal);
        if (request) {
          checkImport(request);
          request.addEventListener("abort", cancel);
          projectImportSignal.addEventListener("abort", cancel);
        }
        try {
          const decoded =
            typeof source === "string"
              ? await decodeSamplePlayerUrl(source, signal)
              : await decodeSamplePlayerFile(source);
          checkImport(signal);
          const sample = createSamplePlayerAssetData(decoded);
          const next = await storeAssets((current) => upsertSamplePlayerAssetData(current, sample), signal);
          checkImport(signal);
          return { assetId: next.assetId, name: decoded.name };
        } finally {
          request?.removeEventListener("abort", cancel);
          projectImportSignal.removeEventListener("abort", cancel);
        }
      }
    }),
    [assets, importsDisabled, projectImportSignal, selectedPatch?.id, storeAssets]
  );

  return { exportPatchJson, importPatchFile, sampleAssets };
}
