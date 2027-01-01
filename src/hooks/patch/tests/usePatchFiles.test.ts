import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePatchFiles } from "@/hooks/patch/usePatchFiles";
import { downloadJsonFile } from "@/lib/browserDownloads";
import { createDefaultParamsForType } from "@/lib/patch/moduleRegistry";
import { createClearPatch, createDefaultProject } from "@/lib/patch/presets";
import { decodeSamplePlayerFile, decodeSamplePlayerUrl } from "@/lib/patch/samplePlayer";
import { exportPatchToJson, importPatchBundleFromJson } from "@/lib/patch/serde";
import { saveActiveProjectAssets } from "@/lib/persistence";
import type { CommitProjectChange } from "@/lib/projectChanges";
import { createEmptyProjectAssetLibrary } from "@/lib/sampleAssetLibrary";

vi.mock("@/lib/browserDownloads", () => ({ downloadJsonFile: vi.fn() }));
vi.mock("@/lib/persistence", () => ({ saveActiveProjectAssets: vi.fn() }));
vi.mock("@/lib/patch/samplePlayer", async (original) => ({
  ...(await original<typeof import("@/lib/patch/samplePlayer")>()),
  decodeSamplePlayerFile: vi.fn(),
  decodeSamplePlayerUrl: vi.fn()
}));

function setup({
  selectedPatch = createClearPatch({ id: "lead", name: "My Lead" }),
  assets = createEmptyProjectAssetLibrary()
} = {}) {
  const selectPatchInWorkspace = vi.fn();
  const commitProjectChange = vi.fn<CommitProjectChange>();
  const setRuntimeError = vi.fn();
  const setProjectAssets = vi.fn();
  let files!: ReturnType<typeof usePatchFiles>;
  function Probe() {
    files = usePatchFiles({
      assets,
      patches: [selectedPatch],
      workspace: { selectedPatch, selectPatchInWorkspace },
      commitProjectChange,
      setProjectAssets,
      setRuntimeError
    });
    return null;
  }
  renderToString(createElement(Probe));
  const file = new File([exportPatchToJson(selectedPatch, assets)], "lead.patch.json");
  return {
    ...files,
    selectedPatch,
    file,
    selectPatchInWorkspace,
    commitProjectChange,
    setRuntimeError,
    setProjectAssets
  };
}

describe("patch workspace files", () => {
  beforeEach(() => vi.resetAllMocks());

  it("exports the selection and imports a conflicting bundle as a separate patch", async () => {
    const { exportPatchJson, importPatchFile, file, selectedPatch, commitProjectChange, selectPatchInWorkspace } =
      setup();
    exportPatchJson();
    expect(downloadJsonFile).toHaveBeenCalledWith(await file.text(), "my_lead.patch.json");
    await importPatchFile(file);
    const project = { ...createDefaultProject(), patches: [selectedPatch] };
    const [original, imported] = commitProjectChange.mock.calls[0][0](project).patches;
    expect(original).toBe(selectedPatch);
    expect(imported.name).toBe("My Lead 2");
    expect(imported.id).not.toBe(original.id);
    expect(selectPatchInWorkspace).toHaveBeenCalledWith(imported.id);
  });

  it("preserves both recordings when the exported sample ID already holds different audio", async () => {
    const withSample = (samples: Float32Array) => {
      const selectedPatch = createClearPatch({ id: "sampler" });
      selectedPatch.nodes.push({
        id: "player",
        typeId: "SamplePlayer",
        params: { ...createDefaultParamsForType("SamplePlayer"), sampleAssetId: "kick" }
      });
      return setup({
        selectedPatch,
        assets: { samplePlayerById: { kick: { version: 2, name: "kick.wav", sampleRate: 48000, samples } } }
      });
    };
    const incoming = new Float32Array([0, 0.25]);
    const existing = new Float32Array([0, -0.5]);
    withSample(incoming).exportPatchJson();
    const [json, filename] = vi.mocked(downloadJsonFile).mock.calls[0];
    expect(importPatchBundleFromJson(json).assets.samplePlayerById.kick?.samples).toEqual(incoming);

    const destination = withSample(existing);
    await destination.importPatchFile(new File([json], filename));
    const project = { ...createDefaultProject(), patches: [destination.selectedPatch] };
    const [original, imported] = destination.commitProjectChange.mock.calls[0][0](project).patches;
    const importedId = String(imported.nodes[0].params.sampleAssetId);
    expect(original.nodes[0].params.sampleAssetId).toBe("kick");
    expect(importedId).not.toBe("kick");

    const [saved] = vi.mocked(saveActiveProjectAssets).mock.calls[0];
    expect(destination.setProjectAssets).toHaveBeenCalledWith(saved);
    expect(saved.samplePlayerById.kick?.samples).toEqual(existing);
    expect(saved.samplePlayerById[importedId]?.samples).toEqual(incoming);
  });

  it("does not commit or select a patch when saving its assets fails", async () => {
    const { importPatchFile, file, commitProjectChange, selectPatchInWorkspace, setRuntimeError } = setup();
    vi.mocked(saveActiveProjectAssets).mockRejectedValueOnce(new Error("Storage full"));
    await importPatchFile(file);
    expect(commitProjectChange).not.toHaveBeenCalled();
    expect(selectPatchInWorkspace).not.toHaveBeenCalled();
    expect(setRuntimeError).toHaveBeenCalledWith(expect.objectContaining({ code: "import_patch_failed" }));
  });

  it.each([new File([], "lead.wav"), "https://example.org/lead.wav"])(
    "stores decoded samples from %s",
    async (source) => {
      const { sampleAssets, setProjectAssets } = setup();
      const decoded = { name: "lead.wav", sampleRate: 48000, samples: new Float32Array([0.1, -0.1]) };
      const decode = typeof source === "string" ? decodeSamplePlayerUrl : decodeSamplePlayerFile;
      vi.mocked(decode).mockResolvedValueOnce(decoded);
      const { assetId, name } = await sampleAssets.importSample(source);
      expect(decode).toHaveBeenCalledWith(source);
      expect(name).toBe(decoded.name);
      const saved = vi.mocked(saveActiveProjectAssets).mock.calls[0][0];
      expect(setProjectAssets).toHaveBeenCalledWith(saved);
      expect(saved.samplePlayerById[assetId]).toMatchObject(decoded);
    }
  );

  it("propagates storage errors instead of returning an unusable sample id", async () => {
    const { sampleAssets } = setup();
    vi.mocked(decodeSamplePlayerFile).mockResolvedValueOnce({
      name: "lead",
      sampleRate: 48000,
      samples: new Float32Array([0])
    });
    vi.mocked(saveActiveProjectAssets).mockRejectedValueOnce(new Error("Storage full"));
    await expect(sampleAssets.importSample(new File([], "lead.wav"))).rejects.toThrow("Storage full");
  });
});
