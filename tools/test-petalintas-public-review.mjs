import assert from "node:assert/strict";
import {test} from "node:test";
import {chromium} from "playwright";

const URL=process.env.PETALINTAS_REVIEW_BASE||"http://127.0.0.1:4173/preview/petalintas-public-review.html";
const sizes=[[320,568],[390,844],[768,900],[1280,800]];

for(const [width,height] of sizes){
  test("PetaLintas public review accessible at "+width+"x"+height,async()=>{
    const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:["--no-sandbox"]});
    try{
      const context=await browser.newContext({viewport:{width,height},isMobile:width<600,hasTouch:width<600});
      const page=await context.newPage(),errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      const response=await page.goto(URL,{waitUntil:"domcontentloaded",timeout:30000});
      assert.equal(response.status(),200);
      assert.match(await page.title(),/Bantu Nilai PetaLintas/);
      assert.ok(await page.locator("h1").isVisible());
      assert.match(await page.locator("h1").innerText(),/Bantu menilai/);
      assert.equal(await page.locator(".mini-mock").count(),0,"No synthetic transport diagram should be shown");
      assert.equal(await page.locator(".brand-panel").evaluate(e=>getComputedStyle(e).boxShadow),"none");
      assert.equal(await page.locator(".brand-panel").evaluate(e=>getComputedStyle(e,"::before").display),"none");
      assert.match(await page.locator(".brand-tag").innerText(),/Jelajahi jaringan/);
      assert.match(await page.locator(".concept-label").innerText(),/belum final/);
      assert.equal(await page.locator(".feature").count(),3);
      assert.equal(await page.locator(".rating-grid fieldset").count(),5);
      for(const name of ["nama","tagline","logo","tujuan","antarmuka"]){
        assert.equal(await page.locator('input[name="'+name+'"]').count(),5);
      }
      const bodySize=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth}));
      assert.ok(bodySize.scroll<=bodySize.client+1,JSON.stringify(bodySize));
      await page.locator("#copyReview").click();
      assert.match(await page.locator("#feedbackStatus").innerText(),/Lengkapi lima aspek/);
      assert.ok(await page.locator("#reviewOutput").isHidden());
      for(const [i,name] of ["nama","tagline","logo","tujuan","antarmuka"].entries()){
        await page.locator('input[name="'+name+'"][value="'+(i+1)+'"]+span').click();
        assert.ok(await page.locator('input[name="'+name+'"][value="'+(i+1)+'"]').isChecked());
      }
      await page.locator("#perspective").selectOption("Penggemar transportasi");
      await page.locator("#featureWish").fill("Tambahkan jaringan Bandung Raya dan jadwal bus.");
      await page.locator("#comment").fill("Tolong perjelas peta dan Atlas.");
      await page.locator("#copyReview").click();
      const review=await page.locator("#reviewOutput").innerText();
      assert.match(review,/Penilaian PetaLintas/i);
      assert.match(review,/Nama PetaLintas: 1\/5/);
      assert.match(review,/Tampilan dan navigasi: 5\/5/);
      assert.match(review,/Penggemar transportasi/);
      assert.match(review,/Fitur atau informasi yang diinginkan:/);
      assert.match(review,/Tambahkan jaringan Bandung Raya dan jadwal bus/);
      assert.match(review,/Catatan atau masukan lainnya:/);
      assert.match(review,/Tolong perjelas peta dan Atlas/);
      assert.match(review,/petalintas-public-review.html/);
      await page.locator("#loadFrame").click();
      assert.equal(await page.locator("#loadFrame").getAttribute("aria-expanded"),"true");
      assert.ok((await page.locator("#demoFrame iframe").getAttribute("src")).includes("petalintas-v2-peta.html"));
      await page.locator("#loadFrame").click();
      assert.ok(await page.locator("#demoFrame").isHidden());
      assert.equal(await page.locator("#loadFrame").getAttribute("aria-expanded"),"false");
      const links=await page.locator('#prototipe a[href^="./petalintas-v2-peta.html"]').count();
      assert.equal(links,2);
      assert.deepEqual(errors,[]);
      await context.close();
    }finally{await browser.close()}
  });
}