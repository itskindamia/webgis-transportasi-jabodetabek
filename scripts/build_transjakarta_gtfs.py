#!/usr/bin/env python3
"""Build PetaLintas display derivatives from PT Transportasi Jakarta's official GTFS.

All routes.txt records survive even when geometry or trips are missing.
Output is derived JSON, not copied/rebranded GTFS and not GeoJSON.
"""
from __future__ import annotations
import argparse
import collections
import csv
import datetime
import hashlib
import io
import json
import math
import pathlib
import urllib.request
import zipfile

SOURCE = "https://gtfs.transjakarta.co.id/files/file_gtfs.zip"

def rows(z, name, required=True):
    matches=[n for n in z.namelist() if n.replace("\\","/").lower().split("/")[-1]==name.lower()]
    if not matches:
        if required: raise ValueError("Missing GTFS file: "+name)
        return
    with z.open(matches[0]) as source, io.TextIOWrapper(source,encoding="utf-8-sig",errors="replace",newline="") as stream:
        yield from csv.DictReader(stream)

def simplify(points, tolerance=15.0, limit=900):
    if len(points)<3:return [[round(x,6),round(y,6)] for x,y in points]
    yscale=110540.0
    xscale=111320*math.cos(math.radians((points[0][1]+points[-1][1])/2))
    coords=[(x*xscale,y*yscale) for x,y in points]
    kept={0,len(points)-1}; stack=[(0,len(points)-1)]
    threshold=tolerance*tolerance
    while stack:
        a,b=stack.pop()
        if b-a<=1:continue
        x1,y1=coords[a];x2,y2=coords[b];dx=x2-x1;dy=y2-y1;den=dx*dx+dy*dy
        far=-1;distance=threshold
        for i in range(a+1,b):
            px,py=coords[i]
            factor=max(0,min(1,((px-x1)*dx+(py-y1)*dy)/den)) if den else 0
            value=(px-x1-factor*dx)**2+(py-y1-factor*dy)**2
            if value>distance:far=i;distance=value
        if far>=0:kept.add(far);stack.extend([(a,far),(far,b)])
    out=[points[i] for i in sorted(kept)]
    if len(out)>limit:
        step=(len(out)-1)/(limit-1)
        out=[out[round(i*step)] for i in range(limit)]
    return [[round(x,6),round(y,6)] for x,y in out]

def category(desc):
    d=desc.strip().lower()
    if "mikrotrans" in d or "jaklingko" in d:return "Mikrotrans"
    if "transjabodetabek" in d or "trans jabodetabek" in d:return "Transjabodetabek"
    if "wisata" in d:return "Bus Wisata"
    if "non brt" in d or "non-brt" in d or "nonbrt" in d:return "Non-BRT"
    if d=="brt" or d.startswith("brt "):return "BRT"
    return desc.strip() or "Tidak diklasifikasikan"

def build(zip_file,output,source_url,date):
    raw=pathlib.Path(zip_file).read_bytes()
    if len(raw)>160_000_000:raise ValueError("GTFS ZIP too large")
    digest=hashlib.sha256(raw).hexdigest()
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if any(member.file_size>600_000_000 for member in z.infolist()):
            raise ValueError("Unexpectedly large GTFS file")
        route_rows={r["route_id"].strip():r for r in rows(z,"routes.txt") if r.get("route_id","").strip()}
        if not route_rows:raise ValueError("Missing GTFS routes")
        trips={};representatives={};trip_count=collections.Counter();patterns=collections.Counter()
        for t in rows(z,"trips.txt"):
            rid=t.get("route_id","").strip();tid=t.get("trip_id","").strip()
            if not tid or rid not in route_rows:continue
            key=(rid,t.get("direction_id","").strip(),t.get("shape_id","").strip(),t.get("trip_headsign","").strip())
            trips[tid]=(rid,key);patterns[key]+=1;trip_count[rid]+=1
            representatives.setdefault(key,tid)
        if not trips:raise ValueError("No GTFS trips")
        example_trips={tid:key for key,tid in representatives.items()}
        linked_stops=collections.defaultdict(set);example_times=collections.defaultdict(list)
        for t in rows(z,"stop_times.txt"):
            pair=trips.get(t.get("trip_id","").strip())
            if not pair:continue
            rid,key=pair;sid=t.get("stop_id","").strip()
            if not sid:continue
            linked_stops[rid].add(sid)
            if t.get("trip_id","") in example_trips:
                try:seq=int(t.get("stop_sequence","0"))
                except ValueError:seq=0
                example_times[key].append((seq,sid,t.get("arrival_time",""),t.get("departure_time","")))
        stop_map={}
        for s in rows(z,"stops.txt"):
            try:lon=float(s.get("stop_lon",""));lat=float(s.get("stop_lat",""))
            except (ValueError,TypeError):continue
            if not (-180<=lon<=180 and -90<=lat<=90):continue
            stop_map[s.get("stop_id","").strip()]=[round(lon,6),round(lat,6),s.get("stop_name","").strip()]
        used_shapes={key[2] for key in patterns if key[2]}
        raw_shapes=collections.defaultdict(list)
        for p in rows(z,"shapes.txt",required=False):
            sid=p.get("shape_id","").strip()
            if sid not in used_shapes:continue
            try:lon=float(p["shape_pt_lon"]);lat=float(p["shape_pt_lat"]);seq=int(float(p["shape_pt_sequence"]))
            except (ValueError,KeyError):continue
            if -180<=lon<=180 and -90<=lat<=90:raw_shapes[sid].append((seq,lon,lat))
        shape_map={sid:[[lon,lat] for seq,lon,lat in sorted(arr)] for sid,arr in raw_shapes.items() if len(arr)>=2}
        by_route=collections.defaultdict(list)
        for key,count in sorted(patterns.items(),key=lambda item:(item[0][0],-item[1],item[0][1],item[0][2])):
            rid,direction,shape_id,headsign=key
            ordered=sorted(example_times.get(key,[]))
            stops=[[sid,arr,dep] for seq,sid,arr,dep in ordered if sid in stop_map]
            geometry=simplify(shape_map[shape_id],12,1200) if shape_id in shape_map else []
            by_route[rid].append({"direction_id":direction,"headsign":headsign,"shape_id":shape_id,"trips":count,
                                  "geometry":geometry,"stop_times":stops})
        route_json=[];segment_json=[];full_patterns={}
        for rid,row in sorted(route_rows.items(),key=lambda pair:(pair[1].get("route_short_name","").casefold(),pair[0])):
            uid="TJ_"+rid;short=row.get("route_short_name","").strip();long=row.get("route_long_name","").strip()
            value=row.get("route_color","").strip().lstrip("#")
            color="#"+value if len(value)==6 and all(x in "0123456789abcdefABCDEF" for x in value) else "#176d74"
            group=by_route.get(rid,[])
            route_json.append({"id":uid,"gtfs_route_id":rid,"name":((short+" · "+long) if short and long else short or long or rid),
                               "mode":"TJ","operator":"Transjakarta","color":color,"statuses":["GTFS"],
                               "short_name":short,"long_name":long,"description":row.get("route_desc","").strip(),
                               "category":category(row.get("route_desc","")),"route_type":row.get("route_type",""),
                               "trip_count":trip_count[rid],"pattern_count":len(group),
                               "has_shape":any(p["geometry"] for p in group),
                               "a":next((p["headsign"] for p in group if p["direction_id"]=="0"),"Arah 0"),
                               "b":next((p["headsign"] for p in group if p["direction_id"]=="1"),"Arah 1")})
            used=set()
            for p in group:
                direction=p["direction_id"]
                if direction in used or not p["geometry"]:continue
                used.add(direction)
                segment_json.append({"id":uid,"s":"GTFS","d":"A" if direction=="0" else "B" if direction=="1" else "BOTH",
                                     "g":simplify(p["geometry"],24,700)})
            full_patterns[uid]=group
        stop_routes=collections.defaultdict(set)
        for rid,ids in linked_stops.items():
            for sid in ids:
                if sid in stop_map:stop_routes[sid].add("TJ_"+rid)
        stop_json=[]
        for sid,names in sorted(stop_routes.items()):
            lon,lat,name=stop_map[sid]
            stop_json.append({"id":"TJSTOP_"+sid,"stopId":sid,"n":name or sid,"m":"TJ",
                              "s":"GTFS","l":sorted(names),"c":[lon,lat],"d":"","integrasi":""})
        meta={"source":"GTFS PT Transportasi Jakarta","url":source_url,"captured_date":date,"sha256":digest,
              "routes":len(route_json),"trips":len(trips),"stops":len(stop_json),
              "route_patterns":sum(len(g) for g in full_patterns.values()),"shapes":len(shape_map),
              "routes_without_geometry":[r["gtfs_route_id"] for r in route_json if not r["has_shape"]],
              "routes_without_trips":[r["gtfs_route_id"] for r in route_json if not r["trip_count"]],
              "note":"All entries in routes.txt included; a GTFS listing does not confirm live operation."}
        out=pathlib.Path(output);out.mkdir(parents=True,exist_ok=True)
        for filename,data in [
          ("transjakarta-index.json",{"meta":meta,"routes":route_json,"segments":segment_json,"stops":stop_json}),
          ("transjakarta-patterns.json",{"meta":meta,"patterns":full_patterns}),
          ("transjakarta-manifest.json",meta),
        ]:
            (out/filename).write_text(json.dumps(data,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
        print(json.dumps(meta,ensure_ascii=False,indent=2))
        return meta

def main():
    p=argparse.ArgumentParser();p.add_argument("--zip");p.add_argument("--output-dir",default="petalintas/data")
    p.add_argument("--url",default=SOURCE)
    p.add_argument("--date",default=datetime.datetime.now(datetime.timezone.utc).date().isoformat())
    a=p.parse_args()
    if a.zip: file=pathlib.Path(a.zip)
    else:
        req=urllib.request.Request(a.url,headers={"User-Agent":"PetaLintas-GTFS-Importer/1.0","Accept":"application/zip"})
        with urllib.request.urlopen(req,timeout=80) as res:data=res.read(160_000_001)
        if len(data)>160_000_000:raise ValueError("GTFS ZIP exceeds limit")
        file=pathlib.Path("/tmp/petalintas-official-gtfs.zip");file.write_bytes(data)
    build(file,a.output_dir,a.url,a.date)

if __name__=="__main__":
    main()
