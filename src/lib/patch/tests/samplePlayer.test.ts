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
