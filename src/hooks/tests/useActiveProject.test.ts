import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { useActiveProject } from "@/hooks/app/useActiveProject";
import { useAppProjectChanges } from "@/hooks/app/useAppProjectChanges";
import { useAppProjectHistory } from "@/hooks/app/useAppProjectHistory";
import { createDefaultProject } from "@/lib/patch/presets";
import { createClonedProject } from "@/lib/projectLifecycle";
import { mountHook } from "./mountHook";

function setup() {
  const hook = mountHook(() => {
    const active = useActiveProject();
    return { ...active, ...useAppProjectChanges(active), ...useAppProjectHistory(active) };
  });
  flushSync(() => hook.current.resetProjectState(createDefaultProject()));
  return hook;
}

it("keeps the same editor through normal edits and history navigation", () => {
  const hook = setup();
  const initial = hook.current;
  flushSync(() => initial.commitProjectChange((project) => ({ ...project, name: "Mix" })));
  expect(hook.current.project.name).toBe("Mix");
  flushSync(initial.undoProject);
  expect(hook.current.project.name).toBe(initial.project.name);
  flushSync(initial.redoProject);
  expect(hook.current.project.name).toBe("Mix");
  expect(hook.current.revision).toBe(initial.revision);
  expect(hook.current.commitProjectChange).toBe(initial.commitProjectChange);
});

it("replaces history, samples and track selection together and rejects late writes even on a round trip", () => {
  const hook = setup();
  const first = hook.current;
  const clone = createClonedProject(first.project, "Clone");
  const assets = { samplePlayerById: {} };
  const staleEdit = vi.fn(() => first.project);
  flushSync(() => {
    first.resetProjectState(clone, assets);
    first.commitProjectChange(staleEdit);
    first.setProjectAssets(first.projectAssets);
    first.setSelectedTrackId(undefined);
  });
  expect(hook.current.project.name).toBe("Clone");
  expect(hook.current.projectAssets).toBe(assets);
  expect(hook.current.selectedTrackId).toBe(clone.tracks[0].id);
  expect(hook.current.revision).not.toBe(first.revision);
  flushSync(hook.current.undoProject);
  expect(hook.current.project.name).toBe("Clone");

  flushSync(() => hook.current.resetProjectState(first.project));
  flushSync(() => hook.current.commitProjectChange((project) => ({ ...project, name: "Reopened" })));
  flushSync(() => {
    first.commitProjectChange(staleEdit);
    first.undoProject();
  });
  expect(staleEdit).not.toHaveBeenCalled();
  expect(hook.current.project.name).toBe("Reopened");
  flushSync(hook.current.undoProject);
  expect(hook.current.project.name).toBe(first.project.name);
});
