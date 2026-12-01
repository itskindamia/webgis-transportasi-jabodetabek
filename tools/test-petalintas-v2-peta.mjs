import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {chromium} from "playwright";
const URL=process.env.PETALINTAS_PETA_BASE||"http://127.0.0.1:4173/preview/petalintas-v2-peta.html";
const leafletJS=await readFile("node_modules/leaflet/dist/leaflet.js");
const leafletCSS=await readFile("node_modules/leaflet/dist/leaflet.css");
const tile=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9es2poAAAAABJRU5ErkJggg==","base64");
for(const [width,height] of [[320,568],[390,844],[412,915]]) {
  test("PetaLintas Menu Peta responsive "+width+"x"+height,async()=>{
    const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:["--no-sandbox"]});
    try{
      const ctx=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,deviceScaleFactor:1});
      const page=await ctx.newPage(),errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",r=>r.fulfill({status:200,body:leafletJS,contentType:"text/javascript"}));
      await page.route("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",r=>r.fulfill({status:200,body:leafletCSS,contentType:"text/css"}));
      await page.route("**/tile.openstreetmap.org/**",r=>r.fulfill({status:200,body:tile,contentType:"image/png"}));
      const response=await page.goto(URL,{waitUntil:"domcontentloaded",timeout:30000});assert.equal(response.status(),200);
      await page.waitForFunction(()=>Boolean(window.__petalintasPilot),{timeout:15000});
      const counts=await page.evaluate(()=>window.__petalintasPilot.dataCounts());
      assert.ok(counts.routes>=25,JSON.stringify(counts));
      assert.ok(counts.segments>=28,JSON.stringify(counts));
      assert.ok(counts.stops>=450,JSON.stringify(counts));
      let dims=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,stage:document.querySelector(".stage").getBoundingClientRect().height,nav:document.querySelector(".bottom-nav").getBoundingClientRect().height}));
      assert.ok(dims.scroll<=width+1,JSON.stringify(dims));
      assert.ok(dims.stage>250,JSON.stringify(dims));
      assert.ok(dims.nav>=60,JSON.stringify(dims));
      await page.locator('button[data-mode="BRT"]').click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().mode),"BRT");
      await page.locator("#filterButton").click();
      await page.locator('input[name="status"][value="Rencana"]').click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().status),"Rencana");
      await page.locator('button[data-action="routes"]').click();
      assert.equal((await page.locator('button[data-line="BRT_15"] .line-badge').innerText()).trim(),"15");
      await page.locator('button[data-line="BRT_15"]').click();
      assert.equal((await page.locator(".line-badge-featured").innerText()).trim(),"15");
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().line),"BRT_15");
      await page.locator("#resetView").click();
      assert.deepEqual(await page.evaluate(()=>{const s=window.__petalintasPilot.getState();return [s.line,s.status,s.mode]}),[null,"Eksisting","ALL"]);
      await page.locator('button[data-action="routes"]').click();
      const grouping=await page.evaluate(()=>{
        const headers=[...document.querySelectorAll(".route-group-toggle")].map(x=>({mode:x.dataset.group,count:Number(x.querySelector(".route-group-count")?.textContent.match(/\d+/)?.[0]||0)}));
        const brt=[...document.querySelectorAll('#route-group-BRT [data-line]')].map(x=>Number(x.dataset.line.replace("BRT_","")));
        return {headers,brt};
      });
      assert.deepEqual(grouping.headers.map(x=>x.mode),["BRT","MRT","LRT","KRL"]);
      assert.ok(grouping.brt.length>=10,JSON.stringify(grouping));
      assert.equal(grouping.brt[0],1);
      assert.deepEqual(grouping.brt,[...grouping.brt].sort((a,b)=>a-b),"BRT must be sorted 1,2,3,... rather than by route name");
      assert.equal(grouping.headers[0].count,grouping.brt.length);
      await page.locator('[data-group="BRT"]').click();
      assert.equal(await page.locator('[data-group="BRT"]').getAttribute("aria-expanded"),"false");
      assert.equal(await page.locator('#route-group-BRT [data-line]').count(),0);
      await page.locator('[data-group="BRT"]').click();
      assert.equal(await page.locator('[data-group="BRT"]').getAttribute("aria-expanded"),"true");
      assert.equal((await page.locator('button[data-line="BRT_03"] .line-badge').innerText()).trim(),"3");
      assert.equal(await page.locator('button[data-line="BRT_03"] .line-badge').evaluate(e=>getComputedStyle(e).color),"rgb(16, 43, 58)");
      await page.locator('button[data-line="BRT_01"]').click();
      assert.equal((await page.locator(".line-badge-featured").innerText()).trim(),"1");
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().line),"BRT_01");
      await page.locator('button[data-dir="A"]').click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().dir),"A");
      for(const [searchKey,badgeText] of [["MRT_NS","NS"],["LRT_JB_BK","BK"],["KRL_CK","CK"]]){
        await page.locator("#search").fill(searchKey);
        assert.equal((await page.locator('[data-search-line="'+searchKey+'"] .line-badge').innerText()).trim(),badgeText);
      }
      await page.locator("#clearSearch").click();
      await page.locator("#search").fill("Blok M");
      await page.locator('[data-search-stop]').first().click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().view),"stop");
      const card=await page.evaluate(()=>({height:document.querySelector("#sheet").getBoundingClientRect().height,stage:document.querySelector(".stage").getBoundingClientRect().height,scroll:document.documentElement.scrollWidth,integrasi:document.querySelector("#sheetBody").innerText}));
      assert.ok(card.height<=card.stage*.73+1,JSON.stringify(card));
      assert.ok(card.scroll<=width+1,JSON.stringify(card));
      assert.ok(!card.integrasi.includes("MRT_NS;TERMINAL"),"Raw integration codes in public UI");
      assert.equal(await page.locator('.bottom-nav [data-tab]').count(),3);
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().tab),"Peta");
      const previousZoom=await page.evaluate(()=>window.__petalintasPilot.mapView().zoom);
      await page.locator('[data-action="atlas-profile"]').click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().tab),"Atlas");
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().atlasScreen),"facility");
      assert.match(await page.locator("#atlasPage").innerText(),/Profil Infrastruktur/i);
      await page.locator('#atlasPage [data-open-map-stop]').click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().tab),"Peta");
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().view),"stop");
      assert.ok((await page.evaluate(()=>window.__petalintasPilot.mapView().zoom))>=previousZoom);
      await page.locator('button[data-tab="Atlas"]').click();
      await page.locator('#atlasPage [data-atlas-nav="facilities"]').click();
      await page.locator('#atlasPage [data-atlas-nav="home"]').click();
      assert.equal(await page.locator("#atlasPage .atlas-category").count(),4);
      await page.locator('#atlasPage [data-atlas-nav="region"]').first().click();
      assert.match(await page.locator("#atlasPage").innerText(),/Kebayoran Baru/);
      assert.match(await page.locator("#atlasPage").innerText(),/belum dihitung/i);
      await page.locator('#atlasPage [data-atlas-nav="home"]').click();
      await page.locator('#atlasPage [data-atlas-nav="facilities"]').first().click();
      await page.locator("#atlasFacilitySearch").fill("Blok M");
      await page.locator('#atlasPage [data-atlas-mode="MRT"]').click();
      assert.equal(await page.locator("#atlasPage #atlasResults [data-atlas-stop]").count(),1);
      await page.locator("#atlasPage #atlasResults [data-atlas-stop]").first().click();
      assert.match(await page.locator("#atlasPage").innerText(),/Blok M BCA/);
      await page.locator('button[data-tab="Menu"]').click();
      assert.equal(await page.locator("#menuPage .menu-item").count(),5);
      await page.locator('#menuPage [data-menu-nav="data"]').click();
      assert.match(await page.locator("#menuPage").innerText(),/28/);
      assert.match(await page.locator("#menuPage").innerText(),/503/);
      await page.locator('#menuPage [data-menu-nav="home"]').click();
      await page.locator('#menuPage [data-menu-nav="tentang"]').click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().menuScreen),"tentang");
      const about=await page.locator("#menuPage").innerText();
      for(const phrase of ["PetaLintas","Jelajahi jaringan. Pahami keterhubungan.","Filosofi nama","Informasi proyek","Identitas visual","Sumber & kredit","Simbol masih konsep"]){
        assert.ok(about.includes(phrase),"Missing About section: "+phrase);
      }
      assert.equal(await page.locator("#menuPage .about-links a").count(),2);
      assert.equal(await page.locator("#menuPage .about-symbol svg").count(),1);
      assert.equal(await page.locator("#menuPage .about-swatches>div").count(),4);
      await page.locator('#menuPage [data-menu-nav="home"]').click();
      assert.equal(await page.locator("#menuPage .menu-item").count(),5);
      await page.locator('button[data-tab="Peta"]').click();
      assert.equal(await page.evaluate(()=>window.__petalintasPilot.getState().view),"stop");
      assert.ok(await page.evaluate(()=>!document.querySelector("#mapStage").hidden));
      const sizes=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,atlas:document.querySelector("#atlasPage").scrollWidth,menu:document.querySelector("#menuPage").scrollWidth}));
      assert.ok(sizes.scroll<=width+1,JSON.stringify(sizes));
      assert.ok(sizes.atlas<=width+1,JSON.stringify(sizes));
      assert.ok(sizes.menu<=width+1,JSON.stringify(sizes));
      assert.deepEqual(errors,[]);
      if(width===390){
        await page.goto(URL+"?tab=Menu&section=tentang",{waitUntil:"domcontentloaded",timeout:30000});
        await page.waitForFunction(()=>Boolean(window.__petalintasPilot),{timeout:15000});
        const deepState=await page.evaluate(()=>window.__petalintasPilot.getState());
        assert.equal(deepState.tab,"Menu");
        assert.equal(deepState.menuScreen,"tentang");
        assert.equal(await page.locator(".bottom-nav [data-tab='Menu']").getAttribute("aria-current"),"page");
        assert.ok(await page.locator("#menuPage #about-heading").isVisible());
        assert.ok(!await page.locator("#mapStage").isVisible());
      }
      await ctx.close();
    }finally{await browser.close()}
  })
}