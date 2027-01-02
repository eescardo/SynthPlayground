import { describe, expect, it, vi } from "vitest";
import {
  createSamplePlayerAssetData,
  normalizeSamplePlayerAssetData,
  serializeSamplePlayerAssetForJson
} from "@/lib/patch/samplePlayerAssets";
import { decodeSamplePlayerUrl, resolveSamplePitchAnalysisSamples } from "@/lib/patch/samplePlayer";

describe("sample player helpers", () => {
  it("forwards the import cancellation signal to sample downloads", async () => {
    const controller = new AbortController();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new DOMException("Canceled", "AbortError"));
    try {
      await expect(decodeSamplePlayerUrl("/test.wav", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
      expect(fetchMock).toHaveBeenCalledWith("/test.wav", { signal: controller.signal });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it.each(["resuming", "playing", "ended"])("cancels only live project sample previews (%s)", async (phase) => {
    vi.resetModules();
    const { previewSampleAsset } = await import("@/lib/patch/samplePlayer");
    const controller = new AbortController();
    const source = { start: vi.fn(), connect: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), onended: vi.fn() };
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const resumeContext = vi.fn(() => pending);
    const clearTimeout = vi.fn();
    vi.stubGlobal("window", { setTimeout: () => 1, clearTimeout });
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "suspended";
        resume = resumeContext;
        createBuffer = () => ({ getChannelData: () => new Float32Array(4) });
        createBufferSource = () => source;
      }
    );
    try {
      const preview = previewSampleAsset(
        { name: "tone", sampleRate: 48000, samples: new Float32Array(4) },
        { loop: true, signal: controller.signal }
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(resumeContext).toHaveBeenCalledOnce();
      if (phase === "resuming") controller.abort();
      resume();
      await preview;
      if (phase === "ended") source.onended();
      controller.abort();
      expect(source.start).toHaveBeenCalledTimes(phase === "resuming" ? 0 : 1);
      expect(source.stop).toHaveBeenCalledTimes(phase === "playing" ? 1 : 0);
      expect(source.disconnect).toHaveBeenCalledTimes(phase === "resuming" ? 0 : 1);
      expect(clearTimeout).toHaveBeenCalledTimes(phase === "resuming" ? 0 : 1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("caps pitch analysis samples to a short view over the committed trim", () => {
    const samples = Float32Array.from({ length: 100 }, (_, index) => index);
    const analysisSamples = resolveSamplePitchAnalysisSamples(
      {
        name: "sample.wav",
        sampleRate: 10,
        samples
      },
      0.2,
      0.9,
      2
    );

    expect(Array.from(analysisSamples)).toEqual(Array.from({ length: 20 }, (_, index) => index + 20));
  });

  it("roundtrips sample assets through binary JSON export without numeric sample arrays", () => {
    const asset = createSamplePlayerAssetData({
      name: "tone.wav",
      sampleRate: 48000,
      samples: new Float32Array([0, 0.25, -0.5])
    });

    const serialized = serializeSamplePlayerAssetForJson(asset);
    const normalized = normalizeSamplePlayerAssetData(serialized);

    expect(serialized).toMatchObject({
      version: 2,
      name: "tone.wav",
      encoding: "f32le-base64"
    });
    expect(typeof serialized.samples).toBe("string");
    expect(normalized?.samples).toEqual(new Float32Array([0, 0.25, -0.5]));
  });

  it("does not import legacy inline JSON sample payloads", () => {
    const normalized = normalizeSamplePlayerAssetData(
      '{"version":1,"name":"legacy.wav","sampleRate":48000,"samples":[0,0.25]}'
    );

    expect(normalized).toBeNull();
  });
});
