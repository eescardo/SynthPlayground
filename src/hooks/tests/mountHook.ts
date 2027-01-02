import { createElement, ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { onTestFinished, vi } from "vitest";

// These hooks render no DOM. A root event target is enough to run real React
// updates, layout effects and cleanup in the Node test environment.
export function mountHook<T>(useValue: () => T, wrap: (child: ReactElement) => ReactElement = (child) => child) {
  const ownerDocument = new EventTarget();
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", ownerDocument });
  if (typeof window === "undefined") {
    vi.stubGlobal(
      "window",
      Object.assign(new EventTarget(), {
        document: ownerDocument,
        HTMLIFrameElement: class {},
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval
      })
    );
    onTestFinished(async () => {
      // Let the React scheduler finish all unmounts before removing window.
      await new Promise<void>((resolve) => setImmediate(resolve));
      vi.unstubAllGlobals();
    });
  }
  const root = createRoot(container as unknown as Element);
  onTestFinished(() => root.unmount());
  let current!: T;
  function Probe() {
    current = useValue();
    return null;
  }
  const render = () => flushSync(() => root.render(wrap(createElement(Probe))));
  render();
  return {
    render,
    get current() {
      return current;
    }
  };
}
