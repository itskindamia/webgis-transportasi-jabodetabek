import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { acceptWelcome, assertSelectionUnchanged, panelSelector, popupSelector, stationUrl, switchPresentation,
  readSelection, waitForCamera, waitForStation } from "./d5-browser.mjs";

const base = process.env.D52_CAPTURE_URL || "http://127.0.0.1:5173/";
const version = process.env.D52_CAPTURE_VERSION || "after";
const output = process.env.D52_CAPTURE_OUTPUT || `artifacts/d52-oneway/${version}`;
const penjaringan = { name: "penjaringan", mode: "BRT", route: "BRT_12", stop: "BRT176", key: "BRT176_REG", bearing: 353.5 };
const locations = [penjaringan,
  { name: "pluit-selatan", key: "STOP_BRT138", bearing: 88.9 },
  { name: "pakin", key: "STOP_BRT139", bearing: 165.6 },
  { name: "danau-sunter", key: "STOP_BRT070", bearing: null }
];
const sizes = [[1280, 720], [1440, 900], [390, 844]];
const report = { version, commit: process.env.D52_CAPTURE_SHA || null, url: base, screenshots: [], httpErrors: [] };

async function openRoute(page, route) {
  const url = new URL(base);
  url.search = new URLSearchParams({ mode: "BRT", route });
  const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
  assert.ok(response?.ok(), `${route} page loads over HTTP`);
  await acceptWelcome(page);
  await page.waitForFunction(route => currentSelectedRouteId === route && stopMarkerByKey.size > 0, route);
  await page.locator("#tlDetailClose:visible").click();
  await waitForCamera(page);
}

async function centerOn(page, key) {
  await page.evaluate(key => map.setView(stopMarkerByKey.get(key).getLatLng(), 17, { animate: false }), key);
  await waitForCamera(page, { realTiles: true });
  await page.evaluate(() => document.fonts.ready);
}

async function capture(page, fixture, kind) {
  const { width, height } = page.viewportSize();
  const status = await page.evaluate(key => {
    const marker = stopMarkerByKey.get(key);
    const center = marker.getLatLng();
    const icon = stopOneWayArrowMarkers.find(overlay => overlay.getLatLng().equals(center))?.getElement();
    const art = icon?.querySelector(".stop-oneway-indicator-inner");
    return {
      route: currentSelectedRouteId, selectedStop: currentSelectedStopKey, zoom: map.getZoom(), coordinates: center,
      bearing: art ? Number(art.dataset.onewayBearing) : null,
      symbol: art?.matches("svg") ? "joined-tip" : art ? "arrow" : "circle",
      label: marker.getTooltip()?.getElement()?.textContent.trim(),
      documentWidth: document.documentElement.scrollWidth
    };
  }, fixture.key);
  assert.equal(status.documentWidth, width);
  assert.equal(status.bearing, fixture.bearing, `${fixture.name} retains its D5.2 bearing or circular fallback`);
  const expected = fixture.bearing === null ? "circle" : version === "before" ? "arrow" : "joined-tip";
  assert.equal(status.symbol, expected);
  const file = `${width}x${height}-${fixture.name}-${kind}.png`;
  await page.screenshot({ path: join(output, file), animations: "disabled", caret: "hide" });
  report.screenshots.push({ file, viewport: [width, height], key: fixture.key, ...status });
  console.log(file);
}

async function clickPenjaringan(page) {
  const hit = await page.waitForFunction(key => {
    const point = stopMarkerByKey.get(key).getLatLng();
    return stopHitLayer.getLayers().find(layer => layer.options.pane === "stopClickPane" &&
      layer.getLatLng().equals(point))?.getElement();
  }, penjaringan.key);
  await hit.asElement().click();
  await hit.dispose();
  await waitForStation(page, penjaringan, { realTiles: true });
  assert.equal(new URL(page.url()).searchParams.get("stop"), penjaringan.stop);
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  for (const [width, height] of sizes) {
    const desktop = width >= 1024;
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: !desktop });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("response", response => {
        if (response.status() >= 400) report.httpErrors.push({ url: response.url(), status: response.status() });
      });
      await openRoute(page, "BRT_12");
      for (const fixture of locations) {
        await centerOn(page, fixture.key);
        await capture(page, fixture, "peta");
      }
      await centerOn(page, penjaringan.key);
      await clickPenjaringan(page);
      await capture(page, penjaringan, "popup");
      if (desktop) {
        const before = await switchPresentation(page, `${popupSelector} .tl-show-stop-in-panel`);
        await page.locator(panelSelector).waitFor();
        await waitForCamera(page, { realTiles: true });
        await assertSelectionUnchanged(page, before);
        await capture(page, penjaringan, "panel");
      } else {
        await page.locator("#tlMobileDetails").click();
        if (version === "before") {
          // The D5.2 visual baseline predates the exclusive mobile sheet.
          await page.locator("#tlTabSelected").click();
          assert.match(await page.locator("#selectedStopInfo .selected-stop-title").innerText(), /Penjaringan/);
        } else {
          await page.locator("#tlTabStops").click();
          assert.equal(await page.locator("#tlTabSelected").isVisible(), false);
          assert.equal((await readSelection(page)).stop, penjaringan.key);
          assert.equal(await page.locator("#tlReturnToPopup").isVisible(), true);
        }
        await waitForCamera(page, { realTiles: true });
        await capture(page, penjaringan, "panel");
      }

      const direct = stationUrl(base, penjaringan);
      const linkedPage = await browser.newPage({ viewport: { width, height }, hasTouch: !desktop });
      try {
        assert.ok((await linkedPage.goto(direct, { waitUntil: "domcontentloaded" }))?.ok());
        await acceptWelcome(linkedPage);
        await waitForStation(linkedPage, penjaringan, { realTiles: true });
      } finally {
        await linkedPage.close();
      }

      await openRoute(page, "BRT_09");
      await centerOn(page, penjaringan.key);
      await capture(page, { ...penjaringan, name: "penjaringan-k9", bearing: null }, "peta");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(report.httpErrors, []);
} finally {
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  await browser.close();
}
