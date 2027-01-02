import { mountHook } from "@/hooks/tests/mountHook";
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
  projectImportSignal = new AbortController().signal,
  selectedPatch = createClearPatch({ id: "lead", name: "My Lead" }),
  assets = createEmptyProjectAssetLibrary()
} = {}) {
  const selectPatchInWorkspace = vi.fn();
  const commitProjectChange = vi.fn<CommitProjectChange>();
  const setRuntimeError = vi.fn();
  const setProjectAssets = vi.fn();
  let workspace = { activeTabId: "a", selectedPatch, selectPatchInWorkspace };
  const hook = mountHook(() =>
    usePatchFiles({
      projectImportSignal,
      assets,
      patches: [selectedPatch],
      workspace,
      commitProjectChange,
      setProjectAssets,
      setRuntimeError
    })
  );
  const file = new File([exportPatchToJson(selectedPatch, assets)], "lead.patch.json");
  return {
    ...hook.current,
    get importsDisabled() {
      return hook.current.sampleAssets.importsDisabled;
    },
    renewImports() {
      projectImportSignal = new AbortController().signal;
      hook.render();
    },
    select(activeTabId: string, patchId: string) {
      workspace = { activeTabId, selectedPatch: createClearPatch({ id: patchId }), selectPatchInWorkspace };
      hook.render();
    },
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

  it("disables imports as soon as the session aborts and restores them with a fresh signal", async () => {
    const project = new AbortController();
    const editor = setup({ projectImportSignal: project.signal });
    expect(editor.importsDisabled).toBe(false);
    project.abort();
    await vi.waitFor(() => expect(editor.importsDisabled).toBe(true));
    editor.renewImports();
    expect(editor.importsDisabled).toBe(false);
  });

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

  it("reserves a new custom ID until concurrent imports render and selects each distinct patch", async () => {
    const { importPatchFile, selectedPatch, commitProjectChange, selectPatchInWorkspace } = setup();
    const patch = createClearPatch({ id: "bass", name: "Bass" });
    const file = new File([exportPatchToJson(patch, createEmptyProjectAssetLibrary())], "bass.patch.json");
    await Promise.all([importPatchFile(file), importPatchFile(file)]);
    const project = { ...createDefaultProject(), patches: [selectedPatch] };
    const [, first, second] = commitProjectChange.mock.calls.reduce(
      (state, [update]) => update(state),
      project
    ).patches;
    expect(first).toMatchObject({ id: "bass", name: "Bass" });
    expect(second.id).not.toBe(first.id);
    expect(second.name).toBe("Bass 2");
    expect(selectPatchInWorkspace.mock.calls).toEqual([[first.id], [second.id]]);
  });

  it.each([
    ["b", "lead"],
    ["a", "other"]
  ])("keeps the current tab %s and patch %s during import", async (tab, patch) => {
    const editor = setup();
    const importing = editor.importPatchFile(editor.file);
    editor.select(tab, patch);
    await importing;
    expect(editor.commitProjectChange).toHaveBeenCalledOnce();
    expect(editor.selectPatchInWorkspace).not.toHaveBeenCalled();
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
    const { importPatchFile, file, commitProjectChange, selectPatchInWorkspace, setRuntimeError, setProjectAssets } =
      setup();
    vi.mocked(saveActiveProjectAssets).mockRejectedValueOnce(new Error("Storage full"));
    await importPatchFile(file);
    expect(commitProjectChange).not.toHaveBeenCalled();
    expect(selectPatchInWorkspace).not.toHaveBeenCalled();
    expect(setProjectAssets).not.toHaveBeenCalled();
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
      if (typeof source === "string") {
        expect(decode).toHaveBeenCalledWith(source, sampleAssets.projectImportSignal);
      } else {
        expect(decode).toHaveBeenCalledWith(source);
      }
      expect(name).toBe(decoded.name);
      const saved = vi.mocked(saveActiveProjectAssets).mock.calls[0][0];
      expect(setProjectAssets).toHaveBeenCalledWith(saved);
      expect(saved.samplePlayerById[assetId]).toMatchObject(decoded);
    }
  );

  it("imports without AbortSignal.any or throwIfAborted and detaches cancellation listeners", async () => {
    const project = new AbortController();
    const request = new AbortController();
    const editor = setup({ projectImportSignal: project.signal });
    vi.stubGlobal("AbortSignal", class {});
    Object.defineProperty(project.signal, "throwIfAborted", { value: undefined });
    const remove = vi.spyOn(project.signal, "removeEventListener");
    vi.mocked(decodeSamplePlayerFile).mockResolvedValueOnce({
      name: "lead",
      sampleRate: 48000,
      samples: new Float32Array([0])
    });
    await editor.importPatchFile(editor.file);
    expect(editor.commitProjectChange).toHaveBeenCalledOnce();
    await editor.sampleAssets.importSample(new File([], "lead.wav"), request.signal);
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    request.abort();
    expect(vi.mocked(saveActiveProjectAssets).mock.lastCall![1].aborted).toBe(false);
  });

  it.each(["complete", "cancel node", "switch"])("serializes overlapping imports on %s", async (outcome) => {
    const project = new AbortController();
    const request = new AbortController();
    const history = { version: 2 as const, name: "history", sampleRate: 48000, samples: new Float32Array([0]) };
    const { sampleAssets, setProjectAssets } = setup({
      projectImportSignal: project.signal,
      assets: { samplePlayerById: { history } }
    });
    vi.mocked(decodeSamplePlayerFile)
      .mockResolvedValueOnce({ ...history, name: "first" })
      .mockResolvedValueOnce({ ...history, name: "second" });
    let release!: () => void;
    vi.mocked(saveActiveProjectAssets).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    const first = sampleAssets.importSample(new File([], "first.wav"), request.signal);
    const second = sampleAssets.importSample(new File([], "second.wav"));
    await vi.waitFor(() => expect(saveActiveProjectAssets).toHaveBeenCalledOnce());
    expect(setProjectAssets).not.toHaveBeenCalled();
    if (outcome === "cancel node") request.abort();
    if (outcome === "switch") project.abort();
    release();
    const results = await Promise.allSettled([first, second]);
    if (outcome === "switch") {
      expect(results.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
      expect(saveActiveProjectAssets).toHaveBeenCalledOnce();
      expect(setProjectAssets).not.toHaveBeenCalled();
      return;
    }
    expect(results[1].status).toBe("fulfilled");
    expect(saveActiveProjectAssets).toHaveBeenCalledTimes(2);
    const [saved] = vi.mocked(saveActiveProjectAssets).mock.lastCall!;
    expect(Object.values(saved.samplePlayerById).map(({ name }) => name)).toEqual(
      outcome === "complete" ? ["history", "first", "second"] : ["history", "second"]
    );
    expect(setProjectAssets).toHaveBeenLastCalledWith(saved);
  });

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

  it.each(["decode", "store"] as const)("discards a sample when switching during %s", async (phase) => {
    const project = new AbortController();
    const { sampleAssets, setProjectAssets } = setup({ projectImportSignal: project.signal });
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(decodeSamplePlayerFile).mockImplementationOnce(async () => {
      if (phase === "decode") await wait;
      return { name: "lead", sampleRate: 48000, samples: new Float32Array([0]) };
    });
    vi.mocked(saveActiveProjectAssets).mockReturnValueOnce(wait);
    const pending = sampleAssets.importSample(new File([], "lead.wav"), new AbortController().signal);
    if (phase === "store") await vi.waitFor(() => expect(saveActiveProjectAssets).toHaveBeenCalledOnce());
    project.abort();
    release();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(setProjectAssets).not.toHaveBeenCalled();
  });

  it("cancels a URL download when leaving the node without ending the project", async () => {
    const { sampleAssets } = setup();
    const request = new AbortController();
    vi.mocked(decodeSamplePlayerUrl).mockResolvedValueOnce({
      name: "lead",
      sampleRate: 48000,
      samples: new Float32Array([0])
    });
    const pending = sampleAssets.importSample("https://example.org/lead.wav", request.signal);
    request.abort();
    expect(vi.mocked(decodeSamplePlayerUrl).mock.calls[0][1]?.aborted).toBe(true);
    expect(sampleAssets.projectImportSignal.aborted).toBe(false);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(saveActiveProjectAssets).not.toHaveBeenCalled();
  });

  it.each(["read", "store"] as const)("drops a patch when switching during %s", async (phase) => {
    const project = new AbortController();
    const { importPatchFile, file, commitProjectChange, selectPatchInWorkspace, setRuntimeError, setProjectAssets } =
      setup({
        projectImportSignal: project.signal
      });
    vi.mocked(saveActiveProjectAssets).mockImplementationOnce(async () => project.abort());
    const pending = importPatchFile(file);
    if (phase === "read") project.abort();
    await pending;
    expect(saveActiveProjectAssets).toHaveBeenCalledTimes(phase === "store" ? 1 : 0);
    expect(commitProjectChange).not.toHaveBeenCalled();
    expect(selectPatchInWorkspace).not.toHaveBeenCalled();
    expect(setProjectAssets).not.toHaveBeenCalled();
    expect(setRuntimeError).not.toHaveBeenCalled();
  });
});
