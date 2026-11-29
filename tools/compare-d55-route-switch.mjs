import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [before, after] = await Promise.all(process.argv.slice(2).map(async file =>
  JSON.parse(await readFile(file, "utf8"))));
assert.deepEqual(after.environment, before.environment, "same browser, runner and viewport");
const shape = samples => samples.map(({ mode, route, routePaths, stopItems, stopMarkers, hitTargets, matchingRoute }) =>
  [mode, route, routePaths, stopItems, stopMarkers, hitTargets, matchingRoute]);

for (const group of ["cold", "samples", "crossMode"]) {
  assert.deepEqual(shape(after[group]), shape(before[group]), `${group}: identical geometry, stop list and hit counts`);
}
for (const result of [before, after]) {
  assert.ok(result.cold.every(sample => sample.stopCacheHit === false), "cold route measurements miss the stop cache");
  assert.ok(result.samples.every(sample => sample.stopCacheHit === true), "warm measurements reuse the stop cache");
}

const phases = ["visualFrameMs", "cameraMotionMs", "handlerMs", "stopRenderingMs", "renderRouteInfo",
  "renderStopList", "drawStops", "interactiveReadyMs", "summaryReadyMs", "longTaskCount", "longTaskMs"];
const groups = ["ALL", "COLD", "CROSS_MODE", "BRT", "MRT", "LRT", "KRL"];
for (const group of groups) {
  console.log(`${group} (n=${after.summary[group].handlerMs.count})`);
  for (const phase of phases) {
    const a = before.summary[group][phase];
    const b = after.summary[group][phase];
    assert.equal(b.count, a.count, `${group} records the same number of ${phase} measurements`);
    assert.ok(b.count > 0, `${group} records ${phase} including deferred work`);
    console.log(`  ${phase}: ${a.median}/${a.p95} → ${b.median}/${b.p95} (median/p95)`);
  }
}

// Quantiles of small cold and cross-mode samples are retained in the report.
// Enforce a faster visible response in each scenario and at both warm quantiles.
for (const group of ["ALL", "COLD", "CROSS_MODE"]) {
  const stats = group === "ALL" ? ["median", "p95"] : ["median"];
  for (const stat of stats) {
    for (const phase of ["visualFrameMs", "cameraMotionMs", "handlerMs"]) {
      assert.ok(after.summary[group][phase][stat] < before.summary[group][phase][stat],
        `${group} ${phase} ${stat} improves versus current main`);
    }
  }
  for (const stat of ["median", "p95"]) {
    const baseline = before.summary[group].interactiveReadyMs[stat];
    const candidate = after.summary[group].interactiveReadyMs[stat];
    const allowance = Math.max(1000 / 60, baseline * 0.15);
    assert.ok(candidate <= baseline + allowance,
      `${group} interactive ${stat} ${candidate}ms must stay within 15% or one frame of ${baseline}ms`);
  }
}
