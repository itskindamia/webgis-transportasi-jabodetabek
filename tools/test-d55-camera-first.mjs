import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, selectRoute } from "./layout-browser.mjs";
import { waitForCamera } from "./d5-browser.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => { await browser?.close(); });

const routeReady = (page, route) => page.waitForFunction(id => currentSelectedRouteId === id &&
  activeStopLayerCacheKey === getStopLayerCacheKey(id) && stopMarkerByKey.size > 0 &&
  Boolean(document.querySelector("#stopList .stop-list-item")), route);

test("D5.5: a desktop picker fits the final map once before stop DOM and markers", async t => {
  const { page, context, errors } = await openLayout(browser, 1440, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="BRT"]').click();
  await waitForCamera(page);
  await page.evaluate(() => {
    window.d55Order = [];
    const fit = fitRouteToScreen;
    fitRouteToScreen = function (options) {
      d55Order.push(["camera", options?.interruptible, map.getSize().x, map.getContainer().clientWidth]);
      return fit(options);
    };
    for (const [name, label] of [["renderRouteInfo", "info"], ["renderStopList", "list"], ["drawStops", "stops"]]) {
      const original = window[name];
      window[name] = function (...args) {
        d55Order.push([label]);
        return original(...args);
      };
    }
  });
  await selectRoute(page, "BRT_12");
  await routeReady(page, "BRT_12");
  await waitForCamera(page);
  const state = await page.evaluate(() => ({
    order: window.d55Order,
    marker: stopMarkerByKey.has("BRT176_REG"),
    hitTargets: stopHitLayer.getLayers().filter(layer => layer.getElement()?.classList.contains("stop-hit-target")).length,
    markers: stopMarkerByKey.size
  }));
  assert.deepEqual(state.order, [["camera", true, 908, 908], ["info"], ["list"], ["stops"]]);
  assert.ok(state.marker && state.hitTargets >= state.markers);
  assert.equal(new URL(page.url()).searchParams.get("route"), "BRT_12");
  assert.deepEqual(errors, []);
});

test("D5.5: rapid A→B→C cancels old camera work, jobs and stop popups", async t => {
  const { page, context, errors } = await openLayout(browser, 1440, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="BRT"]').click();
  await selectRoute(page, "BRT_09");
  await routeReady(page, "BRT_09");
  await page.locator("#tlTabStops").click();
  await page.locator("#stopList .stop-list-item").first().click();
  await page.locator(".leaflet-popup .stop-popup-ui").waitFor();
  await waitForCamera(page);

  const fitOrder = await page.evaluate(() => {
    window.d55Lists = [];
    const list = renderStopList;
    renderStopList = function (id, ...args) {
      d55Lists.push(id);
      return list(id, ...args);
    };
    const fit = map.fitBounds;
    const fits = [];
    map.fitBounds = function (bounds, options) {
      fits.push(currentSelectedRouteId);
      return fit.call(this, bounds, options);
    };
    for (const id of ["BRT_01", "BRT_06", "BRT_12"]) {
      document.querySelector(`#tlRouteList button[data-route-id="${id}"]`).click();
    }
    return fits;
  });
  assert.deepEqual(fitOrder, ["BRT_01", "BRT_06", "BRT_12"]);
  await routeReady(page, "BRT_12");
  await waitForCamera(page);
  const state = await page.evaluate(() => {
    const route = currentSelectedRouteId;
    const tuning = getRouteFitTuning(routeLayer.getBounds());
    const expected = map._getBoundsCenterZoom(tuning.bounds, { ...getRouteFitPadding(), maxZoom: tuning.maxZoom });
    return {
      route, lists: window.d55Lists, routeInfo: document.querySelector("#routeInfo").textContent,
      containsPenjaringan: stopMarkerByKey.has("BRT176_REG"),
      matchingGeometry: routeLayer.getLayers().every(layer => getRouteId(layer.feature) === route),
      centerError: map.project(map.getCenter()).distanceTo(map.project(expected.center)),
      zoom: map.getZoom(), expectedZoom: expected.zoom,
      staleStop: currentSelectedStopKey, stopPopupCount: document.querySelectorAll(".leaflet-popup .stop-popup-ui").length
    };
  });
  assert.deepEqual(state.lists, ["BRT_12"]);
  assert.equal(state.route, "BRT_12");
  assert.match(state.routeInfo, /Koridor 12/);
  assert.ok(state.containsPenjaringan && state.matchingGeometry);
  assert.equal(state.zoom, state.expectedZoom);
  assert.ok(state.centerError <= 1, `only the final fit settles, center offset ${state.centerError}px`);
  assert.equal(state.staleStop, null);
  assert.equal(state.stopPopupCount, 0);
  assert.equal(new URL(page.url()).searchParams.get("route"), "BRT_12");
  assert.deepEqual(errors, []);
});

test("D5.5: changing mode before a deferred render keeps the overview clean", async t => {
  const { page, context, errors } = await openLayout(browser, 1440, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="BRT"]').click();
  await page.evaluate(() => {
    document.querySelector('#tlRouteList button[data-route-id="BRT_12"]').click();
    document.querySelector('#tlModeChoices [data-mode="MRT"]').click();
  });
  await waitForCamera(page);
  assert.equal(await page.locator("#routeSelect").inputValue(), "ALL");
  assert.deepEqual(await page.evaluate(() => [currentSelectedRouteId, stopMarkerByKey.size, stopListEl.childElementCount]), [null, 0, 0]);
  await selectRoute(page, "MRT_NS");
  await routeReady(page, "MRT_NS");
  assert.deepEqual(errors, []);
});

test("D5.5: a revisited stop list uses the matching snapshot with live selection", async t => {
  const { page, context, errors } = await openLayout(browser, 1440, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="BRT"]').click();
  await selectRoute(page, "BRT_12");
  await routeReady(page, "BRT_12");
  await page.evaluate(() => { window.d55ListSnapshot = activeStopListMarkup; });
  const stop = page.locator('#stopList [data-stop-key="BRT176_REG"]');
  await stop.click();
  await page.locator('.leaflet-popup .stop-popup-ui[data-stop-key="BRT176_REG"]').waitFor();
  await selectRoute(page, "BRT_06");
  await routeReady(page, "BRT_06");
  assert.ok(await page.evaluate(() => stopLayerCache.get(getStopLayerCacheKey("BRT_12"))?.list === d55ListSnapshot));
  await selectRoute(page, "BRT_12");
  await routeReady(page, "BRT_12");
  const list = await page.evaluate(() => ({
    matches: activeStopListMarkup.html === buildStopListMarkup("BRT_12"),
    unchangedContext: activeStopListMarkup.key === d55ListSnapshot.key,
    reused: activeStopListMarkup === d55ListSnapshot,
    selected: stopListEl.querySelectorAll('[aria-current="true"]').length
  }));
  assert.ok(list.matches);
  assert.equal(list.reused, list.unchangedContext, "a change in the runtime validity key rebuilds the list");
  assert.equal(list.selected, 0, "the cached list carries no old station highlight");
  await stop.press("Enter");
  await page.locator('.leaflet-popup .stop-popup-ui[data-stop-key="BRT176_REG"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get("stop"), "BRT176");
  assert.deepEqual(errors, []);
});

test("D5.5: direct navigation, mobile and tablet still render stops in the selection handler", async t => {
  for (const [width, height] of [[1280, 720], [390, 844], [875, 900]]) {
    const { page, context, errors } = await openLayout(browser, width, height);
    t.after(() => context.close());
    const state = await page.evaluate(desktop => {
      modeSelect.value = "BRT";
      modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      routeSelect.value = "BRT_12";
      if (desktop) showSingleRoute(routeSelect.value);
      else routeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      return {
        route: currentSelectedRouteId, markers: stopMarkerByKey.size,
        stops: document.querySelectorAll("#stopList .stop-list-item").length
      };
    }, width >= 1024);
    assert.equal(state.route, "BRT_12");
    assert.ok(state.markers > 0 && state.stops > 0);
    assert.deepEqual(errors, []);
  }
});
