"use client";

import { createContext, useContext, useLayoutEffect, useMemo, type RefObject } from "react";
import { usePathname } from "next/navigation";

// A project replacement used to reuse the same scroll element. Keep the
// viewport for that route, but start fresh when navigating to the other one.
interface CanvasViewport {
  // The replacement canvas needs its padding on the first render, before restoring scroll.
  width: number;
  height: number;
  left: number;
  top: number;
  beatWidth?: number;
}

export const CanvasViewportContext = createContext<CanvasViewport | null>(null);

export function useRouteViewport() {
  const pathname = usePathname();
  return useMemo(() => ({ pathname, left: 0, top: 0, width: 0, height: 0 }), [pathname]);
}

export function useCanvasViewport(elementRef: RefObject<HTMLElement | null>) {
  const viewport = useContext(CanvasViewportContext);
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
  return viewport;
}
