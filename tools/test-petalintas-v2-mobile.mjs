import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { chromium } from "playwright";

const host=process.env.PETALINTAS_PREVIEW_BASE || "http://127.0.0.1:4173/preview/petalintas-v2-mobile.html";
const leafletJS=await readFile("node_modules/leaflet/dist/leaflet.js");
const leafletCSS=await readFile("node_modules/leaflet/dist/leaflet.css");
const blankTile=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9es2poAAAAABJRU5ErkJggg==","base64");
for(const [width,height] of [[320,568],[390,844],[412,915]]){
  test("PetaLintas V2 mobile "+width+"×"+height,async ()=>{
    const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:["--no-sandbox"]});
    try{
      const ctx=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,deviceScaleFactor:1});
      const page=await ctx.newPage(),errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",r=>r.fulfill({status:200,body:leafletJS,contentType:"application/javascript"}));
      await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",r=>r.fulfill({status:200,body:leafletCSS,contentType:"text/css"}));
      await page.route("**/tile.openstreetmap.org/**",r=>r.fulfill({status:200,body:blankTile,contentType:"image/png"}));
      const response=await page.goto(host,{waitUntil:"domcontentloaded"});
      assert.equal(response.status(),200);
      await page.locator("#statePill").getByText(/titik/).waitFor({timeout:15000});
      assert.match(await page.locator("#statePill").innerText(),/Koridor 1/);
      const dimensions=await page.evaluate(()=>({
        scrollWidth:document.documentElement.scrollWidth,
        width:innerWidth,
        navigation:document.querySelector(".bottomnav").getBoundingClientRect().height,
        stage:document.querySelector(".stage").getBoundingClientRect().height,
        header:document.querySelector(".header").getBoundingClientRect().height
      }));
      assert.ok(dimensions.scrollWidth<=width+1,JSON.stringify(dimensions));
      assert.ok(dimensions.navigation>=60,JSON.stringify(dimensions));
      assert.ok(dimensions.stage>220,JSON.stringify(dimensions));
      await page.locator('button[data-view="networks"]').click();
      assert.equal(await page.locator(".sheet").evaluate(e=>e.classList.contains("expanded")),true);
      await page.locator('button[data-pick="MRT"]').click();
      await page.locator("#statePill").getByText(/MRT Jakarta/).waitFor({timeout:15000});
      await page.locator('button[data-view="nodes"]').click();
      assert.match(await page.locator("#sheetBody").innerText(),/Dukuh Atas/);
      await page.locator('button[data-node="dukuh"]').click();
      assert.match(await page.locator("#sheetBody").innerText(),/Polygon bangunan/);
      await page.locator('button[data-view="map"]').click();
      assert.match(await page.locator("#sheetBody").innerText(),/Jaringan terpilih/i);
      await page.locator('button[data-action="stops"]').click();
      assert.equal(await page.locator(".sheet").evaluate(el=>el.classList.contains("full-list")),true);
      await page.locator('button[data-stop="0"]').click();
      assert.equal(await page.locator(".sheet").evaluate(el=>el.classList.contains("full-list")),false);
      assert.match(await page.locator("#sheetBody").innerText(),/Titik terpilih/i);
      const compact=await page.evaluate(()=>({
        panel:document.querySelector(".sheet").getBoundingClientRect().height,
        stage:document.querySelector(".stage").getBoundingClientRect().height,
        content:document.querySelector(".sheet-body").scrollHeight,
        available:document.querySelector(".sheet-body").clientHeight,
        scrollMode:getComputedStyle(document.querySelector(".sheet-body")).overflowY
      }));
      assert.ok(compact.panel<compact.stage*.72,JSON.stringify(compact));
      assert.ok(compact.content<=compact.available+4 || (compact.panel<=compact.stage*.7 && compact.scrollMode==="auto"),JSON.stringify(compact));
      assert.deepEqual(errors,[]);
      await ctx.close();
    }finally{await browser.close()}
  });
}