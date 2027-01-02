import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { usePitchPickerDialogs } from "@/hooks/app/useAppPitchPicker";
import { useExplodeSelectionDialog } from "@/hooks/useExplodeSelectionDialog";
import { useLoopSettings } from "@/hooks/useLoopSettings";
import { createDefaultProject } from "@/lib/patch/presets";
import { mountHook } from "./mountHook";

it("routes keyboard and pointer pitch choices to the active picker only", () => {
  const project = createDefaultProject();
  const track = project.tracks[0];
  track.notes = [{ id: "note", pitchStr: "D4", startBeat: 0, durationBeats: 1, velocity: 1 }];
  const updateNote = vi.fn();
  const previewNoteForPitchPicker = vi.fn();
  const previewSelectedPatchNow = vi.fn();
  let editingNote = true;
  const hook = mountHook(() =>
    usePitchPickerDialogs({
      project,
      pitchPicker: editingNote ? { trackId: track.id, noteId: "note" } : null,
      updateNote,
      previewNoteForPitchPicker,
      closePitchPicker: vi.fn(),
      patchWorkspace: {
        previewPitch: "E4",
        previewPitchPickerOpen: !editingNote,
        setPreviewPitch: vi.fn(),
        setPreviewPitchPickerOpen: vi.fn(),
        previewSelectedPatchNow
      }
    })
  );
  const pressC = () => window.dispatchEvent(Object.assign(new Event("keydown"), { key: "o" }));
  expect(hook.current.note.selectedPitch).toBe("D4");
  pressC();
  hook.current.note.onSelectPitch("F4");
  expect(previewNoteForPitchPicker.mock.calls).toEqual([
    [track.id, "note", "C4"],
    [track.id, "note", "F4"]
  ]);
  expect(previewSelectedPatchNow).not.toHaveBeenCalled();

  editingNote = false;
  hook.render();
  expect(hook.current.preview.selectedPitch).toBe("E4");
  pressC();
  hook.current.preview.onSelectPitch("G4");
  expect(previewSelectedPatchNow.mock.calls).toEqual([["C4"], ["G4"]]);
  expect(updateNote).toHaveBeenCalledTimes(2);
});

it("keeps invalid explode input open and applies timeline changes to all tracks", () => {
  const explodeSelection = vi.fn();
  const hook = mountHook(() =>
    useExplodeSelectionDialog({
      selectionBeatRange: { startBeat: 0, endBeat: 2, beatSpan: 2 },
      selectionKind: "timeline",
      explodeSelection,
      onCollapseSelectionActionPopover: vi.fn()
    })
  );
  flushSync(hook.current.openExplodeSelectionDialog);
  flushSync(() => hook.current.dialogProps.onCountTextChange("0"));
  flushSync(hook.current.dialogProps.onConfirm);
  expect(hook.current.dialogProps.open).toBe(true);
  expect(explodeSelection).not.toHaveBeenCalled();
  flushSync(() => {
    hook.current.dialogProps.onCountTextChange("3");
    hook.current.dialogProps.onModeChange("replace");
  });
  flushSync(hook.current.dialogProps.onConfirm);
  expect(explodeSelection).toHaveBeenCalledWith({ iterations: 3, mode: "replace", scope: "all-tracks" });
  expect(hook.current.dialogProps.open).toBe(false);
});

it("commits a conflicting loop only when the user accepts the split", () => {
  const project = createDefaultProject();
  project.global.loop = [];
  const track = project.tracks[0];
  track.notes = [{ id: "note", pitchStr: "C4", startBeat: 0, durationBeats: 2, velocity: 1 }];
  const commitProjectChange = vi.fn();
  const hook = mountHook(() => useLoopSettings({ project, commitProjectChange, onCloseLoopPopover: vi.fn() }));
  const addMarker = () => hook.current.addLoopBoundary(1, "start");
  flushSync(addMarker);
  expect(hook.current.conflictDialog?.trackNameById.get(track.id)).toBe(track.name);
  flushSync(hook.current.conflictDialog!.onCancel);
  expect(commitProjectChange).not.toHaveBeenCalled();
  flushSync(addMarker);
  flushSync(hook.current.conflictDialog!.onSplit);
  expect(commitProjectChange).toHaveBeenCalledOnce();
  expect(commitProjectChange.mock.calls[0][0](project).tracks[0].notes).toHaveLength(2);
  expect(hook.current.conflictDialog).toBeNull();
});
