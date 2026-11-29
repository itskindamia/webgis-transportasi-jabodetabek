import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, selectRoute } from "./layout-browser.mjs";

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); });

test("D5.4.1: desktop compact filters, labels, and BRT numbers stay legible", async t => {
  const { page, context, errors } = await openLayout(browser, 1536, 900);
  t.after(() => context.close());
  await page.locator('[data-mode="BRT"]').click();
  const x = await page.evaluate(() => {
    const row = document.querySelector(".tl-route-choice-all");
    const label = row.querySelector("span");
    const status = document.querySelector("#statusSelect");
    const one = document.querySelector('.tl-route-choice[data-route-id="BRT_01"] .tj-route-code');
    const info = document.querySelector("#tlDockAbout").getBoundingClientRect();
    const icon = document.querySelector("#tlDockAbout svg").getBoundingClientRect();
    return {
      text: label.textContent.trim(),
      lineWrap: getComputedStyle(label).whiteSpace,
      rowHeight: row.getBoundingClientRect().height,
      statusHeight: status.getBoundingClientRect().height,
      statusLineHeight: getComputedStyle(status).lineHeight,
      statusPaddingTop: getComputedStyle(status).paddingTop,
      digitFont: parseFloat(getComputedStyle(one).fontSize),
      digitColor: getComputedStyle(one).color,
      iconCenter: [icon.left+icon.width/2-info.left-info.width/2,icon.top+icon.height/2-info.top-info.height/2],
      panelWidth: document.querySelector("#filterPanel").getBoundingClientRect().width,
      mapTransform: getComputedStyle(document.querySelector("#map")).transform
    };
  });
  assert.match(x.text, /Semua.*Koridor/i);
  assert.equal(x.lineWrap, "nowrap");
  assert.ok(x.rowHeight <= 36, "all-routes row stays one line");
  assert.equal(x.statusHeight, 32, "all native status values share 32px control height");
  assert.equal(x.statusPaddingTop, "0px");
  assert.ok(x.digitFont >= 11, "white TJ digits remain readable");
  assert.equal(x.digitColor, "rgb(255, 255, 255)");
  assert.ok(x.iconCenter.every(n => Math.abs(n) < 1), "info glyph is centered");
  assert.equal(x.panelWidth, 250);
  assert.equal(x.mapTransform, "none");
  assert.deepEqual(errors, []);
});
test("D5.4.1: opacity endpoints aligned, station action buttons compact", async t => {
  const { page, context, errors } = await openLayout(browser, 1536, 900);
  t.after(() => context.close());
  // The full maps/source controls are hosted in Detail only in panel mode.
  await page.evaluate(() => {
    const mode = document.querySelector("#tlStopInfoMode");
    mode.value = "panel";
    mode.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator('[data-mode="BRT"]').click();
  await selectRoute(page,"BRT_12");
  await page.locator("#tlTabStops").click();
  await page.locator('#stopList [data-stop-key="BRT176_REG"]').click();
  await page.locator("#tlTabSelected").click();
  await page.waitForFunction(() =>
    document.querySelectorAll("#selectedStopInfo .stop-popup-action-cell :is(.stop-popup-maps-link,.stop-source-summary)").length >= 2
  );
  const buttonMetrics = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("#selectedStopInfo .stop-popup-action-cell :is(.stop-popup-maps-link,.stop-source-summary)")];
    return buttons.map(node=>({height:node.getBoundingClientRect().height, width:node.getBoundingClientRect().width, text:node.textContent.trim().replace(/\s+/g," "), whiteSpace:getComputedStyle(node).whiteSpace}));
  });
  assert.ok(buttonMetrics.length >= 2, "both map and source actions are present");
  assert.ok(buttonMetrics.every(x=>x.height<=36 && x.whiteSpace==="nowrap"),"both actions are compact single line");
  await page.locator("#basemapButton").click();
  const opacity=await page.evaluate(() => {
    const label=document.querySelector('label[for="basemapOpacity"]').textContent;
    const row=document.querySelector(".basemap-opacity-row");
    const slider=document.querySelector("#basemapOpacity").getBoundingClientRect();
    const limits=[...document.querySelectorAll(".basemap-opacity-limits span")].map(x=>x.getBoundingClientRect());
    const range=getComputedStyle(row).gridTemplateColumns;
    return {label,delta0:Math.abs(slider.left-limits[0].left),delta100:Math.abs(slider.right-limits[1].right),cols:range};
  });
  assert.equal(opacity.label,"Kejelasan peta");
  assert.ok(opacity.delta0<15 && opacity.delta100<15,"0% / 100% align to the slider ends");
  assert.deepEqual(errors, []);
});
test("D5.4.1: mobile maintains full map, unchanged click targets and moved legend",async t=>{
  const {page,context,errors}=await openLayout(browser,390,844);
  t.after(()=>context.close());
  await page.click("#mobileBottomRouteButton");
  const x=await page.evaluate(()=>({
    map:document.querySelector("#map").getBoundingClientRect().width,
    legendBottom:getComputedStyle(document.querySelector("#rightInfoPanel")).bottom,
    zoomBottom:getComputedStyle(document.querySelector("#lowerRightNavStack")).bottom,
    statusHeight:document.querySelector("#statusSelect").getBoundingClientRect().height
  }));
  assert.equal(x.map,390);
  assert.equal(x.legendBottom,"24px");
  assert.equal(x.zoomBottom,"78px");
  assert.ok(x.statusHeight>=39 && x.statusHeight<=41,"mobile status selector remains 40px when sheet is open");
  assert.deepEqual(errors,[]);
});
