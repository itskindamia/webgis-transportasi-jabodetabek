#!/usr/bin/env python3
"""Build a small, deterministic K12 operational snapshot from Transjakarta GTFS.

Usage:
  python tools/build-gtfs-k12.py --zip file_gtfs.zip
  python tools/build-gtfs-k12.py --zip file_gtfs.zip --output data/gtfs-k12-all-20261120.json

Input files used: routes.txt, trips.txt, shapes.txt, stops.txt, stop_times.txt.
No online request, Postgres, or ZIP processing at browser runtime.
"""
from __future__ import annotations

import argparse
import collections
import csv
import datetime
import json
import pathlib
import zipfile


def read_rows(z, name):
    with z.open(name) as stream:
        import io
        return list(csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")))


def encode_polyline(coords):
    previous = (0, 0)
    chars = []
    for lon, lat in coords:
        scaled = (round(lat * 1e5), round(lon * 1e5))
        for val, prior in zip(scaled, previous):
            delta = val - prior
            n = ~(delta << 1) if delta < 0 else delta << 1
            while n >= 0x20:
                chars.append(chr((0x20 | (n & 0x1F)) + 63))
                n >>= 5
            chars.append(chr(n + 63))
        previous = scaled
    return "".join(chars)


def build(zip_path):
    with zipfile.ZipFile(zip_path) as z:
        routes = read_rows(z, "routes.txt")
        ids = {r["route_id"] for r in routes if r.get("route_short_name", "").strip() == "12"}
        if len(ids) != 1:
            raise ValueError("Exactly one GTFS Koridor 12 route is required")
        trips = [t for t in read_rows(z, "trips.txt") if t["route_id"] in ids]
        if not trips:
            raise ValueError("GTFS contains no K12 trips")
        trip_ids = {t["trip_id"] for t in trips}
        shape_ids = {t["shape_id"] for t in trips}
        shapes = collections.defaultdict(list)
        for row in read_rows(z, "shapes.txt"):
            if row["shape_id"] in shape_ids:
                shapes[row["shape_id"]].append((
                    int(row["shape_pt_sequence"]),
                    [float(row["shape_pt_lon"]), float(row["shape_pt_lat"])]
                ))
        stop_times = collections.defaultdict(list)
        for row in read_rows(z, "stop_times.txt"):
            if row["trip_id"] in trip_ids:
                stop_times[row["trip_id"]].append((int(row["stop_sequence"]), row["stop_id"]))
        used_stop_ids = {sid for seq in stop_times.values() for _, sid in seq}
        stops = {r["stop_id"]: r for r in read_rows(z, "stops.txt")
                 if r["stop_id"] in used_stop_ids}
        if len(stops) != len(used_stop_ids):
            raise ValueError("stop_times references missing GTFS stop IDs")
        zip_info = z.getinfo("trips.txt")
        stamp = datetime.date(*zip_info.date_time[:3]).isoformat()

    preferred = ["12-R04", "12-R03", "12-L01", "12-P03", "12-R01", "12-R02"]
    rank = {id: i for i, id in enumerate(preferred)}
    patterns = []
    for t in sorted(trips, key=lambda t: (rank.get(t["trip_id"], 999), t["trip_id"])):
        points = [c for _, c in sorted(shapes[t["shape_id"]])]
        stop_ids = [sid for _, sid in sorted(stop_times[t["trip_id"]])]
        if len(points) < 2 or len(stop_ids) < 2:
            raise ValueError("Incomplete geometry or stop sequence for " + t["trip_id"])
        patterns.append({
            "id": t["trip_id"], "name": t.get("trip_short_name", ""),
            "headsign": t.get("trip_headsign", ""),
            "direction_id": int(t.get("direction_id") or 0),
            "service_id": t.get("service_id", ""),
            "shape_id": t["shape_id"], "shape": encode_polyline(points),
            "stops": stop_ids
        })

    return {
        "source": "GTFS PT Transportasi Jakarta",
        "snapshot": stamp,
        "route_id": "12",
        "stops": [
            [id, stops[id]["stop_name"],
             round(float(stops[id]["stop_lon"]), 6),
             round(float(stops[id]["stop_lat"]), 6)]
            for id in sorted(used_stop_ids)
        ],
        "patterns": patterns
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--zip", required=True, type=pathlib.Path)
    parser.add_argument("--output", type=pathlib.Path,
                        default=pathlib.Path("data/gtfs-k12-all-20261120.json"))
    args = parser.parse_args()
    dataset = build(args.zip)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(dataset, ensure_ascii=False, separators=(",", ":")),
                           encoding="utf-8")
    print(f"Built {len(dataset['patterns'])} GTFS trip patterns; "
          f"{len(dataset['stops'])} GTFS platforms: {args.output}")


if __name__ == "__main__":
    main()
