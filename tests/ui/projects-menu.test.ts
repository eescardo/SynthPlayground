import { expect, type Page } from "@playwright/test";
import { afterEach, test } from "vitest";
import { createSamplePlayerCaptureProject } from "../../scripts/ui-capture/common";
import { cloneDuringSampleLoad, withRecentsWriteBlocked } from "../../scripts/ui-capture/projectSwitch";
import { createDefaultProject } from "../../src/lib/patch/presets";
import {
  createComposerTestHarness,
  createEmptyComposerProject,
  readActiveProject
} from "./helpers/composerTestHarness";

const { cleanup, withSeededComposerPage } = createComposerTestHarness(3603);
afterEach(cleanup);

test("clone prompts for a name and keeps independent edits in recents", async () => {
  const project = createDefaultProject();
  project.name = "Sketch";
  project.global.tempo = 120;
  await withSeededComposerPage(
    project,
    async (page) => {
      const projects = page.getByRole("button", { name: "Projects", exact: true });
      const menu = page.getByRole("dialog", { name: "Project actions" });
      const clone = menu.getByRole("button", { name: "Clone", exact: true });
      const prompt = page.getByRole("dialog", { name: "Clone project" });
      const name = prompt.getByRole("textbox");
      const tempo = page.getByRole("spinbutton", { name: "Tempo" });

      await projects.click();
      await expect(menu.getByRole("heading", { name: "Sprout Projects", level: 2 })).toBeVisible();
      await expect(menu.getByRole("button")).toHaveText(["New", "New From Template", "Clone", "Export", "Import"]);
      await clone.click();
      await expect(name).toBeFocused();
      await expect(name).toHaveValue("Sketch (Copy)");
      await name.fill("  ");
      await expect(prompt.getByRole("button", { name: "Clone" })).toBeDisabled();
      await name.press("Escape");
      await expect(prompt).toBeHidden();
      expect((await readActiveProject(page)).id).toBe(project.id);

      await expect(projects).toBeFocused();
      await projects.press("Enter");
      await clone.press("Space");
      await name.press("Tab");
      const cancel = prompt.getByRole("button", { name: "Cancel" });
      await expect(cancel).toBeFocused();
      await cancel.press("Enter");
      await expect(prompt).toBeHidden();
      await expect(projects).toBeFocused();
      await expect(page.getByRole("status", { name: "Composer mode" })).toHaveText("Editing");

      await page.keyboard.press("+");
      const pitch = page.getByRole("button", { name: "Placement pitch C4+25", exact: true });
      await expect(pitch).toBeVisible();
      const timeline = page.locator(".track-canvas-shell");
      const initialBeatWidth = Number(await timeline.getAttribute("data-beat-width"));
      await timeline.evaluate((element) => {
        element.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -100, cancelable: true }));
      });
      const beatWidth = Number(await timeline.getAttribute("data-beat-width"));
      expect(beatWidth).toBeGreaterThan(initialBeatWidth);
      const offset = await timeline.evaluate(async (element) => {
        // Let the zoom anchor correction run before scrolling into the right padding.
        await new Promise(requestAnimationFrame);
        element.scrollLeft = element.scrollWidth;
        return element.scrollLeft;
      });
      expect(offset).toBeGreaterThan(0);
      await tempo.fill("131");
      const tempoBox = (await tempo.boundingBox())!;
      await projects.click();
      await clone.click();
      await name.fill("  Variation  ");
      await withRecentsWriteBlocked(page, async () => {
        await name.press("Enter");
        await expect(prompt).toHaveAttribute("aria-busy", "true");
        await expect(prompt.getByText("Cloning…")).toBeDisabled();
        expect(await prompt.evaluate((element) => element.matches(":modal"))).toBe(true);
        expect(await prompt.evaluate((element) => getComputedStyle(element, "::backdrop").backdropFilter)).toContain(
          "grayscale"
        );
        await expect(cancel).toBeDisabled();
        await expect(name).toBeDisabled();
        await page.mouse.click(tempoBox.x + 4, tempoBox.y + 4);
        await page.keyboard.press("Escape");
        await page.keyboard.press("Space");
        await page.keyboard.press("Enter");
        await page.keyboard.press("Control+z");
        await page.keyboard.press("Backspace");
        await expect(prompt).toBeVisible();
        await expect(page.locator(".transport-right input[type=number]")).toHaveValue("131");
        await expect(page.locator('[aria-label="Composer mode"]')).toHaveText("Editing");
      });
      await expect(prompt).toBeHidden();
      await expect(projects).toBeFocused();
      await expect(page.locator(".transport-project-name")).toHaveText("Variation");
      await expect(pitch).toBeVisible();
      await expect.poll(() => timeline.evaluate((element) => element.scrollLeft)).toBe(offset);
      await expect(timeline).toHaveAttribute("data-beat-width", String(beatWidth));
      await expect(timeline).toHaveAttribute("data-visible-beat-start", String(offset / beatWidth));
      const copy = await readActiveProject(page);
      expect(copy.id).not.toBe(project.id);
      expect(copy.global.tempo).toBe(131);
      expect(copy.tracks.map((track) => track.notes)).toEqual(project.tracks.map((track) => track.notes));

      await tempo.fill("146");
      await projects.click();
      await menu.getByRole("button", { name: "Sketch" }).click();
      await expect(tempo).toHaveValue("131");
      expect((await readActiveProject(page)).id).toBe(project.id);
      await projects.click();
      await menu.getByRole("button", { name: "Variation" }).click();
      await expect(tempo).toHaveValue("146");
      expect((await readActiveProject(page)).id).toBe(copy.id);
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("New accepts edits until the final snapshot and blocks shortcuts until commit", async () => {
  const project = createDefaultProject();
  project.name = "Source";
  project.global.tempo = 120;
  await withSeededComposerPage(
    project,
    async (page) => {
      const projects = page.getByRole("button", { name: "Projects", exact: true });
      const tempo = page.getByRole("spinbutton", { name: "Tempo" });
      await projects.click();
      // Keep the actual switch transaction alive after the outgoing project has been written.
      const release = await page.evaluateHandle(() => {
        let holding = true;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          const request = put.call(this, value, key);
          if (key === "recent_projects") {
            IDBObjectStore.prototype.put = put;
            const store = this;
            store.get(key).onsuccess = function () {
              if (holding) store.get("recent_projects").onsuccess = this.onsuccess;
            };
          }
          return request;
        };
        return () => {
          holding = false;
          IDBObjectStore.prototype.put = put;
        };
      });
      try {
        await withRecentsWriteBlocked(page, async () => {
          await page.getByRole("button", { name: "New", exact: true }).click();
          await tempo.fill("155");
        });
        await expect(page.locator("main.app")).toHaveJSProperty("inert", true);
        await page.keyboard.press("Control+z");
        await page.keyboard.press("Space");
        await expect(page.locator(".transport-right input[type=number]")).toHaveValue("155");
        await expect(page.locator('[aria-label="Composer mode"]')).toHaveText("Editing");
      } finally {
        await release.evaluate((unlock) => unlock());
        await release.dispose();
      }
      await expect(page.locator(".transport-project-name")).toHaveText("New Project");
      await projects.click();
      await page.getByRole("button", { name: "Source", exact: true }).click();
      await expect(tempo).toHaveValue("155");
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("New releases a recording started while the outgoing project is being saved", async () => {
  const project = createDefaultProject();
  project.name = "Source";
  await withSeededComposerPage(
    project,
    async (page) => {
      const mode = page.getByRole("status", { name: "Composer mode" });
      const record = page.getByRole("button", { name: "Record", exact: true });
      await page.getByRole("button", { name: "Projects", exact: true }).click();
      await withRecentsWriteBlocked(page, async () => {
        await page.getByRole("button", { name: "New", exact: true }).click();
        await record.click();
        await expect(mode).toHaveText("Recording");
      });
      await expect(page.locator(".transport-project-name")).toHaveText("New Project");
      await expect(mode).toHaveText("Editing");
      await record.click();
      await expect(mode).toHaveText("Recording");
      await expect(page.locator(".recording-dock")).toBeVisible();
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("patch workspace can retry a failed recents refresh without cloning again", async () => {
  const project = createDefaultProject();
  project.name = "Original";
  await withSeededComposerPage(
    project,
    async (page) => {
      await page.getByRole("button", { name: "Open Patch Workspace" }).click();
      await expect(page.getByRole("button", { name: "Back to Composer" })).toBeVisible();
      const projects = page.getByRole("button", { name: "Projects", exact: true });
      // A Space press outside Projects starts a held preview. Its release must reach
      // the window preview handler even after focus moves to the closed trigger.
      await page.getByRole("button", { name: "Back to Composer" }).focus();
      await page.keyboard.down("Space");
      await page.keyboard.press("Shift+Tab");
      await expect(projects).toBeFocused();
      await page.evaluate(() => {
        window.addEventListener(
          "keyup",
          (event) => {
            if (event.code === "Space" && event.defaultPrevented) document.body.dataset.previewReleased = "true";
          },
          { once: true }
        );
      });
      await page.keyboard.up("Space");
      await expect(page.locator("body")).toHaveAttribute("data-preview-released", "true");
      await expect(projects).toHaveAttribute("aria-expanded", "false");
      await projects.press("Space");
      await page.getByRole("button", { name: "Clone", exact: true }).press("Enter");
      const prompt = page.getByRole("dialog", { name: "Clone project" });
      await expect(prompt.getByRole("textbox")).toBeFocused();
      // The first read builds the recent summary for the write. Fail only the subsequent reload.
      await page.evaluate(() => {
        const get = IDBObjectStore.prototype.get;
        let reads = 0;
        IDBObjectStore.prototype.get = function (key) {
          if (this.name === "project_meta" && key === "recent_projects" && ++reads === 2) {
            IDBObjectStore.prototype.get = get;
            throw new Error("Simulated recents read failure");
          }
          return get.call(this, key);
        };
      });
      await prompt.getByRole("button", { name: "Clone" }).press("Space");
      await expect(prompt).toBeHidden();
      const warning = page.getByRole("alert").filter({ hasText: "Project saved" });
      await expect(warning).toBeVisible();
      const copy = await readActiveProject(page);
      expect(copy.name).toBe("Original (Copy)");
      await projects.click();
      await expect(page.getByRole("button", { name: "Original", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Retry loading recent projects" }).click();
      await expect(warning).toBeHidden();
      expect((await readActiveProject(page)).id).toBe(copy.id);
      await projects.click();
      await expect(page.getByRole("button", { name: "Retry loading recent projects" })).toHaveCount(0);
      await page.getByRole("button", { name: "Original", exact: true }).click();
      await expect.poll(async () => (await readActiveProject(page)).id).toBe(project.id);
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("a clone starts at patch defaults and keeps preview macros separate across switches", async () => {
  const project = createDefaultProject();
  project.name = "Sketch";
  const patch = project.patches.find((candidate) => candidate.id === project.tracks[0].instrumentPatchId)!;
  const initial = String(patch.ui.macros[0].defaultNormalized ?? 0.5);
  await withSeededComposerPage(
    project,
    async (page) => {
      await page.getByRole("button", { name: "Open Patch Workspace" }).click();
      const slider = page.locator('[data-ui="patch-macro-panel"] input[type="range"]').first();
      const projects = page.getByRole("button", { name: "Projects", exact: true });
      const openProject = async (name: string) => {
        await projects.click();
        await page.getByRole("dialog", { name: "Project actions" }).getByRole("button", { name, exact: true }).click();
      };
      await expect(slider).toHaveValue(initial);
      await slider.press("Home");
      await expect(slider).toHaveValue("0");
      await openProject("Clone");
      const prompt = page.getByRole("dialog", { name: "Clone project" });
      await prompt.getByRole("textbox").press("Enter");
      await expect(prompt).toBeHidden();
      await expect(slider).toHaveValue(initial);
      await slider.press("End");
      await expect(slider).toHaveValue("1");
      await openProject("Sketch");
      await expect(slider).toHaveValue("0");
      await openProject("Sketch (Copy)");
      await expect(slider).toHaveValue("1");
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("opening Projects finishes held placement before it can erase later notes", async () => {
  const project = createEmptyComposerProject();
  project.global.tempo = 60;
  project.tracks[0].notes = [{ id: "later", pitchStr: "D4", startBeat: 1, durationBeats: 0.25, velocity: 0.8 }];
  await withSeededComposerPage(
    project,
    async (page) => {
      const projects = page.getByRole("button", { name: "Projects", exact: true });
      const notes = async () => (await readActiveProject(page)).tracks[0].notes;
      await page.locator('[data-track-control="playhead-tabstop"]').focus();
      await page.keyboard.down("z");
      await projects.click();
      await expect.poll(async () => (await notes()).length).toBe(2);
      const before = await notes();
      await page.keyboard.up("z");
      await page.getByRole("button", { name: "Clone", exact: true }).click();
      const prompt = page.getByRole("dialog", { name: "Clone project" });
      await withRecentsWriteBlocked(page, async () => {
        await prompt.getByRole("textbox").press("Enter");
        await expect(prompt).toHaveAttribute("aria-busy", "true");
        // A leaked placement would extend beyond the second note at this tempo.
        await page.waitForTimeout(1400);
      });
      await expect(prompt).toBeHidden();
      await page.waitForTimeout(500);
      expect(await notes()).toEqual(before);
      expect((await notes()).some((note) => note.id === "later")).toBe(true);
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("browser Back changes workspaces without dropping the clone lock", async () => {
  const project = createDefaultProject();
  project.name = "Source";
  project.global.tempo = 131;
  await withSeededComposerPage(
    project,
    async (page) => {
      await page.getByRole("button", { name: "Open Patch Workspace" }).click();
      await expect(page).toHaveURL(/\/patch-workspace$/);
      const projects = page.getByRole("button", { name: "Projects", exact: true });
      await projects.click();
      await page.getByRole("button", { name: "Clone", exact: true }).click();
      const prompt = page.getByRole("dialog", { name: "Clone project" });
      await withRecentsWriteBlocked(page, async () => {
        await prompt.getByRole("textbox").press("Enter");
        await expect(prompt).toHaveAttribute("aria-busy", "true");
        await page.goBack();
        const tempo = page.locator(".transport-right input[type=number]");
        await expect(tempo).toBeVisible();
        await expect(prompt).toHaveAttribute("aria-busy", "true");
        const box = (await tempo.boundingBox())!;
        await page.mouse.click(box.x + 4, box.y + 4);
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("Space");
        await page.keyboard.press("Escape");
        await expect(prompt).toBeVisible();
        expect(await prompt.evaluate((element) => element.matches(":modal"))).toBe(true);
        await expect(tempo).toHaveValue("131");
        await expect(page.locator('[aria-label="Composer mode"]')).toHaveText("Editing");
      });
      await expect(prompt).toBeHidden();
      await expect(projects).toBeFocused();
      await expect(page.locator(".transport-project-name")).toHaveText("Source (Copy)");
      await expect(page.getByRole("spinbutton", { name: "Tempo" })).toBeEnabled();
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

async function abortNextSwitch(page: Page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (key === "active_assets" && this.transaction.objectStoreNames.contains("project_meta")) {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return request;
    };
  });
}

test("an aborted clone leaves a full Recents list intact after reload", async () => {
  const project = createDefaultProject();
  project.name = "Song 0";
  await withSeededComposerPage(
    project,
    async (page) => {
      const projects = page.getByRole("button", { name: "Projects", exact: true });
      const prompt = page.getByRole("dialog", { name: "Clone project" });
      const clone = async (number: number) => {
        await projects.click();
        await page.getByRole("button", { name: "Clone", exact: true }).click();
        await prompt.getByRole("textbox").fill("Song " + number);
        await prompt.getByRole("textbox").press("Enter");
        await expect(prompt).toBeHidden();
      };
      for (let i = 1; i <= 8; i++) await clone(i);
      await abortNextSwitch(page);
      await clone(9);
      await expect(page.getByRole("alert")).toContainText("Failed to clone project");
      // A new tab shares storage without rerunning this page's seed script.
      const reopened = await page.context().newPage();
      await reopened.goto("/");
      await expect(reopened.locator(".transport-project-name")).toHaveText("Song 8");
      await reopened.getByRole("button", { name: "Projects", exact: true }).click();
      await expect(reopened.getByLabel("Recent projects").getByRole("button")).toHaveText(
        Array.from({ length: 8 }, (_, i) => "Song " + (7 - i))
      );
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("a failed switch disables imports and sample preview while pending and preserves an unsubmitted sample URL", async () => {
  const { project, assets } = createSamplePlayerCaptureProject();
  await withSeededComposerPage(
    project,
    async (page) => {
      await page.getByRole("button", { name: "Open Patch Workspace" }).click();
      const input = page.locator('input[type="url"]');
      const draft = "https://example.com/draft.wav";
      await input.fill(draft);
      const preview = page.getByRole("button", { name: "Preview", exact: true });
      const status = page.locator(".sample-player-status");
      await preview.click();
      await expect(status).toContainText("Previewing trimmed sample");
      await abortNextSwitch(page);
      await page.getByRole("button", { name: "Projects", exact: true }).click();
      const imports = ["Import JSON", "Load URL", "Import Audio File"].map((name) =>
        page.getByRole("button", { name, exact: true })
      );
      await withRecentsWriteBlocked(page, async () => {
        await page.getByRole("button", { name: "New", exact: true }).click();
        for (const button of imports) await expect(button).toBeDisabled();
        await expect(preview).toBeDisabled();
        await expect(status).not.toContainText("Previewing trimmed sample");
        await expect(page.getByRole("button", { name: "Export JSON", exact: true })).toBeEnabled();
      });
      await expect(page.getByRole("alert")).toContainText("Failed to switch projects");
      for (const button of imports) await expect(button).toBeEnabled();
      await expect(preview).toBeEnabled();
      await expect(status).not.toContainText("Previewing trimmed sample");
      await expect(input).toHaveValue(draft);

      await abortNextSwitch(page);
      await page.getByRole("button", { name: "Projects", exact: true }).click();
      await page.getByRole("button", { name: "Clone", exact: true }).click();
      await page.getByRole("dialog", { name: "Clone project" }).getByRole("textbox").press("Enter");
      await expect(page.getByRole("alert")).toContainText("Failed to clone project");
      await expect(input).toHaveValue(draft);
    },
    { assets, env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);

test("a delayed sample URL is canceled when cloning the same patch and node IDs", async () => {
  const { project } = createSamplePlayerCaptureProject();
  // Use an empty player so the harness needs no companion sample asset.
  project.patches[0].nodes[0].params.sampleAssetId = "";
  await withSeededComposerPage(
    project,
    async (page) => {
      await page.getByRole("button", { name: "Open Patch Workspace" }).click();
      const load = page.getByRole("button", { name: "Load URL", exact: true });
      await expect(load).toBeVisible();
      const canceled = await cloneDuringSampleLoad(page, async () => {
        await expect(load).toBeEnabled();
        await expect(page.locator('input[type="url"]')).toHaveValue("");
      });
      expect(canceled).toBe(true);
      const copy = await readActiveProject(page);
      expect(copy.id).not.toBe(project.id);
      const patch = copy.patches.find((entry) => entry.id === project.patches[0].id)!;
      expect(patch.nodes[0].params.sampleAssetId).toBe("");
    },
    { env: { NEXT_PUBLIC_UI_CAPTURE_FAKE_AUDIO: "1" } }
  );
}, 120_000);
