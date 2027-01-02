import { describe, expect, it } from "vitest";
import {
  beginRecordingStart,
  cancelRecordingStart,
  claimRecordingPlaybackStart,
  isRecordingStartCurrent,
  createRecordingStartGate
} from "@/lib/recordingStartGate";

describe("recording start gate", () => {
  it("marks a stale count-in playback start without taking ownership from a newer recording start", () => {
    const gate = createRecordingStartGate();

    const firstToken = beginRecordingStart(gate);
    expect(claimRecordingPlaybackStart(gate, firstToken)).toBe(true);

    const secondToken = beginRecordingStart(gate);
    expect(claimRecordingPlaybackStart(gate, secondToken)).toBe(true);

    expect(isRecordingStartCurrent(gate, firstToken)).toBe(false);
    expect(claimRecordingPlaybackStart(gate, firstToken)).toBe(false);
    expect(isRecordingStartCurrent(gate, secondToken)).toBe(true);
    expect(claimRecordingPlaybackStart(gate, secondToken)).toBe(false);
  });

  it("does not launch the same count-in playback start twice", () => {
    const gate = createRecordingStartGate();
    const token = beginRecordingStart(gate);

    expect(claimRecordingPlaybackStart(gate, token)).toBe(true);
    expect(claimRecordingPlaybackStart(gate, token)).toBe(false);
  });

  it("ignores both count-in ticks and completions after cancellation", () => {
    const gate = createRecordingStartGate();
    const token = beginRecordingStart(gate);
    cancelRecordingStart(gate);

    expect(claimRecordingPlaybackStart(gate, token)).toBe(false);
    expect(isRecordingStartCurrent(gate, token)).toBe(false);
  });
});
