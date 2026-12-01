(() => {
"use strict";
const $=id=>document.getElementById(id);
const sheet=$("sheet"),body=$("sheetBody"),search=$("search"),results=$("searchResults"),meta=$("metaText");
const DEFAULT_CENTER=[-6.235,106.840],DEFAULT_ZOOM=11;
const STATUSES=["Eksisting","Dalam Pembangunan","Rencana","Usulan","Skenario","Nonaktif"];
const MODES=["ALL","BRT","MRT","LRT","KRL"];
const state={data:null,mode:"ALL",status:"Eksisting",line:null,dir:"ALL",stop:null,view:"summary",beforeNotice:"summary"};
let map,tiles,segmentLayers=[],stopLayers=[],lineById=new Map(),selectedMarker=null,activeFetch=null;
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const statusClass=s=>s==="Eksisting"?"status-tag":"status-tag planned";
const niceDir=x=>String(x||"").replace(/^BRT_\d+:/,"").replaceAll(" / ","/").trim();
const routeName=r=>r?.name||r?.id||"Lin";
const routeColor=r=>(r?.color&&/^#[0-9a-fA-F]{6}$/.test(r.color))?r.color:"#087f8c";

/* Identitas lin PetaLintas: kode dari ID dataset, bukan logo resmi operator. */
function lineBadgeCode(r){
  if(!r)return "—";
  if(r.mode==="BRT"){
    const match=/^BRT_(\d+)$/.exec(r.id||"");
    return match?String(Number(match[1])):"BRT";
  }
  const suffix=String(r.id||"").split("_").pop();
  return /^[A-Z0-9]{1,3}$/.test(suffix)?suffix:r.mode.slice(0,2);
}
function badgeForeground(bg){
  const rgb=[1,3,5].map(i=>parseInt(bg.slice(i,i+2),16)/255);
  const linear=rgb.map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  const luminance=.2126*linear[0]+.7152*linear[1]+.0722*linear[2];
  return luminance>.179?"#102b3a":"#ffffff";
}
function lineBadge(r,extraClass=""){
  const color=routeColor(r),code=lineBadgeCode(r);
  return '<span class="line-badge '+extraClass+'" style="background:'+color+';color:'+badgeForeground(color)+'" aria-label="Kode lin '+esc(code)+'">'+esc(code)+'</span>';
}
const lineMatches=(r)=>r && (state.mode==="ALL"||r.mode===state.mode) && (state.status==="ALL"||r.statuses.includes(state.status));
const stopMatches=s=>(state.mode==="ALL"||s.m===state.mode)&&(state.status==="ALL"||s.s===state.status)&&(state.line===null||s.l.includes(state.line));
const segmentMatches=s=>(state.mode==="ALL"||lineById.get(s.id)?.mode===state.mode)&&(state.status==="ALL"||s.s===state.status);
function fitBounds(bounds,maxZoom=13){
  if(!map||!bounds?.isValid())return;
  const h=map.getSize().y,top=Math.min(135,Math.round(h*.32)),bottom=Math.min(sheet.getBoundingClientRect().height+30,Math.round(h*.5));
  map.fitBounds(bounds.pad(.07),{paddingTopLeft:[20,top],paddingBottomRight:[20,bottom],maxZoom,animate:false});
}
function updateMeta(){
  if(!state.data)return;
  let visibleLines=state.data.routes.filter(lineMatches).length;
  let mode=state.mode==="ALL"?"Semua moda":state.mode;
  let label=state.status==="ALL"?"Semua status":state.status;
  meta.textContent=visibleLines+" lin · "+mode+" · "+label;
}
function setMode(mode){
  if(!MODES.includes(mode))return;
  state.mode=mode;
  if(state.line && !lineMatches(lineById.get(state.line))){state.line=null;state.dir="ALL"}
  if(state.stop && !stopMatches(state.stop))state.stop=null;
  $("modes").querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===mode)));
  updateLayers();
  if(state.view==="stop" && !state.stop)state.view="summary";
  renderSheet();
}
function setStatus(status){
  if(status!=="ALL"&&!STATUSES.includes(status))return;
  state.status=status;
  if(state.line && !lineMatches(lineById.get(state.line))){state.line=null;state.dir="ALL"}
  if(state.stop && !stopMatches(state.stop))state.stop=null;
  updateLayers();
  state.view="summary";
  renderSheet();
}
function chooseLine(id){
  const r=lineById.get(id);if(!r)return;
  if(state.mode!=="ALL" && state.mode!==r.mode)state.mode=r.mode;
  if(state.status!=="ALL"&&!r.statuses.includes(state.status))state.status=r.statuses[0]||"ALL";
  state.line=id;state.dir="ALL";state.stop=null;state.view="summary";
  document.querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===state.mode)));
  updateLayers();
  const bounds=L.latLngBounds([]);
  segmentLayers.filter(x=>x.info.id===id && segmentMatches(x.info)).forEach(x=>bounds.extend(x.layer.getBounds()));
  fitBounds(bounds,14);renderSheet();clearSearch();
}
function chooseDirection(d){
  state.dir=d;updateLayers();renderSheet();
  let bounds=L.latLngBounds([]);
  segmentLayers.filter(x=>x.info.id===state.line && segmentMatches(x.info) && directionMatches(x.info)).forEach(x=>bounds.extend(x.layer.getBounds()));
  fitBounds(bounds,14);
}
function directionMatches(s){return state.line!==s.id||state.dir==="ALL"||!s.d||s.d==="BOTH"||s.d===state.dir}
function selectStop(s){
  if(!s)return;
  state.stop=s;state.view="stop";
  if(state.mode!=="ALL"&&state.mode!==s.m)state.mode=s.m;
  if(state.status!=="ALL"&&state.status!==s.s)state.status=s.s;
  if(state.line&&!s.l.includes(state.line)){state.line=null;state.dir="ALL"}
  $("modes").querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===state.mode)));
  updateLayers();renderSheet();clearSearch();
  map.setView([s.c[1],s.c[0]],Math.max(map.getZoom(),16),{animate:false});
  // Pan towards the visible region, above the sheet and below the search controls.
  requestAnimationFrame(()=>{
    if(state.stop!==s)return;
    const h=map.getSize().y,stageTop=$("map").getBoundingClientRect().top;
    const searchBottom=$("modes").getBoundingClientRect().bottom-stageTop+15;
    const visibleBottom=h-sheet.getBoundingClientRect().height-14;
    const desired=(searchBottom+Math.max(searchBottom+16,visibleBottom))/2;
    const offset=Math.max(-h*.20,Math.min(h*.4,h/2-desired));
    if(Math.abs(offset)>4)map.panBy([0,offset],{animate:false});
  });
}
function clearSearch(){
  search.value="";results.hidden=true;results.innerHTML="";$("clearSearch").hidden=true;
}
function renderSearch(){
  const q=search.value.trim().toLocaleLowerCase("id-ID");$("clearSearch").hidden=!q;
  if(q.length<2||!state.data){results.hidden=true;results.innerHTML="";return}
  const lines=state.data.routes.filter(r=>(routeName(r)+" "+r.id+" "+r.operator).toLocaleLowerCase("id-ID").includes(q)).slice(0,5);
  const stops=state.data.stops.filter(s=>(s.n+" "+s.stopId).toLocaleLowerCase("id-ID").includes(q)).slice(0,7);
  results.hidden=false;
  results.innerHTML=lines.map(r=>'<button class="search-row" data-search-line="'+esc(r.id)+'" role="option">'+lineBadge(r,"search-badge")+'<span><strong>'+esc(routeName(r))+'</strong><small>'+esc(r.mode)+" · "+esc(r.statuses.join(", "))+'</small></span></button>').join("")+
   stops.map(s=>'<button class="search-row" data-search-stop="'+esc(s.id)+'" role="option"><span class="search-type">'+esc(s.m)+'</span><span><strong>'+esc(s.n)+'</strong><small>'+esc(s.s)+'</small></span></button>').join("")+
   (!lines.length&&!stops.length?'<div class="note">Tidak ditemukan. Coba kata kunci lain.</div>':"");
}
function cleanIntegration(x){
  if(!x)return[];
  const labels=String(x).split(";").map(part=>{
    const i=part.indexOf(":");if(i<0)return "";
    const code=part.slice(0,i).trim(),name=part.slice(i+1).trim();if(!name)return "";
    const type=/^MRT/.test(code)?"MRT":/^LRT/.test(code)?"LRT":/^KRL/.test(code)?"KRL":/^BRT/.test(code)?"Transjakarta":code==="TERMINAL"?"Terminal":"";
    return type==="Terminal" && /^Terminal\b/i.test(name)?name:(type?type+" · "+name:name);
  }).filter(Boolean);
  return [...new Set(labels)].slice(0,8);
}
const MODE_ORDER=["BRT","MRT","LRT","KRL"];
const collapsedRouteGroups=new Set();
function numericBrtCode(route){
  const id=String(route?.id||"");
  const match=/^BRT_(\\d+)(?:_|$)/.exec(id);
  return match?Number(match[1]):Number.POSITIVE_INFINITY;
}
function compareRoutes(a,b){
  const groupDiff=MODE_ORDER.indexOf(a.mode)-MODE_ORDER.indexOf(b.mode);
  if(groupDiff)return groupDiff;
  if(a.mode==="BRT"){
    const diff=numericBrtCode(a)-numericBrtCode(b);
    if(!Number.isNaN(diff)&&diff!==0)return diff;
  }
  return routeName(a).localeCompare(routeName(b),"id",{numeric:true})||a.id.localeCompare(b.id,"id");
}
function visibleRoutes(){return state.data?.routes.filter(lineMatches).sort(compareRoutes)||[]}
function renderSheet(){
  if(!state.data){body.innerHTML='<div class="eyebrow">PetaLintas 2.0</div><h2 class="sheet-title">Memuat peta...</h2><p class="sheet-description">Menyiapkan jaringan transportasi.</p>';return}
  sheet.classList.toggle("tall",["routes","stops","filters","notice"].includes(state.view));
  $("sheetHandle").setAttribute("aria-expanded",String(sheet.classList.contains("tall")));
  const routes=visibleRoutes(), r=state.line?lineById.get(state.line):null;
  let h="";
  if(state.view==="summary"){
    const heading=r?'<div class="route-heading">'+lineBadge(r,"line-badge-featured")+'<div class="route-heading-copy"><div class="eyebrow">LIN TERPILIH</div><h2 class="sheet-title">'+esc(routeName(r))+'</h2></div></div>':'<div class="route-heading-copy"><div class="eyebrow">JELAJAHI JARINGAN</div><h2 class="sheet-title">Peta Transportasi</h2></div>';
    const tag=r?(state.status!=="ALL"&&r.statuses.includes(state.status)?state.status:r.statuses[0]):(state.mode==="ALL"?"Semua moda":state.mode);
    h='<div class="sheet-header">'+heading+'<span class="'+statusClass(r?tag:state.status)+'">'+esc(tag)+'</span></div>';
    h+='<p class="sheet-description">'+(r?esc(r.operator)+" · "+esc(r.statuses.join(", ")):esc(routes.length)+" lin tersedia · "+esc(state.status==="ALL"?"Semua status":state.status))+'</p>';
    if(r && r.mode==="BRT"){
      const hasA=segmentLayers.some(x=>x.info.id===r.id&&x.info.d==="A"),hasB=segmentLayers.some(x=>x.info.id===r.id&&x.info.d==="B");
      if(hasA&&hasB){
        h+='<div class="eyebrow">ARAH PERJALANAN</div><div class="pill-row"><button class="small-pill" data-dir="ALL" aria-pressed="'+(state.dir==="ALL")+'">Dua arah</button>';
        h+='<button class="small-pill" data-dir="A" aria-pressed="'+(state.dir==="A")+'">'+esc(r.a||"Arah A")+'</button>';
        h+='<button class="small-pill" data-dir="B" aria-pressed="'+(state.dir==="B")+'">'+esc(r.b||"Arah B")+'</button></div>';
      }
    }
    h+='<div class="buttons"><button class="button primary" data-action="routes">'+(r?"Ganti lin":"Pilih lin")+'</button><button class="button" data-action="'+(r?"clear":"filters")+'">'+(r?"Semua jaringan":"Filter status")+'</button></div>';
  }else if(state.view==="routes"){
    h='<div class="sheet-header"><div><div class="eyebrow">DAFTAR JARINGAN</div><h2 class="sheet-title">Pilih lin</h2></div><button class="button" data-action="summary">Tutup</button></div>';
    h+='<p class="sheet-description">'+routes.length+' lin sesuai filter '+esc(state.status==="ALL"?"semua status":state.status)+'. Pilih untuk menonjolkan trase.</p><div class="sheet-list">';
    MODE_ORDER.forEach(mode=>{
      const group=routes.filter(x=>x.mode===mode);
      if(!group.length)return;
      const expanded=!collapsedRouteGroups.has(mode);
      h+='<section class="route-group" aria-label="Jaringan '+esc(mode)+'"><button class="route-group-toggle" data-group="'+esc(mode)+'" aria-expanded="'+expanded+'" aria-controls="route-group-'+esc(mode)+'"><span class="route-group-name">'+esc(mode)+'</span><span class="route-group-count">'+group.length+' lin</span><span class="route-group-arrow" aria-hidden="true">'+(expanded?'⌄':'›')+'</span></button>';
      h+='<div id="route-group-'+esc(mode)+'" class="route-group-items" '+(expanded?'':'hidden')+'>';
      if(expanded)group.forEach(x=>{h+='<button class="list-row" data-line="'+esc(x.id)+'">'+lineBadge(x)+'<span><strong>'+esc(routeName(x))+'</strong><small>'+esc(x.mode)+' · '+esc(x.statuses.join(", "))+'</small></span><span class="end">›</span></button>'});
      h+='</div></section>';
    });
    h+='</div>';
    if(!routes.length)h+='<div class="note">Belum ada lin dengan kombinasi filter ini. Coba status lain.</div>';
  }else if(state.view==="filters"){
    h='<div class="sheet-header"><div><div class="eyebrow">PENGATURAN PETA</div><h2 class="sheet-title">Filter jaringan</h2></div><button class="button" data-action="summary">Tutup</button></div>';
    h+='<p class="sheet-description">Pilih status jaringan. Status berlaku pada geometri trase dan titik sesuai atribut sumber.</p><div class="status-list">';
    const options=[["ALL","Semua status"],...STATUSES.map(x=>[x,x])];
    options.forEach(([value,label])=>{h+='<label class="radio-row"><input name="status" type="radio" value="'+esc(value)+'" '+(state.status===value?"checked":"")+'><span>'+esc(label)+'</span></label>'});
    h+='</div><div class="note">Rencana, usulan, dan skenario dibedakan dari jaringan operasional. Data tanpa trase terverifikasi tidak digambarkan sebagai jalur nyata.</div>';
  }else if(state.view==="stop" && state.stop){
    const s=state.stop,labels=cleanIntegration(s.integrasi);
    h='<div class="sheet-header"><div><div class="eyebrow">'+esc(s.m)+' · TITIK TERPILIH</div><h2 class="sheet-title">'+esc(s.n)+'</h2></div><span class="'+statusClass(s.s)+'">'+esc(s.s)+'</span></div>';
    h+='<p class="sheet-description">'+esc(niceDir(s.d)||s.m)+'</p>';
    if(labels.length)h+='<div class="integration-box"><strong>Integrasi yang tercatat</strong>'+labels.map(x=>'<span>'+esc(x)+'</span>').join("")+'<p class="sheet-description" style="margin:9px 0 0">Jalur perpindahan fisik belum diverifikasi.</p></div>';
    h+='<div class="buttons"><button class="button" data-action="summary">Kembali</button><button class="button primary" data-action="stops">Daftar titik</button></div>';
  }else if(state.view==="stops"){
    const l=state.data.stops.filter(stopMatches);
    h='<div class="sheet-header"><div><div class="eyebrow">DAFTAR TITIK</div><h2 class="sheet-title">'+esc(r?routeName(r):"Halte & stasiun")+'</h2></div><button class="button" data-action="summary">Kembali</button></div>';
    h+='<p class="sheet-description">'+l.length+' fitur titik dalam filter. Titik dua arah atau variasi fisik dapat tercatat terpisah.</p><div class="sheet-list">';
    l.sort((a,b)=>a.n.localeCompare(b.n,"id")).slice(0,200).forEach(s=>{h+='<button class="list-row" data-stop="'+esc(s.id)+'"><span class="swatch"></span><span><strong>'+esc(s.n)+'</strong><small>'+esc(s.m)+" · "+esc(s.s)+'</small></span><span class="end">›</span></button>'});
    h+='</div>';
  }else if(state.view==="notice"){
    h='<div class="eyebrow">PETA LINTAS · ROADMAP</div><h2 class="sheet-title">'+esc(state.notice||"Modul berikutnya")+'</h2><p class="sheet-description">Rekonstruksi saat ini difokuskan pada Menu Peta. Modul lain akan dibangun bertahap tanpa menghilangkan posisi dan pilihan peta.</p>';
    h+='<div class="note"><strong>Yang sudah dapat dicoba:</strong> seluruh jaringan, filter moda/status, pemilihan lin, pencarian halte, dan arah trase BRT yang tersedia.</div><div class="buttons"><button class="button primary" data-action="summary">Kembali ke Peta</button></div>';
  }
  body.innerHTML=h;
}
function updateLayers(){
  if(!map||!state.data)return;
  const r=state.line?lineById.get(state.line):null;
  let shownLine=0;
  for(const x of segmentLayers){
    const s=x.info,visible=segmentMatches(s)&&directionMatches(s);
    if(!visible){if(map.hasLayer(x.layer))map.removeLayer(x.layer);continue}
    const selected=r&&r.id===s.id, dim=!!r && !selected;
    x.layer.setStyle({color:routeColor(lineById.get(s.id)),weight:dim?2:selected?5:3.2,opacity:dim?.16:selected?.96:.75,dashArray:s.s==="Eksisting"?null:s.s==="Dalam Pembangunan"?"7 5":"5 7"});
    if(!map.hasLayer(x.layer))x.layer.addTo(map);shownLine++;
  }
  const showStops=map.getZoom()>=13 || !!state.line;
  for(const x of stopLayers){
    const visible=showStops&&stopMatches(x.info),selected=state.stop===x.info;
    if(!visible && !selected){if(map.hasLayer(x.layer))map.removeLayer(x.layer);continue}
    x.layer.setStyle({color:routeColor(lineById.get(x.info.l[0])),radius:selected?8.5:4.5,weight:selected?3:1.6,fillColor:"#fff",fillOpacity:1,opacity:1});
    if(!map.hasLayer(x.layer))x.layer.addTo(map);
  }
  updateMeta();
}
function setView(v){state.view=v;renderSheet()}
function bind(){
  $("modes").addEventListener("click",e=>{const b=e.target.closest("[data-mode]");if(b){clearSearch();setMode(b.dataset.mode)}});
  $("filterButton").addEventListener("click",()=>setView("filters"));
  $("zoomIn").addEventListener("click",()=>map.zoomIn());
  $("zoomOut").addEventListener("click",()=>map.zoomOut());
  $("resetView").addEventListener("click",()=>{state.line=null;state.dir="ALL";state.stop=null;state.mode="ALL";state.status="Eksisting";$("modes").querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode==="ALL")));map.setView(DEFAULT_CENTER,DEFAULT_ZOOM,{animate:false});updateLayers();setView("summary")});
  $("sheetHandle").addEventListener("click",()=>setView(sheet.classList.contains("tall")?"summary":"routes"));
  body.addEventListener("click",e=>{
    const b=e.target.closest("button");if(!b)return;
    if(b.dataset.group){
      const mode=b.dataset.group;
      if(!MODE_ORDER.includes(mode))return;
      const previousScroll=body.scrollTop;
      if(collapsedRouteGroups.has(mode))collapsedRouteGroups.delete(mode);
      else collapsedRouteGroups.add(mode);
      renderSheet();
      body.scrollTop=Math.max(0,Math.min(previousScroll,body.scrollHeight-body.clientHeight));
    }
    else if(b.dataset.line)chooseLine(b.dataset.line);
    else if(b.dataset.stop){const s=state.data.stops.find(x=>x.id===b.dataset.stop);selectStop(s)}
    else if(b.dataset.dir)chooseDirection(b.dataset.dir);
    else if(b.dataset.action==="clear"){state.line=null;state.dir="ALL";state.stop=null;updateLayers();setView("summary")}
    else if(["summary","routes","filters","stops"].includes(b.dataset.action))setView(b.dataset.action);
  });
  body.addEventListener("change",e=>{if(e.target.matches('input[name="status"]'))setStatus(e.target.value)});
  search.addEventListener("input",renderSearch);
  $("clearSearch").addEventListener("click",()=>{clearSearch();search.focus()});
  results.addEventListener("click",e=>{
    const b=e.target.closest("button");if(!b)return;
    if(b.dataset.searchLine)chooseLine(b.dataset.searchLine);
    if(b.dataset.searchStop)selectStop(state.data.stops.find(x=>x.id===b.dataset.searchStop));
  });
  document.addEventListener("keydown",e=>{if(e.key==="Escape")clearSearch()});
  document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>{
    document.querySelectorAll("[data-tab]").forEach(x=>x.setAttribute("aria-current",x===b?"page":"false"));
    if(b.dataset.tab==="Peta")setView("summary");
    else if(b.dataset.tab==="Jaringan"){setView("routes")}
    else {state.notice=b.dataset.tab;setView("notice")}
  }));
  map.on("zoomend",updateLayers);
}
async function init(){
  renderSheet();
  if(!window.L){body.innerHTML='<h2 class="sheet-title">Peta tidak dapat dimuat</h2><p class="sheet-description">Periksa koneksi internet.</p>';return}
  map=L.map("map",{zoomControl:false,preferCanvas:true,attributionControl:true}).setView(DEFAULT_CENTER,DEFAULT_ZOOM);
  tiles=L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',className:"map-muted"}).addTo(map);
  bind();
  try{
    activeFetch=fetch("./data/petalintas-v2-peta.json");
    const response=await activeFetch;if(!response.ok)throw new Error("HTTP "+response.status);
    const d=await response.json();
    if(!Array.isArray(d.routes)||!Array.isArray(d.segments)||!Array.isArray(d.stops))throw Error("Skema data tidak sesuai");
    state.data=d;lineById=new Map(d.routes.map(x=>[x.id,x]));
    const renderer=L.canvas({padding:.25});
    segmentLayers=d.segments.map(s=>({info:s,layer:L.polyline(s.g.map(c=>[c[1],c[0]]),{renderer,interactive:false,lineCap:"round",lineJoin:"round"})}));
    stopLayers=d.stops.map(s=>{
      const layer=L.circleMarker([s.c[1],s.c[0]],{renderer,radius:4.5,weight:1.6,color:"#193650",fillColor:"#fff",fillOpacity:1});
      layer.on("click",()=>selectStop(s));
      return{info:s,layer};
    });
    updateLayers();renderSheet();
    window.__petalintasPilot={getState:()=>({mode:state.mode,status:state.status,line:state.line,dir:state.dir,view:state.view}),dataCounts:()=>({routes:d.routes.length,segments:d.segments.length,stops:d.stops.length})};
  }catch(err){
    meta.textContent="Data tidak dapat dimuat";
    body.innerHTML='<h2 class="sheet-title">Peta belum tersedia</h2><p class="sheet-description">Gagal memuat data jaringan. Periksa koneksi dan muat ulang halaman.</p>';
    console.warn("PetaLintas V2 map data:",err);
  }
}
init();
})();