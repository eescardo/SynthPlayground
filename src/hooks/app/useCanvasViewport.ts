"use client";

import { createContext, useContext, useLayoutEffect, useMemo, type RefObject } from "react";
import { usePathname } from "next/navigation";

// A project replacement used to reuse the same scroll element. Keep the
// viewport for that route, but start fresh when navigating to the other one.
interface ScrollPosition {
  left: number;
  top: number;
}

interface CanvasViewport extends ScrollPosition {
  // The replacement canvas needs its padding on the first render, before restoring scroll.
  width: number;
  height: number;
  inspector: ScrollPosition;
  macros: ScrollPosition;
  tabs: ScrollPosition;
  beatWidth?: number;
}

export const CanvasViewportContext = createContext<CanvasViewport | null>(null);

export function useRouteViewport() {
  const pathname = usePathname();
  return useMemo(
    () => ({
      pathname,
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      inspector: { left: 0, top: 0 },
      macros: { left: 0, top: 0 },
      tabs: { left: 0, top: 0 }
    }),
    [pathname]
  );
}

export function useCanvasViewport(elementRef: RefObject<HTMLElement | null>) {
  const viewport = useContext(CanvasViewportContext);
  useScrollPosition(elementRef, viewport);
  return viewport;
}

export function usePanelScroll(elementRef: RefObject<HTMLElement | null>, panel: "inspector" | "macros" | "tabs") {
  const viewport = useContext(CanvasViewportContext);
  useScrollPosition(elementRef, viewport?.[panel]);
}

function useScrollPosition(elementRef: RefObject<HTMLElement | null>, viewport: ScrollPosition | null | undefined) {
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || !viewport) return;
    element.scrollLeft = viewport.left;
    element.scrollTop = viewport.top;
    return () => {
      viewport.left = element.scrollLeft;
      viewport.top = element.scrollTop;
    };
  }, [elementRef, viewport]);
}
