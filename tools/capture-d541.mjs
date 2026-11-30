import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { acceptWelcome, fixtures, waitForCamera, waitForStation, stationUrl } from "./d5-browser.mjs";
import { selectRoute } from "./layout-browser.mjs";

const output = process.env.D541_CAPTURE_OUTPUT || "artifacts/d541";
const base = process.env.D541_CAPTURE_URL || "http://127.0.0.1:5173/";
const sizes = [[1536, 900], [1440, 900], [1280, 720], [1100, 800], [390, 844]];
const kampungMelayu = { mode: "BRT", route: "BRT_07", stop: "BRT099", key: "BRT099_REG" };
const asean = fixtures.find(fixture => fixture.key === "MRT007_01");
const penjaringan = { mode: "BRT", route: "BRT_12", stop: "BRT176", key: "BRT176_REG" };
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
      const capture = async (name, zoomAtStop = false) => {
        await waitForCamera(page, { realTiles: true, zoomAtStop });
        await page.waitForFunction(() => [...document.querySelectorAll("#map canvas.leaflet-zoom-animated")]
          .every(canvas => {
            const transform = getComputedStyle(canvas).transform;
            return transform === "none" || Math.abs(new DOMMatrixReadOnly(transform).a - 1) < 0.01;
          }));
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.screenshot({ path: join(output, `${width}x${height}-${name}.png`) });
      };
      const openNetwork = async () => {
        if (mobile && !await page.locator("#statusSelect").isVisible()) {
          await page.locator("#mobileBottomRouteButton").click();
        }
      };
      const mode = name => page.locator(`#tlModeChoices [data-mode="${name}"]`).click();

      assert.ok((await page.goto(base))?.ok());
      await acceptWelcome(page);
      if (mobile) await capture("peta-zoom");
      await openNetwork();
      await mode("MRT");
      await page.locator("#statusSelect").selectOption("Construction");
      await capture("status-dalam-pembangunan");
      await page.locator("#statusSelect").selectOption("Existing");
      await mode("BRT");
      if (!mobile) await page.locator("#tlDockAbout").hover();
      await capture("sidebar-brt");
      await selectRoute(page, kampungMelayu.route);
      await waitForCamera(page);

      await page.locator("#tlTabStops").click();
      await page.locator(`#stopList [data-stop-key="${kampungMelayu.key}"]`).click();
      await waitForStation(page, kampungMelayu);
      await capture("popup-kampung-melayu", true);
      if (mobile) {
        await page.waitForFunction(() => document.body.classList.contains("tl-stop-popup-open"));
        await page.locator("#tlMobileDetails").click();
      } else {
        await page.locator(".leaflet-popup .tl-show-stop-in-panel").click();
      }
      if (mobile && process.env.CAPTURE_VERSION !== "before") {
        await page.locator("#tlTabStops").click();
        assert.equal(await page.locator("#tlTabSelected").isVisible(), false);
        assert.equal(await page.evaluate(() => currentSelectedStopKey), kampungMelayu.key);
        assert.equal(await page.locator("#tlReturnToPopup").isVisible(), true);
      } else {
        // Before screenshots come from the historical D5.4 baseline where
        // the mobile Terpilih tab was still part of the original sheet.
        await page.locator("#tlTabSelected").click();
        assert.match(await page.locator("#selectedStopInfo").innerText(), /Kampung Melayu/);
      }
      await capture("detail-kampung-melayu", true);
      if (mobile) await page.locator("#tlDetailClose").click();
      await page.locator(mobile ? "#infoButton" : "#tlLegendToggle").click();
      await capture("legenda");
      await page.locator("#mobileInfoClose").click();
      await page.locator("#basemapButton").click();
      await page.locator("#basemapOpacity").fill("75");
      assert.equal(await page.locator("#basemapOpacityValue").innerText(), "75%");
      await capture("peta-dasar");
      await page.locator("#basemapClose").click();

      if (!mobile) {
        // Each click uses the normal desktop list and real transport fixtures.
        await mode("MRT");
        await selectRoute(page, "MRT_NS");
        if (width === 1440) await capture("perpindahan-mrt");
        await mode("LRT");
        await selectRoute(page, "LRT_JB_BK");
        if (width === 1440) await capture("perpindahan-lrt");
        await mode("KRL");
        await selectRoute(page, "KRL_BO");
        if (width === 1440) await capture("perpindahan-krl");
      }
      // The permalink also exercises the one-way symbol with the real route.
      await page.evaluate(() => localStorage.removeItem("webgis.stopInfoMode"));
      assert.ok((await page.goto(stationUrl(base, penjaringan)))?.ok());
      await acceptWelcome(page);
      await waitForStation(page, penjaringan, { realTiles: true });
      await capture("penjaringan-koridor-12");
      if (width === 1440 || mobile) {
        assert.ok((await page.goto(stationUrl(base, asean)))?.ok());
        await acceptWelcome(page);
        await waitForStation(page, asean);
        await capture("integrasi-asean", true);
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
