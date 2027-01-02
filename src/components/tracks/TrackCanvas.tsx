"use client";

import { useCanvasViewport } from "@/hooks/app/useCanvasViewport";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { TrackCanvasOverlays } from "@/components/tracks/TrackCanvasOverlays";
import { AutomationKeyframeRect, resolveFixedLaneSliderBounds } from "@/components/tracks/trackCanvasAutomationLane";
import {
  BEAT_ZOOM_STEP,
  BEAT_WIDTH,
  HEADER_WIDTH,
  MAX_BEAT_WIDTH,
  MIN_BEAT_WIDTH,
  NOTE_RESIZE_HANDLE_WIDTH,
  RULER_HEIGHT
} from "@/components/tracks/trackCanvasConstants";
import { LoopMarkerRect, MuteRect, PitchRect } from "@/components/tracks/trackCanvasGeometry";
import { renderTrackCanvas } from "@/components/tracks/trackCanvasDrawing";
import { consumeTimelinePopoverWheelEvent, wheelDeltaToPixels } from "@/components/tracks/trackCanvasWheelGuards";
import { useTrackCanvasPointerInteractions } from "@/hooks/tracks/useTrackCanvasPointerInteractions";
import type { NoteRect } from "@/hooks/tracks/trackCanvasPointerTypes";
import { TrackCanvasProps, TrackLayout } from "@/components/tracks/trackCanvasTypes";
import { useTrackCanvasRenderModel } from "@/components/tracks/trackCanvasRenderModel";
import { useTrackCanvasPlayheadAutoScroll } from "@/hooks/tracks/useTrackCanvasPlayheadAutoScroll";
import { useTrackCanvasPopovers } from "@/hooks/tracks/useTrackCanvasPopovers";
import { useTrackCanvasWheelPitchEditing } from "@/hooks/tracks/useTrackCanvasWheelPitchEditing";
import { clamp01 } from "@/lib/numeric";
import { isTrackVolumeMuted } from "@/lib/trackVolume";
import { Track } from "@/types/music";
export type {
  TimelineActionsPopoverRequest,
  TrackCanvasProps,
  TrackCanvasSelection
} from "@/components/tracks/trackCanvasTypes";

export function TrackCanvas(props: TrackCanvasProps) {
  const { automationActions, noteActions, patchActions, project, selection, selectionActions, trackActions } = props;
  const { onUpdateNote } = noteActions;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rulerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const savedViewport = useCanvasViewport(wrapperRef);
  const beatWidthRef = useRef(BEAT_WIDTH);
  const totalBeatsRef = useRef(0);
  const zoomGestureRef = useRef<{ beat: number; clientX: number } | null>(null);
  const zoomGestureTimerRef = useRef<number | null>(null);
  const zoomScrollCorrectionTokenRef = useRef(0);
  const playheadTabStopRef = useRef<HTMLButtonElement | null>(null);
  const selectedContentTabStopRef = useRef<HTMLButtonElement | null>(null);
  const handledSelectedContentFocusTokenRef = useRef(0);
  const noteRectsRef = useRef<NoteRect[]>([]);
  const automationKeyframeRectsRef = useRef<AutomationKeyframeRect[]>([]);
  const muteRectsRef = useRef<MuteRect[]>([]);
  const pitchRectsRef = useRef<PitchRect[]>([]);
  const loopMarkerRectsRef = useRef<LoopMarkerRect[]>([]);
  const [playheadTabStopFocused, setPlayheadTabStopFocused] = useState(false);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editingTrackName, setEditingTrackName] = useState("");
  const [selectedContentTabStopFocused, setSelectedContentTabStopFocused] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(savedViewport?.width ?? 0);
  const [scrollLeft, setScrollLeft] = useState(savedViewport?.left ?? 0);
  const [beatWidth, setBeatWidth] = useState(() => savedViewport?.beatWidth ?? BEAT_WIDTH);
  beatWidthRef.current = beatWidth;
  const {
    volumePopoverTrackId,
    volumePopoverPosition,
    openVolumePopover,
    openPanPopover,
    closeMixerPopovers,
    scheduleVolumePopoverOpen,
    scheduleVolumePopoverDismiss,
    cancelScheduledVolumePopoverDismiss,
    panPopoverTrackId,
    panPopoverPosition
  } = useTrackCanvasPopovers(wrapperRef);
  const orderedTrackIdsKey = JSON.stringify(project.tracks.map((track) => track.id));
  const orderedTrackIdsKeyRef = useRef(orderedTrackIdsKey);

  useEffect(() => {
    if (orderedTrackIdsKeyRef.current !== orderedTrackIdsKey) {
      orderedTrackIdsKeyRef.current = orderedTrackIdsKey;
      closeMixerPopovers();
    }
  }, [closeMixerPopovers, orderedTrackIdsKey]);

  const {
    activeRecordedNotes,
    countInLabel,
    defaultPitch,
    ghostPlayheadBeat,
    ghostPreviewNote,
    hideSelectionActionPopover,
    invalidPatchIds,
    keyboardPlacementNote,
    tabSelectionPreviewNote,
    playheadFocused,
    playheadBeat,
    selectedContentTabStopFocusToken,
    selectedTrackId,
    selectionMarqueeActive,
    timelineActionsPopoverOpen
  } = props;
  const { onRequestTimelineActionsPopover, onReturnSelectedNoteFocusToPlayhead, onSetPlayheadBeat } = props;
  const {
    automationKeyframeSelectionKeys,
    gridBeats,
    height,
    meterBeats,
    playheadTabStopLeft,
    projectEndBeat,
    selectedContentTabStopRect,
    selectedNoteKeys,
    selectionBeatRange,
    selectionLabel,
    selectionMarkerTrackId,
    totalBeats,
    trackLayouts,
    viewport,
    width
  } = useTrackCanvasRenderModel({
    beatWidth,
    playheadBeat,
    project,
    scrollLeft,
    selection,
    viewportWidth
  });
  totalBeatsRef.current = totalBeats;

  const beatFromX = useCallback((x: number) => (x - HEADER_WIDTH) / beatWidth, [beatWidth]);
  const fixedLaneValueFromX = (x: number) => {
    const { sliderStartX, sliderEndX } = resolveFixedLaneSliderBounds({
      headerWidth: HEADER_WIDTH,
      viewport,
      width
    });
    return clamp01((x - sliderStartX) / Math.max(1, sliderEndX - sliderStartX));
  };
  const isTrackSilenced = useCallback((track: Track) => track.mute || isTrackVolumeMuted(track.volume), []);
  const getSelectionPopoverAnchorPosition = useCallback(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || !selectionBeatRange) {
      return null;
    }
    const rect = wrapper.getBoundingClientRect();
    return {
      left: rect.left + HEADER_WIDTH + selectionBeatRange.endBeat * beatWidth + 14 - wrapper.scrollLeft,
      top: rect.top + 10
    };
  }, [beatWidth, selectionBeatRange]);

  const correctZoomScroll = useCallback((anchorBeat: number, clientX: number) => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) {
      return;
    }
    const wrapperRect = wrapper.getBoundingClientRect();
    const anchorOffsetX = clientX - wrapperRect.left;
    const measuredBeatWidth =
      totalBeatsRef.current > 0
        ? Math.max(1, (canvas.width - HEADER_WIDTH) / totalBeatsRef.current)
        : beatWidthRef.current;
    const measuredBeat = (wrapper.scrollLeft + anchorOffsetX - HEADER_WIDTH) / measuredBeatWidth;
    const correctionPx = (anchorBeat - measuredBeat) * measuredBeatWidth;
    if (Math.abs(correctionPx) < 0.5) {
      return;
    }
    const maxScrollLeft = Math.max(0, wrapper.scrollWidth - wrapper.clientWidth);
    wrapper.scrollLeft = Math.min(maxScrollLeft, Math.max(0, wrapper.scrollLeft + correctionPx));
  }, []);

  const onWheelZoom = useCallback(
    (event: WheelEvent) => {
      if (consumeTimelinePopoverWheelEvent(event)) {
        return;
      }
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      const wrapper = wrapperRef.current;
      if (!wrapper) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const clientX = event.clientX;
      const currentBeatWidth = beatWidthRef.current;
      const wrapperRect = wrapper.getBoundingClientRect();
      const anchorOffsetX = clientX - wrapperRect.left;
      const existingGesture = zoomGestureRef.current;
      const pointerMoved = existingGesture ? Math.abs(clientX - existingGesture.clientX) > 6 : false;
      const anchorBeat =
        existingGesture && !pointerMoved
          ? existingGesture.beat
          : Math.max(0, (wrapper.scrollLeft + anchorOffsetX - HEADER_WIDTH) / currentBeatWidth);
      zoomGestureRef.current = { beat: anchorBeat, clientX };
      if (zoomGestureTimerRef.current !== null) {
        window.clearTimeout(zoomGestureTimerRef.current);
      }
      zoomGestureTimerRef.current = window.setTimeout(() => {
        zoomGestureRef.current = null;
        zoomGestureTimerRef.current = null;
      }, 180);

      const zoomFactor = event.deltaY < 0 ? BEAT_ZOOM_STEP : 1 / BEAT_ZOOM_STEP;
      const proposedBeatWidth = Math.min(MAX_BEAT_WIDTH, Math.max(MIN_BEAT_WIDTH, currentBeatWidth * zoomFactor));
      let nextBeatWidth = proposedBeatWidth;
      const proposedScrollLeft = HEADER_WIDTH + anchorBeat * proposedBeatWidth - anchorOffsetX;
      if (proposedBeatWidth < currentBeatWidth && proposedScrollLeft < 0) {
        const resistance = 1 / (1 + Math.abs(proposedScrollLeft) / 180);
        const currentScrollLeft = HEADER_WIDTH + anchorBeat * currentBeatWidth - anchorOffsetX;
        if (currentScrollLeft < 0 || anchorBeat <= 0) {
          nextBeatWidth = currentBeatWidth - (currentBeatWidth - proposedBeatWidth) * resistance;
        } else {
          const boundaryBeatWidth = (anchorOffsetX - HEADER_WIDTH) / anchorBeat;
          nextBeatWidth = boundaryBeatWidth - (boundaryBeatWidth - proposedBeatWidth) * resistance;
        }
        nextBeatWidth = Math.min(currentBeatWidth, Math.max(MIN_BEAT_WIDTH, nextBeatWidth));
      }
      if (Math.abs(nextBeatWidth - currentBeatWidth) < 0.1) {
        return;
      }

      const nextScrollLeft = Math.max(0, HEADER_WIDTH + anchorBeat * nextBeatWidth - anchorOffsetX);
      flushSync(() => {
        setBeatWidth(nextBeatWidth);
      });
      beatWidthRef.current = nextBeatWidth;
      if (savedViewport) savedViewport.beatWidth = nextBeatWidth;
      wrapper.scrollLeft = nextScrollLeft;
      correctZoomScroll(anchorBeat, clientX);
      zoomScrollCorrectionTokenRef.current += 1;
      const correctionToken = zoomScrollCorrectionTokenRef.current;
      window.requestAnimationFrame(() => {
        if (correctionToken === zoomScrollCorrectionTokenRef.current) {
          correctZoomScroll(anchorBeat, clientX);
        }
      });
    },
    [correctZoomScroll, savedViewport]
  );

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }
    wrapper.addEventListener("wheel", onWheelZoom, { passive: false, capture: true });
    return () => {
      wrapper.removeEventListener("wheel", onWheelZoom, true);
      if (zoomGestureTimerRef.current !== null) {
        window.clearTimeout(zoomGestureTimerRef.current);
        zoomGestureTimerRef.current = null;
      }
    };
  }, [onWheelZoom]);

  const onReorderHandleWheel = useCallback(
    (event: WheelEvent) => {
      const wrapper = wrapperRef.current;
      if (!wrapper) {
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        onWheelZoom(event);
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      wrapper.scrollLeft += wheelDeltaToPixels(event.deltaX, event.deltaMode, wrapper.clientWidth);
      wrapper.scrollTop += wheelDeltaToPixels(event.deltaY, event.deltaMode, wrapper.clientHeight);
    },
    [onWheelZoom]
  );

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }
    const updateViewportWidth = () => {
      if (savedViewport) savedViewport.width = wrapper.clientWidth;
      setViewportWidth(wrapper.clientWidth);
    };
    const updateScrollLeft = () => {
      if (savedViewport) savedViewport.left = wrapper.scrollLeft;
      setScrollLeft(wrapper.scrollLeft);
    };
    updateViewportWidth();
    updateScrollLeft();
    const observer = new ResizeObserver(updateViewportWidth);
    observer.observe(wrapper);
    wrapper.addEventListener("scroll", updateScrollLeft, { passive: true });
    return () => {
      observer.disconnect();
      wrapper.removeEventListener("scroll", updateScrollLeft);
    };
  }, [savedViewport]);

  const getCanvasPoint = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return { x: 0, y: 0 };
    }
    const rect = canvas.getBoundingClientRect();
    const wrapperRect = wrapperRef.current?.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const pointerWithinStickyRuler = Boolean(
      wrapperRect && clientY >= wrapperRect.top && clientY <= wrapperRect.top + RULER_HEIGHT
    );
    return {
      x: (clientX - rect.left) * scaleX,
      y: pointerWithinStickyRuler && wrapperRect ? (clientY - wrapperRect.top) * scaleY : (clientY - rect.top) * scaleY
    };
  }, []);

  useTrackCanvasWheelPitchEditing({
    wrapperRef,
    pitchRectsRef,
    tracks: project.tracks,
    getCanvasPoint,
    onUpdateNote
  });

  const getTrackLayoutAtY = useCallback(
    (y: number): TrackLayout | null => {
      if (y < RULER_HEIGHT) {
        return null;
      }
      return trackLayouts.find((layout) => y >= layout.y && y <= layout.y + layout.height) ?? null;
    },
    [trackLayouts]
  );

  const {
    hoveredPitch,
    hoveredNote,
    hoveredAutomationKeyframe,
    hoveredLoopMarker,
    hoveredCompositionEnd,
    selectedLoopMarker,
    hoveredPlayhead,
    canvasCursor,
    selectionRect,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerLeave,
    onDoubleClick
  } = useTrackCanvasPointerInteractions({
    canvas: {
      canvasRef,
      noteRectsRef,
      automationKeyframeRectsRef,
      muteRectsRef,
      pitchRectsRef,
      loopMarkerRectsRef
    },
    model: {
      project,
      trackLayouts,
      playheadBeat,
      projectEndBeat,
      gridBeats,
      defaultPitch,
      selection,
      contentSelection:
        selection.kind === "note"
          ? {
              noteKeys: selection.content.noteKeys,
              automationKeyframeSelectionKeys: selection.content.automationKeyframeSelectionKeys
            }
          : undefined
    },
    actions: {
      noteActions,
      automationActions,
      selectionActions,
      trackActions,
      onSetPlayheadBeat,
      onRequestTimelineActionsPopover
    },
    geometry: {
      getCanvasPoint,
      getTrackLayoutAtY,
      beatFromX,
      beatWidth,
      fixedLaneValueFromX,
      headerWidth: HEADER_WIDTH,
      noteResizeHandleWidth: NOTE_RESIZE_HANDLE_WIDTH
    }
  });

  const draw = useCallback(() => {
    renderTrackCanvas({
      activeRecordedNotes,
      automationKeyframeRectsRef,
      canvasRef,
      countInLabel,
      ghostPlayheadBeat,
      ghostPreviewNote,
      hideSelectionActionPopover,
      hoveredAutomationKeyframe,
      hoveredLoopMarker,
      hoveredCompositionEnd,
      selectedLoopMarker,
      hoveredNote,
      hoveredPitch,
      hoveredPlayhead,
      invalidPatchIds,
      isTrackSilenced,
      keyboardPlacementNote,
      loopMarkerRectsRef,
      muteRectsRef,
      noteRectsRef,
      pitchRectsRef,
      playheadBeat,
      playheadTabStopFocused,
      project,
      renderModel: {
        automationKeyframeSelectionKeys,
        beatWidth,
        gridBeats,
        height,
        meterBeats,
        projectEndBeat,
        selectedNoteKeys,
        selectionBeatRange,
        selectionMarkerTrackId,
        totalBeats,
        trackLayouts,
        viewport,
        width
      },
      selectedContentTabStopFocused,
      selectedTrackId,
      selection,
      selectionMarqueeActive,
      selectionRect,
      tabSelectionPreviewNote,
      timelineActionsPopoverOpen
    });
    const canvas = canvasRef.current;
    const rulerCanvas = rulerCanvasRef.current;
    const rulerContext = rulerCanvas?.getContext("2d");
    if (canvas && rulerCanvas && rulerContext) {
      rulerContext.clearRect(0, 0, width, RULER_HEIGHT);
      rulerContext.drawImage(canvas, 0, 0, width, RULER_HEIGHT, 0, 0, width, RULER_HEIGHT);
    }
  }, [
    countInLabel,
    beatWidth,
    ghostPlayheadBeat,
    ghostPreviewNote,
    hideSelectionActionPopover,
    tabSelectionPreviewNote,
    timelineActionsPopoverOpen,
    height,
    hoveredPlayhead,
    playheadTabStopFocused,
    hoveredPitch,
    hoveredNote,
    hoveredAutomationKeyframe,
    hoveredLoopMarker,
    hoveredCompositionEnd,
    selectedLoopMarker,
    isTrackSilenced,
    meterBeats,
    activeRecordedNotes,
    keyboardPlacementNote,
    invalidPatchIds,
    playheadBeat,
    gridBeats,
    projectEndBeat,
    project,
    selectedNoteKeys,
    selectedContentTabStopFocused,
    automationKeyframeSelectionKeys,
    selectionBeatRange,
    selectionMarkerTrackId,
    selectedTrackId,
    selection,
    selectionMarqueeActive,
    selectionRect,
    totalBeats,
    trackLayouts,
    viewport,
    width
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  useTrackCanvasPlayheadAutoScroll({
    beatWidth,
    wrapperRef,
    playheadBeat,
    playheadFocused: Boolean(playheadFocused),
    isPlaying: Boolean(props.isPlaying)
  });

  useEffect(() => {
    if (!editingTrackId) {
      return;
    }
    const trackStillExists = project.tracks.some((track) => track.id === editingTrackId);
    if (!trackStillExists) {
      setEditingTrackId(null);
      setEditingTrackName("");
    }
  }, [editingTrackId, project.tracks]);

  useEffect(() => {
    if (!playheadFocused) {
      return;
    }
    if (document.activeElement === selectedContentTabStopRef.current) {
      return;
    }
    playheadTabStopRef.current?.focus();
  }, [playheadBeat, playheadFocused]);

  useEffect(() => {
    if (!selectedContentTabStopFocusToken || !selectedContentTabStopRect) {
      return;
    }
    if (handledSelectedContentFocusTokenRef.current === selectedContentTabStopFocusToken) {
      return;
    }
    handledSelectedContentFocusTokenRef.current = selectedContentTabStopFocusToken;
    selectedContentTabStopRef.current?.focus();
  }, [selectedContentTabStopFocusToken, selectedContentTabStopRect]);

  useEffect(() => {
    if (selectedContentTabStopRect) {
      return;
    }
    setSelectedContentTabStopFocused(false);
  }, [selectedContentTabStopRect]);

  const visibleBeatStart = Math.max(0, viewport.scrollLeft / beatWidth);
  const visibleBeatRange = {
    startBeat: visibleBeatStart,
    endBeat: Math.max(visibleBeatStart, (viewport.scrollLeft + viewport.width - HEADER_WIDTH) / beatWidth)
  };

  return (
    <TrackCanvasOverlays
      project={project}
      canvasRef={canvasRef}
      rulerCanvasRef={rulerCanvasRef}
      wrapperRef={wrapperRef}
      playheadTabStopRef={playheadTabStopRef}
      selectedContentTabStopRef={selectedContentTabStopRef}
      trackLayouts={trackLayouts}
      width={width}
      height={height}
      beatWidth={beatWidth}
      visibleBeatRange={visibleBeatRange}
      canvasCursor={canvasCursor}
      selectedTrackId={selectedTrackId}
      invalidPatchIds={invalidPatchIds}
      editingTrackId={editingTrackId}
      editingTrackName={editingTrackName}
      setEditingTrackId={setEditingTrackId}
      setEditingTrackName={setEditingTrackName}
      volumePopoverTrackId={volumePopoverTrackId}
      volumePopoverPosition={volumePopoverPosition}
      panPopoverTrackId={panPopoverTrackId}
      panPopoverPosition={panPopoverPosition}
      openVolumePopover={openVolumePopover}
      openPanPopover={openPanPopover}
      closeMixerPopovers={closeMixerPopovers}
      scheduleVolumePopoverOpen={scheduleVolumePopoverOpen}
      scheduleVolumePopoverDismiss={scheduleVolumePopoverDismiss}
      cancelScheduledVolumePopoverDismiss={cancelScheduledVolumePopoverDismiss}
      onReorderHandleWheel={onReorderHandleWheel}
      trackActions={trackActions}
      patchActions={patchActions}
      automationActions={automationActions}
      playheadBeat={playheadBeat}
      meterBeats={meterBeats}
      playheadTabStopLeft={playheadTabStopLeft}
      selectedContentTabStopRect={selectedContentTabStopRect}
      onPlayheadFocus={() => setPlayheadTabStopFocused(true)}
      onPlayheadBlur={() => setPlayheadTabStopFocused(false)}
      onSelectedContentFocus={() => setSelectedContentTabStopFocused(true)}
      onSelectedContentBlur={() => setSelectedContentTabStopFocused(false)}
      onReturnSelectedNoteFocusToPlayhead={onReturnSelectedNoteFocusToPlayhead}
      selection={selection}
      selectionBeatRange={selectionBeatRange}
      selectionLabel={selectionLabel}
      selectionRect={selectionRect}
      hideSelectionActionPopover={hideSelectionActionPopover}
      selectionActions={selectionActions}
      getSelectionPopoverAnchorPosition={getSelectionPopoverAnchorPosition}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onDoubleClick={onDoubleClick}
    />
  );
}
