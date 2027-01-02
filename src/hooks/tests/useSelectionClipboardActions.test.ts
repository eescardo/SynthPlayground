import { expect, it, vi } from "vitest";

import { useSelectionClipboardActions } from "@/hooks/useSelectionClipboardActions";
import { getNoteSelectionKey } from "@/lib/clipboard";
import { createDefaultProject } from "@/lib/patch/presets";
import { mountHook } from "./mountHook";

it.each(["cutSelectedNotes", "cutAllTracksInSelection"] as const)(
  "%s edits the source project before a pending clipboard write can outlive a switch",
  async (action) => {
    let project = createDefaultProject();
    const track = project.tracks[0];
    track.notes = [{ id: "note", pitchStr: "C4", startBeat: 0, durationBeats: 1, velocity: 1 }];
    const destination = { ...structuredClone(project), id: "destination" };
    let finishWrite!: () => void;
    const write = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    const writeClipboardPayload = vi.fn(() => write);
    const setContentSelection = vi.fn();
    const hook = mountHook(() =>
      useSelectionClipboardActions({
        project,
        commitProjectChange: (update) => {
          project = update(project);
        },
        contentSelection: { noteKeys: [getNoteSelectionKey(track.id, "note")], automationKeyframeSelectionKeys: [] },
        selectionBeatRange: { startBeat: 0, endBeat: 1, beatSpan: 1 },
        noteClipboardPayload: null,
        writeClipboardPayload,
        setContentSelection,
        clearNoteClipboard: vi.fn(),
        closeTimelineActionsPopover: vi.fn(),
        setPlayheadFromUser: vi.fn()
      })
    );

    const cut = hook.current[action]();
    expect(writeClipboardPayload).toHaveBeenCalledOnce();
    expect(project.tracks[0].notes).toEqual([]);
    project = destination;
    hook.render();
    setContentSelection.mockClear();
    finishWrite();
    await cut;
    expect(project).toBe(destination);
    expect(setContentSelection).not.toHaveBeenCalled();
  }
);
