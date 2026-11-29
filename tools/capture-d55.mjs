import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { acceptWelcome, waitForCamera, waitForStation } from "./d5-browser.mjs";
import { selectRoute } from "./layout-browser.mjs";

const output = process.env.D55_CAPTURE_OUTPUT || "artifacts/d55-visual";
const url = process.env.D55_CAPTURE_URL || "http://127.0.0.1:5173/";
const sizes = [[1536, 900], [1440, 900], [1280, 720], [1100, 800], [390, 844]];
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  for (const [width, height] of sizes) {
    const mobile = width < 768;
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: mobile });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      assert.ok((await page.goto(url))?.ok());
      await acceptWelcome(page);
      const capture = async name => {
        await waitForCamera(page, { realTiles: true });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(output, `${width}x${height}-${name}.png`), animations: "disabled" });
      };
      const route = async id => {
        if (mobile && !await page.locator("#routeSelect").isVisible()) await page.locator("#mobileBottomRouteButton").click();
        await selectRoute(page, id);
      };

      if (mobile) await page.locator("#mobileBottomRouteButton").click();
      await page.locator('[data-mode="BRT"]').click();
      await route("BRT_01");
      if (width === 1440) await capture("koridor-1");
      await route("BRT_06");
      await route("BRT_12");
      await page.waitForFunction(() => stopMarkerByKey.has("BRT176_REG") && currentSelectedRouteId === "BRT_12");
      await capture("koridor-12");
      await page.locator("#tlTabStops").click();
      await page.locator('#stopList [data-stop-key="BRT176_REG"]').click();
      await waitForStation(page, { route: "BRT_12", key: "BRT176_REG" }, { realTiles: true });
      await capture("penjaringan");

      if (width === 1440) {
        for (const [mode, id] of [["MRT", "MRT_NS"], ["LRT", "LRT_JB_BK"], ["KRL", "KRL_BO"]]) {
          await page.locator(`[data-mode="${mode}"]`).click();
          await route(id);
          await page.waitForFunction(target => currentSelectedRouteId === target && stopMarkerByKey.size > 0, id);
          await capture(mode.toLowerCase());
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
