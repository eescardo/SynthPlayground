"use client";

import { useLayoutEffect, type ReactNode } from "react";
import { CanvasViewportContext, useRouteViewport } from "@/hooks/app/useCanvasViewport";
import { useProjectHost } from "@/hooks/app/useProjectHost";
import { AppRootOverlays } from "./AppRootOverlays";
import { ComposerInteractionProvider } from "./ComposerInteraction";
import { ProjectEditor } from "./ProjectEditor";

export function AppRoot({ children }: { children: ReactNode }) {
  return (
    <ComposerInteractionProvider>
      <AppShell>{children}</AppShell>
    </ComposerInteractionProvider>
  );
}

function AppShell({ children }: { children: ReactNode }) {
  const host = useProjectHost();
  const viewport = useRouteViewport();
  const { writeLocked } = host.session;
  useLayoutEffect(() => {
    if (!writeLocked) return;
    // Inert controls don't intercept shortcuts targeting the document itself.
    const block = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const events = ["keydown", "keyup", "copy", "cut", "paste"];
    for (const type of events) window.addEventListener(type, block, true);
    return () => {
      for (const type of events) window.removeEventListener(type, block, true);
    };
  }, [writeLocked]);

  if (!host.session.ready) return <main className="loading">Loading...</main>;

  return (
    <main className="app" inert={writeLocked} aria-busy={writeLocked}>
      <CanvasViewportContext.Provider value={viewport}>
        <ProjectEditor key={host.session.revision} host={host}>
          {children}
        </ProjectEditor>
      </CanvasViewportContext.Provider>
      {host.cloneDialog}
      <AppRootOverlays {...host.wasm} />
    </main>
  );
}
