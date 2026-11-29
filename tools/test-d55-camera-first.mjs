import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, selectRoute } from "./layout-browser.mjs";

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); });

test("D5.5: desktop route picker requests camera before stop DOM and markers", async t => {
  const { page, context, errors } = await openLayout(browser, 1440, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="BRT"]').click();
  await selectRoute(page, "BRT_01");
  await page.waitForFunction(() => stopMarkerByKey.size > 0);
  await page.evaluate(() => {
    window.d55Order = [];
    const oldFit = map.fitBounds;
    map.fitBounds = function(...args) { window.d55Order.push("camera"); return oldFit.apply(this,args); };
    const oldDraw = drawStops;
    drawStops = function(...args) { window.d55Order.push("stops"); return oldDraw(...args); };
    const oldList = renderStopList;
    renderStopList = function(...args) { window.d55Order.push("list"); return oldList(...args); };
  });
  await selectRoute(page, "BRT_12");
  await page.waitForFunction(() =>
    currentSelectedRouteId === "BRT_12" &&
    stopMarkerByKey.has("BRT176_REG") &&
    document.querySelectorAll("#stopList .stop-list-item").length > 0
  );
  const r = await page.evaluate(() => ({
    order: [...window.d55Order],
    route: currentSelectedRouteId,
    layer: stopLayer?.getLayers()?.length,
    hit: stopHitLayer?.getLayers()?.length
  }));
  assert.equal(r.route, "BRT_12");
  assert.ok(r.order.indexOf("camera") !== -1, "camera request must exist");
  assert.ok(r.order.indexOf("camera") < r.order.indexOf("stops"), "camera before marker work");
  assert.ok(r.order.indexOf("camera") < r.order.indexOf("list"), "camera before stop DOM work");
  assert.ok(r.layer > 0 && r.hit > 0, "stop markers and hit targets remain interactive");
  assert.deepEqual(errors, []);
});

test("D5.5: rapid A→B→C ignores stale deferred work", async t => {
  const { page, context, errors } = await openLayout(browser, 1440, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="BRT"]').click();
  await page.evaluate(() => {
    const picker = document.querySelector("#routeSelect");
    for (const id of ["BRT_01", "BRT_06", "BRT_12"]) {
      picker.value = id;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await page.waitForFunction(() => currentSelectedRouteId === "BRT_12" && stopMarkerByKey.has("BRT176_REG"));
  await page.waitForTimeout(250);
  const s=await page.evaluate(()=>({
    selected:currentSelectedRouteId,
    markerNames:[...stopMarkerByKey.keys()],
    listText:document.getElementById("stopList").textContent,
    cacheKey:activeStopLayerCacheKey,
    routeLabel:document.querySelector("#routeInfo").textContent,
    popupCount:document.querySelectorAll(".leaflet-popup .stop-popup-ui").length
  }));
  assert.equal(s.selected, "BRT_12");
  assert.ok(s.markerNames.includes("BRT176_REG"), "Penjaringan belongs to final route");
  assert.match(s.routeLabel, /Koridor 12/);
  assert.match(s.cacheKey, /BRT_12/);
  assert.ok(!s.listText.includes("Ragunan"), "no obsolete Koridor 6 list");
  assert.ok(s.popupCount <= 1, "no duplicate popup on fast switching");
  assert.deepEqual(errors, []);
});

test("D5.5: direct programmatic and mobile navigation retain immediate stop rendering", async t => {
  const desktop=await openLayout(browser,1280,720);
  t.after(()=>desktop.context.close());
  const a=await desktop.page.evaluate(()=>{
    document.querySelector("#modeSelect").value="BRT";
    document.querySelector("#modeSelect").dispatchEvent(new Event("change",{bubbles:true}));
    showSingleRoute("BRT_12");
    return {route:currentSelectedRouteId,markers:stopMarkerByKey.size,stops:document.querySelectorAll("#stopList .stop-list-item").length};
  });
  assert.equal(a.route,"BRT_12");
  assert.ok(a.markers>0&&a.stops>0);
  assert.deepEqual(desktop.errors,[]);
  const mobile=await openLayout(browser,390,844);
  t.after(()=>mobile.context.close());
  await mobile.page.click("#mobileBottomRouteButton");
  await mobile.page.locator('[data-mode="BRT"]').click();
  await selectRoute(mobile.page,"BRT_12");
  const b=await mobile.page.evaluate(()=>({route:currentSelectedRouteId,markers:stopMarkerByKey.size}));
  assert.equal(b.route,"BRT_12");
  assert.ok(b.markers>0,"mobile remains immediate");
  assert.deepEqual(mobile.errors,[]);
});
