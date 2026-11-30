import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ["--no-sandbox"]
  });
});
after(async () => { await browser?.close(); });
const base = process.env.PREVIEW_D514_BASE || "http://127.0.0.1:4173/preview/d514-mobile-popup.html";

for (const [width,height] of [[320,568],[390,844],[412,915]]) {
  test("Preview D5.14 fits screen at "+width+"×"+height,async t=>{
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    t.after(()=>context.close());
    const page=await context.newPage();
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    const response=await page.goto(base,{waitUntil:"domcontentloaded",timeout:30000});
    assert.equal(response.status(),200);
    await page.locator(".popup:not(.hidden)").waitFor({state:"visible"});
    for(const mode of ["brt","mrt","lrt"]){
      await page.locator("[data-demo="+mode+"]").click();
      assert.equal(await page.locator("[data-demo="+mode+"]").getAttribute("aria-pressed"),"true");
      const dimensions=await page.locator(".popup").evaluate(el=>{
        const frame=el.closest(".mapframe").getBoundingClientRect();
        const pop=el.getBoundingClientRect();
        const body=el.querySelector(".popup-main");
        const footer=el.querySelector(".popup-footer");
        const childNodes=[...el.querySelectorAll(".identity,.servicing,.service,.routes,.route-touch,.integrations,.integration,.dest,.popup-footer,.next")];
        const clipped=childNodes.filter(n=>{
          const r=n.getBoundingClientRect(), style=getComputedStyle(n);
          if(style.display==="none")return false;
          return r.left < pop.left-2 || r.right>pop.right+2;
        }).map(n=>n.className);
        return {
          viewportWidth:document.documentElement.scrollWidth,
          frameRight:frame.right,
          right:pop.right,left:pop.left,
          width:pop.width,height:pop.height,
          bodyScrollWidth:body.scrollWidth,
          bodyClientWidth:body.clientWidth,
          footerHeight:footer.getBoundingClientRect().height,
          touchWidths:[...el.querySelectorAll(".route-touch,.lrt-route")].map(n=>n.getBoundingClientRect().width),
          clipped
        };
      });
      assert.ok(dimensions.viewportWidth <= width+1,JSON.stringify(dimensions));
      assert.ok(dimensions.left>=-1&&dimensions.right<=dimensions.frameRight+1,JSON.stringify(dimensions));
      assert.ok(dimensions.bodyScrollWidth<=dimensions.bodyClientWidth+2,JSON.stringify(dimensions));
      assert.ok(dimensions.height<=358,JSON.stringify(dimensions));
      assert.ok(dimensions.footerHeight>=44,JSON.stringify(dimensions));
      assert.deepEqual(dimensions.clipped,[],JSON.stringify(dimensions));
      assert.ok(dimensions.touchWidths.every(w=>w>=43.5),JSON.stringify(dimensions));
      const source=page.locator("#showSource");
      await source.click();
      assert.equal(await page.locator("#sourcePanel").isVisible(),true);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#sourcePanel").isVisible(),false);
    }
    await page.locator("#closePopup").click();
    assert.equal(await page.locator("#popup").isVisible(),false);
    await page.locator("[data-demo=brt]").click();
    assert.equal(await page.locator("#popup").isVisible(),true);
    assert.deepEqual(errors,[]);
  });
}
