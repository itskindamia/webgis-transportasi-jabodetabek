import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {chromium} from "playwright";

const URL=process.env.PETALINTAS_SITE_BASE||"http://127.0.0.1:4173/petalintas/";
const leafletJS=await readFile("node_modules/leaflet/dist/leaflet.js");
const leafletCSS=await readFile("node_modules/leaflet/dist/leaflet.css");
const tile=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9es2poAAAAABJRU5ErkJggg==","base64");

for(const [width,height] of [[320,568],[390,844],[840,800],[1366,768],[1920,1080]]){
  test("PetaLintas public website "+width+"x"+height,async()=>{
    const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:["--no-sandbox"]});
    try{
      const mobile=width<840;
      const ctx=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1});
      const page=await ctx.newPage();
      const errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",r=>r.fulfill({status:200,body:leafletJS,contentType:"text/javascript"}));
      await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",r=>r.fulfill({status:200,body:leafletCSS,contentType:"text/css"}));
      await page.route("**/tile.openstreetmap.org/**",r=>r.fulfill({status:200,body:tile,contentType:"image/png"}));
      const response=await page.goto(URL,{waitUntil:"domcontentloaded",timeout:30000});
      assert.equal(response.status(),200);
      assert.match(await page.title(),/PetaLintas/);
      assert.equal(await page.locator('base').getAttribute('href'),"../preview/");
      await page.waitForFunction(()=>Boolean(window.__petalintasPilot),{timeout:45000});
      const data=await page.evaluate(()=>window.__petalintasPilot.dataCounts());
      assert.equal(data.routes,250,JSON.stringify(data));
      assert.ok(data.stops>=7800,JSON.stringify(data));
      assert.ok(data.segments>=410,JSON.stringify(data));
      const dims=await page.evaluate(()=>{
        const box=sel=>{const r=document.querySelector(sel).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
        return {doc:document.documentElement.scrollWidth,app:box(".app"),sheet:box(".bottom-sheet"),search:box(".floating-top"),nav:box(".bottom-nav"),header:box(".header")};
      });
      assert.ok(dims.doc<=width+1,"horizontal overflow "+JSON.stringify(dims));
      if(mobile){
        assert.ok(dims.nav.top>=height-84,JSON.stringify(dims));
        assert.ok(dims.sheet.width>=width-2,JSON.stringify(dims));
        assert.ok(await page.locator("#webSidebarToggle").isHidden());
      }else{
        assert.ok(dims.app.width>=width-2,JSON.stringify(dims));
        assert.ok(dims.sheet.width>=300 && dims.sheet.width<=400,JSON.stringify(dims));
        assert.ok(dims.nav.top>=0 && dims.nav.bottom<=dims.header.bottom+1,JSON.stringify(dims));
        if(width>=1024){
          assert.ok(Math.abs(dims.search.left-dims.sheet.left)<2,JSON.stringify(dims));
          assert.ok(Math.abs(dims.search.right-dims.sheet.right)<2,JSON.stringify(dims));
          assert.ok(Math.abs(dims.search.bottom-dims.sheet.top)<2,JSON.stringify(dims));
          assert.ok(await page.locator("#webSidebarToggle").isVisible());
          assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().view),"routes");
          assert.ok(await page.locator("#sheetBody .route-group-toggle").count()>0);
          await page.locator("#webSidebarToggle").click();
          assert.ok(await page.locator("body").evaluate(e=>e.classList.contains("web-sidebar-collapsed")));
          assert.equal(await page.locator("#webSidebarToggle").getAttribute("aria-expanded"),"false");
          assert.equal(await page.locator("#sheet").evaluate(e=>getComputedStyle(e).visibility),"hidden");
          await page.locator("#webSidebarToggle").click();
          assert.ok(!await page.locator("body").evaluate(e=>e.classList.contains("web-sidebar-collapsed")));
          assert.equal(await page.locator("#webSidebarToggle").getAttribute("aria-expanded"),"true");
          await page.locator("#search").fill("Blok M");
          assert.ok(await page.locator("#searchResults [data-search-stop]").count()>0);
          await page.locator("#searchResults [data-search-stop]").first().click();
          assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().view),"stop");
          const pointBounds=await page.locator("#sheetBody").boundingBox();
          assert.ok(pointBounds.width>=300);
        }else{
          assert.ok(dims.search.left>=dims.sheet.right+8,JSON.stringify(dims));
          assert.ok(await page.locator("#webSidebarToggle").isHidden());
        }
      }
      assert.equal(await page.locator('[data-mode="TJ"]').count(),1);
      assert.equal(await page.locator('[data-mode="BRT"]').count(),0);
      const gtfsRequests=await page.evaluate(()=>performance.getEntriesByType("resource")
        .filter(x=>/\\.geojson(?:\\?|$)|petalintas-v2-peta\\.json/.test(x.name)).map(x=>x.name));
      assert.deepEqual(gtfsRequests,[],"Public PetaLintas must not load legacy GeoJSON or derivatives");
      const tabs=await page.locator('.bottom-nav [data-tab]').allTextContents();
      assert.deepEqual(tabs.map(x=>x.trim()),["Peta","Atlas","Menu"]);
      await page.locator('button[data-tab="Atlas"]').click();
      assert.ok(await page.locator('#atlasPage').isVisible());
      assert.equal(await page.locator('#atlasPage .atlas-category').count(),4);
      await page.locator('button[data-tab="Menu"]').click();
      assert.equal(await page.locator('#menuPage .menu-item').count(),5);
      await page.locator('#menuPage [data-menu-nav="pengembangan"]').click();
      assert.match(await page.locator('#menuPage').innerText(),/Status dalam dataset/);
      await page.locator('#menuPage [data-menu-nav="data"]').click();
      const dataCopy=await page.locator('#menuPage').innerText();
      assert.match(dataCopy,/241/);
      assert.match(dataCopy,/694/);
      assert.match(dataCopy,/7875/);
      await page.locator('#menuPage [data-menu-nav="home"]').click();
      await page.locator('#menuPage [data-menu-nav="panduan"]').click();
      assert.equal(await page.locator('#menuPage .menu-guide-steps li').count(),5);
      await page.locator('#menuPage [data-menu-nav="home"]').click();
      await page.locator('#menuPage [data-menu-nav="tentang"]').click();
      assert.match(await page.locator('#menuPage').innerText(),/Jelajahi jaringan. Pahami keterhubungan/);
      await page.locator('button[data-tab="Peta"]').click();
      assert.ok(await page.locator('#mapStage').isVisible());
      assert.equal((await page.evaluate(()=>window.__petalintasPilot.dataCounts())).routes,250);
      assert.deepEqual(errors,[]);
      await ctx.close();
    }finally{await browser.close()}
  });
}
test("Full GTFS: all routes and selectable variants",async()=>{
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:["--no-sandbox"]});
  try{
    const ctx=await browser.newContext({viewport:{width:1366,height:768}});
    const page=await ctx.newPage(),errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",r=>r.fulfill({status:200,body:leafletJS,contentType:"text/javascript"}));
    await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",r=>r.fulfill({status:200,body:leafletCSS,contentType:"text/css"}));
    await page.route("**/tile.openstreetmap.org/**",r=>r.fulfill({status:200,body:tile,contentType:"image/png"}));
    await page.goto(URL,{waitUntil:"domcontentloaded",timeout:30000});
    await page.waitForFunction(()=>Boolean(window.__petalintasPilot),{timeout:45000});
    assert.equal(await page.locator(".bottom-nav [data-tab='Peta']").getAttribute("aria-current"),"page");
    assert.equal(await page.locator(".route-group .route-group-toggle").count(),4);
    const gtfsLines=await page.locator('#sheetBody [data-line^="TJ_"]').count();
    assert.equal(gtfsLines,241);
    await page.locator('#sheetBody [data-line^="TJ_"]').first().click();
    assert.match(await page.locator("#sheetBody").innerText(),/POLA LAYANAN GTFS/);
    await page.waitForFunction(()=>document.querySelectorAll(".gtfs-pattern-button").length>0,{timeout:25000});
    await page.locator(".gtfs-pattern-button:not([disabled])").first().click();
    assert.equal(await page.locator(".gtfs-pattern-button[aria-pressed='true']").count(),1);
    assert.equal(await page.locator(".gtfs-stop-sequence").count(),1);
    await page.locator(".gtfs-stop-sequence summary").click();
    assert.ok(await page.locator('[data-gtfs-stop]').count()>0);
    await page.locator('[data-gtfs-stop]').first().click();
    assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().view),"stop");
    assert.deepEqual(errors,[]);
    await ctx.close();
  }finally{await browser.close()}
});

test("PetaLintas canonical About deep link",async()=>{
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:["--no-sandbox"]});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const page=await ctx.newPage();
    await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",r=>r.fulfill({status:200,body:leafletJS,contentType:"text/javascript"}));
    await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",r=>r.fulfill({status:200,body:leafletCSS,contentType:"text/css"}));
    await page.route("**/tile.openstreetmap.org/**",r=>r.fulfill({status:200,body:tile,contentType:"image/png"}));
    await page.goto(URL+"?tab=Menu&section=tentang",{waitUntil:"domcontentloaded",timeout:30000});
    await page.waitForFunction(()=>Boolean(window.__petalintasPilot),{timeout:45000});
    const state=await page.evaluate(()=>window.__petalintasPilot.getState());
    assert.equal(state.tab,"Menu");
    assert.equal(state.menuScreen,"tentang");
    assert.ok(await page.locator("#about-heading").isVisible());
    assert.ok(!await page.locator("#mapStage").isVisible());
    await ctx.close();
  }finally{await browser.close()}
});