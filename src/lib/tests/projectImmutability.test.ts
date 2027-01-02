import { describe, expect, it, vi } from "vitest";

import { freezeProjectSnapshot } from "@/lib/projectImmutability";
import { createDefaultProject } from "@/lib/patch/presets";

describe("project immutability", () => {
  it("protects the ID of a committed snapshot in production without hiding it from exports", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const project = freezeProjectSnapshot(createDefaultProject());
      const id = project.id;
      expect(Reflect.set(project, "id", "other")).toBe(false);
      expect(Reflect.deleteProperty(project, "id")).toBe(false);
      expect(JSON.parse(JSON.stringify(project)).id).toBe(id);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("freezes committed project snapshots in non-production builds", () => {
    const project = freezeProjectSnapshot(createDefaultProject());

    expect(Object.isFrozen(project)).toBe(true);
    expect(Object.isFrozen(project.tracks)).toBe(true);
    expect(Object.isFrozen(project.tracks[0])).toBe(true);
    expect(Object.isFrozen(project.tracks[0]?.notes)).toBe(true);
    expect(Object.isFrozen(project.patches[0]?.nodes)).toBe(true);
    expect(() => {
      project.tracks[0]!.notes.push({
        id: "mutating_note",
        pitchStr: "C4",
        startBeat: 0,
        durationBeats: 1,
        velocity: 0.8
      });
    }).toThrow();
  });
});
