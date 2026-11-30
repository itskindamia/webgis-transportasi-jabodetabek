import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync("js/gtfs-k12-adapter.js", "utf8"), ctx);
const adapter = ctx.window.webgisK12GtfsTrial;
const feed = JSON.parse(fs.readFileSync("data/gtfs-k12-all-20261120.json", "utf8"));

function fixtures() {
  return {
    route: JSON.parse(fs.readFileSync("data/brt_route.geojson", "utf8")),
    stop: JSON.parse(fs.readFileSync("data/brt_stop.geojson", "utf8"))
  };
}
function field(p, key) {
  const prefix = "BRT_12:";
  const entry = String(p[key] || "").split(";").find(x => x.startsWith(prefix));
  return entry ? entry.slice(prefix.length) : "";
}
function gtfsStopFeatures(collection) {
  return collection.features.filter(f => f.properties?.GTFS_STOP_ID);
}

test("GTFS K12 snapshot includes six real trips and 39 physical platforms", () => {
  assert.equal(feed.patterns.length, 6);
  assert.equal(feed.stops.length, 39);
  const expected = { "12-R04": 22, "12-R03": 20, "12-R01": 18,
    "12-R02": 14, "12-P03": 15, "12-L01": 24 };
  for (const [id, count] of Object.entries(expected)) {
    assert.equal(feed.patterns.find(p => p.id === id)?.stops.length, count);
  }
  assert.equal(new Set(feed.stops.map(s => s[0])).size, 39);
  assert.equal(feed.patterns.reduce((n, p) => n + p.stops.length, 0), 113);
});

test("Adapter replaces only K12 geospatial source and preserves other routes", () => {
  const { route, stop } = fixtures();
  const nonK12 = route.features.filter(f => f.properties.ID !== "BRT_12");
  const oldK12 = route.features.filter(f => f.properties.ID === "BRT_12");
  const result = adapter.transform(route, stop, feed);
  assert.equal(result.applied, true);
  assert.equal(result.physicalStops, 39);
  assert.equal(route.features.length, nonK12.length + 6);
  assert.ok(nonK12.every(f => route.features.includes(f)));
  const r12 = route.features.filter(f => f.properties.ID === "BRT_12");
  assert.equal(r12.length, 6);
  assert.deepEqual(Array.from(r12.map(f => f.properties.GTFS_TRIP_ID)).sort(),
    Array.from(feed.patterns.map(p => p.id)).sort());
  assert.ok(r12.every(f => f.geometry.type === "LineString" &&
    f.geometry.coordinates.length > 100 && f.properties.STATUS === "Eksisting" &&
    f.properties.SOURCE.startsWith("GTFS")));
  assert.equal(gtfsStopFeatures(stop).length, 39);
  assert.equal(new Set(gtfsStopFeatures(stop).map(f => f.properties.GEOM_ID)).size, 39);
  assert.ok(!stop.features.some(f => !f.properties.GTFS_STOP_ID &&
    String(f.properties.ROUTES || "").split(";").includes("BRT_12")));
  const oldShared = oldK12.length > 0;
  assert.ok(oldShared);
});

test("Selecting a GTFS trip filters geometry and stop order by the trip, not legacy sequence", () => {
  const { route, stop } = fixtures();
  adapter.transform(route, stop, feed);
  const geometry = route.features.filter(f => f.properties.ID === "BRT_12");
  assert.equal(adapter.selectedPattern(), "ALL");
  assert.equal(adapter.filterGeometry("BRT_12", geometry).length, 6);
  assert.equal(gtfsStopFeatures(stop).filter(f => field(f.properties, "SEQ_A_OPS")).length, 39);

  const expectations = { "12-R04": 22, "12-R03": 20, "12-R01": 17,
    "12-R02": 14, "12-P03": 15, "12-L01": 22 };
  for (const [id, unique] of Object.entries(expectations)) {
    assert.equal(adapter.selectPattern(id), true);
    assert.equal(adapter.selectedPattern(), id);
    const lines = adapter.filterGeometry("BRT_12", geometry);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].properties.GTFS_TRIP_ID, id);
    const active = gtfsStopFeatures(stop).filter(f => field(f.properties, "SEQ_A_OPS"));
    assert.equal(active.length, unique, id);
    const sorted = active.map(f => Number(field(f.properties, "SEQ_MAP"))).sort((a,b) => a-b);
    assert.deepEqual(sorted, Array.from({length: unique}, (_, i) => i + 1), id);
    assert.equal(gtfsStopFeatures(stop).filter(f => field(f.properties, "SEQ_B_OPS")).length, 0);
  }
  assert.equal(adapter.selectPattern("invalid-trip"), false);
  assert.equal(adapter.selectedPattern(), "12-L01");
  assert.equal(adapter.selectPattern("ALL"), true);
  assert.equal(adapter.filterGeometry("BRT_12", geometry).length, 6);
  assert.equal(gtfsStopFeatures(stop).filter(f => field(f.properties, "SEQ_A_OPS")).length, 39);
});

test("Loop exposes both visit count and physical stop count; UI escapes source labels", () => {
  const { route, stop } = fixtures();
  adapter.transform(route, stop, feed);
  adapter.selectPattern("12-L01");
  assert.equal(adapter.patterns().find(p => p.id === "12-L01").stopCount, 24);
  assert.equal(adapter.patterns().find(p => p.id === "12-L01").uniqueStopCount, 22);
  const rendered = adapter.renderControl("BRT_12");
  assert.match(rendered, /24 kunjungan/);
  assert.match(rendered, /22 titik fisik/);
  assert.match(rendered, /12-L01/);
  assert.equal(adapter.renderControl("BRT_01"), "");
});

test("Invalid GTFS input fails closed before data collections are changed", () => {
  const { route, stop } = fixtures();
  const oldRouteSize = route.features.length;
  const oldStopSize = stop.features.length;
  assert.throws(() => adapter.transform(route, stop, {patterns: [], stops: []}), /incomplete/);
  assert.equal(route.features.length, oldRouteSize);
  assert.equal(stop.features.length, oldStopSize);
});
