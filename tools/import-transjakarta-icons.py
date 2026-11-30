#!/usr/bin/env python3
"""Archive open-licensed Transjakarta route icons; NEVER activate routes."""
import os, re, json, time, html, struct, hashlib, urllib.request, urllib.parse
from pathlib import Path
from datetime import datetime, timezone

API="https://commons.wikimedia.org/w/api.php"
UA={"User-Agent":"WebGIS-Jabodetabek/1.0 (icon-source audit; https://github.com/itskindamia/webgis-transportasi-jabodetabek)"}
DEST=Path("assets/lines/transjakarta-reserve")
PNG=b"\x89PNG\r\n\x1a\n"

def retrieve(url):
    last=None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=35) as res:
                return res.read(500_000)
        except Exception as exc:
            last=exc
            print("retry:",url[:90],str(exc),flush=True)
            time.sleep(2+attempt*3)
    raise RuntimeError(str(last))

def api(**kwargs):
    args={"format":"json","formatversion":"2",**kwargs}
    return json.loads(retrieve(API+"?"+urllib.parse.urlencode(args)))

def clean(text):
    return html.unescape(re.sub(r"<[^>]+>","",str(text or ""))).strip()

def classify(title):
    name=title.removeprefix("File:")
    m=re.fullmatch(r"TransJakarta BRT Corridor (\d+) Icon\.png",name,re.I)
    if m and 1<=int(m[1])<=14:
        num=str(int(m[1]))
        return "BRT_MAIN",num,Path("assets/lines/transjakarta-"+num+".png")
    for prefix,cat,out in [
        ("Transjakarta BRT Route ","BRT_OTHER","brt-"),
        ("Transjakarta Non-BRT Route ","NON_BRT","non-brt-")
    ]:
        if name.lower().startswith(prefix.lower()) and name.lower().endswith(" icon.png"):
            code=name[len(prefix):-len(" Icon.png")].upper()
            if re.fullmatch(r"[A-Z0-9]{1,8}",code):
                return cat,code,DEST/(out+code.lower()+".png")
    return None

def main():
    files=[]; continuation={}
    while True:
        resp=api(action="query",list="categorymembers",cmtitle="Category:TransJakarta_icons",
                 cmtype="file",cmlimit="max",**continuation)
        files.extend(x["title"] for x in resp["query"]["categorymembers"])
        continuation=resp.get("continue",{})
        if not continuation: break
    picks=[]
    for title in sorted(set(files)):
        item=classify(title)
        if item: picks.append((title,*item))
    print("discovered",len(picks),"route images",flush=True)
    if len({code for _,kind,code,_ in picks if kind=="BRT_MAIN"})!=14:
        raise RuntimeError("Incomplete source listing for BRT 1-14")
    info={}
    for i in range(0,len(picks),25):
        pages=api(action="query",prop="imageinfo",titles="|".join(x[0] for x in picks[i:i+25]),
                  iiprop="url|size|sha1|extmetadata",iiurlwidth=320)["query"]["pages"]
        for p in pages:
            if p.get("imageinfo"): info[p["title"]]=p["imageinfo"][0]
    DEST.mkdir(parents=True,exist_ok=True)
    added=0; existing=0; skips=[]; catalog=[]
    for idx,(title,kind,code,path) in enumerate(picks):
        entry=info.get(title)
        if not entry:
            skips.append(title+": missing imageinfo");continue
        ext=entry.get("extmetadata",{})
        get=lambda k: clean(ext.get(k,{}).get("value",""))
        license_name=get("LicenseShortName")
        joined=(license_name+" "+get("UsageTerms")).lower()
        permitted=("public domain" in joined or "cc0" in joined
                   or "cc by" in joined or "creative commons attribution" in joined
                   or "pd-shape" in joined)
        if not permitted or any(x in joined for x in ["fair use","non-free","all rights reserved"]):
            skips.append(title+": unsupported license "+license_name);continue
        metadata={
            "code":code,"type":kind,"path":str(path),"source":"https://commons.wikimedia.org/wiki/"+urllib.parse.quote(title.replace(" ","_"),safe=":/()"),
            "author":get("Artist")[:200],"license":license_name,"license_url":get("LicenseUrl"),
            "source_sha1":entry.get("sha1",""),"reference_only":True
        }
        if path.exists():
            existing+=1; metadata["preexisting"]=True
        else:
            url=entry.get("thumburl") or entry.get("url","")
            host=urllib.parse.urlparse(url).hostname or ""
            if not host.endswith(".wikimedia.org") or not url.startswith("https://"):
                skips.append(title+": unexpected download host");continue
            try:
                raw=retrieve(url)
                if len(raw)>350_000 or raw[:8]!=PNG: raise ValueError("invalid PNG or size")
                width,height=struct.unpack(">II",raw[16:24])
                if not 10<=width<=1024 or not 10<=height<=1024: raise ValueError("invalid dimensions")
                path.parent.mkdir(parents=True,exist_ok=True)
                path.write_bytes(raw)
                metadata.update({"width":width,"height":height,"sha256":hashlib.sha256(raw).hexdigest(),"download_url":url})
                added+=1
            except Exception as exc:
                skips.append(title+": "+str(exc));continue
        catalog.append(metadata)
        if idx%20==0: print("processed",idx,"new",added,flush=True)
    if {x["code"] for x in catalog if x["type"]=="BRT_MAIN"}!=set(map(str,range(1,15))):
        raise RuntimeError("BRT 1-14 not complete; abort automatic commit")
    if added<11: raise RuntimeError("Too few newly downloaded icons: "+str(added))
    manifest={
        "source":"https://commons.wikimedia.org/wiki/Category:TransJakarta_icons",
        "date_utc":datetime.now(timezone.utc).isoformat(),
        "reference_only":True,"new":added,"preexisting":existing,"skipped":skips,
        "assets":sorted(catalog,key=lambda a:(a["type"],a["code"]))
    }
    (DEST/"manifest.json").write_text(json.dumps(manifest,indent=2,ensure_ascii=False)+"\n")
    md=[
        "# Transjakarta icon reserve",
        "",
        "The files below are spare assets for future WebGIS route additions, not proof of currently operating service.",
        "No runtime import, new route feature, or GeoJSON change is included.",
        "Existing corridor icons 5, 7 and 11 are preserved.",
        "",
        "Source: https://commons.wikimedia.org/wiki/Category:TransJakarta_icons",
        "Per-file license, credit and source page: assets/lines/transjakarta-reserve/manifest.json",
        "",
        "- BRT 1-14: assets/lines/transjakarta-N.png",
        "- BRT variants: assets/lines/transjakarta-reserve/brt-CODE.png",
        "- Non-BRT variants: assets/lines/transjakarta-reserve/non-brt-CODE.png",
        "",
        "Numbers as imported: "+str(len(catalog))+" (new "+str(added)+", preexisting "+str(existing)+").",
        "Skipped/unavailable items are recorded in the manifest.",
        "Verify route geometry and present-day operation against operator sources before activating any future service."
    ]
    Path("docs/transjakarta-icon-library.md").write_text("\n".join(md)+"\n")
    print("RESULT",json.dumps({"new":added,"previous":existing,"catalog":len(catalog),"skipped":len(skips)}),flush=True)

if __name__=="__main__":
    main()
