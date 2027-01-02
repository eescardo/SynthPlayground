"use client";

import type { ReactNode } from "react";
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

  if (!host.session.ready) return <main className="loading">Loading...</main>;

  return (
    <main className="app">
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
