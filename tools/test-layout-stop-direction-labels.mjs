import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, chooseRoute } from "./layout-browser.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
  });
});
after(async () => { await browser?.close(); });

async function getRows(page) {
  return page.evaluate(() => [...document.querySelectorAll("#stopList .stop-list-item")]
    .map(row => ({
      name: row.querySelector(".stop-list-name")?.firstChild?.textContent.trim(),
      destination: row.querySelector(".stop-list-direction-caption")?.textContent.trim() || "",
      arrow: row.querySelector(".stop-direction-arrow")?.textContent.trim() || "",
      arrowLabel: row.querySelector(".stop-direction-arrow")?.getAttribute("aria-label") || "",
      right: row.getBoundingClientRect().right,
      rowWidth: row.getBoundingClientRect().width,
      captionRight: row.querySelector(".stop-list-direction-caption")?.getBoundingClientRect().right || 0
    })));
}

for (const [width, height] of [[390, 844], [1366, 900]]) {
  test(`BRT one-way stop list uses current destination without layout overflow at ${width}x${height}`, async t => {
    const { page, context, errors } = await openLayout(browser, width, height);
    t.after(() => context.close());
    await chooseRoute(page, "BRT_02");
    const rows = await getRows(page);
    const find = name => rows.find(row => row.name === name);
    assert.equal(find("Senen Raya")?.destination, "Arah Monas", "CURRENT K2 diversion must not say Harmoni");
    assert.equal(find("Senen Raya")?.arrowLabel, "Arah Monas");
    assert.equal(find("Balai Kota")?.destination, "Arah Pulo Gadung");
    assert.equal(find("Balai Kota")?.arrowLabel, "Arah Pulo Gadung");
    assert.equal(find("Monumen Nasional")?.destination, "", "terminus stays free of redundant one-way caption");
    for (const row of rows.filter(row => row.destination)) {
      assert.ok(row.arrow, `${row.name} retains its direction arrow`);
      assert.ok(row.captionRight <= row.right + 1, `${row.name} direction fits within row`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
  });
}

test("direction labels follow REGULAR route endpoints and another BRT corridor", async t => {
  const { page, context, errors } = await openLayout(browser, 1366, 900);
  t.after(() => context.close());
  await chooseRoute(page, "BRT_02");
  await page.evaluate(() => {
    setRouteConditionMode("BRT_02", "REGULAR");
    renderStopList("BRT_02");
  });
  const regular = await getRows(page);
  assert.equal(regular.find(row => row.name === "Senen Raya")?.destination, "Arah Harmoni");
  assert.equal(regular.find(row => row.name === "Balai Kota")?.destination, "Arah Pulo Gadung");
  await chooseRoute(page, "BRT_14");
  const other = await getRows(page);
  assert.equal(other.find(row => row.name === "Senen Raya")?.destination, "Arah JIS");
  assert.deepEqual(errors, []);
});
