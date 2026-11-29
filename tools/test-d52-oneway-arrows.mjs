import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { openLayout, selectRoute } from "./layout-browser.mjs";
import { assertSelectionUnchanged, panelSelector, popupSelector, switchPresentation, waitForCamera,
  waitForStation } from "./d5-browser.mjs";

const penjaringan = { route: "BRT_12", stop: "BRT176", key: "BRT176_REG" };
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
  });
});
after(async () => browser?.close());

async function openBrt12(t, width = 1440, height = 900) {
  const view = await openLayout(browser, width, height);
  t.after(() => view.context.close());
  if (width < 760) await view.page.locator("#tlNetworkToggle").click();
  await view.page.locator('[data-mode="BRT"]').click();
  await selectRoute(view.page, "BRT_12");
  await view.page.waitForFunction(() => stopMarkerByKey.has("BRT176_REG") &&
    stopOneWayArrowMarkers.length > 0);
  return view;
}

test("D5.2: Penjaringan arrow follows the local route bearing to Pluit, not a fixed right arrow", async t => {
  const { page, errors } = await openBrt12(t);
  const state = await page.evaluate(() => {
    const feature = stopData.features.find(f => getStopKey(f) === "BRT176_REG");
    const arrow = getBrtOneWayStopArrowInfo("BRT_12", getMapOperationalStopsForRoute("BRT_12"))
      .get("BRT176_REG");
    const marker = stopMarkerByKey.get("BRT176_REG");
    const rendered = stopOneWayArrowMarkers.find(m =>
      m.getLatLng().distanceTo(marker.getLatLng()) < 0.5);
    return {
      rawDirection: getRawStopDirectionForRoute(feature, "BRT_12"),
      bearing: arrow?.bearing,
      distance: arrow?.distanceMetres,
      rendered: Boolean(rendered),
      pane: rendered?.options.pane,
      interactive: rendered?.options.interactive,
      positionDifference: rendered?.getLatLng().distanceTo(marker.getLatLng()),
      icon: rendered?.getElement()?.querySelector(".stop-oneway-indicator-inner")?.dataset.onewayBearing
    };
  });
  assert.equal(state.rawDirection, "Pluit");
  assert.ok(state.bearing >= 325 || state.bearing <= 35,
    "Penjaringan flow is nearly north, not screen-right: " + state.bearing);
  assert.ok(state.distance < 85, "route is geographically close to the stop");
  assert.equal(state.rendered, true);
  assert.equal(state.pane, "stopHitPane");
  assert.equal(state.interactive, false);
  assert.ok(state.positionDifference < 0.5, "geographic coordinate unchanged");
  assert.equal(Number(state.icon), state.bearing);
  assert.deepEqual(errors, []);
});

test("D5.2: existing two-way/unknown stops are unchanged and KRL shows no BRT arrows", async t => {
  const { page, errors } = await openBrt12(t);
  const before = await page.evaluate(() => {
    const known = stopData.features.find(f => f.properties.STOP_NAME === "Danau Sunter"
      && stopServesRoute(f, "BRT_12"));
    const arrows = getBrtOneWayStopArrowInfo("BRT_12", getMapOperationalStopsForRoute("BRT_12"));
    return {
      unknownOneWayArrow: arrows.has(getStopKey(known)),
      count: stopOneWayArrowMarkers.length,
      hitTargets: stopHitLayer.getLayers().filter(l => l.options?.pane === "stopClickPane").length
    };
  });
  assert.equal(before.unknownOneWayArrow, false);
  assert.ok(before.count > 0);
  assert.ok(before.hitTargets > 0);
  await page.evaluate(() => {
    window.d52PreviousIcons = stopOneWayArrowMarkers.map(marker => marker.getElement());
  });
  await selectRoute(page, "BRT_09");
  const twoWay = await page.evaluate(key => {
    const route = currentSelectedRouteId;
    const feature = getStopByKey(key);
    const marker = stopMarkerByKey.get(key);
    const arrows = getBrtOneWayStopArrowInfo(route, getMapOperationalStopsForRoute(route));
    return {
      route,
      directions: ["A", "B"].map(side => getContextDirectionalSequenceRaw(feature, route, side)),
      hasPlainMarker: marker instanceof L.CircleMarker,
      oneWay: getStopDirectionInfo(feature, route).isOneWay,
      arrow: arrows.has(key),
      previousIconsRemoved: d52PreviousIcons.every(icon => !icon.isConnected)
    };
  }, penjaringan.key);
  assert.equal(twoWay.route, "BRT_09");
  assert.ok(twoWay.directions.every(Boolean), "Penjaringan serves both directions on Koridor 9");
  assert.ok(twoWay.hasPlainMarker && !twoWay.oneWay && !twoWay.arrow);
  assert.ok(twoWay.previousIconsRemoved, "Koridor 12 overlays are detached on route change");
  await page.locator('[data-mode="KRL"]').click();
  await selectRoute(page, "KRL_CK");
  await page.waitForFunction(() => currentSelectedRouteId === "KRL_CK");
  const after = await page.evaluate(() => ({
    count: stopOneWayArrowMarkers.length,
    elements: document.querySelectorAll("#map .stop-oneway-indicator").length
  }));
  assert.equal(after.count, 0);
  assert.equal(after.elements, 0);
  assert.deepEqual(errors, []);
});

test("D5.2: arrow visibility follows zoom while original stop selection still works", async t => {
  const { page, errors } = await openBrt12(t, 1280, 720);
  const state = await page.evaluate(async () => {
    const target = stopMarkerByKey.get("BRT176_REG");
    const arrow = stopOneWayArrowMarkers.find(m =>
      m.getLatLng().distanceTo(target.getLatLng()) < .5);
    map.setZoom(14, { animate: false });
    await new Promise(resolve => requestAnimationFrame(resolve));
    const hidden = arrow.options.opacity === 0;
    map.setZoom(15, { animate: false });
    const visibleAtThreshold = arrow.options.opacity === 1;
    map.setZoom(16, { animate: false });
    await new Promise(resolve => requestAnimationFrame(resolve));
    return {
      hidden,
      visibleAtThreshold,
      visible: arrow.options.opacity === 1,
      arrowPointerEvents: getComputedStyle(arrow.getElement()).pointerEvents
    };
  });
  assert.deepEqual(state, { hidden: true, visibleAtThreshold: true, visible: true, arrowPointerEvents: "none" });
  await page.locator("#tlTabStops").click();
  await page.locator('#stopList [data-stop-key="BRT176_REG"]').click();
  await page.waitForFunction(() => currentSelectedStopKey === "BRT176_REG");
  assert.ok(page.url().includes("stop="));
  assert.deepEqual(errors, []);
});

test("D5.2.1 the joined tip and circle share corridor color, anchor and local bearing", async t => {
  const { page, errors } = await openBrt12(t);
  await waitForCamera(page);
  const fixtures = [
    [penjaringan.key, 353.5],
    ["STOP_BRT138", 88.9],  // Pluit Selatan
    ["STOP_BRT139", 165.6], // Pakin, where the service turns southeast
    ["STOP_BRT141", 264.2]  // Bandengan, westbound
  ];
  const state = await page.evaluate(fixtures => {
    const region = map.getContainer().getBoundingClientRect();
    const hex = getRouteColor("BRT_12").slice(1);
    const color = `rgb(${hex.match(/../g).map(channel => parseInt(channel, 16)).join(", ")})`;
    const samples = fixtures.map(([key]) => {
      const position = stopMarkerByKey.get(key).getLatLng();
      const overlay = stopOneWayArrowMarkers.find(marker => marker.getLatLng().equals(position));
      const svg = overlay.getElement().querySelector("svg.stop-oneway-indicator-inner");
      const path = svg.querySelector("path");
      const { width, height } = svg.viewBox.baseVal;
      const center = new DOMPoint(width / 2, height / 2);
      const box = path.getBBox();
      const matrix = svg.getScreenCTM();
      const screenCenter = center.matrixTransform(matrix);
      const screenTip = new DOMPoint(center.x, box.y).matrixTransform(matrix);
      const screenStop = map.latLngToContainerPoint(position);
      const tipExtension = center.y - box.width / 2 - box.y;
      const afterTip = box.y + 1;
      const joined = Array.from({ length: Math.floor(center.y - afterTip) + 1 }, (_, row) =>
        path.isPointInFill(new DOMPoint(center.x, afterTip + row))).every(Boolean);
      return {
        bearing: (Math.atan2(screenTip.x - screenCenter.x, screenCenter.y - screenTip.y) * 180 / Math.PI + 360) % 360,
        reportedBearing: Number(svg.dataset.onewayBearing),
        anchorError: Math.hypot(screenCenter.x - region.left - screenStop.x, screenCenter.y - region.top - screenStop.y),
        tipExtension,
        radius: box.width / 2,
        joined,
        onePath: svg.children.length === 1,
        fill: getComputedStyle(path).fill,
        stroke: getComputedStyle(path).stroke,
        tipPointer: getComputedStyle(path).pointerEvents,
        markerPaneZ: Number(getComputedStyle(overlay.getPane()).zIndex)
      };
    });
    return { samples, color, labelAndIntegrationZ: ["tooltipPane", "tlIntegrationTargetPane"].map(
      name => Number(getComputedStyle(map.getPane(name)).zIndex)) };
  }, fixtures);
  for (const [index, sample] of state.samples.entries()) {
    const [key, bearing] = fixtures[index];
    assert.equal(sample.reportedBearing, bearing, `${key} preserves the D5.2 bearing`);
    assert.ok(Math.abs(sample.bearing - bearing) < 0.1, `${key} rotates the SVG tip to the computed bearing`);
    assert.ok(sample.anchorError <= 1, `${key} centers the circle on the unchanged geographic coordinate`);
    assert.ok(sample.onePath && sample.joined, "the tip and body form one continuous outline");
    assert.ok(sample.tipExtension >= 3 && sample.tipExtension < sample.radius, "the circle dominates the tip");
    assert.equal(sample.fill, state.color);
    assert.equal(sample.stroke, "rgb(255, 255, 255)");
    assert.equal(sample.tipPointer, "none");
    assert.ok(state.labelAndIntegrationZ.every(z => z > sample.markerPaneZ), "labels and integration markers paint above it");
  }
  assert.deepEqual(errors, []);
});

for (const [width, height] of [[1280, 720], [1440, 900], [390, 844]]) {
  test(`D5.2 the actual Penjaringan hit target keeps Popup, Detail and permalink at ${width}px`, async t => {
    const { page, errors } = await openBrt12(t, width, height);
    await waitForCamera(page);
    await page.locator("#tlDetailClose:visible").click();
    await waitForCamera(page);
    await page.evaluate(key => map.setView(stopMarkerByKey.get(key).getLatLng(), 17, { animate: false }), penjaringan.key);
    const hit = await page.waitForFunction(key => {
      const position = stopMarkerByKey.get(key).getLatLng();
      return stopHitLayer.getLayers().find(layer => layer.options.pane === "stopClickPane" &&
        layer.getLatLng().equals(position))?.getElement();
    }, penjaringan.key);
    assert.deepEqual(await hit.evaluate(element => [element.clientWidth, element.clientHeight]), [36, 36]);
    await hit.asElement().click();
    await hit.dispose();
    await waitForStation(page, penjaringan);
    const address = new URL(page.url());
    assert.equal(address.searchParams.get("route"), penjaringan.route);
    assert.equal(address.searchParams.get("stop"), penjaringan.stop);
    assert.match(await page.locator(`${popupSelector} .stop-popup-title`).innerText(), /Penjaringan/);

    if (width >= 1024) {
      const before = await switchPresentation(page, `${popupSelector} .tl-show-stop-in-panel`);
      await page.locator(`${panelSelector}[data-stop-key="${penjaringan.key}"]`).waitFor();
      await waitForCamera(page);
      await assertSelectionUnchanged(page, before);
      const restore = await switchPresentation(page, "#tlReturnToPopup");
      await waitForStation(page, penjaringan);
      await assertSelectionUnchanged(page, restore);
    } else {
      await page.locator("#tlMobileDetails").click();
      await page.locator("#tlTabSelected").click();
      assert.match(await page.locator("#selectedStopInfo .selected-stop-title").innerText(), /Penjaringan/);
      await page.locator("#tlDetailClose").click();
      await page.locator(popupSelector).waitFor();
    }
    assert.equal(page.url(), address.href);
    assert.deepEqual(errors, []);
  });
}

test("D5.2: synthetic bend rotates according to nearest local route segment", async t => {
  const { page, errors } = await openBrt12(t);
  const angles = await page.evaluate(() => {
    const coords = [[106.8, -6.1], [106.8, -6.09], [106.82, -6.09]];
    const records = [
      { id: "a", destination: "foo", sequence: "1", lat: -6.1, lng: 106.8 },
      { id: "b", destination: "foo", sequence: "2", lat: -6.09, lng: 106.81 },
      { id: "c", destination: "foo", sequence: "3", lat: -6.09, lng: 106.82 }
    ];
    const arrows = webgisOneWayStopArrows.calculate(records,
      [{ geometry: { type: "LineString", coordinates: coords } }]);
    return {
      east: arrows.get("b")?.bearing,
      west: webgisOneWayStopArrows.calculate(
        records.map(r => ({ ...r, sequence: String(4 - Number(r.sequence)) })),
        [{ geometry: { type: "LineString", coordinates: coords } }]
      ).get("b")?.bearing
    };
  });
  assert.ok(Math.abs(angles.east - 90) < 5, "at bend arrow follows eastbound segment");
  assert.ok(Math.abs(angles.west - 270) < 5, "reverse stop order reverses arrow");
  assert.deepEqual(errors, []);
});


for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`D5.2.3 the larger joined triangle fits its icon at any bearing at ${width}px`, async t => {
    const { page, errors } = await openBrt12(t, width, height);
    await waitForCamera(page);
    const result = await page.evaluate(key => {
      const coordinate = stopMarkerByKey.get(key).getLatLng();
      const marker = stopOneWayArrowMarkers.find(item => item.getLatLng().equals(coordinate));
      const icon = marker.getElement();
      const svg = icon.querySelector(".stop-oneway-indicator-inner");
      const path = svg.querySelector("path");
      const [leftX, leftY, tipX, tipY, rightX, rightY] = path.getAttribute("d").match(/[\d.]+/g).map(Number);
      const box = path.getBBox();
      const radius = box.width / 2;
      const { width, height } = svg.viewBox.baseVal;
      const center = new DOMPoint(width / 2, height / 2);
      const stroke = getComputedStyle(path);
      const strokeWidth = parseFloat(stroke.strokeWidth);
      const circleOffset = Math.hypot(box.x + radius - center.x, box.y + box.height - radius - center.y);
      const distance = (x, y) => Math.hypot(x - center.x, y - center.y);
      // Line segments and the circle arc fit inside this radius, including the round stroke.
      const paintedRadius = Math.max(radius + circleOffset, distance(tipX, tipY),
        distance(leftX, leftY), distance(rightX, rightY)) + strokeWidth / 2;
      const viewPadding = Math.min(width, height) / 2 - paintedRadius;
      const rect = icon.getBoundingClientRect();
      const angle = svg.style.getPropertyValue("--stop-oneway-angle");
      const tip = new DOMPoint(tipX, tipY);
      const renderedPadding = Math.min(...[0, 45, 90, 135, 180, 225, 270, 315].map(bearing => {
        svg.style.setProperty("--stop-oneway-angle", `${bearing}deg`);
        const { x, y } = tip.matrixTransform(svg.getScreenCTM());
        return Math.min(x - rect.left, rect.right - x, y - rect.top, rect.bottom - y) - strokeWidth / 2;
      }));
      svg.style.setProperty("--stop-oneway-angle", angle);
      const clickTarget = stopHitLayer.getLayers().find(item =>
        item.options.pane === "stopClickPane" && item.getLatLng().equals(coordinate));
      return {
        baseWidth: rightX - leftX,
        tipHeight: leftY - tipY,
        tipExtension: center.y - radius - box.y,
        circleDiameter: box.width,
        circleOffset,
        strokeWidth,
        roundStroke: stroke.strokeLinejoin === "round",
        viewPadding,
        renderedPadding,
        svgBox: [width, height],
        markerSize: marker.options.icon.options.iconSize,
        markerAnchor: marker.options.icon.options.iconAnchor,
        clickSize: clickTarget.options.icon.options.iconSize,
        bearing: Number(svg.dataset.onewayBearing)
      };
    }, penjaringan.key);
    assert.ok(Math.abs(result.baseWidth - 14) < 0.1, "the chord at the base is about 14px");
    assert.ok(Math.abs(result.tipHeight - 10) < 0.1, "the base-to-tip height is about 10px");
    assert.ok(result.tipExtension >= 6, "the tip projects beyond the original circle");
    assert.ok(Math.abs(result.circleDiameter - 17) < 0.1 && result.circleOffset < 0.01, "circle stays centered and 17px wide");
    assert.equal(result.strokeWidth, 2);
    assert.ok(result.roundStroke && result.viewPadding > 1, "the white outline has clearance at every bearing");
    assert.ok(result.renderedPadding > 1, "the rotated SVG tip stays inside the visual icon");
    assert.deepEqual(result.svgBox, [34, 34]);
    assert.deepEqual(result.markerSize, [34, 34]);
    assert.deepEqual(result.markerAnchor, [17, 17]);
    assert.deepEqual(result.clickSize, [36, 36]);
    assert.equal(result.bearing, 353.5);
    assert.deepEqual(errors, []);
  });
}
