import { expect } from "@playwright/test";
import { afterEach, test } from "vitest";
import {
  createComposerTestHarness,
  createManyTrackComposerProject,
  readActiveProject
} from "./helpers/composerTestHarness";

const { cleanup, withSeededComposerPage } = createComposerTestHarness(3612);
afterEach(cleanup);

test("Solo combines tracks, survives fader changes and restores the previous mutes", async () => {
  const project = createManyTrackComposerProject(3);
  const [first, second, third] = project.tracks;
  first.mute = true;
  first.volume = 0.65;
  second.volume = 0.8;
  third.volume = 1;

  await withSeededComposerPage(project, async (page) => {
    const solo = page.getByRole("button", { name: /^Solo / });
    const speakers = page.locator('[data-track-chrome="volume-button"]');
    const savedMix = async () =>
      (await readActiveProject(page)).tracks.map(({ solo, mute, volume }) => [solo, mute, volume]);
    const name = page.getByTestId("track-name-button").first();
    await name.focus();
    await page.keyboard.press("Tab");
    await expect(solo.first()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(solo.first()).toHaveAttribute("aria-pressed", "true");
    await expect(speakers.first()).toHaveCSS("background-image", /speaker\.svg/);
    await expect(speakers.nth(1)).toHaveAttribute("data-silenced-by-solo", "true");
    await expect(page.locator("[data-track-popover]")).toHaveCount(0);

    await speakers.first().hover();
    await expect(page.getByText("Mix muted", { exact: true })).toBeVisible();
    await expect(page.getByRole("slider", { name: `Volume for ${first.name}` })).toHaveAttribute("aria-valuenow", "65");
    await speakers.first().click();
    await expect(page.getByText("Mix on", { exact: true })).toBeVisible();
    await speakers.first().click();
    await expect(page.getByText("Mix muted", { exact: true })).toBeVisible();

    await solo.nth(1).click();
    await expect(solo.first()).toHaveAttribute("aria-pressed", "true");
    await expect(solo.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(savedMix).toEqual([
      [true, true, 0.65],
      [true, false, 0.8],
      [false, false, 1]
    ]);

    await speakers.nth(2).hover();
    const slider = page.getByRole("slider", { name: `Volume for ${third.name}` });
    await expect(slider).toHaveAttribute("aria-valuenow", "100");
    await slider.press("ArrowUp");
    await expect(slider).toHaveAttribute("aria-valuenow", "105");
    await expect(speakers.nth(2)).toHaveAttribute("data-silenced-by-solo", "true");

    await solo.first().click();
    await expect(speakers.first()).toHaveAttribute("data-silenced-by-solo", "true");
    await solo.nth(1).click();
    await expect(page.locator('[data-silenced-by-solo="true"]')).toHaveCount(0);
    await expect(speakers.first()).toHaveCSS("background-image", /speaker-muted\.svg/);
    await expect.poll(savedMix).toEqual([
      [false, true, 0.65],
      [false, false, 0.8],
      [false, false, 1.05]
    ]);
  });
}, 120_000);
