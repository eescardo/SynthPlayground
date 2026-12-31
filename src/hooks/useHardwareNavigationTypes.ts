"use client";

import { RefObject } from "react";
import { AudioEngine } from "@/audio/engine";
import type { TimelineActionsPopoverRequest } from "@/components/tracks/TrackCanvas";
import { ContentSelection } from "@/lib/clipboard";
import { SproutErrorSetter } from "@/lib/sproutErrors";
import { Project, Track } from "@/types/music";

export type WorkspaceView = "composer" | "patch-workspace";

export interface ActiveKeyboardPlacement {
  noteId: string;
  trackId: string;
  startBeat: number;
  durationBeats: number;
  startedAtMs: number;
  pitchStr: string;
  triggerKey: string;
  tracksDefaultPitch: boolean;
}

export interface GhostPreviewNote {
  trackId: string;
  startBeat: number;
  durationBeats: number;
  pitchStr: string;
  anchorPlayheadBeat: number;
}

export interface UseHardwareNavigationArgs {
  view: WorkspaceView;
  projectGridBeats: number;
  projectMeter: Project["global"]["meter"];
  projectTempo: number;
  tracks: Track[];
  selectedTrack?: Track;
  playheadBeat: number;
  playbackEndBeat: number;
  isPlaying: boolean;
  recordPhase: "idle" | "count_in" | "recording";
  pitchPickerOpen: boolean;
  previewPitchPickerOpen: boolean;
  defaultPitch: string;
  pitchPreviewPitch: string;
  selectionKind: "none" | "content" | "timeline";
  contentSelection: ContentSelection;
  selectionActionPopoverCollapsed: boolean;
  setPitchPreviewPitch: (pitch: string) => void;
  setSelectedTrackId: (trackId: string) => void;
  setPlayheadBeatFromUser: (beat: number) => void;
  setPlayheadBeatPreservingSelection: (beat: number) => void;
  requestTimelineActionsPopover: (request: TimelineActionsPopoverRequest) => void;
  setContentSelection: (selection: ContentSelection, options?: { keepCollapsed?: boolean }) => void;
  expandSelectionActionPopover: () => void;
  toggleTrackMacroPanel: (trackId: string, expanded: boolean) => void;
  deleteNote: (trackId: string, noteId: string) => void;
  commitProjectChange: (
    updater: (current: Project) => Project,
    options?: { actionKey?: string; coalesce?: boolean }
  ) => void;
  audioEngineRef: RefObject<AudioEngine | null>;
  releaseHeldDefaultPitchPreview: () => void;
  startHeldDefaultPitchPreview: (pitch?: string) => void;
  onComposerPlay: () => void;
  onComposerStop: () => void;
  setRuntimeError: SproutErrorSetter;
}

export interface HardwareNavigationResult {
  releaseHeldNotes: () => void;
  activePlacement: ActiveKeyboardPlacement | null;
  ghostPreviewNote: GhostPreviewNote | null;
  tabSelectionPreviewNote: { trackId: string; noteId: string } | null;
  playheadNavigationFocused: boolean;
  selectedContentTabStopFocusToken: number;
  returnSelectionFocusToPlayhead: () => void;
}
