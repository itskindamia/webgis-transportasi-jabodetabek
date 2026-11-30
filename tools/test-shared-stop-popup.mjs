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

async function openRouteStop(page, mode, routeId, stopId) {
  await page.click("#mobileBottomRouteButton");
  await page.locator(`#tlModeChoices [data-mode="${mode}"]`).click();
  await page.selectOption("#routeSelect", routeId);
  const key = await page.evaluate(id => {
    const feature = stopData.features.find(item => item.properties.STOP_ID === id);
    if (!feature) throw new Error("Stop not found: " + id);
    return getStopKey(feature);
  }, stopId);
  await page.evaluate(() => {
    webgisLayout.setTab("stops");
    webgisLayout.setDetailExpanded(true);
  });
  await page.locator(`#stopList [data-stop-key="${key}"]`).click();
  await page.waitForSelector(".leaflet-popup .stop-popup-ui");
  await page.waitForTimeout(240);
}

for (const [width,height] of [[320,568],[360,800],[390,844],[412,915]]) {
  for (const [mode,route,stop] of [
    ["BRT","BRT_01","BRT001"],
    ["MRT","MRT_NS","MRT012"],
    ["KRL","KRL_TP","KRL001"],
    ["LRT","LRT_JB_BK","LRTJB001"]
  ]) {
    test(`Shared mobile popup ${mode} at ${width}x${height}`, async t => {
      const {page,context,errors}=await openLayout(browser,width,height);
      t.after(() => context.close());
      await openRouteStop(page,mode,route,stop);
      const state = await page.locator(".leaflet-popup .stop-popup-ui").evaluate(el => {
        const content=el.closest(".leaflet-popup-content");
        const header=el.querySelector(".stop-popup-ui-header");
        const scroll=el.classList.contains("lrt-popup")
          ?el.querySelector(".lrt-popup-body"):el.querySelector(".stop-popup-scroll");
        const nav=el.querySelector(".stop-popup-navigation");
        const rect=el.getBoundingClientRect(), host=content.getBoundingClientRect();
        return {
          width:host.width,height:rect.height, docWidth:document.documentElement.scrollWidth,
          header:!!header, headerSticky:header?getComputedStyle(header).position:null,
          scroller:!!scroll, scrollOverflow:scroll?getComputedStyle(scroll).overflowY:null,
          scrollHeight:scroll?.scrollHeight, clientHeight:scroll?.clientHeight,
          navigation:!!nav, navInScroll:scroll?.contains(nav),
          route:currentSelectedRouteId,
          title:header?.querySelector(".stop-popup-title")?.textContent.trim()||"",
          active:el.querySelector(".stop-popup-direct-routes .stop-popup-route-button.is-active")?.dataset.routeSwitch,
          closeSize:el.closest(".leaflet-popup")?.querySelector(".leaflet-popup-close-button")?.getBoundingClientRect().height,
          titleFont: parseFloat(getComputedStyle(header.querySelector(".stop-popup-title")).fontSize),
          eyebrowFont: header.querySelector(".stop-popup-eyebrow")
            ? parseFloat(getComputedStyle(header.querySelector(".stop-popup-eyebrow")).fontSize) : null,
          metaFonts: [...el.querySelectorAll(".stop-popup-meta-row > *")]
            .map(node => parseFloat(getComputedStyle(node).fontSize)),
          navButtons: [...nav.querySelectorAll(".stop-popup-nav-button")]
            .filter(node => getComputedStyle(node).display !== "none")
            .map(node => ({
              height: node.getBoundingClientRect().height,
              border: getComputedStyle(node).borderTopStyle
            })),
          physicalInHeader: !el.querySelector(".stop-popup-physical-note")
            || header.contains(el.querySelector(".stop-popup-physical-note")),
          lowerActionVisible: Boolean(el.querySelector(".stop-popup-action-row")?.getClientRects().length),
          headerActionCount:header.querySelectorAll(".tl-mobile-popup-header-actions .stop-popup-action-cell").length,
          firstIntegration: (() => {
            const group=el.querySelector(".integration-group");
            const logo=group?.querySelector(".integration-logo");
            const operator=group?.querySelector(".integration-operator");
            const row=group?.querySelector(".integration-place-row");
            return group ? {
              logo: Boolean(logo), operatorHidden: operator
                ? getComputedStyle(operator).display === "none" : true,
              rowHeight:row?.getBoundingClientRect().height??0,
              groupDisplay:getComputedStyle(group).display
            } : null;
          })(),
          firstBadgeSize: el.querySelector(".stop-popup-route-button .brt-route-badge")
            ?.getBoundingClientRect().width ?? null
        };
      });
      assert.ok(state.width <= Math.min(340,width-30), `mobile popup width ${state.width} exceeds viewport-aware target`);
      assert.ok(state.height <= 392, `popup height ${state.height} exceeds compact mobile envelope`);
      assert.ok(state.docWidth <= width+1, "page must not overflow horizontally");
      assert.equal(state.header,true);
      assert.equal(state.headerSticky,"sticky");
      assert.equal(state.scroller,true);
      assert.equal(state.scrollOverflow,"auto");
      assert.equal(state.navigation,true);
      assert.equal(state.navInScroll,false,"navigation remains outside scroll surface");
      assert.ok(state.title.length>2);
      assert.equal(state.route,route);
      assert.equal(state.active,route);
      assert.ok(state.closeSize>=40);
      assert.ok(state.titleFont >= (width < 360 ? 15 : 16),
        "mobile station title must be readable at the current viewport");
      if (state.eyebrowFont !== null) assert.ok(state.eyebrowFont >= 10,
        "mobile operator eyebrow must remain legible");
      assert.ok(state.metaFonts.every(size => size >= 10),
        "mobile status/role pills must not use microtext under 10px");
      assert.ok(state.navButtons.length > 0 && state.navButtons.every(button =>
        button.height >= 44 && button.border === "solid"),
        "navigation buttons must keep a visible border and 44px touch size");
      assert.equal(state.lowerActionVisible,false,"mobile has no duplicate location/source footer");
      assert.ok(state.headerActionCount>=1,"header utilities must use original action nodes");
      assert.equal(state.physicalInHeader,true,"physical-location count is inline with status pills");
      if (mode==="BRT") assert.ok(state.firstBadgeSize <= 32,
        "BRT served-route badge must not dominate the mobile popup");
      if (state.firstIntegration?.logo) {
        assert.equal(state.firstIntegration.groupDisplay,"grid");
        assert.equal(state.firstIntegration.operatorHidden,true,
          "logo and destination replace redundant operator heading");
      }
      await page.locator(".stop-popup-ui").evaluate(el => {
        const s=el.querySelector(".lrt-popup-body, .stop-popup-scroll");
        s.scrollTop=Math.max(0,s.scrollHeight-s.clientHeight);
      });
      const sticky=await page.locator(".stop-popup-ui").evaluate(el=>{
        const s=el.querySelector(".lrt-popup-body, .stop-popup-scroll").getBoundingClientRect();
        const h=el.querySelector(".stop-popup-ui-header").getBoundingClientRect();
        return h.top>=s.top-2 && h.bottom<=s.bottom+2;
      });
      assert.equal(sticky,true,"title remains inside scrolling panel");
      assert.deepEqual(errors,[]);
    });
  }
}
