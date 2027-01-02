"use client";

import { useProjectEditor } from "@/components/app/ProjectEditorContext";
import { PatchWorkspaceController } from "@/components/app/PatchWorkspaceController";

export default function PatchWorkspacePage() {
  const { patchWorkspaceControllerProps } = useProjectEditor();
  return <PatchWorkspaceController {...patchWorkspaceControllerProps} />;
}
