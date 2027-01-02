import { expect, Page } from "@playwright/test";
import { cloneDuringSampleLoad, withRecentsWriteBlocked } from "../ui-capture/projectSwitch";
import {
  PATCH_WORKSPACE_CAPTURE_ROOT_SELECTOR,
  createMicrotonalCaptureProject,
  ensureArtifactDir,
  openApp,
  openSeededApp,
  savePageScreenshot,
  setupBaselineDiffWorkspace,
  setupMacroAutomationLane,
  setupPatchModuleFacesWorkspace,
  setupPatchWorkspaceProbes,
  setupSamplePlayerWorkspace
} from "../ui-capture/common";
import {
  applySelectionReviewFraming,
  showSelectionActionsPopover,
  showTimelineSelectionActionsPopover
} from "../ui-capture/selectionCapture";
import { SCREENSHOT_SCENARIO, SCREENSHOT_SCENARIOS, ScreenshotScenario } from "./scenarios";
import {
  PATCH_CANVAS_GRID,
  PATCH_NODE_HEIGHT,
  PATCH_NODE_WIDTH
} from "../../src/components/patch/patchCanvasConstants";
import { createDefaultProject } from "../../src/lib/patch/presets";

export interface ScreenshotScenarioDefinition {
  name: ScreenshotScenario;
  description: string;
  capture: (page: Page, outputPath: string) => Promise<void>;
}

async function clickPatchCanvasRaw(page: Page, rawX: number, rawY: number) {
  const canvas = page.locator('[data-ui="patch-canvas-overlay-shell"] > canvas');
  const box = await canvas.boundingBox();
  const metrics = await canvas.evaluate((element) => {
    const canvasElement = element as HTMLCanvasElement;
    const rect = canvasElement.getBoundingClientRect();
    return {
      cssWidth: rect.width,
      cssHeight: rect.height,
      width: canvasElement.width,
      height: canvasElement.height
    };
  });
  if (!box || metrics.width <= 0 || metrics.height <= 0) {
    throw new Error("Could not resolve patch canvas dimensions for raw click.");
  }
  await page.mouse.click(
    box.x + rawX * (metrics.cssWidth / metrics.width),
    box.y + rawY * (metrics.cssHeight / metrics.height)
  );
}

function createPresetUpdateScreenshotProject() {
  const project = createDefaultProject();
  const stalePreset = project.patches.find((patch) => patch.meta.source === "preset");
  if (stalePreset?.meta.source !== "preset") {
    throw new Error("Could not resolve a bundled preset for preset update screenshot.");
  }
  stalePreset.meta.presetVersion -= 1;
  return project;
}

export const SCREENSHOT_SCENARIO_DEFINITIONS: Record<ScreenshotScenario, ScreenshotScenarioDefinition> = {
  [SCREENSHOT_SCENARIO.MIXER_SCROLL]: {
    name: SCREENSHOT_SCENARIO.MIXER_SCROLL,
    description: "Volume and pan popovers before and after scrolling their track controls",
    capture: async (page, outputPath) => {
      const project = createDefaultProject();
      project.tracks = Array.from({ length: 10 }, (_, index) => ({
        ...structuredClone(project.tracks[0]),
        id: `mixer-scroll-${index}`,
        name: `Mixer Track ${index + 1}`,
        notes: []
      }));
      await openSeededApp(page, project);
      const shell = page.locator(".track-canvas-shell");
      // Give base and head the same scrollable capture viewport, even before sticky layout existed.
      await shell.evaluate((element) => {
        element.style.maxHeight = "360px";
        element.style.overflow = "auto";
      });
      for (const kind of ["volume", "pan"] as const) {
        await page.keyboard.press("Escape");
        await shell.evaluate((element) => {
          element.scrollTop = 0;
        });
        await page.locator(`[data-track-chrome="${kind}-button"]`).first().click();
        await expect(page.locator(`[data-track-popover="${kind}"]`)).toBeVisible();
        await savePageScreenshot(page, outputPath.replace(/\.png$/, `-${kind}-open.png`));
        await shell.evaluate((element) => {
          element.scrollTop = 180;
          return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        });
        // Do not assert dismissal here: the PR-base image should expose the stale overlay.
        await savePageScreenshot(
          page,
          kind === "volume" ? outputPath : outputPath.replace(/\.png$/, "-pan-after-scroll.png")
        );
      }
    }
  },
  [SCREENSHOT_SCENARIO.PROJECTS_MENU]: {
    name: SCREENSHOT_SCENARIO.PROJECTS_MENU,
    description: "Projects menu and the clone prompt when available",
    capture: async (page, outputPath) => {
      await openApp(page);
      await page.getByRole("button", { name: "Projects", exact: true }).click();
      const menu = page.locator(".projects-popover");
      await expect(menu).toBeVisible();
      await savePageScreenshot(page, outputPath);
      const clone = menu.getByRole("button", { name: "Clone", exact: true });
      if (await clone.isVisible()) {
        await clone.click();
        await expect(menu.getByRole("textbox")).toBeFocused();
        await savePageScreenshot(page, outputPath.replace(/\.png$/, "-clone.png"));
        await withRecentsWriteBlocked(page, async () => {
          await menu.getByRole("button", { name: "Clone", exact: true }).click();
          await expect(menu).toHaveAttribute("aria-busy", "true");
          await savePageScreenshot(page, outputPath.replace(/\.png$/, "-cloning.png"));
        });
        await expect(menu).toBeHidden();
        await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeFocused();
        await expect(page.locator(".transport-project-name")).toContainText("(Copy)");
      }
    }
  },
  [SCREENSHOT_SCENARIO.MAIN_VIEW]: {
    name: SCREENSHOT_SCENARIO.MAIN_VIEW,
    description: "Full main composition view",
    capture: async (page, outputPath) => {
      await openApp(page);
      await savePageScreenshot(page, outputPath);
    }
  },
  [SCREENSHOT_SCENARIO.MICROTONAL_PITCHES]: {
    name: SCREENSHOT_SCENARIO.MICROTONAL_PITCHES,
    description: "Composer view with microtonal note labels and a 25-cent default pitch nudge visible",
    capture: async (page, outputPath) => {
      await openSeededApp(page, createMicrotonalCaptureProject());
      await page.keyboard.press("+");
      await expect(page.getByRole("button", { name: "Placement pitch C4+25", exact: true })).toBeVisible();
      await savePageScreenshot(page, outputPath);
    }
  },
  [SCREENSHOT_SCENARIO.SELECTION_POPOVER]: {
    name: SCREENSHOT_SCENARIO.SELECTION_POPOVER,
    description: "Main view with a marquee selection and the selection actions popover visible",
    capture: async (page, outputPath) => {
      await openApp(page);
      await applySelectionReviewFraming(page);
      await showSelectionActionsPopover(page, page.locator(".track-canvas-shell > canvas"));
      await expect(page.locator(".selection-actions-popover")).toBeVisible();
      await savePageScreenshot(page, outputPath);
    }
  },
  [SCREENSHOT_SCENARIO.TIMELINE_SELECTION]: {
    name: SCREENSHOT_SCENARIO.TIMELINE_SELECTION,
    description: "Main view with an all-tracks timeline selection and the selection actions popover visible",
    capture: async (page, outputPath) => {
      await openApp(page);
      await applySelectionReviewFraming(page);
      await showTimelineSelectionActionsPopover(page, page.locator(".track-canvas-shell > canvas"));
      await savePageScreenshot(page, outputPath);
    }
  },
  [SCREENSHOT_SCENARIO.TRACK_NOTE_HOVER]: {
    name: SCREENSHOT_SCENARIO.TRACK_NOTE_HOVER,
    description: "Hovered note remains highlighted even when overlapping the playhead hit area",
    capture: async (page, outputPath) => {
      await openApp(page);
      await page.locator(".track-canvas-shell > canvas").hover({
        position: { x: 172, y: 64 }
      });
      await savePageScreenshot(page, outputPath, ".track-canvas-shell");
    }
  },
  [SCREENSHOT_SCENARIO.HELP_MODAL]: {
    name: SCREENSHOT_SCENARIO.HELP_MODAL,
    description: "Quick help modal open over the main view",
    capture: async (page, outputPath) => {
      await openApp(page);
      await page.getByRole("button", { name: /Help/ }).click();
      await expect(page.getByRole("heading", { name: "Quick Help" })).toBeVisible();
      await savePageScreenshot(page, outputPath);
    }
  },
  [SCREENSHOT_SCENARIO.PRESET_UPDATE_MODAL]: {
    name: SCREENSHOT_SCENARIO.PRESET_UPDATE_MODAL,
    description: "Preset update modal open over the main view",
    capture: async (page, outputPath) => {
      await openSeededApp(page, createPresetUpdateScreenshotProject());
      await expect(page.getByRole("heading", { name: "Update Presets?" })).toBeVisible();
      await savePageScreenshot(page, outputPath);
    }
  },
  [SCREENSHOT_SCENARIO.RECORD_MODE]: {
    name: SCREENSHOT_SCENARIO.RECORD_MODE,
    description: "Recording dock visible after arming record mode",
    capture: async (page, outputPath) => {
      await openApp(page);
      await page.getByRole("button", { name: "Record" }).click();
      await expect(page.locator(".recording-dock")).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".recording-dock .piano-key.white").first()).toBeInViewport({ ratio: 1 });
      ensureArtifactDir(outputPath);
      await page.screenshot({ path: outputPath, fullPage: false });
      for (const [width, height] of [
        [390, 520],
        [320, 568],
        [844, 390],
        [390, 620]
      ]) {
        await page.setViewportSize({ width, height });
        await expect(page.locator(".recording-dock")).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole("button", { name: "Record", exact: true })).toBeInViewport({ ratio: 1 });
        await expect
          .poll(() => page.locator(".track-canvas-shell").evaluate((element) => element.getBoundingClientRect().height))
          .toBeGreaterThanOrEqual(120);
        await page.screenshot({ path: outputPath.replace(/\.png$/, `-${width}x${height}.png`), fullPage: false });
      }
    }
  },
  [SCREENSHOT_SCENARIO.PATCH_EDITOR]: {
    name: SCREENSHOT_SCENARIO.PATCH_EDITOR,
    description: "Patch workspace focused on the SamplePlayer inspector with a seeded pitch tracker probe",
    capture: async (page, outputPath) => {
      await setupSamplePlayerWorkspace(page);
      await savePageScreenshot(page, outputPath, PATCH_WORKSPACE_CAPTURE_ROOT_SELECTOR);
      await cloneDuringSampleLoad(page, async () => {
        await savePageScreenshot(
          page,
          outputPath.replace(/\.png$/, "-sample-switch.png"),
          PATCH_WORKSPACE_CAPTURE_ROOT_SELECTOR
        );
      });
    }
  },
  [SCREENSHOT_SCENARIO.PATCH_MODULE_FACES]: {
    name: SCREENSHOT_SCENARIO.PATCH_MODULE_FACES,
    description:
      "Patch workspace with ADSR, LFO, string, noise, delay, reverb, overdrive, and compressor module faces visible",
    capture: async (page, outputPath) => {
      await setupPatchModuleFacesWorkspace(page);
      await savePageScreenshot(page, outputPath, PATCH_WORKSPACE_CAPTURE_ROOT_SELECTOR);
    }
  },
  [SCREENSHOT_SCENARIO.PATCH_EXPANDED_FACE]: {
    name: SCREENSHOT_SCENARIO.PATCH_EXPANDED_FACE,
    description: "Patch workspace with a large expanded module face visible over the canvas",
    capture: async (page, outputPath) => {
      await setupPatchModuleFacesWorkspace(page);
      await clickPatchCanvasRaw(
        page,
        26 * PATCH_CANVAS_GRID + PATCH_NODE_WIDTH / 2,
        19 * PATCH_CANVAS_GRID + PATCH_NODE_HEIGHT / 2
      );
      await savePageScreenshot(page, outputPath, PATCH_WORKSPACE_CAPTURE_ROOT_SELECTOR);
    }
  },
  [SCREENSHOT_SCENARIO.PATCH_BASELINE_DIFF]: {
    name: SCREENSHOT_SCENARIO.PATCH_BASELINE_DIFF,
    description:
      "Patch workspace with a duplicated tab showing baseline diff cues in the tab strip, canvas, inspector, and macro panel",
    capture: async (page, outputPath) => {
      await setupBaselineDiffWorkspace(page);
      await savePageScreenshot(page, outputPath, PATCH_WORKSPACE_CAPTURE_ROOT_SELECTOR);
    }
  },
  [SCREENSHOT_SCENARIO.MACRO_AUTOMATION_LANE]: {
    name: SCREENSHOT_SCENARIO.MACRO_AUTOMATION_LANE,
    description: "Track canvas with an automated macro lane and interpolated keyframes visible",
    capture: async (page, outputPath) => {
      await setupMacroAutomationLane(page);
      // Include the page margin occupied by the track reorder grips.
      await page.mouse.move(600, 80);
      await savePageScreenshot(page, outputPath);
      await page.getByTestId("track-name-button").first().hover();
      await savePageScreenshot(page, outputPath.replace(/\.png$/, "-chrome-hover.png"));
      await page.getByTestId("track-reorder-handle").first().hover();
      await savePageScreenshot(page, outputPath.replace(/\.png$/, "-grip-hover.png"));
      await page.getByTestId("track-reorder-handle").first().focus();
      await expect(page.locator("[data-composer-actions-bar]")).toHaveAttribute("data-composer-mode", "reordering");
      await savePageScreenshot(page, outputPath.replace(/\.png$/, "-reorder-mode.png"));
    }
  }
};

export const assertScenarioRegistryAligned = () => {
  const definitionNames = Object.keys(SCREENSHOT_SCENARIO_DEFINITIONS).sort();
  const expectedNames = [...SCREENSHOT_SCENARIOS].sort();
  if (JSON.stringify(definitionNames) !== JSON.stringify(expectedNames)) {
    throw new Error(
      `Screenshot registry mismatch. Expected ${expectedNames.join(", ")} but found ${definitionNames.join(", ")}`
    );
  }
};

export const getScenarioDefinition = (scenario: ScreenshotScenario) => SCREENSHOT_SCENARIO_DEFINITIONS[scenario];
