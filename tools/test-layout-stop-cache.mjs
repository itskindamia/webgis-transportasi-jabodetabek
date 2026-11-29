import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, selectRoute } from "./layout-browser.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
  });
});
after(async () => browser?.close());

async function selectRouteReady(page, route) {
  await selectRoute(page, route);
  await page.waitForFunction(id =>
    currentSelectedRouteId === id && stopLayer && stopHitLayer &&
    stopMarkerByKey.size > 0, route);
}

async function openBrt(t, route = "BRT_01") {
  const view = await openLayout(browser, 1440, 900);
  t.after(() => view.context.close());
  await view.page.locator('[data-mode="BRT"]').click();
  await selectRouteReady(view.page, route);
  return view;
}

test("D5.3: returning to a route reuses its stop, hit-target and marker instances", async t => {
  const { page, errors } = await openBrt(t);
  await page.evaluate(() => {
    window.__d53First = {
      visual: stopLayer,
      hit: stopHitLayer,
      marker: stopMarkerByKey.get("BRT010_REG")
    };
  });
  await selectRouteReady(page, "BRT_06");
  const detached = await page.evaluate(() => ({
    visual: map.hasLayer(window.__d53First.visual),
    hit: map.hasLayer(window.__d53First.hit)
  }));
  assert.deepEqual(detached, { visual: false, hit: false },
    "cached markers must be detached and not intercept clicks on another route");
  await selectRouteReady(page, "BRT_01");
  const restored = await page.evaluate(() => ({
    visual: stopLayer === window.__d53First.visual,
    hit: stopHitLayer === window.__d53First.hit,
    marker: stopMarkerByKey.get("BRT010_REG") === window.__d53First.marker,
    current: currentSelectedRouteId,
    count: stopLayer.getLayers().length,
    clickTargets: stopHitLayer.getLayers().filter(layer => layer.options.pane === "stopClickPane").length
  }));
  assert.equal(restored.visual, true);
  assert.equal(restored.hit, true);
  assert.equal(restored.marker, true);
  assert.equal(restored.current, "BRT_01");
  assert.ok(restored.count > 0 && restored.clickTargets >= restored.count);
  await page.locator("#tlTabStops").click();
  await page.locator('#stopList [data-stop-key="BRT010_REG"]').click();
  await page.waitForFunction(() => currentSelectedStopKey === "BRT010_REG");
  assert.deepEqual(errors, []);
});

test("D5.3: one-way arrow overlays are reused without duplicates, including zoom visibility", async t => {
  const { page, errors } = await openBrt(t, "BRT_12");
  await page.waitForFunction(() => stopOneWayArrowMarkers.length > 0);
  await page.evaluate(() => {
    window.__d53Arrows = {
      group: stopHitLayer,
      marker: stopOneWayArrowMarkers[0],
      count: stopOneWayArrowMarkers.length
    };
  });
  await selectRouteReady(page, "BRT_06");
  assert.equal(await page.evaluate(() =>
    document.querySelectorAll("#map .stop-oneway-indicator").length), 0,
  "inactive route cannot leave stale arrows above its successor");
  await selectRouteReady(page, "BRT_12");
  const restored = await page.evaluate(() => ({
    group: stopHitLayer === window.__d53Arrows.group,
    marker: stopOneWayArrowMarkers[0] === window.__d53Arrows.marker,
    arrows: stopOneWayArrowMarkers.length,
    rendered: document.querySelectorAll("#map .stop-oneway-indicator").length
  }));
  assert.equal(restored.group, true);
  assert.equal(restored.marker, true);
  assert.equal(restored.arrows, await page.evaluate(() => window.__d53Arrows.count));
  assert.equal(restored.rendered, restored.arrows);
  const visibility = await page.evaluate(async () => {
    map.setZoom(14, { animate: false });
    await new Promise(resolve => requestAnimationFrame(resolve));
    const hidden = stopOneWayArrowMarkers[0].options.opacity === 0;
    map.setZoom(16, { animate: false });
    await new Promise(resolve => requestAnimationFrame(resolve));
    return { hidden, visible: stopOneWayArrowMarkers[0].options.opacity === 1 };
  });
  assert.deepEqual(visibility, { hidden: true, visible: true });
  assert.deepEqual(errors, []);
});

test("D5.3: directional views get independent stop contexts and reuse the original view", async t => {
  const { page, errors } = await openBrt(t);
  await page.locator("#tlTabRoute").click();
  await page.evaluate(() => { window.__d53Full = stopLayer; });
  await page.locator('[data-route-geometry-view="DIRECTION"]').click();
  await page.evaluate(() => {
    window.__d53Direction = { side: getActiveRouteDirection("BRT_01"), layer: stopLayer };
  });
  await page.locator('[data-route-direction-toggle="BRT_01"]').click();
  const switched = await page.evaluate(() => ({
    side: getActiveRouteDirection("BRT_01"),
    sameLayer: stopLayer === window.__d53Direction.layer
  }));
  assert.notEqual(switched.side, await page.evaluate(() => window.__d53Direction.side));
  assert.equal(switched.sameLayer, false);
  await page.locator('[data-route-direction-toggle="BRT_01"]').click();
  assert.equal(await page.evaluate(() => stopLayer === window.__d53Direction.layer), true,
    "returning to the original direction should restore its marker instances");
  await page.locator('[data-route-geometry-view="FULL"]').click();
  assert.equal(await page.evaluate(() => stopLayer === window.__d53Full), true,
    "full alignment should also restore the previously rendered stop context");
  assert.deepEqual(errors, []);
});


test("D5.3: bounded LRU evicts old route groups without leaving interactive overlays", async t => {
  const { page, errors } = await openBrt(t);
  await page.evaluate(() => { window.__d53OriginalStopLayer = stopLayer; });
  for (const route of ["BRT_06", "BRT_09", "BRT_12", "BRT_04", "BRT_05", "BRT_07", "BRT_02"]) {
    await selectRouteReady(page, route);
  }
  const cache = await page.evaluate(() => ({
    size: stopLayerCache.size,
    limit: STOP_LAYER_CACHE_LIMIT,
    hasOldRoute: [...stopLayerCache.values()].some(entry =>
      entry.visual === window.__d53OriginalStopLayer),
    currentLayers: stopLayer.getLayers().length,
    activeMarkers: stopMarkerByKey.size
  }));
  assert.equal(cache.limit, 6);
  assert.ok(cache.size <= cache.limit, "LRU cache must be bounded even after many route switches");
  assert.equal(cache.hasOldRoute, false, "first route must be evicted from LRU");
  assert.equal(cache.currentLayers, cache.activeMarkers);
  await selectRouteReady(page, "BRT_01");
  assert.equal(await page.evaluate(() => stopLayer === window.__d53OriginalStopLayer), false,
    "evicted route must be rebuilt rather than attaching an obsolete marker group");
  assert.deepEqual(errors, []);
});


test("D5.3: shared LRT stop route-switch leaves only one active Leaflet popup", async t => {
  const { page, context, errors } = await openLayout(browser, 1440, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="LRT"]').click();
  await selectRouteReady(page, "LRT_JB_BK");
  await page.locator("#tlTabStops").click();
  await page.locator('#stopList [data-stop-key="LRTJB008_01"]').click();
  await page.waitForFunction(() => currentSelectedStopKey === "LRTJB008_01");
  const selector = '.leaflet-popup .stop-popup-ui[data-stop-key="LRTJB008_01"]';
  await page.locator(selector).waitFor();
  assert.equal(await page.locator(selector).count(), 1);
  // Match screenshot QA: Popup → Panel → Popup before the line switch.
  await page.locator(".leaflet-popup .tl-show-stop-in-panel").click();
  await page.locator("#tlTabRoute").click();
  await page.locator("#tlTabSelected").click();
  await page.locator("#tlReturnToPopup").click();
  await page.locator(selector).waitFor();
  await page.locator('.leaflet-popup [data-route-switch="LRT_JB_CB"]').click();
  // Wait for the incoming line to own the Popup, rather than for the old
  // outgoing DOM node to remain visible during the Leaflet fade.
  await page.waitForFunction(() =>
    currentSelectedRouteId === "LRT_JB_CB" &&
    stopMarkerByKey.get("LRTJB008_01")?.isPopupOpen?.() &&
    map._popup === stopMarkerByKey.get("LRTJB008_01")?.getPopup()
  );
  assert.equal(await page.locator(selector).count(), 1,
    "route switch must close the outgoing cached marker popup before opening its replacement");
  const openPopups = await page.evaluate(() => Object.values(map._layers)
    .filter(layer => layer instanceof L.Popup && layer.isOpen()).length);
  assert.equal(openPopups, 1, "only the active line may own an open popup");
  assert.deepEqual(errors, []);
});
