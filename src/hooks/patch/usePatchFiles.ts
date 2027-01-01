import { useCallback, useMemo } from "react";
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
  assets: ProjectAssetLibrary;
  setProjectAssets: (assets: ProjectAssetLibrary) => void;
  patches: Patch[];
  workspace: Pick<ReturnType<typeof usePatchWorkspaceState>, "selectedPatch" | "selectPatchInWorkspace">;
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

export function usePatchFiles({
  assets,
  setProjectAssets,
  patches,
  workspace,
  commitProjectChange,
  setRuntimeError
}: PatchFileOptions) {
  const { selectedPatch, selectPatchInWorkspace } = workspace;
  const storeAssets = useCallback(
    async (next: ProjectAssetLibrary) => {
      setProjectAssets(next);
      await saveActiveProjectAssets(next);
    },
    [setProjectAssets]
  );

  const exportPatchJson = useCallback(() => {
    downloadJsonFile(
      exportPatchToJson(selectedPatch, assets),
      `${selectedPatch.name.replace(/\s+/g, "_").toLowerCase()}.patch.json`
    );
  }, [assets, selectedPatch]);

  const importPatchFile = useCallback(
    async (file: File) => {
      try {
        const importedBundle = importPatchBundleFromJson(await file.text());
        const merged = mergeImportedPatchAssets(importedBundle.patch, importedBundle.assets, assets);
        const importedPatch = createImportedWorkspacePatch(merged.patch);
        const nextPatchId = patches.some((patch) => patch.id === importedPatch.id)
          ? createId("patch")
          : importedPatch.id;
        const nextPatchName = createAvailablePatchName(
          patches.map((patch) => patch.name),
          importedPatch.name
        );
        const nextPatch = {
          ...importedPatch,
          id: nextPatchId,
          name: nextPatchName
        };

        await storeAssets(merged.assets);
        commitProjectChange(
          (current) => ({
            ...current,
            patches: [...current.patches, nextPatch]
          }),
          { actionKey: `patch:import:${nextPatch.id}` }
        );
        selectPatchInWorkspace(nextPatch.id);
        setRuntimeError(null);
      } catch (error) {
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
    [assets, commitProjectChange, patches, selectPatchInWorkspace, setRuntimeError, storeAssets]
  );

  const sampleAssets = useMemo(
    () => ({
      assets,
      async importSample(source: File | string) {
        const decoded =
          typeof source === "string" ? await decodeSamplePlayerUrl(source) : await decodeSamplePlayerFile(source);
        const next = upsertSamplePlayerAssetData(assets, createSamplePlayerAssetData(decoded));
        await storeAssets(next.assets);
        return { assetId: next.assetId, name: decoded.name };
      }
    }),
    [assets, storeAssets]
  );

  return { exportPatchJson, importPatchFile, sampleAssets };
}
