import { createElement, Fragment, useRef, type ReactElement } from "react";
import { usePathname } from "next/navigation";
import { expect, it, vi } from "vitest";
import {
  CanvasViewportContext,
  useCanvasViewport,
  usePanelScroll,
  useRouteViewport
} from "@/hooks/app/useCanvasViewport";
import { mountHook } from "./mountHook";

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));

function Route({ editor }: { editor: ReactElement }) {
  return createElement(CanvasViewportContext.Provider, { value: useRouteViewport() }, editor);
}

function useScrollElement() {
  return useRef({ scrollLeft: 0, scrollTop: 0 } as HTMLElement);
}

it("preserves independent scroll positions across editor replacement only within a route", () => {
  vi.mocked(usePathname).mockReturnValue("/patch-workspace");
  let revision = 0;
  const hook = mountHook(
    () => {
      const canvas = useScrollElement();
      const inspector = useScrollElement();
      const macros = useScrollElement();
      const tabs = useScrollElement();
      useCanvasViewport(canvas);
      usePanelScroll(inspector, "inspector");
      usePanelScroll(macros, "macros");
      usePanelScroll(tabs, "tabs");
      return { canvas: canvas.current, inspector: inspector.current, macros: macros.current, tabs: tabs.current };
    },
    (child) => createElement(Route, { editor: createElement(Fragment, { key: revision }, child) })
  );

  const original = hook.current;
  original.canvas.scrollLeft = 40;
  original.canvas.scrollTop = 80;
  original.inspector.scrollTop = 115;
  original.macros.scrollTop = 67;
  original.tabs.scrollLeft = 220;
  revision++;
  hook.render();
  expect(hook.current.inspector).not.toBe(original.inspector);
  expect(hook.current).toEqual(original);

  vi.mocked(usePathname).mockReturnValue("/");
  hook.render();
  vi.mocked(usePathname).mockReturnValue("/patch-workspace");
  hook.render();
  for (const element of Object.values(hook.current)) {
    expect(element).toEqual({ scrollLeft: 0, scrollTop: 0 });
  }
});
