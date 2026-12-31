import type { Page } from "@playwright/test";

// Hold a real IndexedDB transaction open so the pending UI is deterministic on fast machines.
export async function withRecentsWriteBlocked(page: Page, run: () => Promise<void>) {
  const release = await page.evaluateHandle(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("synth-playground");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const store = db.transaction("project_meta", "readwrite").objectStore("project_meta");
    let holding = true;
    // Keep the handler anonymous so tsx doesn't inject a Node-only __name helper into the page.
    store.get("recent_projects").onsuccess = function () {
      if (holding) store.get("recent_projects").onsuccess = this.onsuccess;
    };
    return () => {
      holding = false;
      db.close();
    };
  });
  try {
    await run();
  } finally {
    await release.evaluate((unlock) => unlock());
    await release.dispose();
  }
}
