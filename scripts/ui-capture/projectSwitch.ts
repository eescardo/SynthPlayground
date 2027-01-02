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

// Keep the source request pending until the copy is visible, without using a network service.
export async function cloneDuringSampleLoad(page: Page, inspectCopy: () => Promise<void>) {
  const url = new URL("/delayed-sample.wav", page.url()).href;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    url,
    async (route) => {
      await pending;
      await route.abort();
    },
    { times: 1 }
  );
  try {
    await page.locator('input[type="url"]').fill(url);
    const started = page.waitForRequest(url);
    await page.getByRole("button", { name: "Load URL", exact: true }).click();
    await started;
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    const clone = page.getByRole("button", { name: "Clone", exact: true });
    if (!(await clone.isVisible())) {
      // Screenshot tooling can be overlaid on a base revision without Clone.
      await page.keyboard.press("Escape");
      return;
    }
    await clone.click();
    const prompt = page.getByRole("dialog", { name: "Clone project" });
    await prompt.getByRole("textbox").press("Enter");
    await prompt.waitFor({ state: "hidden" });
    await inspectCopy();
  } finally {
    release();
  }
}
