/* GTFS K12 two-direction trial: primary 12-R04 & 12-R03 only.
   Source: PT Transportasi Jakarta GTFS, snapshot 2026-11-20.
   Transformed into the WebGIS A/B geometry and stop-sequence schema.
   Other routes, canonical stop IDs, and integration metadata remain intact. */
(function (scope) {
  "use strict";

  const ROUTE = "BRT_12";
  const SNAPSHOT = "2026-11-20";
  const DATA_URL = "data/gtfs-k12-primary-20261120.json";

  function decodePolyline(encoded) {
    const coords = [];
    let i = 0, lat = 0, lon = 0;
    while (i < encoded.length) {
      const deltas = [];
      for (let j = 0; j < 2; j++) {
        let value = 0, shift = 0, byte;
        do {
          if (i >= encoded.length) throw Error("Truncated GTFS geometry");
          byte = encoded.charCodeAt(i++) - 63;
          value |= (byte & 31) << shift;
          shift += 5;
          if (shift > 35) throw Error("Invalid GTFS geometry");
        } while (byte >= 32);
        deltas.push(value & 1 ? ~(value >> 1) : (value >> 1));
      }
      lat += deltas[0];
      lon += deltas[1];
      coords.push([lon / 1e5, lat / 1e5]);
    }
    return coords;
  }

  function replaceRouteMapValue(value, newValue) {
    const parts = String(value == null ? "" : value).split(";").map(s => s.trim())
      .filter(Boolean).filter(x => x.split(":")[0] !== ROUTE);
    if (newValue !== null && newValue !== undefined && newValue !== 0 && String(newValue).trim()) {
      parts.push(ROUTE + ":" + newValue);
    }
    return parts.join(";");
  }

  function normalizeName(value) {
    return String(value || "").normalize("NFKD").toLowerCase()
      .replace(/\s+arah\s+(utara|selatan|timur|barat)\b/g, "")
      .replace(/[^a-z0-9]/g, "");
  }

  function distanceMetres(a, b) {
    const dy = (a[1] - b[1]) * 111320;
    const dx = (a[0] - b[0]) * 111320 * Math.cos(a[1] * Math.PI / 180);
    return Math.hypot(dx, dy);
  }

  function buildGtfsStop(id, name, point) {
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: point },
      properties: {
        STOP_ID: "GTFS12_" + id, GEOM_ID: "GTFS12_" + id + "_BASE",
        GTFS_STOP_ID: id, STOP_NAME: name.replace(/\s+arah\s+(utara|selatan|timur|barat)$/i, ""),
        DISPLAY_NM: name.replace(/\s+arah\s+(utara|selatan|timur|barat)$/i, ""),
        MODE: "BRT", STATUS: "Eksisting", STOP_ROLE: "Reguler",
        STOP_VAR: "BASE", PAID_LINK: "NA", LINK_TYPE: "NONE",
        ROUTES: ROUTE, INT_STATUS: "NONE",
        SOURCE: "GTFS PT Transportasi Jakarta (" + SNAPSHOT + ")",
        SRC_NOTE: "Konversi dua pola utama K12; empat variasi perjalanan lain belum diterapkan."
      }
    };
  }

  // Pure data transformation. No new UI, browser storage or map dependency.
  function transform(brtRoutes, brtStops, data) {
    if (!Array.isArray(brtRoutes?.features) || !Array.isArray(brtStops?.features)
        || !Array.isArray(data?.S) || !data.A || !data.B) {
      return { applied: false, reason: "Invalid K12 GTFS dataset" };
    }
    const originalRoutes = brtRoutes.features;
    const old = originalRoutes.filter(f => f?.properties?.ID === ROUTE);
    if (!old.length) return { applied: false, reason: "BRT_12 not found" };
    const baseline = old[0].properties || {};

    function routeFor(side, trip, polyline) {
      return {
        type: "Feature", geometry: { type: "LineString", coordinates: decodePolyline(polyline) },
        properties: {
          ...baseline,
          ID: ROUTE, GEOM_ID: "BRT_12_GTFS_" + side + "_" + trip,
          NAME: "Pluit - Tanjung Priok", LINE: "12",
          MODE: "BRT", STATUS: "Eksisting", ROUTE_VAR: "REGULAR",
          DIR_MAP: side, SEG_ROLE: "SERVICE",
          DIR_A_NAME: "Pluit → Tanjung Priok",
          DIR_B_NAME: "Tanjung Priok → Pluit",
          GTFS_TRIP_ID: trip, GTFS_SNAPSHOT: SNAPSHOT,
          SOURCE: "GTFS PT Transportasi Jakarta (" + SNAPSHOT + "); WebGIS (metadata)"
        }
      };
    }

    const replacement = [
      routeFor("A", "12-R04", data.A),
      routeFor("B", "12-R03", data.B)
    ];

    // Reuse a legacy stop only with a matching name AND nearby coordinates.
    // This preserves stable IDs, transfer metadata, and other route sequences.
    const matches = new Map();
    // Search only original legacy features: GTFS-only platform IDs must stay distinct.
    const legacyCandidates = brtStops.features.slice();
    let added = 0;
    let reused = 0;
    for (const row of data.S) {
      const [id, name, lon, lat, sequenceA, sequenceB] = row;
      const coords = [lon, lat];
      const key = normalizeName(name);
      let best = null, bestDistance = Infinity;
      for (const feature of legacyCandidates) {
        const props = feature?.properties || {};
        if (String(props.MODE || "").toUpperCase() !== "BRT") continue;
        if (!String(props.ROUTES || "").split(";").includes(ROUTE)) continue;
        if (normalizeName(props.DISPLAY_NM || props.STOP_NAME) !== key) continue;
        if (!Array.isArray(feature?.geometry?.coordinates)) continue;
        const dist = distanceMetres(coords, feature.geometry.coordinates);
        if (dist <= 90 && dist < bestDistance) {
          best = feature;
          bestDistance = dist;
        }
      }
      const target = best || buildGtfsStop(id, name, coords);
      if (!best) { brtStops.features.push(target); added++; }
      else reused++;
      const entry = matches.get(target) || { a: 0, b: 0, ids: [] };
      if (sequenceA) entry.a = sequenceA;
      if (sequenceB) entry.b = sequenceB;
      entry.ids.push(id);
      matches.set(target, entry);
    }

    for (const [feature, seq] of matches) {
      const props = feature.properties;
      const direction = seq.a && seq.b ? "Tanjung Priok/Pluit"
        : seq.a ? "Tanjung Priok" : "Pluit";
      const changes = {
        SEQ_MAP: seq.a || seq.b,
        SEQ_A_MAP: seq.a, SEQ_B_MAP: seq.b,
        SEQ_A_OPS: seq.a, SEQ_B_OPS: seq.b,
        DIR_MAP: direction
      };
      for (const [key, value] of Object.entries(changes)) {
        props[key] = replaceRouteMapValue(props[key], value);
      }
      if (!props.ACT_MAP) props.ACT_MAP = ROUTE + ":Naik-Turun";
      if (!props.OPS_MAP) props.OPS_MAP = ROUTE + ":NORMAL";
      props.GTFS_K12_STOPS = seq.ids.join(";");
      props.GTFS_K12_SNAPSHOT = SNAPSHOT;
      if (seq.a === 1 || seq.b === 1 || seq.a === 22 || seq.b === 20) {
        // Keep a pre-existing role such as Transit-Terminus unchanged.
        if (props.STOP_ROLE === "Reguler") props.STOP_ROLE = "Terminus";
      }
    }

    const insertAt = originalRoutes.indexOf(old[0]);
    brtRoutes.features = originalRoutes.filter(f => f?.properties?.ID !== ROUTE);
    brtRoutes.features.splice(insertAt, 0, ...replacement);
    const result = {
      applied: true, routeId: ROUTE, tripIds: ["12-R04", "12-R03"],
      sourceDate: SNAPSHOT, gtfsStops: data.S.length, legacyStopsReused: reused,
      newStopFeatures: added, vertices: replacement.map(f => f.geometry.coordinates.length)
    };
    scope.webgisK12GtfsResult = result;
    return result;
  }

  async function apply(brtRoutes, brtStops) {
    const response = await fetch(DATA_URL, { cache: "no-cache" });
    if (!response.ok) throw Error("GTFS K12 data HTTP " + response.status);
    return transform(brtRoutes, brtStops, await response.json());
  }

  scope.webgisK12GtfsTrial = Object.freeze({ apply, transform, decodePolyline });
})(typeof window !== "undefined" ? window : globalThis);
