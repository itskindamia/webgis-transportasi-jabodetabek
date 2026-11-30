/* Transjakarta GTFS K12, six-pattern operational pilot (2026-11-20).
 * GTFS trips/shapes/stops/stop_times are the K12 operational source of truth.
 * The existing WebGIS GeoJSON is used only for matching local identity and
 * optional integration metadata; other routes stay unchanged. */
(function (scope) {
  "use strict";
  const ROUTE = "BRT_12";
  const SNAPSHOT_URL = "data/gtfs-k12-all-20261120.json";
  let state = null;
  let selectedId = "ALL";

  function decodePolyline(encoded) {
    let i = 0, lat = 0, lon = 0;
    const result = [];
    while (i < encoded.length) {
      const delta = [];
      for (let j = 0; j < 2; j++) {
        let shift = 0, value = 0, b;
        do {
          if (i >= encoded.length) throw new Error("Truncated GTFS polyline");
          b = encoded.charCodeAt(i++) - 63;
          if (b < 0 || b > 63) throw new Error("Invalid GTFS polyline character");
          value |= (b & 31) << shift;
          shift += 5;
          if (shift > 35) throw new Error("Invalid GTFS polyline length");
        } while (b >= 32);
        delta.push(value & 1 ? ~(value >> 1) : (value >> 1));
      }
      lat += delta[0]; lon += delta[1];
      result.push([lon / 1e5, lat / 1e5]);
    }
    return result;
  }

  function namesMatch(a, b) {
    const clean = v => String(v || "").toLowerCase().normalize("NFKD")
      .replace(/\s+arah\s+(utara|selatan|barat|timur)\b/g, "")
      .replace(/[^a-z0-9]/g, "");
    return clean(a) === clean(b);
  }

  function metres(a, b) {
    const lat = (a[1] + b[1]) * Math.PI / 360;
    return Math.hypot(
      (a[0] - b[0]) * 111320 * Math.cos(lat),
      (a[1] - b[1]) * 111320
    );
  }

  const withoutRoute = raw => String(raw || "").split(";").map(s => s.trim())
    .filter(Boolean).filter(s => s.split(":")[0] !== ROUTE).join(";");

  function setRouteMap(props, key, value) {
    const preserved = withoutRoute(props[key]);
    props[key] = value == null || value === 0 || value === ""
      ? preserved
      : [preserved, ROUTE + ":" + value].filter(Boolean).join(";");
  }

  function onlyOtherRoutes(value) {
    return String(value || "").split(";").map(s => s.trim())
      .filter(s => s && s !== ROUTE).join(";");
  }

  function buildSnapshot(brtRoutes, brtStops, data) {
    if (!Array.isArray(brtRoutes?.features) || !Array.isArray(brtStops?.features)
      || !Array.isArray(data?.patterns) || !Array.isArray(data?.stops)
      || data.patterns.length !== 6 || data.stops.length !== 39) {
      throw new Error("K12 snapshot is incomplete");
    }
    const routeOriginal = brtRoutes.features;
    const existing = routeOriginal.filter(f => f?.properties?.ID === ROUTE);
    if (!existing.length) throw new Error("Cannot find legacy K12 route");
    const baseline = existing[0].properties;
    const stopIndex = new Map(data.stops.map(([id, name, lon, lat]) => [id, { name, point: [lon, lat] }]));
    if (stopIndex.size !== data.stops.length) throw new Error("Duplicate GTFS stop_id");
    const patterns = data.patterns.map(p => {
      const shape = decodePolyline(p.shape);
      if (shape.length < 2 || !Array.isArray(p.stops) || p.stops.length < 2
        || p.stops.some(id => !stopIndex.has(id))) {
        throw new Error("GTFS shape or stop sequence invalid: " + p.id);
      }
      return { ...p, coords: shape };
    });
    if (new Set(patterns.map(p => p.id)).size !== 6) {
      throw new Error("Duplicate GTFS trip_id");
    }

    const geometry = patterns.map(p => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates: p.coords },
      properties: {
        ...baseline,
        ID: ROUTE, GEOM_ID: "BRT_12_GTFS_" + p.id,
        NAME: "Pluit - Tanjung Priok", LINE: "12", MODE: "BRT",
        STATUS: "Eksisting", ROUTE_VAR: "REGULAR",
        DIR_MAP: p.direction_id === 1 ? "A" : "B", SEG_ROLE: "SERVICE",
        DIR_A_NAME: "Pluit → Tanjung Priok",
        DIR_B_NAME: "Tanjung Priok → Pluit",
        GTFS_TRIP_ID: p.id, GTFS_SHAPE_ID: p.shape_id,
        GTFS_TRIP_NAME: p.name, GTFS_DIRECTION_ID: p.direction_id,
        GTFS_SNAPSHOT: data.snapshot,
        SOURCE: "GTFS PT Transportasi Jakarta (" + data.snapshot + ")"
      }
    }));

    const legacyCandidates = brtStops.features.filter(f =>
      String(f?.properties?.ROUTES || "").split(";").includes(ROUTE)
    );
    const gtfsStops = data.stops.map(([id, name, lon, lat]) => {
      const point = [lon, lat];
      let match = null, bestDistance = Infinity;
      for (const feature of legacyCandidates) {
        const pp = feature.properties || {};
        if (!namesMatch(name, pp.DISPLAY_NM || pp.STOP_NAME)) continue;
        const oldPoint = feature?.geometry?.coordinates;
        if (!Array.isArray(oldPoint)) continue;
        const d = metres(point, oldPoint);
        if (d <= 90 && d < bestDistance) { match = feature; bestDistance = d; }
      }
      const pp = match?.properties || {};
      const shortName = name.replace(/\s+arah\s+(utara|selatan|barat|timur)$/i, "");
      const endpoint = id === "G00677" || id === "G00755" || id === "G00767";
      const props = {
        STOP_ID: pp.STOP_ID || "GTFS12_" + id,
        GEOM_ID: "GTFS12_" + id + "_BASE",
        STOP_GROUP: pp.STOP_GROUP || null,
        STOP_NAME: shortName, DISPLAY_NM: shortName,
        GTFS_STOP_ID: id, GTFS_STOP_NAME: name, GTFS_SNAPSHOT: data.snapshot,
        MODE: "BRT", STATUS: "Eksisting", STOP_VAR: "BASE",
        STOP_ROLE: endpoint ? "Terminus" : (pp.STOP_ROLE || "Reguler"),
        PAID_LINK: pp.PAID_LINK || "NA",
        LINK_TYPE: pp.LINK_TYPE || "NONE",
        ROUTES: ROUTE, DIR_MAP: "", SEQ_MAP: "", SEQ_A_MAP: "",
        SEQ_B_MAP: "", SEQ_A_OPS: "", SEQ_B_OPS: "",
        ACT_MAP: ROUTE + ":Naik-Turun", OPS_MAP: ROUTE + ":NORMAL",
        INTEGRASI: pp.INTEGRASI || null, INT_NM: pp.INT_NM || null,
        INT_STOP: pp.INT_STOP || null, INT_STATUS: pp.INT_STATUS || "NONE",
        SRC_NOTE: "Posisi/keanggotaan/urutan: GTFS; integrasi lokal dicocokkan melalui WebGIS.",
        SOURCE: "GTFS PT Transportasi Jakarta (" + data.snapshot + "); WebGIS (integrasi)",
        REMARK: pp.REMARK || ""
      };
      return { type: "Feature", geometry: { type: "Point", coordinates: point }, properties: props };
    });

    // Other-route records remain; K12-exclusive legacy points are replaced.
    // Shared physical points retain their other corridor memberships and metadata.
    const legacyKept = [];
    for (const feature of brtStops.features) {
      const pp = feature?.properties || {};
      const routes = String(pp.ROUTES || "").split(";");
      if (!routes.includes(ROUTE)) { legacyKept.push(feature); continue; }
      const other = onlyOtherRoutes(pp.ROUTES);
      if (!other) continue;
      const copy = { ...feature, properties: { ...pp, ROUTES: other } };
      for (const key of ["DIR_MAP", "SEQ_MAP", "SEQ_A_MAP", "SEQ_B_MAP",
        "SEQ_A_OPS", "SEQ_B_OPS", "ACT_MAP", "OPS_MAP"]) {
        copy.properties[key] = withoutRoute(pp[key]);
      }
      legacyKept.push(copy);
    }
    return {
      patterns, geometry, gtfsStops,
      routes: [
        ...routeOriginal.filter(f => f?.properties?.ID !== ROUTE),
        ...geometry
      ],
      stops: [...legacyKept, ...gtfsStops],
      oldRouteCount: existing.length,
      legacyMatched: gtfsStops.filter(f => !f.properties.STOP_ID.startsWith("GTFS12_")).length
    };
  }

  function setStopSequence(id) {
    if (!state) return false;
    const pattern = state.patterns.find(p => p.id === id);
    if (id !== "ALL" && !pattern) return false;
    selectedId = id;

    const order = new Map();
    if (pattern) {
      // A loop may revisit a platform. Preserve every occurrence in
      // trip.stops, but use first visit for the current marker/list API.
      pattern.stops.forEach((sid, i) => {
        if (!order.has(sid)) order.set(sid, i + 1);
      });
    } else {
      // Overview: unique physical platforms, not a fabricated trip.
      for (const p of state.patterns) {
        for (const sid of p.stops) {
          if (!order.has(sid)) order.set(sid, order.size + 1);
        }
      }
    }
    const termIds = new Set();
    if (pattern) {
      termIds.add(pattern.stops[0]);
      termIds.add(pattern.stops[pattern.stops.length - 1]);
    }
    for (const feature of state.gtfsStops) {
      const pp = feature.properties;
      const seq = order.get(pp.GTFS_STOP_ID);
      setRouteMap(pp, "SEQ_MAP", seq);
      setRouteMap(pp, "SEQ_A_MAP", seq);
      setRouteMap(pp, "SEQ_B_MAP", null);
      setRouteMap(pp, "SEQ_A_OPS", seq);
      setRouteMap(pp, "SEQ_B_OPS", null);
      setRouteMap(pp, "DIR_MAP", seq ? (pattern?.headsign || "Semua pola") : null);
      pp.STOP_ROLE = termIds.has(pp.GTFS_STOP_ID) ? "Terminus" : (
        pp.INTEGRASI ? "Transit" : "Reguler"
      );
    }
    return true;
  }

  function transform(brtRoutes, brtStops, data) {
    const built = buildSnapshot(brtRoutes, brtStops, data);
    // Commit only after all GTFS shapes and stop references validate.
    brtRoutes.features = built.routes;
    brtStops.features = built.stops;
    state = { patterns: built.patterns, gtfsStops: built.gtfsStops, snapshot: data.snapshot };
    setStopSequence("ALL");
    const summary = {
      applied: true, route: ROUTE, patterns: state.patterns.map(p => p.id),
      physicalStops: state.gtfsStops.length, legacyMatched: built.legacyMatched,
      shapeVertices: state.patterns.map(p => p.coords.length),
      sourceDate: data.snapshot
    };
    scope.webgisK12GtfsResult = summary;
    return summary;
  }

  async function apply(brtRoutes, brtStops) {
    const r = await fetch(SNAPSHOT_URL, { cache: "no-cache" });
    if (!r.ok) throw new Error("GTFS K12 snapshot unavailable (" + r.status + ")");
    const data = await r.json();
    return transform(brtRoutes, brtStops, data);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function renderControl(routeId) {
    if (routeId !== ROUTE || !state) return "";
    const pattern = state.patterns.find(p => p.id === selectedId);
    const options = [
      ['ALL', 'Semua pola perjalanan (6)'],
      ...state.patterns.map(p => [p.id, p.id + " · " + p.name.replace(/ - /g, " → ")])
    ];
    const select = options.map(([value, label]) =>
      '<option value="' + escapeHtml(value) + '"' +
      (value === selectedId ? ' selected' : '') + '>' +
      escapeHtml(label) + '</option>'
    ).join("");
    const visits = pattern ? pattern.stops.length : state.gtfsStops.length;
    const unique = pattern ? new Set(pattern.stops).size : state.gtfsStops.length;
    const copy = pattern
      ? 'Urutan ' + visits + ' kunjungan · ' + unique + ' titik fisik. ' +
        'Arah: ' + escapeHtml(pattern.headsign) + '.'
      : 'Seluruh enam pola dan kedua arah ditampilkan. Pilih satu pola untuk melihat urutan halte sesuai GTFS.';
    return '<div class="route-geometry-control gtfs-k12-control">' +
      '<label for="gtfsK12Pattern" class="route-geometry-caption">Pola perjalanan · GTFS</label>' +
      '<select id="gtfsK12Pattern" class="gtfs-k12-select" data-gtfs-k12-pattern aria-label="Pilih pola perjalanan Koridor 12">' +
      select + '</select><div class="route-geometry-view-hint">' +
      copy + '</div></div>';
  }

  function isActive(routeId) { return routeId === ROUTE && Boolean(state); }
  function selectedPattern() { return state ? selectedId : "ALL"; }
  function selectPattern(id) { return setStopSequence(String(id || "ALL")); }
  function filterGeometry(routeId, features) {
    if (!isActive(routeId) || selectedId === "ALL") return features;
    return features.filter(f => f.properties?.GTFS_TRIP_ID === selectedId);
  }
  function patterns() { return state ? state.patterns.map(p => ({
    id: p.id, name: p.name, headsign: p.headsign,
    direction_id: p.direction_id, stopCount: p.stops.length,
    uniqueStopCount: new Set(p.stops).size
  })) : []; }

  scope.webgisK12GtfsTrial = Object.freeze({
    apply, transform, decodePolyline, renderControl,
    isActive, selectPattern, selectedPattern, filterGeometry, patterns
  });
})(typeof window !== "undefined" ? window : globalThis);
