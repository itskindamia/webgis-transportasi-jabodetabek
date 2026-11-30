import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const context = { window: {} };
vm.runInNewContext(fs.readFileSync("js/gtfs-k12-adapter.js", "utf8"), context);
const trial = context.window.webgisK12GtfsTrial;
const data = JSON.parse(fs.readFileSync("data/gtfs-k12-primary-20261120.json", "utf8"));
const fixtures = () => ({
  routes: JSON.parse(fs.readFileSync("data/brt_route.geojson", "utf8")),
  stops: JSON.parse(fs.readFileSync("data/brt_stop.geojson", "utf8"))
});
function routeMap(props, name, id = "BRT_12") {
  const val = String(props[name] || "").split(";").find(s => s.startsWith(id + ":"));
  return val ? val.slice(id.length + 1) : "";
}
function matchingStops(stops) {
  return stops.features.filter(f => !!f.properties?.GTFS_K12_STOPS);
}
test("GTFS trial includes two through-service shapes and correct direction metadata", () => {
  const { routes, stops } = fixtures();
  const oldSize = routes.features.length;
  const removed = routes.features.filter(f => f.properties.ID === "BRT_12").length;
  const other = routes.features.find(f => f.properties.ID !== "BRT_12");
  const result = trial.transform(routes, stops, data);
  assert.equal(result.applied, true);
  assert.equal(routes.features.length, oldSize - removed + 2);
  assert.equal(routes.features.find(f => f.properties.ID !== "BRT_12"), other);
  const r12 = routes.features.filter(f => f.properties.ID === "BRT_12");
  assert.deepEqual(Array.from(r12.map(f => f.properties.DIR_MAP)), ["A", "B"]);
  assert.deepEqual(Array.from(r12.map(f => f.properties.GTFS_TRIP_ID)), ["12-R04", "12-R03"]);
  assert.ok(r12.every(f => f.properties.ROUTE_VAR === "REGULAR" &&
    f.properties.SEG_ROLE === "SERVICE" &&
    f.properties.DIR_A_NAME === "Pluit → Tanjung Priok" &&
    f.properties.DIR_B_NAME === "Tanjung Priok → Pluit"));
  assert.ok(r12.every(f => f.geometry.type === "LineString" && f.geometry.coordinates.length > 250));
});
test("K12 direction stop order uses 22 toward Priok and 20 toward Pluit", () => {
  const { routes, stops } = fixtures();
  const kali = stops.features.find(f => f.properties.STOP_NAME === "Kali Besar");
  assert.ok(kali);
  const k1Seq = routeMap(kali.properties, "SEQ_MAP", "BRT_01");
  const result = trial.transform(routes, stops, data);
  assert.equal(result.gtfsStops, 39);
  const selected = matchingStops(stops);
  const gtfsIds = selected.flatMap(f => f.properties.GTFS_K12_STOPS.split(";"));
  assert.equal(gtfsIds.length, 39);
  assert.equal(new Set(gtfsIds).size, 39);
  const A = selected.filter(f => routeMap(f.properties, "SEQ_A_OPS"));
  const B = selected.filter(f => routeMap(f.properties, "SEQ_B_OPS"));
  assert.equal(A.length, 22);
  assert.equal(B.length, 20);
  const find = name => selected.find(f => String(f.properties.DISPLAY_NM).toLowerCase() === name);
  const museum = find("museum sejarah jakarta");
  const kaliMapped = find("kali besar");
  const priok = find("tanjung priok");
  assert.ok(museum && kaliMapped && priok);
  assert.ok(routeMap(museum.properties, "SEQ_A_OPS"));
  assert.equal(routeMap(museum.properties, "SEQ_B_OPS"), "");
  assert.equal(routeMap(kaliMapped.properties, "SEQ_A_OPS"), "");
  assert.ok(routeMap(kaliMapped.properties, "SEQ_B_OPS"));
  assert.ok(routeMap(priok.properties, "SEQ_A_OPS"));
  assert.ok(routeMap(priok.properties, "SEQ_B_OPS"));
  assert.equal(routeMap(kali.properties, "SEQ_MAP", "BRT_01"), k1Seq);
  assert.ok(result.newStopFeatures >= 0);
  assert.ok(result.legacyStopsReused > 0);
});
test("Bad GTFS collection fails closed without mutating the WebGIS collections", () => {
  const routes = { type: "FeatureCollection", features: [] };
  const stops = { type: "FeatureCollection", features: [] };
  assert.equal(trial.transform(routes, stops, data).applied, false);
  assert.equal(routes.features.length, 0);
  assert.equal(stops.features.length, 0);
});
