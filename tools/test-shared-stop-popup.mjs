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
          // D5.13: the outer Leaflet content wrapper, body and interactive
          // children must share the same horizontal envelope. Page overflow
          // alone did not catch the clipped right-hand side seen on Blok M.
          overflow: (() => {
            const wrapper = el.closest(".leaflet-popup-content-wrapper");
            const frame = wrapper.getBoundingClientRect();
            const selectors = [
              ".stop-popup-ui-header", ".stop-popup-meta-row",
              ".stop-popup-activity", ".stop-popup-activity-label",
              ".stop-popup-activity-value", ".stop-popup-section--service",
              ".stop-popup-direct-routes", ".stop-popup-route-option",
              ".stop-popup-route-button", ".stop-popup-section--integration",
              ".integration-group", ".integration-place-row",
              ".integration-place-row-button", ".stop-popup-navigation",
              ".stop-popup-nav-button", ".stop-popup-nav-label",
              ".stop-popup-nav-name"
            ].join(",");
            const leaks = [...el.querySelectorAll(selectors)].filter(node => {
              const style = getComputedStyle(node);
              if (style.display === "none" || style.visibility === "hidden") return false;
              const r = node.getBoundingClientRect();
              return r.width > 0 && (r.left < frame.left - 2 || r.right > frame.right + 2);
            }).map(node => ({
              selector: node.className?.baseVal || node.className,
              x: Math.round(node.getBoundingClientRect().left),
              right: Math.round(node.getBoundingClientRect().right),
              wrapperRight: Math.round(frame.right)
            }));
            return {
              hostWidth: host.width,
              wrapperWidth: frame.width,
              rootWidth: rect.width,
              scrollWidth: scroll?.scrollWidth,
              scrollClientWidth: scroll?.clientWidth,
              leaks
            };
          })()
        };
      });
      assert.ok(state.width <= Math.min(370,width), `width ${state.width} exceeds mobile viewport target`);
      assert.ok(state.height <= Math.min(358,height*.58+3), `height ${state.height} exceeds compact mobile target`);
      assert.ok(state.docWidth <= width+1, "page must not overflow horizontally");
      assert.ok(state.overflow.hostWidth <= state.overflow.wrapperWidth + 2,
        "Leaflet inner content exceeds wrapper: " + JSON.stringify(state.overflow));
      assert.ok(state.overflow.rootWidth <= state.overflow.wrapperWidth + 2,
        "popup root extends beyond wrapper: " + JSON.stringify(state.overflow));
      assert.ok(state.overflow.scrollWidth <= state.overflow.scrollClientWidth + 2,
        "scrolling body overflows horizontally: " + JSON.stringify(state.overflow));
      assert.deepEqual(state.overflow.leaks, [],
        "visible popup rows/badges/navigation are clipped by the wrapper");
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
