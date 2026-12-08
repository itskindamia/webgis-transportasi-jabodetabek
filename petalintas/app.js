(() => {
"use strict";
const $=id=>document.getElementById(id);
const isDesktopWeb=()=>document.body.classList.contains("petalintas-site") && window.matchMedia("(min-width:1024px)").matches;
const desktopSidebarWidth=()=>document.body.classList.contains("web-sidebar-collapsed")?0:$("sheet").getBoundingClientRect().width;
const sheet=$("sheet"),body=$("sheetBody"),search=$("search"),results=$("searchResults"),meta=$("metaText");
const DEFAULT_CENTER=[-6.235,106.840],DEFAULT_ZOOM=11;
const STATUSES=["GTFS","Eksisting","Dalam Pembangunan","Rencana","Usulan","Skenario","Nonaktif"];
const MODES=["ALL","TJ","MRT","LRT","KRL"];
const state={data:null,mode:"ALL",status:"ALL",line:null,dir:"ALL",stop:null,view:"summary",beforeNotice:"summary"};
let map,tiles,segmentLayers=[],stopLayers=[],lineById=new Map(),selectedMarker=null,activeFetch=null;
let gtfsPatterns=null,gtfsPatternPromise=null,gtfsPatternError="",activePattern=null,patternLayer=null;
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const statusClass=s=>s==="Eksisting"?"status-tag":"status-tag planned";
const niceDir=x=>String(x||"").replace(/^BRT_\d+:/,"").replaceAll(" / ","/").trim();
const routeName=r=>r?.name||r?.id||"Lin";
const routeColor=r=>(r?.color&&/^#[0-9a-fA-F]{6}$/.test(r.color))?r.color:"#087f8c";

/* Identitas lin PetaLintas: kode dari ID dataset, bukan logo resmi operator. */
function lineBadgeCode(r){
  if(!r)return "—";
  if(r.mode==="TJ")return String(r.short_name||r.gtfs_route_id||"TJ").slice(0,8);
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
  if(isDesktopWeb()){
    const sidebar=desktopSidebarWidth();
    map.fitBounds(bounds.pad(.07),{
      paddingTopLeft:[sidebar+32,76],paddingBottomRight:[36,36],
      maxZoom,animate:false
    });
    return;
  }
  const h=map.getSize().y,top=Math.min(135,Math.round(h*.32)),bottom=Math.min(sheet.getBoundingClientRect().height+30,Math.round(h*.5));
  map.fitBounds(bounds.pad(.07),{paddingTopLeft:[20,top],paddingBottomRight:[20,bottom],maxZoom,animate:false});
}
function updateMeta(){
  if(!state.data)return;
  let visibleLines=state.data.routes.filter(lineMatches).length;
  let mode=state.mode==="ALL"?"Semua moda":state.mode==="TJ"?"Transjakarta":state.mode;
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
function clearGtfsPattern(){
  if(patternLayer&&map?.hasLayer(patternLayer))map.removeLayer(patternLayer);
  patternLayer=null;activePattern=null;
}
async function fetchGtfsPatterns(){
  if(gtfsPatterns||gtfsPatternPromise)return gtfsPatternPromise;
  gtfsPatternPromise=(async()=>{
    try{
      const response=await fetch("../petalintas/data/transjakarta-patterns.json");
      if(!response.ok)throw new Error("HTTP "+response.status);
      const data=await response.json();
      if(!data.patterns)throw new Error("Missing pattern index");
      gtfsPatterns=data;gtfsPatternError="";
    }catch(err){gtfsPatternError="Detail variasi rute tidak dapat dimuat";console.warn(err)}
    finally{gtfsPatternPromise=null;renderSheet()}
  })();
  return gtfsPatternPromise;
}
function chooseGtfsPattern(index){
  const r=lineById.get(state.line),patterns=gtfsPatterns?.patterns?.[state.line];
  const pattern=patterns?.[index];
  if(!r||r.mode!=="TJ"||!pattern||!Array.isArray(pattern.geometry)||pattern.geometry.length<2)return;
  clearGtfsPattern();
  activePattern=index;
  patternLayer=L.polyline(pattern.geometry.map(c=>[c[1],c[0]]),{
    color:routeColor(r),weight:7,opacity:.97,interactive:false,lineCap:"round",lineJoin:"round"
  }).addTo(map);
  fitBounds(patternLayer.getBounds(),15);
  renderSheet();
}

function chooseLine(id){
  const r=lineById.get(id);if(!r)return;
  clearGtfsPattern();
  if(state.mode!=="ALL" && state.mode!==r.mode)state.mode=r.mode;
  if(state.status!=="ALL"&&!r.statuses.includes(state.status))state.status=r.statuses[0]||"ALL";
  state.line=id;state.dir="ALL";state.stop=null;state.view="summary";
  document.querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===state.mode)));
  updateLayers();
  const bounds=L.latLngBounds([]);
  segmentLayers.filter(x=>x.info.id===id && segmentMatches(x.info)).forEach(x=>bounds.extend(x.layer.getBounds()));
  fitBounds(bounds,14);renderSheet();clearSearch();
  if(r.mode==="TJ")void fetchGtfsPatterns();
}
function chooseDirection(d){
  clearGtfsPattern();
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
    if(isDesktopWeb()){
      const sidebar=desktopSidebarWidth();
      if(sidebar>0)map.panBy([-sidebar/2,0],{animate:false});
      return;
    }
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
const MODE_ORDER=["TJ","MRT","LRT","KRL"];
const collapsedRouteGroups=new Set();
function numericBrtCode(route){
  const id=String(route?.id||"");
  const match=/^BRT_(\d+)(?:_|$)/.exec(id);
  return match?Number(match[1]):Number.POSITIVE_INFINITY;
}
function compareRoutes(a,b){
  const groupDiff=MODE_ORDER.indexOf(a.mode)-MODE_ORDER.indexOf(b.mode);
  if(groupDiff)return groupDiff;
  if(a.mode==="TJ"){
    const codeA=String(a.short_name||a.gtfs_route_id||a.id),codeB=String(b.short_name||b.gtfs_route_id||b.id);
    const order=codeA.localeCompare(codeB,"id",{numeric:true});if(order)return order;
  }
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
    if(r && (r.mode==="TJ"||r.mode==="BRT")){
      const hasA=segmentLayers.some(x=>x.info.id===r.id&&x.info.d==="A"),hasB=segmentLayers.some(x=>x.info.id===r.id&&x.info.d==="B");
      if(hasA&&hasB){
        h+='<div class="eyebrow">ARAH PERJALANAN</div><div class="pill-row"><button class="small-pill" data-dir="ALL" aria-pressed="'+(state.dir==="ALL")+'">Dua arah</button>';
        h+='<button class="small-pill" data-dir="A" aria-pressed="'+(state.dir==="A")+'">'+esc(r.a||"Arah A")+'</button>';
        h+='<button class="small-pill" data-dir="B" aria-pressed="'+(state.dir==="B")+'">'+esc(r.b||"Arah B")+'</button></div>';
      }
    }
    h+='<div class="buttons"><button class="button primary" data-action="routes">'+(r?"Ganti lin":"Pilih lin")+'</button><button class="button" data-action="'+(r?"clear":"filters")+'">'+(r?"Semua jaringan":"Filter status")+'</button></div>';
    if(r?.mode==="TJ"){
      h+='<section class="gtfs-pattern-panel"><div class="eyebrow">POLA LAYANAN GTFS</div>'+
          '<p class="sheet-description">Kategori feed: '+esc(r.category)+'. Tercatat '+r.pattern_count+' pola perjalanan; tidak semuanya selalu beroperasi pada hari yang sama.</p>';
      const patterns=gtfsPatterns?.patterns?.[r.id];
      if(!patterns){
        h+='<p class="sheet-description">'+(gtfsPatternError?esc(gtfsPatternError):"Memuat pola perjalanan…")+'</p>';
        if(gtfsPatternError)h+='<button class="button" data-action="retry-gtfs-patterns">Coba lagi</button>';
      }else{
        h+='<div class="gtfs-pattern-list">';
        patterns.forEach((p,i)=>{
          const dir=p.direction_id==="0"?"Arah 0":p.direction_id==="1"?"Arah 1":"Arah lain";
          h+='<button class="gtfs-pattern-button" data-pattern="'+i+'" aria-pressed="'+(activePattern===i)+'"'+(!p.geometry.length?' disabled':'')+'><span><strong>'+esc(p.headsign||dir)+'</strong><small>'+esc(dir)+' · '+p.trips+' perjalanan dalam feed · '+p.stop_times.length+' titik</small></span><span aria-hidden="true">'+(activePattern===i?"✓":"›")+'</span></button>';
        });
        h+='</div>';
        if(activePattern!==null&&patterns[activePattern]){
          const chosen=patterns[activePattern];
          h+='<details class="gtfs-stop-sequence"><summary>Urutan pemberhentian ('+chosen.stop_times.length+')</summary><ol>';
          chosen.stop_times.forEach(item=>{
            const sid=item[0],stop=state.data.stops.find(x=>x.id==="TJSTOP_"+sid);
            h+='<li><button data-gtfs-stop="'+esc(sid)+'">'+esc(stop?.n||sid)+'</button></li>';
          });
          h+='</ol></details>';
        }
      }
      h+='</section>';
    }
  }else if(state.view==="routes"){
    h='<div class="sheet-header"><div><div class="eyebrow">DAFTAR JARINGAN</div><h2 class="sheet-title">Pilih lin</h2></div><button class="button" data-action="summary">Tutup</button></div>';
    h+='<p class="sheet-description">'+routes.length+' lin sesuai filter '+esc(state.status==="ALL"?"semua status":state.status)+'. Pilih untuk menonjolkan trase.</p><div class="sheet-list">';
    MODE_ORDER.forEach(mode=>{
      const group=routes.filter(x=>x.mode===mode);
      if(!group.length)return;
      const expanded=!collapsedRouteGroups.has(mode);
      h+='<section class="route-group" aria-label="Jaringan '+esc(mode)+'"><button class="route-group-toggle" data-group="'+esc(mode)+'" aria-expanded="'+expanded+'" aria-controls="route-group-'+esc(mode)+'"><span class="route-group-name">'+esc(mode==="TJ"?"Transjakarta":mode)+'</span><span class="route-group-count">'+group.length+' lin</span><span class="route-group-arrow" aria-hidden="true">'+(expanded?'⌄':'›')+'</span></button>';
      h+='<div id="route-group-'+esc(mode)+'" class="route-group-items" '+(expanded?'':'hidden')+'>';
      if(expanded)group.forEach(x=>{h+='<button class="list-row" data-line="'+esc(x.id)+'">'+lineBadge(x)+'<span><strong>'+esc(routeName(x))+'</strong><small>'+esc(x.mode==="TJ"?(x.category||"Transjakarta"):x.mode)+' · '+esc(x.statuses.join(", "))+'</small></span><span class="end">›</span></button>'});
      h+='</div></section>';
    });
    h+='</div>';
    if(!routes.length)h+='<div class="note">Belum ada lin dengan kombinasi filter ini. Coba status lain.</div>';
  }else if(state.view==="filters"){
    h='<div class="sheet-header"><div><div class="eyebrow">PENGATURAN PETA</div><h2 class="sheet-title">Filter jaringan</h2></div><button class="button" data-action="summary">Tutup</button></div>';
    h+='<p class="sheet-description">GTFS berarti tercantum dalam feed resmi, bukan konfirmasi layanan sedang aktif. Status lainnya mengikuti data kereta.</p><div class="status-list">';
    const options=[["ALL","Semua status"],...STATUSES.map(x=>[x,x])];
    options.forEach(([value,label])=>{h+='<label class="radio-row"><input name="status" type="radio" value="'+esc(value)+'" '+(state.status===value?"checked":"")+'><span>'+esc(label)+'</span></label>'});
    h+='</div><div class="note">Rencana, usulan, dan skenario dibedakan dari jaringan operasional. Pola bus mengikuti geometri GTFS; layanan aktual tetap perlu dicek di operator.</div>';
  }else if(state.view==="stop" && state.stop){
    const s=state.stop,labels=cleanIntegration(s.integrasi);
    h='<div class="sheet-header"><div><div class="eyebrow">'+esc(s.m)+' · TITIK TERPILIH</div><h2 class="sheet-title">'+esc(s.n)+'</h2></div><span class="'+statusClass(s.s)+'">'+esc(s.s)+'</span></div>';
    h+='<p class="sheet-description">'+esc(niceDir(s.d)||s.m)+'</p>';
    if(labels.length)h+='<div class="integration-box"><strong>Integrasi yang tercatat</strong>'+labels.map(x=>'<span>'+esc(x)+'</span>').join("")+'<p class="sheet-description" style="margin:9px 0 0">Jalur perpindahan fisik belum diverifikasi.</p></div>';
    h+='<div class="buttons"><button class="button" data-action="summary">Kembali</button><button class="button primary" data-action="atlas-profile">Profil Atlas</button></div>';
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
    x.layer.setStyle({color:routeColor(lineById.get(s.id)),weight:dim?2:selected?5:3.2,opacity:dim?.16:selected?.96:.75,dashArray:["Eksisting","GTFS"].includes(s.s)?null:s.s==="Dalam Pembangunan"?"7 5":"5 7"});
    if(!map.hasLayer(x.layer))x.layer.addTo(map);shownLine++;
  }
  const showStops=map.getZoom()>=13 || !!state.line;
  const displayBounds=map.getBounds().pad(.25);
  for(const x of stopLayers){
    const selected=state.stop===x.info;
    const visible=showStops&&stopMatches(x.info)&&displayBounds.contains(x.layer.getLatLng());
    if(!visible && !selected){if(map.hasLayer(x.layer))map.removeLayer(x.layer);continue}
    x.layer.setStyle({color:routeColor(lineById.get(x.info.l[0])),radius:selected?8.5:4.5,weight:selected?3:1.6,fillColor:"#fff",fillOpacity:1,opacity:1});
    if(!map.hasLayer(x.layer))x.layer.addTo(map);
  }
  updateMeta();
}
function setView(v){state.view=v;renderSheet()}

/* Peta, Atlas and Menu have separate tasks. Switching tabs preserves the Leaflet state. */
let activeTab="Peta",atlasScreen="home",atlasQuery="",atlasMode="ALL",atlasStopId="",menuScreen="home";
const atlasPage=$("atlasPage"),menuPage=$("menuPage");
const menuItems=[
  {id:"pengembangan",glyph:"◇",title:"Proyek & Pengembangan",description:"Status jaringan dan pengembangan berdasarkan data",status:"Ringkasan tersedia"},
  {id:"analisis",glyph:"▥",title:"Analisis",description:"Kajian spasial, cakupan layanan, dan skenario",status:"Tahap berikutnya"},
  {id:"data",glyph:"▤",title:"Pusat Data",description:"Dataset, metadata, sumber, dan metodologi",status:"Ringkasan tersedia"},
  {id:"panduan",glyph:"?",title:"Panduan Penggunaan",description:"Cara menelusuri Peta dan membaca Atlas",status:"Panduan tersedia"},
  {id:"tentang",glyph:"ⓘ",title:"Tentang PetaLintas",description:"Identitas, tujuan, dan cakupan platform",status:"Profil tersedia"}
];
function navigateTab(tab){
  if(!["Peta","Atlas","Menu"].includes(tab))return;
  activeTab=tab;
  $("mapStage").hidden=tab!=="Peta";
  atlasPage.hidden=tab!=="Atlas";
  menuPage.hidden=tab!=="Menu";
  $("pilotLabel").textContent="V2 · "+tab.toUpperCase();
  document.querySelectorAll(".bottom-nav [data-tab]").forEach(x=>x.setAttribute("aria-current",x.dataset.tab===tab?"page":"false"));
  if(tab==="Peta"){
    requestAnimationFrame(()=>{if(map){map.invalidateSize({pan:false});updateLayers()}});
  }else if(tab==="Atlas"){
    renderAtlas();
  }else renderMenu();
}
function showAtlasStop(id){
  atlasStopId=id;atlasScreen="facility";navigateTab("Atlas");
}
function openStopOnMap(id){
  const s=state.data?.stops.find(x=>x.id===id);
  if(!s)return;
  navigateTab("Peta");
  requestAnimationFrame(()=>selectStop(s));
}
function atlasBack(label="Kembali",target="home"){
  return '<button class="back-button" data-atlas-nav="'+esc(target)+'" aria-label="'+esc(label)+'">‹ '+esc(label)+'</button>';
}
function sampleFacilityButtons(){
  if(!state.data)return "";
  const samples=[
    state.data.stops.find(x=>x.n==="Blok M BCA"&&x.m==="MRT"),
    state.data.stops.find(x=>x.n==="Blok M"&&x.m==="BRT"),
    state.data.stops.find(x=>x.n==="ASEAN Headquarters"&&x.m==="MRT")
  ].filter(Boolean);
  return samples.map(s=>
    '<button class="atlas-result" data-atlas-stop="'+esc(s.id)+'"><span class="result-code">'+esc(s.m)+'</span><span><strong>'+esc(s.n)+'</strong><small>'+esc(s.m)+' · '+esc(s.s)+'</small></span><span class="result-chevron" aria-hidden="true">›</span></button>'
  ).join("");
}
function atlasUniqueStops(){
  if(!state.data)return[];
  const unique=new Map();
  for(const s of state.data.stops){
    if(atlasMode!=="ALL"&&s.m!==atlasMode)continue;
    if(atlasQuery && !String(s.n+" "+s.stopId+" "+s.m).toLocaleLowerCase("id-ID").includes(atlasQuery.toLocaleLowerCase("id-ID")))continue;
    const key=s.m+"|"+s.n.trim().toLocaleLowerCase("id-ID")+"|"+s.s;
    if(!unique.has(key))unique.set(key,s);
  }
  return [...unique.values()].sort((a,b)=>a.n.localeCompare(b.n,"id",{numeric:true}));
}
function updateAtlasResults(){
  const list=$("atlasResults"),counter=$("atlasResultCount");
  if(!list||!counter)return;
  const all=atlasUniqueStops(),shown=all.slice(0,40);
  counter.textContent=all.length+' nama fasilitas sesuai pencarian';
  list.innerHTML=shown.map(s=>
    '<button class="atlas-result" data-atlas-stop="'+esc(s.id)+'"><span class="result-code">'+esc(s.m)+'</span><span><strong>'+esc(s.n)+'</strong><small>'+esc(s.s)+' · '+esc(s.l.length)+' lin tercatat</small></span><span class="result-chevron" aria-hidden="true">›</span></button>'
  ).join("")+(all.length>40?'<p class="atlas-note">Menampilkan 40 hasil pertama. Persempit pencarian untuk menemukan fasilitas lainnya.</p>':'')+(!all.length?'<p class="atlas-note">Tidak ada fasilitas yang cocok. Periksa nama atau filter moda.</p>':'');
}
function renderAtlas(){
  let h='<div class="content-inner">';
  if(atlasScreen==="home"){
    h+='<section class="atlas-hero"><span class="content-eyebrow">ATLAS PETALINTAS</span><h1>Jelajahi wilayah.<br>Pahami jaringannya.</h1><p>Profil geografis dan infrastruktur transportasi Jabodetabek dari data yang dapat dipublikasikan.</p></section>';
    h+='<button class="atlas-search" data-atlas-nav="facilities" aria-label="Cari halte atau stasiun di Atlas"><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>Cari wilayah atau infrastruktur…</button>';
    h+='<section><div class="atlas-heading"><h2>Jelajahi Atlas</h2><small>2 kategori dapat dicoba</small></div><div class="atlas-categories">';
    h+='<button class="atlas-category" data-atlas-nav="region"><span class="atlas-category-icon">⌖</span><strong>Profil Wilayah</strong><span>Administrasi, profil, dan jaringan wilayah</span></button>';
    h+='<button class="atlas-category" data-atlas-nav="facilities"><span class="atlas-category-icon">▣</span><strong>Infrastruktur</strong><span>Stasiun, halte, dan layanan yang tercatat</span></button>';
    h+='<button class="atlas-category" disabled><span class="atlas-category-icon">⇄</span><strong>Pelayanan Wilayah</strong><span>Lin yang melintas dan berhenti</span><small>Memerlukan batas administrasi</small></button>';
    h+='<button class="atlas-category" disabled><span class="atlas-category-icon">▥</span><strong>Statistik</strong><span>Penduduk dan indikator aksesibilitas</span><small>Dataset publik berikutnya</small></button>';
    h+='</div></section>';
    h+='<section><div class="atlas-heading"><h2>Contoh Profil Wilayah</h2><small>Pratinjau konsep</small></div><button class="atlas-spotlight" data-atlas-nav="region"><span class="spotlight-graphic">⌖</span><span class="spotlight-text"><strong>Kecamatan Kebayoran Baru</strong><span>Jakarta Selatan · Contoh profil dan kaitannya dengan transportasi</span></span><span class="atlas-arrow" aria-hidden="true">›</span></button></section>';
    h+='<p class="atlas-note">Atlas wilayah masih berupa rancangan. Statistik dan daftar fasilitas per kecamatan belum dihitung melalui batas administrasi.</p>';
  }else if(atlasScreen==="region"){
    h+=atlasBack("Atlas","home");
    h+='<section class="atlas-profile-header"><span class="content-eyebrow">ATLAS WILAYAH · CONTOH</span><h1 class="content-title">Kebayoran Baru</h1><p class="content-lead">Kecamatan di Kota Administrasi Jakarta Selatan, Provinsi DKI Jakarta.</p><div class="atlas-meta"><span class="meta-pill">Kecamatan</span><span class="meta-pill">Jakarta Selatan</span></div></section>';
    h+='<section class="info-card"><span class="info-label">Profil Administratif</span><div class="atlas-card-grid"><div class="atlas-stat"><span class="value">—</span><span class="stat-label">Jumlah halte/stasiun</span></div><div class="atlas-stat"><span class="value">—</span><span class="stat-label">Jumlah lin yang melayani</span></div></div><p>Statistik belum dihitung. Untuk hasil yang benar, dataset titik dan trase perlu dioverlay dengan polygon batas kecamatan terverifikasi.</p></section>';
    h+='<section class="info-card"><span class="info-label">Contoh fasilitas sekitar Blok M</span>'+sampleFacilityButtons()+'<p class="atlas-note">Ini contoh fasilitas dari dataset Peta, bukan daftar lengkap atau hasil spatial join Kecamatan Kebayoran Baru.</p></section>';
    h+='<section class="info-card"><strong>Profil wilayah selanjutnya</strong><p>Luas wilayah, populasi, dan indikator transportasi dapat menggunakan data publik setelah sumber, tahun, serta metodologi diverifikasi.</p></section>';
  }else if(atlasScreen==="facilities"){
    h+=atlasBack("Atlas","home");
    h+='<section class="atlas-profile-header"><span class="content-eyebrow">DIREKTORI INFRASTRUKTUR</span><h1 class="content-title">Halte & Stasiun</h1><p class="content-lead">Telusuri titik fasilitas dari GeoJSON WebGIS yang sudah tersedia.</p></section>';
    h+='<input id="atlasFacilitySearch" class="atlas-field" type="search" autocomplete="off" aria-label="Cari halte atau stasiun" placeholder="Cari nama halte atau stasiun…" value="'+esc(atlasQuery)+'">';
    h+='<div class="atlas-selector" aria-label="Filter fasilitas berdasarkan moda">';
    ["ALL","BRT","MRT","LRT","KRL"].forEach(m=>{h+='<button type="button" data-atlas-mode="'+m+'" aria-pressed="'+(atlasMode===m)+'">'+(m==="ALL"?"Semua":m)+'</button>'});
    h+='</div><section><div class="atlas-heading"><h2>Hasil pencarian</h2><small id="atlasResultCount">Memuat…</small></div><div class="atlas-results" id="atlasResults"></div></section>';
    h+='<p class="atlas-note">Fitur titik dapat merepresentasikan arah atau variasi layanan. Daftar ini belum diklasifikasi berdasarkan kecamatan.</p>';
  }else if(atlasScreen==="facility"){
    const s=state.data?.stops.find(x=>x.id===atlasStopId);
    if(!s){atlasScreen="facilities";renderAtlas();return}
    const lines=s.l.map(id=>lineById.get(id)).filter(Boolean);
    h+=atlasBack("Infrastruktur","facilities");
    h+='<section class="atlas-profile-header"><span class="content-eyebrow">PROFIL INFRASTRUKTUR · '+esc(s.m)+'</span><h1 class="content-title">'+esc(s.n)+'</h1><p class="content-lead">Informasi fasilitas berdasarkan atribut titik yang tersedia di PetaLintas.</p><div class="atlas-meta"><span class="meta-pill">'+esc(s.s)+'</span><span class="meta-pill">'+esc(s.m)+'</span></div></section>';
    h+='<section class="info-card"><span class="info-label">Identitas dan jaringan</span><p>Jenis: '+esc(s.m)+' · Status: '+esc(s.s)+'</p><div class="atlas-results">';
    lines.forEach(l=>{h+='<button class="atlas-result" data-atlas-line="'+esc(l.id)+'">'+lineBadge(l,"search-badge")+'<span><strong>'+esc(routeName(l))+'</strong><small>'+esc(l.mode)+' · '+esc(l.statuses.join(", "))+'</small></span><span class="result-chevron" aria-hidden="true">›</span></button>'});
    h+='</div><p class="atlas-note">Alamat kelurahan/kecamatan belum ditampilkan karena belum diverifikasi dengan batas administrasi.</p></section>';
    h+='<button class="atlas-action" data-open-map-stop="'+esc(s.id)+'">Lihat lokasi di Peta ↗</button>';
  }
  atlasPage.innerHTML=h+'</div>';
  if(atlasScreen==="facilities")updateAtlasResults();
}
function renderAboutPage(){return "\n    <button class=\"back-button\" data-menu-nav=\"home\" aria-label=\"Kembali ke Menu\">‹ Menu</button>\n    <section class=\"about-hero\" aria-labelledby=\"about-heading\">\n      <div class=\"about-hero-kicker\">TENTANG PETALINTAS</div>\n      <div class=\"about-symbol\" role=\"img\" aria-label=\"Konsep simbol dua lintasan saling terhubung, belum logo final\">\n        <svg viewBox=\"0 0 220 108\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\">\n          <g fill=\"none\" stroke-width=\"5.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\">\n            <path d=\"M30 81H90Q110 81 110 59V45Q110 23 130 23H190\" stroke=\"#4FC2C5\"/>\n            <path d=\"M30 23H88Q110 23 110 45V59Q110 81 132 81H190\" stroke=\"#F0C26C\"/>\n          </g>\n          <g fill=\"#193650\" stroke=\"#FFFFFF\" stroke-width=\"2.8\">\n            <circle cx=\"30\" cy=\"81\" r=\"6.4\"/><circle cx=\"190\" cy=\"23\" r=\"6.4\"/>\n            <circle cx=\"30\" cy=\"23\" r=\"6.4\"/><circle cx=\"190\" cy=\"81\" r=\"6.4\"/>\n          </g>\n          <circle cx=\"110\" cy=\"52\" r=\"6\" fill=\"#FFFFFF\"/>\n        </svg>\n      </div>\n      <h1 id=\"about-heading\">PetaLintas</h1>\n      <p class=\"about-tagline\">Jelajahi jaringan. Pahami keterhubungan.</p>\n      <div class=\"about-hero-rule\"></div>\n      <p class=\"about-hero-description\">Peta jaringan dan atlas transportasi untuk memahami konektivitas antarmoda serta wilayah yang dilayaninya.</p>\n      <span class=\"about-concept-tag\">Simbol masih konsep · belum logo final</span>\n    </section>\n    <section class=\"about-section\" aria-labelledby=\"about-intro\">\n      <div class=\"about-section-heading\"><span class=\"about-section-index\">01</span><h2 id=\"about-intro\">Tentang PetaLintas</h2></div>\n      <p>PetaLintas adalah platform informasi geografis transportasi independen untuk menjelajahi jaringan transportasi umum, mengenal infrastruktur, dan memahami keterhubungannya dengan wilayah.</p>\n      <p>Pengembangan dimulai dari Jabodetabek, dengan kemungkinan memperluas cakupan ke wilayah lain di Indonesia.</p>\n    </section>\n    <section class=\"about-section\" aria-labelledby=\"about-philosophy\">\n      <div class=\"about-section-heading\"><span class=\"about-section-index\">02</span><h2 id=\"about-philosophy\">Filosofi nama</h2></div>\n      <div class=\"about-definitions\">\n        <div><strong>Peta</strong><span>Ruang, geografi, dan informasi yang dapat dieksplorasi.</span></div>\n        <div><strong>Lintas</strong><span>Perjalanan, jaringan, pertemuan moda, dan hubungan antarwilayah.</span></div>\n      </div>\n      <p>Dua lintasan pada konsep simbol mewakili jaringan yang bertemu dan membentuk keterhubungan, bukan sekadar dua garis pada peta.</p>\n    </section>\n    <section class=\"about-section\" aria-labelledby=\"about-project\">\n      <div class=\"about-section-heading\"><span class=\"about-section-index\">03</span><h2 id=\"about-project\">Informasi proyek</h2></div>\n      <dl class=\"about-facts\">\n        <div><dt>Platform</dt><dd>WebGIS &amp; Atlas Transportasi</dd></div>\n        <div><dt>Cakupan awal</dt><dd>Jabodetabek</dd></div>\n        <div><dt>Pengembangan</dt><dd>Independen</dd></div>\n        <div><dt>Status</dt><dd>Dalam pengembangan</dd></div>\n        <div><dt>Fokus</dt><dd>Jaringan, integrasi, dan wilayah</dd></div>\n      </dl>\n    </section>\n    <section class=\"about-section\" aria-labelledby=\"about-identity\">\n      <div class=\"about-section-heading\"><span class=\"about-section-index\">04</span><h2 id=\"about-identity\">Identitas visual</h2></div>\n      <p>Warna utama navy, dipadukan dengan teal dan emas pada konsep simbol. Tipografi antarmuka menggunakan PT Sans.</p>\n      <div class=\"about-swatches\" aria-label=\"Palet warna konsep PetaLintas\">\n        <div><span class=\"about-swatch\" style=\"background:#193650\"></span><strong>Navy</strong><small>#193650</small></div>\n        <div><span class=\"about-swatch\" style=\"background:#087F8C\"></span><strong>Teal UI</strong><small>#087F8C</small></div>\n        <div><span class=\"about-swatch\" style=\"background:#4FC2C5\"></span><strong>Teal simbol</strong><small>#4FC2C5</small></div>\n        <div><span class=\"about-swatch\" style=\"background:#F0C26C\"></span><strong>Emas simbol</strong><small>#F0C26C</small></div>\n      </div>\n      <p class=\"about-helper\">Konsep visual disepakati untuk dikembangkan; versi final logo, favicon, dan ketentuan merek belum ditetapkan.</p>\n    </section>\n    <section class=\"about-section\" aria-labelledby=\"about-sources\">\n      <div class=\"about-section-heading\"><span class=\"about-section-index\">05</span><h2 id=\"about-sources\">Sumber &amp; kredit</h2></div>\n      <p>Informasi, peta dasar, font, dan simbol tertentu menggunakan sumber atau aset pihak ketiga. Kredit dan ketentuan penggunaannya didokumentasikan di repositori.</p>\n      <div class=\"about-links\">\n        <a href=\"https://github.com/itskindamia/webgis-transportasi-jabodetabek\" target=\"_blank\" rel=\"noopener noreferrer\"><span><strong>Repositori PetaLintas</strong><small>Kode dan dokumentasi proyek</small></span><span aria-hidden=\"true\">↗</span></a>\n        <a href=\"https://github.com/itskindamia/webgis-transportasi-jabodetabek/blob/main/THIRD_PARTY_NOTICES.md\" target=\"_blank\" rel=\"noopener noreferrer\"><span><strong>Kredit aset &amp; lisensi</strong><small>Sumber peta dan komponen pihak ketiga</small></span><span aria-hidden=\"true\">↗</span></a>\n      </div>\n    </section>\n    <p class=\"about-disclaimer\">PetaLintas bukan situs resmi operator transportasi atau instansi pemerintah. Informasi operasional dan rencana jaringan perlu diverifikasi pada sumber resminya.</p>\n    <p class=\"menu-footnote\">PetaLintas · Identitas konsep · Jabodetabek sebagai cakupan awal</p>\n";}

/* Release-ready information pages: live summaries from the published lightweight data.
 * Counts reflect displayed records, not passenger volumes or verified service frequencies. */
function renderDevelopmentPage(){
  if(!state.data)return '<section class="info-card"><p>Informasi jaringan sedang dimuat.</p></section>';
  const d=state.data,statuses=["GTFS","Eksisting","Dalam Pembangunan","Rencana","Usulan","Skenario","Nonaktif"];
  const modeItems=["TJ","MRT","LRT","KRL"].map(mode=>{
    const count=d.routes.filter(r=>r.mode===mode).length;
    return '<div class="atlas-stat"><span class="value">'+count+'</span><span class="stat-label">Lin '+mode+'</span></div>';
  }).join("");
  const counts=statuses.map(status=>{
    const routeCount=d.routes.filter(r=>r.statuses.includes(status)).length;
    const segmentCount=d.segments.filter(x=>x.s===status).length;
    const stopCount=d.stops.filter(x=>x.s===status).length;
    if(!routeCount&&!segmentCount&&!stopCount)return "";
    return '<tr><th scope="row">'+esc(status)+'</th><td>'+routeCount+'</td><td>'+segmentCount+'</td><td>'+stopCount+'</td></tr>';
  }).join("");
  return '<section class="info-card menu-detail-section"><h2>Jaringan yang ditampilkan</h2><p>Ringkasan berdasarkan dataset ringan yang sedang digunakan oleh peta. Ini bukan inventaris lengkap seluruh layanan atau pernyataan resmi operator.</p><div class="atlas-card-grid menu-mode-grid">'+modeItems+'</div><button class="atlas-action" data-jump-tab="Peta">Jelajahi jaringan pada peta</button></section>'+
   '<section class="info-card menu-detail-section"><h2>Status dalam dataset</h2><div class="menu-scroll-table"><table class="menu-data-table"><thead><tr><th>Status</th><th>Lin*</th><th>Segmen</th><th>Titik</th></tr></thead><tbody>'+counts+'</tbody></table></div><p class="menu-detail-note">*Satu lin dapat memiliki beberapa status. Jumlah tiap kolom menunjukkan jumlah rekaman sesuai atribut data; bukan panjang trase, jumlah pemberhentian fisik unik, atau tingkat realisasi proyek.</p></section>'+
   '<section class="info-card menu-detail-section"><h2>Pengembangan berikutnya</h2><p>Profil wilayah, statistik spasial, dan pelayanan per wilayah masih memerlukan batas administrasi serta data pendukung yang dapat diverifikasi. Bagian tersebut belum ditampilkan sebagai hasil analisis.</p><p>Rencana, usulan, dan skenario pada peta adalah kategori data; jangan menafsirkannya otomatis sebagai komitmen pembangunan resmi.</p><button class="atlas-action secondary" data-menu-nav="data">Lihat sumber dan metodologi</button></section>';
}
function renderDataPage(){
  if(!state.data)return '<section class="info-card"><p>Data sedang dimuat.</p></section>';
  const d=state.data,m=d.gtfs||{},rail=d.routes.filter(x=>x.mode!=="TJ");
  const stats=[["Rute Transjakarta",m.routes||0],["Pola perjalanan GTFS",m.route_patterns||0],["Pemberhentian GTFS",m.stops||0],["Lin kereta",rail.length]];
  const cards=stats.map(x=>'<div class="atlas-stat"><span class="value">'+x[1]+'</span><span class="stat-label">'+esc(x[0])+'</span></div>').join("");
  return '<section class="info-card menu-detail-section"><h2>Data resmi GTFS Transjakarta</h2>'+
    '<p>Peta bus menggunakan seluruh entri rute resmi Transjakarta, termasuk BRT, non-BRT, Mikrotrans, dan kelompok layanan lain yang tersedia dalam feed.</p>'+
    '<div class="atlas-card-grid">'+cards+'</div>'+
    '<p class="menu-detail-note">Diambil pada '+esc(m.captured_date||"tanggal tidak diketahui")+' · SHA256 '+esc((m.sha256||"").slice(0,16))+'…</p>'+
    '<p>Terdaftar dalam GTFS tidak otomatis berarti sedang beroperasi hari ini. Peta ini tidak menampilkan posisi bus real-time.</p></section>'+
    '<section class="info-card menu-detail-section"><h2>Asal data dan metode</h2>'+
    '<p>Data rute berasal dari <code>routes.txt</code>, <code>trips.txt</code>, <code>stops.txt</code>, <code>stop_times.txt</code>, dan <code>shapes.txt</code>. Geometri dari shapes.txt disederhanakan untuk peta, sementara variasi pola tetap disimpan.</p>'+
    '<div class="about-links">'+
    '<a href="https://gtfs.transjakarta.co.id/files/file_gtfs.zip" target="_blank" rel="noopener noreferrer"><span><strong>Unduh GTFS Transjakarta</strong><small>Feed resmi PT Transportasi Jakarta</small></span><span aria-hidden="true">↗</span></a>'+
    '<a href="https://github.com/itskindamia/webgis-transportasi-jabodetabek/blob/main/scripts/build_transjakarta_gtfs.py" target="_blank" rel="noopener noreferrer"><span><strong>Pengolahan GTFS PetaLintas</strong><small>Importer otomatis dan kode sumber</small></span><span aria-hidden="true">↗</span></a>'+
    '<a href="https://github.com/itskindamia/webgis-transportasi-jabodetabek/blob/main/THIRD_PARTY_NOTICES.md" target="_blank" rel="noopener noreferrer"><span><strong>Kredit dan lisensi</strong><small>Ketentuan data serta peta dasar</small></span><span aria-hidden="true">↗</span></a></div></section>'+
    '<section class="info-card menu-detail-section"><h2>Jaringan rel</h2><p>'+rail.length+' lin MRT, LRT, dan KRL menggunakan data tampilan kereta tersendiri. Dataset tersebut bukan GTFS Transjakarta.</p>'+
    '<p class="menu-detail-note">Rute GTFS bukan navigasi turn-by-turn, dan data kereta masih mengikuti klasifikasi sumber GIS sebelumnya. Verifikasi layanan langsung pada operator.</p></section>';
}

function renderGuidePage(){
  const steps=[
    ["01","Pilih moda","Di Peta, gunakan Transjakarta, MRT, LRT, KRL, atau Semua. Filter status dapat dibuka melalui kontrol lapisan."],
    ["02","Cari dan pilih lin","Ketik nama lin, halte, atau stasiun pada pencarian. Pada desktop, daftar lin tersedia di panel kiri; pada HP, gunakan Pilih lin."],
    ["03","Lihat trase dan titik","Pilih lin untuk menyorot jalurnya. Perbesar peta untuk menampilkan titik; pilih halte atau stasiun untuk membuka detail."],
    ["04","Baca informasi Atlas","Buka Atlas untuk mencari fasilitas dan membaca profil wilayah contoh. Gunakan Lihat di Peta saat tersedia."],
    ["05","Periksa sumber data","Buka Menu → Pusat Data untuk mengetahui asal berkas, jenis data, dan keterbatasannya."]
  ];
  return '<section class="info-card menu-detail-section"><h2>Mulai menggunakan PetaLintas</h2><p>PetaLintas membantu menjelajahi jaringan dan keterhubungan transportasi. Pilihan jaringan di peta bukan rekomendasi perjalanan tercepat.</p><ol class="menu-guide-steps">'+steps.map(x=>'<li><span class="menu-guide-number">'+x[0]+'</span><div><strong>'+esc(x[1])+'</strong><p>'+esc(x[2])+'</p></div></li>').join("")+'</ol><button class="atlas-action" data-jump-tab="Peta">Buka Peta</button></section>'+
   '<section class="info-card menu-detail-section"><h2>Catatan penggunaan</h2><p>Mode web memiliki panel jaringan di sebelah kiri yang dapat disembunyikan. Pada perangkat kecil, detail ditampilkan melalui panel bawah. Periksa operator untuk jadwal dan informasi layanan terbaru.</p><button class="atlas-action secondary" data-menu-nav="data">Buka Pusat Data</button></section>';
}
function renderAnalysisNote(){
  return '<section class="info-card menu-detail-section"><h2>Analisis belum dipublikasikan</h2><p>Peta dan Atlas dapat dipakai untuk eksplorasi. Namun, pengukuran cakupan layanan, aksesibilitas, dan statistik per wilayah belum ditetapkan sebagai hasil analisis PetaLintas.</p><p>Analisis semacam itu memerlukan definisi indikator, batas wilayah, data pendukung, dan verifikasi yang belum tersedia pada dataset tampilan saat ini.</p><button class="atlas-action secondary" data-menu-nav="data">Periksa data yang tersedia</button></section>';
}

function renderMenu(){
  let h='<div class="content-inner">';
  if(menuScreen==="home"){
    h+='<header class="menu-hero"><span class="content-eyebrow">PUSAT FITUR</span><h1 class="content-title">Menu PetaLintas</h1><p class="content-lead">Informasi pengembangan, sumber data, panduan, dan fitur pelengkap.</p></header><section class="menu-list">';
    menuItems.forEach(x=>{h+='<button class="menu-item" data-menu-nav="'+esc(x.id)+'"><span class="menu-item-icon">'+esc(x.glyph)+'</span><span class="menu-item-main"><strong>'+esc(x.title)+'</strong><small>'+esc(x.description)+'</small></span><span class="menu-item-chevron" aria-hidden="true">›</span></button>'});
    h+='</section><p class="menu-footnote">PetaLintas · Proyek independen · Data tata ruang internal tidak digunakan</p>';
  }else if(menuScreen==="tentang"){
    h+=renderAboutPage();
    h+='<section class="info-card menu-detail-section"><h2>Masukan untuk PetaLintas</h2><p>Konsep logo masih dalam pengembangan. Penilaian dan usulan fitur dapat disampaikan melalui halaman review publik.</p><div class="about-links"><a href="https://itskindamia.github.io/webgis-transportasi-jabodetabek/preview/petalintas-public-review.html" target="_blank" rel="noopener noreferrer"><span><strong>Buka halaman review publik</strong><small>Nilai nama, simbol, tampilan, dan usulkan fitur</small></span><span aria-hidden="true">↗</span></a></div></section>';
  }else{
    const x=menuItems.find(y=>y.id===menuScreen);
    if(!x){menuScreen="home";renderMenu();return}
    h+='<button class="back-button" data-menu-nav="home">‹ Menu</button><section class="atlas-profile-header"><span class="content-eyebrow">PETALINTAS · '+esc(x.status).toUpperCase()+'</span><h1 class="content-title">'+esc(x.title)+'</h1><p class="content-lead">'+esc(x.description)+'.</p></section>';
    if(x.id==="data"){
      h+=renderDataPage();
    }else if(x.id==="pengembangan"){
      h+=renderDevelopmentPage();
    }else if(x.id==="panduan"){
      h+=renderGuidePage();
    }else if(x.id==="analisis"){
      h+=renderAnalysisNote();
    }
  }
  menuPage.innerHTML=h+'</div>';
}
function bindPages(){
  atlasPage.addEventListener("click",e=>{
    const button=e.target.closest("button");if(!button)return;
    if(button.dataset.atlasNav){atlasScreen=button.dataset.atlasNav;atlasPage.scrollTop=0;renderAtlas()}
    else if(button.dataset.atlasMode){atlasMode=button.dataset.atlasMode;atlasPage.querySelectorAll("[data-atlas-mode]").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.atlasMode===atlasMode)));updateAtlasResults()}
    else if(button.dataset.atlasStop)showAtlasStop(button.dataset.atlasStop);
    else if(button.dataset.openMapStop)openStopOnMap(button.dataset.openMapStop);
    else if(button.dataset.atlasLine){navigateTab("Peta");requestAnimationFrame(()=>chooseLine(button.dataset.atlasLine))}
  });
  atlasPage.addEventListener("input",e=>{
    if(e.target.id==="atlasFacilitySearch"){atlasQuery=e.target.value;updateAtlasResults()}
  });
  menuPage.addEventListener("click",e=>{
    const button=e.target.closest("button");if(!button)return;
    if(button.dataset.menuNav){menuScreen=button.dataset.menuNav;menuPage.scrollTop=0;renderMenu()}
    else if(button.dataset.jumpTab)navigateTab(button.dataset.jumpTab);
  });
}

function bind(){
  $("modes").addEventListener("click",e=>{const b=e.target.closest("[data-mode]");if(b){clearSearch();setMode(b.dataset.mode)}});
  $("filterButton").addEventListener("click",()=>setView("filters"));
  $("zoomIn").addEventListener("click",()=>map.zoomIn());
  $("zoomOut").addEventListener("click",()=>map.zoomOut());
  $("resetView").addEventListener("click",()=>{state.line=null;state.dir="ALL";state.stop=null;state.mode="ALL";state.status="ALL";$("modes").querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode==="ALL")));map.setView(DEFAULT_CENTER,DEFAULT_ZOOM,{animate:false});updateLayers();setView("summary")});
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
    else if(b.dataset.pattern!==undefined)chooseGtfsPattern(Number(b.dataset.pattern));
    else if(b.dataset.gtfsStop){const target=state.data.stops.find(x=>x.id==="TJSTOP_"+b.dataset.gtfsStop);selectStop(target)}
    else if(b.dataset.action==="retry-gtfs-patterns"){gtfsPatternError="";void fetchGtfsPatterns()}
    else if(b.dataset.line)chooseLine(b.dataset.line);
    else if(b.dataset.stop){const s=state.data.stops.find(x=>x.id===b.dataset.stop);selectStop(s)}
    else if(b.dataset.action==="atlas-profile"&&state.stop)showAtlasStop(state.stop.id);
    else if(b.dataset.dir)chooseDirection(b.dataset.dir);
    else if(b.dataset.action==="clear"){clearGtfsPattern();state.line=null;state.dir="ALL";state.stop=null;updateLayers();setView("summary")}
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
  document.querySelectorAll(".bottom-nav [data-tab]").forEach(b=>b.addEventListener("click",()=>navigateTab(b.dataset.tab)));
  bindPages();
  map.on("zoomend",updateLayers);
  map.on("moveend",()=>{if(map.getZoom()>=13)updateLayers()});
}
async function init(){
  renderSheet();
  if(!window.L){body.innerHTML='<h2 class="sheet-title">Peta tidak dapat dimuat</h2><p class="sheet-description">Periksa koneksi internet.</p>';return}
  map=L.map("map",{zoomControl:false,preferCanvas:true,attributionControl:true}).setView(DEFAULT_CENTER,DEFAULT_ZOOM);
  tiles=L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',className:"map-muted"}).addTo(map);
  bind();
  renderAtlas();renderMenu();
  const entry=new URLSearchParams(window.location.search);
  if(entry.get("tab")==="Menu"&&entry.get("section")==="tentang"){
    menuScreen="tentang";navigateTab("Menu");
  }
  try{
    activeFetch=Promise.all([fetch("../petalintas/data/transjakarta-index.json",{cache:"no-cache"}),fetch("../petalintas/data/rail-public.json")]);
    const [busResponse,railResponse]=await activeFetch;
    if(!busResponse.ok||!railResponse.ok)throw new Error("Official GTFS or rail data missing");
    const [bus,rail]=await Promise.all([busResponse.json(),railResponse.json()]);
    if(bus.meta?.routes!==bus.routes?.length||bus.routes.length<200)throw new Error("GTFS index invalid or incomplete");
    const d={version:"gtfs-full-2026",source:"GTFS Transjakarta + display-only railway",
      gtfs:bus.meta,rail:rail.version,
      routes:[...bus.routes,...rail.routes],segments:[...bus.segments,...rail.segments],stops:[...bus.stops,...rail.stops]};
    if(!Array.isArray(d.routes)||!Array.isArray(d.segments)||!Array.isArray(d.stops))throw Error("Skema data tidak sesuai");
    state.data=d;lineById=new Map(d.routes.map(x=>[x.id,x]));
    const renderer=L.canvas({padding:.25});
    segmentLayers=d.segments.map(s=>({info:s,layer:L.polyline(s.g.map(c=>[c[1],c[0]]),{renderer,interactive:false,lineCap:"round",lineJoin:"round"})}));
    stopLayers=d.stops.map(s=>{
      const layer=L.circleMarker([s.c[1],s.c[0]],{renderer,radius:4.5,weight:1.6,color:"#193650",fillColor:"#fff",fillOpacity:1});
      layer.on("click",()=>selectStop(s));
      return{info:s,layer};
    });
    if(isDesktopWeb()&&state.view==="summary")state.view="routes";
    updateLayers();renderSheet();renderAtlas();renderMenu();
    window.__petalintasPilot={getState:()=>({mode:state.mode,status:state.status,line:state.line,dir:state.dir,view:state.view,tab:activeTab,atlasScreen,menuScreen}),dataCounts:()=>({routes:d.routes.length,segments:d.segments.length,stops:d.stops.length}),mapView:()=>({center:map.getCenter(),zoom:map.getZoom()})};
  }catch(err){
    meta.textContent="Data tidak dapat dimuat";
    body.innerHTML='<h2 class="sheet-title">Peta belum tersedia</h2><p class="sheet-description">GTFS resmi atau data kereta belum dapat dimuat. PetaLintas tidak menggunakan cadangan GeoJSON bus sebagai pengganti.</p>';
    console.warn("PetaLintas V2 map data:",err);
  }
}
init();
})();