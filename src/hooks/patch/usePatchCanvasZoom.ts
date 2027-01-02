"use client";

import {
  createContext,
  RefObject,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState
} from "react";
import { PATCH_CANVAS_MAX_ZOOM, PATCH_CANVAS_MIN_ZOOM } from "@/components/patch/patchCanvasConstants";
import { clamp } from "@/lib/numeric";

export const PatchZoomFlushContext = createContext<RefObject<(() => void) | null> | null>(null);

const ZOOM_WHEEL_SENSITIVITY = 0.0012;
const MOUSE_WHEEL_ZOOM_DELTA_THRESHOLD = 48;
const ZOOM_PERSIST_DEBOUNCE_MS = 120;

function shouldZoomFromWheel(event: WheelEvent, isOverCanvasScroll: boolean) {
  if (event.ctrlKey) {
    return true;
  }
  if (!isOverCanvasScroll) {
    return false;
  }
  if (event.deltaMode !== 0) {
    return true;
  }
  return Math.abs(event.deltaY) >= MOUSE_WHEEL_ZOOM_DELTA_THRESHOLD && Math.abs(event.deltaX) < 2;
}

interface UsePatchCanvasZoomParams {
  canvasSize: { width: number; height: number };
  fitSize?: { width: number; height: number };
  patchId: string;
  rootRef: RefObject<HTMLDivElement | null>;
  savedZoom?: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  onZoomChange: (zoom: number) => void;
}

function resolveFitZoom(scrollEl: HTMLDivElement, fitSize: { width: number; height: number }) {
  const widthRatio = scrollEl.clientWidth > 0 ? scrollEl.clientWidth / fitSize.width : 1;
  const heightRatio = scrollEl.clientHeight > 0 ? scrollEl.clientHeight / fitSize.height : 1;
  return clamp(Math.min(widthRatio, heightRatio), PATCH_CANVAS_MIN_ZOOM, PATCH_CANVAS_MAX_ZOOM);
}

export function usePatchCanvasZoom({
  canvasSize,
  fitSize = canvasSize,
  onZoomChange,
  patchId,
  rootRef,
  savedZoom,
  scrollRef
}: UsePatchCanvasZoomParams) {
  const [zoom, setZoom] = useState(savedZoom ?? 1);
  const zoomRef = useRef(zoom);
  const onZoomChangeRef = useRef(onZoomChange);
  const persistZoomTimerRef = useRef<number | null>(null);
  const pendingPersistZoomRef = useRef<number | null>(null);
  const hasUserZoomedRef = useRef(savedZoom !== undefined);
  const fitSizeRef = useRef(fitSize);

  useEffect(() => {
    fitSizeRef.current = fitSize;
  }, [fitSize]);

  useLayoutEffect(() => {
    onZoomChangeRef.current = onZoomChange;
  }, [onZoomChange]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  const flushZoom = useCallback(() => {
    if (persistZoomTimerRef.current !== null) {
      window.clearTimeout(persistZoomTimerRef.current);
      persistZoomTimerRef.current = null;
    }
    const pendingZoom = pendingPersistZoomRef.current;
    pendingPersistZoomRef.current = null;
    if (pendingZoom !== null) onZoomChangeRef.current(pendingZoom);
  }, []);

  const flushRef = useContext(PatchZoomFlushContext);
  useImperativeHandle(flushRef, () => flushZoom, [flushZoom]);
  // Drain the previous patch before installing a new patch's change handler.
  useLayoutEffect(() => flushZoom, [flushZoom, patchId]);

  const schedulePersistZoom = useCallback(
    (nextZoom: number) => {
      pendingPersistZoomRef.current = nextZoom;
      if (persistZoomTimerRef.current !== null) {
        window.clearTimeout(persistZoomTimerRef.current);
      }
      persistZoomTimerRef.current = window.setTimeout(flushZoom, ZOOM_PERSIST_DEBOUNCE_MS);
    },
    [flushZoom]
  );

  useEffect(() => {
    hasUserZoomedRef.current = savedZoom !== undefined;
    if (savedZoom !== undefined) {
      zoomRef.current = savedZoom;
      setZoom(savedZoom);
    }
  }, [patchId, savedZoom]);

  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl || savedZoom !== undefined || hasUserZoomedRef.current) {
      return;
    }

    const applyFitZoom = () => {
      if (hasUserZoomedRef.current || savedZoom !== undefined) {
        return;
      }
      const nextZoom = resolveFitZoom(scrollEl, fitSizeRef.current);
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
    };

    applyFitZoom();
    const resizeObserver = new ResizeObserver(applyFitZoom);
    resizeObserver.observe(scrollEl);
    return () => resizeObserver.disconnect();
  }, [patchId, savedZoom, scrollRef]);

  const applyCanvasWheelZoom = useCallback(
    (event: WheelEvent, anchor: { x: number; y: number }) => {
      event.preventDefault();
      const scrollEl = scrollRef.current;
      if (!scrollEl) {
        return;
      }
      const currentZoom = zoomRef.current;
      const canvasX = (scrollEl.scrollLeft + anchor.x) / currentZoom;
      const canvasY = (scrollEl.scrollTop + anchor.y) / currentZoom;
      const nextZoom = clamp(
        currentZoom * Math.exp(-event.deltaY * ZOOM_WHEEL_SENSITIVITY),
        PATCH_CANVAS_MIN_ZOOM,
        PATCH_CANVAS_MAX_ZOOM
      );
      if (Math.abs(nextZoom - currentZoom) < 0.001) {
        return;
      }
      hasUserZoomedRef.current = true;
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
      schedulePersistZoom(nextZoom);
      window.requestAnimationFrame(() => {
        scrollEl.scrollLeft = canvasX * nextZoom - anchor.x;
        scrollEl.scrollTop = canvasY * nextZoom - anchor.y;
      });
    },
    [schedulePersistZoom, scrollRef]
  );

  useEffect(() => {
    const rootEl = rootRef.current;
    const scrollEl = scrollRef.current;
    if (!rootEl || !scrollEl) {
      return;
    }

    const onWheel = (event: WheelEvent) => {
      const scrollRect = scrollEl.getBoundingClientRect();
      const target = event.target instanceof Node ? event.target : null;
      const isOverCanvasScroll = target ? scrollEl.contains(target) : false;
      if (!shouldZoomFromWheel(event, isOverCanvasScroll)) {
        return;
      }

      const anchor = isOverCanvasScroll
        ? {
            x: event.clientX - scrollRect.left,
            y: event.clientY - scrollRect.top
          }
        : {
            x: scrollEl.clientWidth / 2,
            y: scrollEl.clientHeight / 2
          };
      applyCanvasWheelZoom(event, anchor);
    };

    rootEl.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => rootEl.removeEventListener("wheel", onWheel, { capture: true });
  }, [applyCanvasWheelZoom, rootRef, scrollRef]);

  return { zoom };
}
