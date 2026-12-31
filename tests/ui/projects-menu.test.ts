import { expect } from "@playwright/test";
import { afterEach, test } from "vitest";
import { createDefaultProject } from "../../src/lib/patch/presets";
import { createComposerTestHarness, readActiveProject } from "./helpers/composerTestHarness";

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
      await expect(menu.getByText("Sprout Projects")).toBeVisible();
      await expect(menu.getByRole("button")).toHaveText(["New", "New From Template", "Clone", "Export", "Import"]);
      await clone.click();
      await expect(name).toBeFocused();
      await expect(name).toHaveValue("Sketch (Copy)");
      await name.fill("  ");
      await expect(prompt.getByRole("button", { name: "Clone" })).toBeDisabled();
      await name.press("Escape");
      await expect(prompt).toBeHidden();
      expect((await readActiveProject(page)).id).toBe(project.id);

      await tempo.fill("131");
      await projects.click();
      await clone.click();
      await name.fill("  Variation  ");
      await name.press("Enter");
      await expect(page.locator(".transport-project-name")).toHaveText("Variation");
      const copy = await readActiveProject(page);
      expect(copy.id).not.toBe(project.id);
      expect(copy.global.tempo).toBe(131);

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
