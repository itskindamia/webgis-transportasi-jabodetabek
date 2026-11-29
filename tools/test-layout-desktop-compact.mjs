import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, selectRoute } from "./layout-browser.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
  });
  await mkdir("artifacts/desktop-compact", { recursive: true });
});
after(async () => browser?.close());

async function openBrt12(t, width, height) {
  const view = await openLayout(browser, width, height);
  t.after(() => view.context.close());
  await view.page.locator('[data-mode="BRT"]').click();
  await selectRoute(view.page, "BRT_12");
  await view.page.waitForFunction(() =>
    currentSelectedRouteId === "BRT_12" &&
    document.body.classList.contains("tl-detail-open")
  );
  await view.page.waitForTimeout(300);
  return view;
}

async function dimensions(page) {
  return page.evaluate(() => {
    const rect = selector => {
      const el = document.querySelector(selector);
      const r = el.getBoundingClientRect();
      return { width: Math.round(r.width), height: Math.round(r.height), x: Math.round(r.x) };
    };
    return {
      viewport: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      header: rect(".tl-header"),
      network: rect("#filterPanel"),
      detail: rect("#tlDetailPanel"),
      map: rect("#map"),
      leafletSize: [map.getSize().x, map.getSize().y],
      zoomCSS: getComputedStyle(document.getElementById("map")).zoom,
      mapTransform: getComputedStyle(document.getElementById("map")).transform,
      route: currentSelectedRouteId
    };
  });
}

for (const [width, height, expectedSide, expectedDetail] of [
  [1536, 900, 250, 282],
  [1280, 720, 250, 282],
  [1100, 800, 224, 256]
]) {
  test("desktop compact density at " + width + "x" + height, async t => {
    const { page, errors } = await openBrt12(t, width, height);
    const d = await dimensions(page);
    assert.equal(d.header.height, 46, "desktop header matches 80%-reference proportion");
    assert.equal(d.network.width, expectedSide, "network sidebar is compact");
    assert.equal(d.detail.width, expectedDetail, "detail panel is compact");
    assert.ok(Math.abs(d.map.width - (width - expectedSide - expectedDetail)) <= 2,
      "map receives the reclaimed space instead of being scaled");
    assert.ok(Math.abs(d.map.width - d.leafletSize[0]) <= 2,
      "Leaflet measured its real, unscaled map container");
    assert.ok(d.scrollWidth <= width + 1, "no document-level horizontal overflow");
    assert.equal(d.zoomCSS, "1", "do not apply CSS zoom to Leaflet map");
    assert.equal(d.mapTransform, "none", "do not transform the Leaflet map");
    assert.equal(d.route, "BRT_12", "active route remains unchanged");
    await page.screenshot({
      path: "artifacts/desktop-compact/" + width + "x" + height + "-brt12.png",
      fullPage: true
    });
    assert.deepEqual(errors, []);
  });
}

test("selected station and hit-target remain operational with compact panels", async t => {
  const { page, errors } = await openBrt12(t, 1536, 900);
  await page.locator("#tlTabStops").click();
  await page.locator('#stopList [data-stop-key="BRT176_REG"]').click();
  await page.waitForFunction(() => currentSelectedStopKey === "BRT176_REG");
  // Desktop popup mode preserves the active "Daftar halte" tab. Navigate
  // explicitly to "Terpilih" to verify the detailed panel presentation.
  await page.locator("#tlTabSelected").click();
  await page.waitForFunction(() => document.getElementById("tlDetailPanel").dataset.tab === "selected");
  const state = await page.evaluate(() => {
    const point = stopMarkerByKey.get("BRT176_REG").getLatLng();
    const hit = stopHitLayer.getLayers().find(layer =>
      layer.options.pane === "stopClickPane" && layer.getLatLng().equals(point));
    return {
      selected: currentSelectedStopKey,
      target: hit?.options?.icon?.options?.iconSize,
      pane: document.getElementById("tlDetailPanel").dataset.tab,
      coord: [point.lat, point.lng]
    };
  });
  assert.equal(state.selected, "BRT176_REG");
  assert.deepEqual(state.target, [36, 36]);
  assert.ok(state.coord.every(Number.isFinite));
  assert.equal(state.pane, "selected");
  await page.screenshot({
    path: "artifacts/desktop-compact/1536x900-penjaringan-selected.png",
    fullPage: true
  });
  assert.deepEqual(errors, []);
});

test("mobile 390px still uses its original layout, not the desktop compact rules", async t => {
  const { page, context, errors } = await openLayout(browser, 390, 844);
  t.after(() => context.close());
  const d = await page.evaluate(() => ({
    header: Math.round(document.querySelector(".tl-header").getBoundingClientRect().height),
    network: getComputedStyle(document.querySelector("#filterPanel")).position,
    sidebarToken: getComputedStyle(document.documentElement).getPropertyValue("--tl-sidebar").trim(),
    mapWidth: Math.round(document.querySelector("#map").getBoundingClientRect().width),
    viewportWidth: innerWidth
  }));
  assert.equal(d.header, 56, "mobile header unchanged");
  assert.equal(d.network, "absolute", "mobile still uses sheet panels");
  assert.equal(d.mapWidth, d.viewportWidth, "mobile map still spans the screen");
  assert.notEqual(d.sidebarToken, "250px", "desktop tokens must not leak to mobile");
  await page.screenshot({
    path: "artifacts/desktop-compact/390x844-mobile-unchanged.png",
    fullPage: true
  });
  assert.deepEqual(errors, []);
});
