import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout } from "./layout-browser.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
  });
});
after(async () => { await browser?.close(); });

async function openStop(page, mode, route, stopId) {
  await page.click("#mobileBottomRouteButton");
  await page.locator(`#tlModeChoices [data-mode="${mode}"]`).click();
  await page.selectOption("#routeSelect", route);
  const key = await page.evaluate(id => {
    const feature = stopData.features.find(item => item.properties.STOP_ID === id);
    assertFeature(feature, id);
    return getStopKey(feature);
    function assertFeature(value, stop) {
      if (!value) throw new Error("Missing fixture stop " + stop);
    }
  }, stopId);
  await page.evaluate(() => {
    webgisLayout.setTab("stops");
    webgisLayout.setDetailExpanded(true);
  });
  await page.locator(`#stopList [data-stop-key="${key}"]`).click();
  await page.locator(".leaflet-popup .stop-popup-ui").waitFor();
  return key;
}

for (const [width,height] of [[320,568],[390,844],[412,915]]) {
  for (const [mode,route,stop] of [
    ["BRT","BRT_01","BRT001"],
    ["MRT","MRT_NS","MRT012"],
    ["LRT","LRT_JB_BK","LRTJB001"]
  ]) {
    test(`exclusive mobile popup / Detail ${mode} at ${width}x${height}`, async t => {
      const {page,context,errors}=await openLayout(browser,width,height);
      t.after(() => context.close());
      const key=await openStop(page,mode,route,stop);
      const before=await page.evaluate(() => ({
        route:currentSelectedRouteId, stop:currentSelectedStopKey, href:location.href,
        zoom:map.getZoom()
      }));
      assert.equal(before.stop,key);
      assert.equal(await page.locator(".leaflet-popup .stop-popup-ui").isVisible(),true);
      assert.equal(await page.locator("#tlDetailPanel").isVisible(),false,
        "network Detail must not occupy map space below an open popup");
      assert.equal(await page.locator("#tlMobileDetails").getAttribute("aria-expanded"),"false");
      assert.equal(await page.locator("#tlTabSelected").isVisible(),false,
        "mobile Detail must not duplicate full selected-stop popup");
      await page.click("#tlMobileDetails");
      assert.equal(await page.locator("#tlDetailPanel").isVisible(),true,
        "Detail must become visible when the dock is tapped");
      assert.equal(await page.locator("#tlMobileDetails").getAttribute("aria-expanded"),"true");
      assert.equal(await page.locator(".leaflet-popup .stop-popup-ui").isVisible(),false,
        "popup must be shelved when Detail is in front");
      assert.equal(await page.locator("#tlReturnToPopup").isVisible(),true,
        "mobile users need a visible return to popup action");
      assert.notEqual(await page.locator("#tlDetailPanel").getAttribute("data-tab"),"selected");
      const selected=await page.evaluate(() => ({
        route:currentSelectedRouteId,stop:currentSelectedStopKey,href:location.href
      }));
      assert.deepEqual(selected,{route:before.route,stop:before.stop,href:before.href});
      await page.locator("#tlReturnToPopup").click();
      assert.equal(await page.locator("#tlDetailPanel").isVisible(),false);
      assert.equal(await page.locator(".leaflet-popup .stop-popup-ui").isVisible(),true);
      assert.equal(await page.evaluate(() => currentSelectedStopKey),before.stop);
      assert.equal(page.url(),before.href);
      assert.deepEqual(errors,[]);
    });
  }
}

test("mobile popup utility icons stay tappable and source disclosure stays usable",async t=>{
  const {page,context,errors}=await openLayout(browser,390,844);
  t.after(() => context.close());
  await openStop(page,"BRT","BRT_01","BRT001");
  // Leaflet animates the camera/popup together; measure the final hit target
  // after the camera settles, not during transient CSS zoom transforms.
  await page.waitForFunction(() => !map._animatingZoom && !(map._panAnim?._inProgress));
  await page.waitForTimeout(450);
  const actions=await page.locator(".leaflet-popup .stop-popup-ui").evaluate(root=>{
    const header=root.querySelector(".stop-popup-ui-header");
    const group=header?.querySelector(".tl-mobile-popup-header-actions");
    const link=group?.querySelector(".stop-popup-maps-link");
    const disclosure=group?.querySelector(".stop-source-summary");
    const close=root.closest(".leaflet-popup")?.querySelector(".leaflet-popup-close-button");
    return {
      mapLink:link?.getAttribute("href"),
      header:header?.getBoundingClientRect().toJSON(),
      mapButton:link?.getBoundingClientRect().toJSON(),
      sourceButton:disclosure?.getBoundingClientRect().toJSON(),
      close:close?.getBoundingClientRect().toJSON(),
      oldRowVisible: Boolean(root.querySelector(".stop-popup-action-row")?.getClientRects().length)
    };
  });
  assert.ok(actions.mapLink?.startsWith("https://"));
  assert.ok(actions.mapButton?.height>=43.5 && actions.mapButton?.width>=43.5,
    "map icon needs a 44px touch target: "+JSON.stringify(actions.mapButton));
  assert.ok(actions.sourceButton?.height>=43.5 && actions.sourceButton?.width>=43.5,
    "source icon needs a 44px touch target: "+JSON.stringify(actions.sourceButton));
  assert.equal(actions.oldRowVisible,false,"no bottom utility row remains");
  assert.ok(actions.mapButton.top >= actions.header.top - 1);
  assert.ok(actions.mapButton.bottom <= actions.header.top + 48);
  assert.ok(actions.mapButton.right <= actions.sourceButton.left + 1,
    "Maps precedes Sources without collision");
  assert.ok(actions.sourceButton.right <= actions.close.left + 1,
    "Sources precedes the popup close button without collision");
  await page.locator(".leaflet-popup .tl-mobile-popup-header-actions .stop-source-summary").click();
  assert.equal(await page.locator(".leaflet-popup .stop-source-card").getAttribute("open"),"");
  assert.equal(await page.locator(".leaflet-popup .stop-source-body").isVisible(),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);
});
