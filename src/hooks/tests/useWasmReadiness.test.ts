import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { useWasmReadiness } from "@/hooks/app/useWasmReadiness";
import type { SproutError, SproutErrorSetter } from "@/lib/sproutErrors";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: (effect: () => void) => queueMicrotask(effect)
}));
vi.mock("@/audio/renderers/wasm/wasmBridge", () => ({ loadDspWasm: async () => undefined }));
vi.mock("@/lib/browserCompatibility", () => ({ getBrowserCompatibilityIssue: () => null }));

afterEach(() => vi.unstubAllEnvs());

it.each(["0", "1"])("clears only renderer errors on readiness (fake audio %s)", async (fakeAudio) => {
  vi.stubEnv("NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO", fakeAudio);
  const warning: SproutError = {
    source: "project_bootstrap",
    code: "recents_refresh_failed",
    severity: "warning",
    message: "Retry from Projects",
    error: new Error("read failed")
  };
  const setRuntimeError = vi.fn<SproutErrorSetter>();
  function Probe() {
    useWasmReadiness({ ready: true, setRuntimeError });
    return null;
  }
  renderToString(createElement(Probe));
  await vi.waitFor(() => expect(setRuntimeError).toHaveBeenCalledOnce());
  const [update] = setRuntimeError.mock.calls[0];
  if (typeof update !== "function") throw new Error("Expected a conditional error update");
  expect(update(warning)).toBe(warning);
  expect(update({ ...warning, source: "wasm_readiness", code: "load_failed" })).toBeNull();
});
