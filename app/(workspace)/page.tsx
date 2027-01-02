"use client";

import { useProjectEditor } from "@/components/app/ProjectEditorContext";
import { ComposerController } from "@/components/app/ComposerController";

export default function ComposerPage() {
  const { composerControllerProps } = useProjectEditor();
  return <ComposerController {...composerControllerProps} />;
}
