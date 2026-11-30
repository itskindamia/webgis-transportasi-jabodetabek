import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, selectRoute } from "./layout-browser.mjs";
import { acceptWelcome, fixtures, stationUrl, waitForStation } from "./d5-browser.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => { await browser?.close(); });

const desktopSizes = [[1536, 900], [1440, 900], [1280, 720], [1100, 800]];

for (const [width, height] of desktopSizes) {
  test(`D5.4.1: compact filters, badge digits and Info icon at ${width}×${height}`, async t => {
    const { page, context, errors } = await openLayout(browser, width, height);
    t.after(() => context.close());
    await page.evaluate(() => document.fonts.ready);
    const status = await page.locator("#statusSelect").evaluate(select => {
      const css = getComputedStyle(select);
      const canvas = document.createElement("canvas").getContext("2d");
      canvas.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const labels = [...select.options].filter(option => !option.hidden).map(option => option.text);
      const contentWidth = select.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      return {
        labels, textFits: labels.every(label => canvas.measureText(label).width <= contentWidth),
        height: select.getBoundingClientRect().height, lineHeight: parseFloat(css.lineHeight),
        paddingTop: css.paddingTop, paddingBottom: css.paddingBottom, boxSizing: css.boxSizing
      };
    });
    assert.deepEqual(status.labels, ["Semua Status", "Eksisting", "Dalam Pembangunan", "Rencana", "Usulan", "Skenario", "Nonaktif"]);
    assert.ok(status.textFits, "even the longest native status label fits with room for the chevron");
    assert.equal(status.height, 32);
    assert.equal(status.lineHeight, 30);
    assert.equal(status.paddingTop, status.paddingBottom);
    assert.equal(status.boxSizing, "border-box");

    await page.locator('[data-mode="BRT"]').click();
    const dockInfo = page.locator("#tlDockAbout");
    await dockInfo.hover();
    const layout = await page.evaluate(() => {
      const row = document.querySelector(".tl-route-choice-all");
      const label = row.querySelector("strong");
      const text = document.createRange();
      text.selectNodeContents(label);
      const rowBox = row.getBoundingClientRect();
      const textBox = text.getBoundingClientRect();
      const digits = ["BRT_01", "BRT_12"].map(id => {
        const digit = document.querySelector(`.tl-route-choice[data-route-id="${id}"] .tj-route-code`);
        const { color, fontSize, textShadow, position, top } = getComputedStyle(digit);
        const badge = digit.parentElement.getBoundingClientRect();
        return { color, fontSize: parseFloat(fontSize), textShadow, position, top, width: badge.width, height: badge.height };
      });
      const button = document.querySelector("#tlDockAbout").getBoundingClientRect();
      const icon = document.querySelector("#tlDockAbout svg");
      const glyph = icon.getBBox();
      const center = new DOMPoint(glyph.x + glyph.width / 2, glyph.y + glyph.height / 2)
        .matrixTransform(icon.getScreenCTM());
      const mapStyle = getComputedStyle(document.getElementById("map"));
      return {
        label: label.textContent, lineCount: text.getClientRects().length,
        labelFits: rowBox.right - textBox.right >= 18, active: row.getAttribute("aria-current"),
        checkAlign: getComputedStyle(row, "::after").justifySelf, digits,
        centerOffset: [center.x - button.left - button.width / 2, center.y - button.top - button.height / 2],
        sidebar: document.getElementById("filterPanel").getBoundingClientRect().width,
        header: document.querySelector(".tl-header").getBoundingClientRect().height,
        mapTransform: mapStyle.transform, mapZoom: mapStyle.zoom, scrollWidth: document.documentElement.scrollWidth
      };
    });
    assert.equal(layout.label, "Semua Koridor");
    assert.equal(layout.lineCount, 1);
    assert.ok(layout.labelFits, "full label and its check fit in the row");
    assert.equal(layout.active, "true");
    assert.equal(layout.checkAlign, "end");
    assert.ok(layout.digits.every(x => x.color === "rgb(255, 255, 255)" && x.textShadow !== "none"));
    assert.ok(layout.digits.every(x => x.width === 21 && x.height === 21));
    assert.ok(layout.digits[0].fontSize >= 11 && layout.digits[1].fontSize >= 10);
    assert.ok(layout.digits.every(x => x.position === "relative" && x.top === "0.5px"),
      "UI-10: compact sidebar numerals use a half-pixel correction");
    assert.ok(layout.centerOffset.every(offset => Math.abs(offset) <= 0.5), `visible info glyph centers at ${layout.centerOffset}`);
    assert.equal(layout.sidebar, width >= 1200 ? 250 : 224);
    assert.equal(layout.header, 46);
    assert.equal(layout.mapTransform, "none");
    assert.equal(Number(layout.mapZoom), 1);
    assert.equal(layout.scrollWidth, width);
    await dockInfo.click();
    assert.equal(await page.locator("#infoModal").isVisible(), true);
    assert.deepEqual(errors, []);
  });
}

test("D5.4.1: compact Detail actions, opacity endpoints, legend and zoom", async t => {
  const { page, context, errors } = await openLayout(browser, 1100, 800);
  t.after(() => context.close());
  await page.locator("#basemapButton").click();
  await page.locator("#tlStopInfoMode").selectOption("panel");
  const slider = page.getByRole("slider", { name: "Kejelasan peta", exact: true });
  const opacity = await slider.evaluate(input => {
    const track = input.getBoundingClientRect();
    const label = input.labels[0].getBoundingClientRect();
    const value = document.getElementById("basemapOpacityValue").getBoundingClientRect();
    const [start, end] = [...document.querySelectorAll(".basemap-opacity-limits span")].map(el => el.getBoundingClientRect());
    return {
      left: Math.abs(track.left - start.left), right: Math.abs(track.right - end.right),
      labelAbove: label.bottom <= track.top && value.bottom <= track.top,
      labelsBelow: start.top >= track.bottom && end.top >= track.bottom,
      textAligns: Math.abs(label.left - track.left) <= 1 && Math.abs(value.right - track.right) <= 1
    };
  });
  assert.ok(opacity.left <= 1 && opacity.right <= 1, "opacity limits align to both track ends");
  assert.ok(opacity.labelAbove && opacity.labelsBelow && opacity.textAligns);
  await slider.press("Home");
  await slider.press("ArrowRight");
  assert.equal(await slider.getAttribute("aria-valuetext"), "1%");
  assert.equal(await page.evaluate(() => currentBasemap.options.opacity), 0.01);
  assert.equal(new URL(page.url()).searchParams.get("opacity"), "1");
  await page.locator("#basemapClose").click();

  await page.locator('[data-mode="BRT"]').click();
  await selectRoute(page, "BRT_07");
  await page.locator("#tlTabStops").click();
  await page.locator('#stopList [data-stop-key="BRT099_REG"]').click();
  await page.locator("#tlTabSelected").click();
  const panel = page.locator("#tlDetailPanel");
  const actions = panel.locator("#selectedStopInfo .stop-popup-action-row");
  const maps = actions.locator(".stop-popup-maps-link");
  const source = actions.locator(".stop-source-summary");
  await source.waitFor();
  assert.equal((await panel.boundingBox()).width, 256);
  assert.match(await panel.locator("#selectedStopInfo").innerText(), /Kampung Melayu/);
  const [mapsBox, sourceBox] = await Promise.all([maps.boundingBox(), source.boundingBox()]);
  assert.ok([mapsBox.height, sourceBox.height].every(h => h >= 32 && h <= 34));
  assert.equal(mapsBox.y, sourceBox.y, "actions occupy a single row");
  assert.ok(sourceBox.x - mapsBox.x - mapsBox.width >= 6, "actions keep a gap");
  for (const action of [maps, source]) {
    assert.ok(await action.evaluate(el => el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === "nowrap"));
    await action.click({ trial: true });
  }
  const sourceText = source.locator(".stop-source-type");
  assert.equal(await sourceText.innerText(), "Sumber Data");
  assert.ok(await sourceText.evaluate(el => {
    const label = document.createRange();
    label.selectNodeContents(el);
    return new Set([...label.getClientRects()].map(rect => rect.top)).size === 1 && el.scrollWidth <= el.clientWidth;
  }), "the visible source text fits on one line");
  assert.match(await maps.getAttribute("href"), /^https:\/\/(www\.)?google\.com\/maps/);
  await source.press("Enter");
  await panel.locator(".stop-source-body").waitFor();
  await page.waitForFunction(() => document.querySelector("#selectedStopInfo .stop-source-summary").getAttribute("aria-expanded") === "true");
  assert.equal((await source.boundingBox()).y, (await maps.boundingBox()).y, "opening the disclosure keeps both actions on one row");
  await source.press("Enter");
  const digits = await panel.locator("#selectedStopInfo .tj-route-code").evaluateAll(nodes => nodes.map(node => ({
    code: node.textContent.trim(),
    color: getComputedStyle(node).color,
    size: parseFloat(getComputedStyle(node).fontSize),
    position: getComputedStyle(node).position,
    top: getComputedStyle(node).top,
    parentHeight: node.parentElement.getBoundingClientRect().height
  })));
  assert.ok(digits.length && digits.every(digit => digit.color === "rgb(255, 255, 255)" && digit.size >= 10));
  assert.ok(digits.every(digit => digit.position === "relative" && digit.top === "1px"),
    "UI-10: panel service badges shift numeral ink, not the circular container");
  assert.ok(digits.every(digit => digit.parentHeight > 0),
    "UI-10: circle dimensions remain intact for button and click target");

  await page.locator("#tlLegendToggle").click();
  const chrome = await page.evaluate(() => {
    const legend = document.getElementById("rightInfoPanel");
    const body = legend.querySelector(".right-info-body");
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const box = legend.getBoundingClientRect();
    body.scrollTop = 20;
    return {
      legendTop: box.top - rect("#map").top, zoomBottom: rect("#map").bottom - rect("#lowerRightNavStack").bottom,
      railGap: rect(".tl-map-actions").left - box.right,
      captionClear: rect(".tl-map-caption").bottom <= box.top,
      scrolled: body.scrollHeight <= body.clientHeight || body.scrollTop > 0
    };
  });
  assert.equal(chrome.legendTop, 38, "desktop legend is 16px above the compact baseline");
  assert.equal(chrome.zoomBottom, 11, "desktop zoom is 14px below the compact baseline");
  assert.ok(chrome.railGap >= 8 && chrome.captionClear && chrome.scrolled, "legend clears map controls and scrolls when needed");
  await page.locator("#mobileInfoClose").click();
  await page.locator("#zoomInButton").click({ trial: true });
  assert.deepEqual(errors, []);
});

test("D5.4.1: mobile dock, zoom and Detail sheet avoid overlap", async t => {
  const { page, context, errors } = await openLayout(browser, 390, 844);
  t.after(() => context.close());
  const zoom = page.locator("#lowerRightNavStack");
  assert.equal((await page.locator("#map").boundingBox()).width, 390);
  assert.equal(await zoom.evaluate(el => getComputedStyle(el).bottom), "14px");
  await page.locator("#zoomInButton").click({ trial: true });
  const dock = await page.locator("#bottomToolbar").boundingBox();
  const nav = await zoom.boundingBox();
  assert.ok(nav.y + nav.height <= dock.y - 12);

  await page.locator("#mobileBottomRouteButton").click();
  assert.equal((await page.locator("#statusSelect").boundingBox()).height, 40);
  await page.locator('[data-mode="BRT"]').click();
  await selectRoute(page, "BRT_07");
  await page.locator("#tlTabStops").click();
  const stop = page.locator('#stopList [data-stop-key="BRT099_REG"]');
  await stop.waitFor();
  const sheet = await page.locator("#tlDetailPanel").boundingBox();
  const aboveSheet = await zoom.boundingBox();
  assert.ok(aboveSheet.y + aboveSheet.height < sheet.y, "zoom retains the offset above mobile Detail");
  await stop.click();
  await page.locator(".leaflet-popup .stop-popup-ui").waitFor();
  assert.equal(await zoom.evaluate(el => getComputedStyle(el).bottom), "82px");
  await page.locator("#zoomInButton").click({ trial: true });
  assert.deepEqual(errors, []);
});


async function assertNumeralOffset(labels, expected) {
  await labels.first().waitFor();
  const badges = await labels.evaluateAll(nodes => nodes.map(node => {
    const circle = node.parentElement;
    const target = node.closest('button,[role="button"]');
    const measure = () => ({
      glyph: node.getBoundingClientRect().toJSON(),
      circle: circle.getBoundingClientRect().toJSON(),
      target: target.getBoundingClientRect().toJSON()
    });
    const { position, top } = getComputedStyle(node);
    const aligned = measure();
    // Compare against the same DOM with its optical offset removed.
    node.style.top = "0px";
    const zeroOffset = measure();
    node.style.removeProperty("top");
    return { number: node.textContent.trim(), position, top: parseFloat(top), aligned, zeroOffset };
  }));
  for (const { number, position, top, aligned, zeroOffset } of badges) {
    assert.equal(position, "relative");
    assert.equal(top, expected);
    assert.equal(aligned.glyph.x, zeroOffset.glyph.x, `numeral ${number} preserves its horizontal position`);
    assert.equal(aligned.glyph.y - zeroOffset.glyph.y, expected);
    assert.deepEqual(aligned.circle, zeroOffset.circle, `numeral ${number} preserves the circle`);
    assert.deepEqual(aligned.target, zeroOffset.target, `numeral ${number} preserves the click target`);
  }
  return badges.map(badge => badge.number);
}

async function assertCorridorIcons(icons, expectedNumbers, { outlined = false } = {}) {
  const layers = await icons.evaluateAll(elements => Promise.all(elements.map(async element => {
    const number = element.parentElement.querySelector(".tj-route-code").textContent.trim();
    const { backgroundImage, pointerEvents, clipPath } = getComputedStyle(element);
    const source = backgroundImage.match(/^url\("(.*)"\)$/)?.[1];
    const image = new Image();
    image.src = source;
    await image.decode();
    return {
      number, source, pointerEvents, clipPath,
      width: image.naturalWidth, height: image.naturalHeight,
      hidden: element.getAttribute("aria-hidden")
    };
  })));
  assert.deepEqual(layers.map(layer => layer.number).sort(), [...expectedNumbers].sort());
  for (const layer of layers) {
    assert.ok(layer.source.endsWith(`/assets/lines/transjakarta-${layer.number}.png`));
    assert.ok(layer.width >= 256 && layer.height >= 256, `high-resolution icon ${layer.number}`);
    assert.ok(Math.abs(layer.width - layer.height) <= 2, `near-square icon ${layer.number}`);
    assert.equal(layer.pointerEvents, "none");
    assert.equal(layer.hidden, "true");
    if (outlined) assert.notEqual(layer.clipPath, "none", "leave the inset badge outline visible");
  }
}

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`D5.4.1 UI-10: Kampung Melayu and ASEAN badge alignment at ${width}×${height}`, async t => {
    const { page, context, errors } = await openLayout(browser, width, height);
    t.after(() => context.close());
    const mobile = width < 768;
    if (mobile) await page.locator("#mobileBottomRouteButton").click();
    await page.locator('[data-mode="BRT"]').click();
    await selectRoute(page, "BRT_07");
    await page.locator("#tlTabStops").click();
    const stop = page.locator('#stopList [data-stop-key="BRT099_REG"]');
    await stop.scrollIntoViewIfNeeded();
    assert.deepEqual((await assertNumeralOffset(stop.locator(".tj-route-code"), 0.5)).sort(), ["11", "5", "7"]);
    await assertCorridorIcons(stop.locator(".tj-route-icon"), ["5", "7", "11"]);
    await stop.click();

    const popup = page.locator(".leaflet-popup .stop-popup-ui");
    const digits = popup.locator(".stop-popup-direct-routes .tj-route-code");
    assert.deepEqual((await assertNumeralOffset(digits, mobile ? 1 : 0.5)).sort(), ["11", "5", "7"]);
    await assertCorridorIcons(popup.locator(".stop-popup-direct-routes .tj-route-icon"), ["5", "7", "11"], { outlined: true });
    const current = popup.locator('[data-route-switch="BRT_07"]');
    const next = popup.locator('[data-route-switch="BRT_05"]');
    assert.ok(await current.isDisabled());
    assert.ok(await next.isEnabled());
    if (!mobile) {
      await next.hover();
      await assertNumeralOffset(digits, 0.5);
    }
    await next.click();
    await page.waitForFunction(() => currentSelectedRouteId === "BRT_05" && currentSelectedStopKey === "BRT099_REG");

    const asean = fixtures.find(fixture => fixture.key === "MRT007_01");
    assert.ok((await page.goto(stationUrl(page.url(), asean)))?.ok());
    await acceptWelcome(page);
    await waitForStation(page, asean);
    const integration = popup.locator(".integration-place-row-button").filter({ has: page.locator(".tj-route-code") }).first();
    await assertNumeralOffset(integration.locator(".tj-route-code"), 0.5);
    const integrationCode = (await integration.locator(".tj-route-code").textContent()).trim();
    if (/^(?:[1-9]|1[0-4])$/.test(integrationCode)) {
      await assertCorridorIcons(integration.locator(".tj-route-icon"), [integrationCode]);
    } else {
      assert.equal(await integration.locator(".tj-route-icon").count(), 0);
    }
    await integration.click();
    await page.waitForFunction(() => currentSelectedRouteId?.startsWith("BRT_") && currentSelectedStopKey);

    const baliMester = { mode: "BRT", route: "BRT_05", stop: "BRT097", key: "BRT097_REG" };
    assert.ok((await page.goto(stationUrl(page.url(), baliMester)))?.ok());
    await acceptWelcome(page);
    await waitForStation(page, baliMester);
    const line11 = popup.locator(".integration-place-row-button").filter({
      has: page.locator(".tj-route-code", { hasText: /^11$/ })
    });
    await assertCorridorIcons(line11.locator(".tj-route-icon"), ["11"]);
    await line11.click();
    await page.waitForFunction(() => currentSelectedRouteId === "BRT_11" && currentSelectedStopKey);
    assert.deepEqual(errors, []);
  });
}


const mainCorridors = Array.from({ length: 14 }, (_, i) => String(i + 1));

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`Transjakarta BRT 1–14 icon coverage, numeric fallback and shared placements at ${width}×${height}`, async t => {
    const { page, context, errors } = await openLayout(browser, width, height);
    t.after(() => context.close());
    if (width < 768) await page.locator("#mobileBottomRouteButton").click();
    await page.locator('[data-mode="BRT"]').click();
    // Desktop exposes the full route list; mobile has a conditional route sheet.
    // Verify direct renderer output in both viewports instead of requiring hidden
    // or status-filtered routes to exist in the sidebar.
    if (width >= 1024) {
      await assertCorridorIcons(
        page.locator('.tl-route-choice[data-route-id^="BRT_"] .tj-route-icon'),
        mainCorridors
      );
    }
    const fallback = await page.evaluate(() => Array.from({ length: 5 }, (_, i) => {
      const code = String(i + 15);
      const node = document.createElement("div");
      node.innerHTML = buildBrtBadge(`BRT_${code}`);
      return {
        code,
        iconCount: node.querySelectorAll(".tj-route-icon").length,
        label: node.querySelector(".tj-route-code")?.textContent.trim()
      };
    }));
    for (const item of fallback) {
      assert.equal(item.iconCount, 0, `no unverified image for BRT ${item.code}`);
      assert.equal(item.label, item.code);
    }

    const rendered = await page.evaluate(async () => {
      const root = document.createElement("div");
      root.style.cssText = "position:fixed;left:-3000px;top:0;pointer-events:none";
      root.innerHTML = Array.from({ length: 14 }, (_, i) => {
        const id = `BRT_${String(i + 1).padStart(2, "0")}`;
        return `<div class="probe-route">${buildBrtBadge(id)}${buildSmallRouteBadge(id)}</div>`;
      }).join("");
      document.body.append(root);
      try {
        return await Promise.all([...root.querySelectorAll(".probe-route")].map(async (row, i) => ({
          code: String(i + 1),
          labels: [...row.querySelectorAll(".tj-route-code")].map(el => el.textContent.trim()),
          icons: await Promise.all([...row.querySelectorAll(".tj-route-icon")].map(async icon => {
            const css = getComputedStyle(icon);
            const source = css.backgroundImage.match(/^url\("(.*)"\)$/)?.[1] || "";
            const image = new Image(); image.src = source; await image.decode();
            return { source, w: image.naturalWidth, h: image.naturalHeight,
              hidden: icon.getAttribute("aria-hidden"), pointer: css.pointerEvents, fit: css.backgroundSize };
          }))
        })));
      } finally { root.remove(); }
    });
    assert.equal(rendered.length, 14);
    for (const row of rendered) {
      assert.deepEqual(row.labels, [row.code, row.code]);
      assert.equal(row.icons.length, 2);
      for (const icon of row.icons) {
        assert.ok(icon.source.endsWith(`/assets/lines/transjakarta-${row.code}.png`));
        assert.ok(icon.w >= 256 && icon.h >= 256);
        assert.equal(icon.hidden, "true");
        assert.equal(icon.pointer, "none");
        assert.equal(icon.fit, "contain");
      }
    }
    assert.deepEqual(errors, []);
  });
}
