export function initMap(F, gazetteer, showProfile) {
"use strict";
const $=id=>document.getElementById(id);
if(!F?.people||!Array.isArray(gazetteer))throw new Error("Map data is unavailable.");
const people=F.people, viewport=$("originsViewport"), markerLayer=$("mapMarkers"), art=$("worldArt"), selection=$("mapSelection");
const captions={confirmed:"Confirmed",supported:"Supported",provisional:"Provisional"};
const score={confirmed:2,supported:1,provisional:0};
const asText=x=>x==null?"":Array.isArray(x)?x.join(" / "):String(x);
const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e;};
const normal=x=>asText(x).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ß/g,"ss").trim();
const gaz=gazetteer.map(([aliases,label,lat,lon,precision])=>({aliases:aliases.split("|").map(normal),label,lat,lon,precision,key:label}));
// Geographic places are matched only on the first recorded place. Multiple named
// places may reflect migration, a range, or uncertainty; we do NOT infer sequence.
const starts=(str,alias)=>str===alias||(str.startsWith(alias)&&/^[\s,;(:-]/.test(str.slice(alias.length)));
const aliasRows=gaz.flatMap(g=>g.aliases.map(alias=>({alias,g}))).sort((a,b)=>b.alias.length-a.alias.length);
function countryIn(text){
  const t=normal(text);
  if(/\b(?:pennsylvania|pa|ohio|illinois|north carolina|new york|usa|united states)\b/.test(t))return "US";
  if(/\b(?:germany|deutschland|palatinate|pfalz|bavaria|baden|hesse|hessen)\b/.test(t))return "DE";
  if(/\b(?:france|alsace)\b/.test(t))return "FR";
  if(/\b(?:switzerland|schweiz|aargau)\b/.test(t))return "CH";
  if(/\b(?:england|sussex|warwickshire|united kingdom|great britain|scotland|wales)\b/.test(t))return "GB";
  if(/\bireland\b/.test(t))return "IE";
  if(/\b(?:galicia|austria-hungary)\b/.test(t))return "HIST";
  if(/\bpoland\b/.test(t))return "PL";
  if(/\bukraine\b/.test(t))return "UA";
  if(/\baustria\b/.test(t))return "AT";
  if(/\b(?:netherlands|holland)\b/.test(t))return "NL";
  if(/\b(?:czechia|czech republic|bohemia)\b/.test(t))return "CZ";
  return "";
}
function matchPlace(raw){
  const first=asText(raw).split(/\s*(?:→|\/|;|->)\s*/)[0].trim(), phrase=normal(first);
  if(!phrase||/\b(?:unknown|unidentified|uncertain|or|possibly)\b/.test(phrase)&&!gaz.some(g=>g.aliases.includes(phrase)))return null;
  const expected=countryIn(first);
  let found=aliasRows.find(({alias,g})=>starts(phrase,alias)&&(!expected||countryIn(g.label)===expected));
  if(!found&&expected){
    // Fallback broad country/state marker without claiming a known local coordinate.
    const candidates=gaz.filter(g=>countryIn(g.label)===expected&&["Country","State","Region"].includes(g.precision));
    const exactBroad=candidates.find(g=>g.aliases.some(a=>new RegExp("(^|[ ,(])"+a.replace(/[.*+?^\$\{\}()|[\]\\]/g,"\\$&")+"($|[ ,)])").test(phrase)));
    if(exactBroad)found={g:exactBroad};
    else {
      const specific={US:"united states",DE:"germany",FR:"france",CH:"switzerland",GB:"england",IE:"ireland",HIST:"galicia",PL:"poland",UA:"ukraine",AT:"austria",NL:"netherlands",CZ:"czechia"};
      const general=gaz.find(g=>g.aliases.includes(specific[expected]));
      if(general)found={g:general};
    }
  }
  if(!found)return null;
  return {...found.g,raw:asText(raw),multiple:asText(raw)!==first,first};
}
// Compute best confidence along an entire connection path from the starting person. A person's
// own supported record is not a supported lineage if the intervening link is unproved.
const best=new Map([[F.root,2]]), pending=[F.root];
for(let i=0;i<pending.length;i++){
  const id=pending[i],s=best.get(id),p=people[id];if(!p)continue;
  for(const par of p.parents||[]){
    if(!people[par])continue;
    const next=Math.min(s,score[people[par].status]??0);
    if(!best.has(par)||best.get(par)<next){best.set(par,next);pending.push(par);}
  }
}
const groupMap=new Map(), unmapped=[];
for(const [id,statusScore] of best){
  if(id===F.root)continue;
  const p=people[id], match=matchPlace(p.place);
  const status=statusScore===2?"confirmed":statusScore===1?"supported":"provisional";
  const entry={id,p,status,match};
  if(!match){unmapped.push(entry);continue;}
  let g=groupMap.get(match.key);
  if(!g){g={...match,entries:[]};groupMap.set(match.key,g);}
  g.entries.push(entry);
}
const groups=[...groupMap.values()].sort((a,b)=>a.label.localeCompare(b.label));
const mappedTotal=groups.reduce((n,g)=>n+g.entries.length,0);
$("mappedPeople").textContent=mappedTotal;
$("mappedPlaces").textContent=groups.length;
$("mapUnplacedCount").textContent=unmapped.length;
if(!unmapped.length)$("mapUnplaced").hidden=true;
else for(const entry of unmapped){
  const p=el("p","","");p.append(el("strong","",entry.p.name),document.createTextNode(" · "+(asText(entry.p.place)||"No place recorded")));$("mapUnplacedList").append(p);
}
function counts(entries){const c={confirmed:0,supported:0,provisional:0};for(const e of entries)c[e.status]++;return c;}
function plural(n,s){return n+" "+s+(n===1?"":"s");}
const cam={x:0,y:0,k:1}, regions={world:{left:0,right:360,top:0,bottom:180},america:{left:49,right:120,top:35,bottom:72},europe:{left:165,right:214,top:29,bottom:56}};
let currentRegion="world",filter="all",selectedGroups=[],initialized=false;
const worldPt=g=>({x:g.lon+180,y:90-g.lat});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function allowed(e){return filter==="all"||filter==="supported"&&e.status!=="provisional"||e.status===filter;}
function activeGroups(){return groups.map(g=>({...g,entries:g.entries.filter(allowed)})).filter(g=>g.entries.length);}
function baseScale(){return Math.max(.2,Math.min((viewport.clientWidth-18)/360,(viewport.clientHeight-18)/180));}
function regPressed(){for(const b of document.querySelectorAll("[data-map-region]"))b.setAttribute("aria-pressed",String(b.dataset.mapRegion===currentRegion));}
function fitBBox(b,maxScale=100){
  const w=Math.max(.7,b.right-b.left),h=Math.max(.7,b.bottom-b.top);
  cam.k=clamp(Math.min((viewport.clientWidth-34)/w,(viewport.clientHeight-34)/h,maxScale),.15,130);
  cam.x=viewport.clientWidth/2-(b.left+b.right)/2*cam.k;cam.y=viewport.clientHeight/2-(b.top+b.bottom)/2*cam.k;draw();
}
function focusRegion(region){
  currentRegion=region;regPressed();fitBBox(regions[region],region==="world"?3:20);
}
function zoom(k,x=viewport.clientWidth/2,y=viewport.clientHeight/2){
  const next=clamp(k,baseScale()*.65,130),wx=(x-cam.x)/cam.k,wy=(y-cam.y)/cam.k;
  cam.k=next;cam.x=x-wx*next;cam.y=y-wy*next;currentRegion="";regPressed();draw();
}
function screen(g){const w=worldPt(g);return{x:cam.x+w.x*cam.k,y:cam.y+w.y*cam.k};}
function clusterAtCurrentZoom(active){
  const clusters=[], margin=30, threshold=45;
  for(const group of active){
    const p=screen(group);
    if(p.x< -margin||p.y< -margin||p.x>viewport.clientWidth+margin||p.y>viewport.clientHeight+margin)continue;
    let chosen=null, dist=threshold;
    for(const c of clusters){const d=Math.hypot(p.x-c.x,p.y-c.y);if(d<dist){chosen=c;dist=d;}}
    if(chosen){
      const old=chosen.n,n=group.entries.length;
      chosen.x=(chosen.x*old+p.x*n)/(old+n);chosen.y=(chosen.y*old+p.y*n)/(old+n);
      chosen.n+=n;chosen.groups.push(group);
    }else clusters.push({x:p.x,y:p.y,n:group.entries.length,groups:[group]});
  }
  return clusters;
}
function updateHighlight(){
  const keys=new Set(selectedGroups.map(g=>g.key));
  for(const b of markerLayer.querySelectorAll("button"))b.setAttribute("aria-pressed",String((b.dataset.keys||"").split("|").some(k=>keys.has(k))));
}
function draw(){
  if(!initialized||!viewport.clientWidth)return;
  art.style.transform=`translate(${cam.x}px,${cam.y}px) scale(${cam.k})`;
  $("mapZoomLevel").textContent=Math.round(cam.k/baseScale()*100)+"%";
  markerLayer.replaceChildren();
  for(const c of clusterAtCurrentZoom(activeGroups())){
    const es=c.groups.flatMap(g=>g.entries),d=counts(es),used=Object.keys(d).filter(k=>d[k]>0),style=used.length===1?used[0]:"mixed";
    const b=el("button","map-marker "+style), label=c.groups.length===1?c.groups[0].label:plural(c.groups.length,"place")+" near "+[...c.groups].sort((a,z)=>z.entries.length-a.entries.length)[0].label;
    b.type="button";
    b.style.left=clamp(c.x,18,viewport.clientWidth-18)+"px";b.style.top=clamp(c.y,18,viewport.clientHeight-18)+"px";
    if(style==="mixed"){const a=100*d.confirmed/es.length,z=a+100*d.supported/es.length;b.style.setProperty("--marker-mix",`conic-gradient(#2b7150 0 ${a}%,#648867 ${a}% ${z}%,#b27d42 ${z}% 100%)`);}
    b.append(el("span","marker-value",String(es.length)));
    b.dataset.keys=c.groups.map(g=>g.key).join("|");
    b.setAttribute("aria-label",label+", "+plural(es.length,"ancestor")+", "+used.map(k=>d[k]+" "+k).join(", "));
    b.title=label+" · "+plural(es.length,"ancestor");
    b.addEventListener("click",()=>choose(c.groups,true));
    markerLayer.append(b);
  }
  updateHighlight();
}
function sourceLink(s){
  try{const u=new URL(s?.url);if(!["https:","http:"].includes(u.protocol))return null;
  const a=el("a","",asText(s.label||s.title||"Source"));a.href=u.href;a.target="_blank";a.rel="noopener noreferrer";return a;}catch{return null;}
}
function badge(status){return el("span","badge "+status,captions[status]);}
function profileButton(entry){
  const b=el("button","map-profile-link","View tree profile");b.type="button";
  b.addEventListener("click",()=>{setView("tree");requestAnimationFrame(()=>showProfile?.(entry.id));});
  return b;
}
function renderLocation(group,expanded){
  const detail=el("details","map-location"),sum=el("summary","",group.label+" · "+group.entries.length);
  const precision=group.precision==="Town"?"Approximate town center":group.precision+" center (approximate)";
  sum.append(el("small","",precision));detail.append(sum);
  detail.open=expanded;
  const content=el("div","map-location-content");
  for(const e of [...group.entries].sort((a,b)=>(score[b.status]-score[a.status])||asText(a.p.years).localeCompare(asText(b.p.years))||a.p.name.localeCompare(b.p.name))){
    const row=el("div","map-ancestor");row.append(el("strong","",e.p.name+(e.p.years?" · "+asText(e.p.years):"")),badge(e.status));
    row.append(el("small","",e.match.raw));
    if(e.status==="provisional"&&e.p.status!=="provisional")row.append(el("small","","Intervening family link is provisional."));
    const actions=el("div","map-source-row");actions.append(profileButton(e));
    for(const s of (e.p.sources||[]).slice(0,2)){const link=sourceLink(s);if(link)actions.append(link);}
    row.append(actions);content.append(row);
  }
  detail.append(content);return detail;
}
function zoomSelection(){
  if(!selectedGroups.length)return;
  const pts=selectedGroups.map(worldPt),xc=pts.map(p=>p.x),yc=pts.map(p=>p.y);
  const broad=selectedGroups.every(g=>["Country","State","Region","County"].includes(g.precision)),pad=broad?3:.5;
  currentRegion="";regPressed();
  fitBBox({left:Math.min(...xc)-pad,right:Math.max(...xc)+pad,top:Math.min(...yc)-pad,bottom:Math.max(...yc)+pad},broad?18:90);
  viewport.scrollIntoView({block:"nearest",behavior:"smooth"});
}
function choose(gs,scroll){
  selectedGroups=gs;updateHighlight();renderSelection();
  if(scroll&&matchMedia("(max-width:750px)").matches)$("mapDetail").scrollIntoView({block:"start",behavior:"smooth"});
}
function renderSelection(){
  selection.replaceChildren();
  if(!selectedGroups.length){
    const active=activeGroups(),total=active.reduce((n,g)=>n+g.entries.length,0);
    selection.append(el("h3","","Explore the locations"),el("p","map-muted","Choose a marker to see who is connected to that place. Zoom in to separate nearby places."));
    const summary=el("div","map-region-list");
    const ar=[["world","World",()=>true],["america","North America",g=>g.lon< -45],["europe","Europe",g=>g.lon>= -25&&g.lon<50&&g.lat>30]];
    for(const [region,name,predicate] of ar){
      const b=el("button","map-region-call",name);b.type="button";b.append(el("span","",String(active.filter(predicate).reduce((n,g)=>n+g.entries.length,0))));b.addEventListener("click",()=>{focusRegion(region);viewport.scrollIntoView({block:"nearest",behavior:"smooth"});});summary.append(b);
    }
    selection.append(summary,el("p","map-muted",plural(total,"ancestor")+" currently shown at "+plural(active.length,"place")+"."));
    return;
  }
  const es=selectedGroups.flatMap(g=>g.entries), d=counts(es);
  selection.append(el("h3","",selectedGroups.length===1?selectedGroups[0].label:plural(selectedGroups.length,"location")+" in this cluster"),el("p","map-muted",plural(es.length,"ancestor")+" · "+Object.keys(d).filter(k=>d[k]).map(k=>d[k]+" "+k).join(" · ")));
  const actions=el("div","map-actions"), zoomButton=el("button","","Zoom to these places");zoomButton.type="button";zoomButton.addEventListener("click",zoomSelection);
  const reset=el("button","","Clear selection");reset.type="button";reset.addEventListener("click",()=>{choose([],false);});
  actions.append(zoomButton,reset);selection.append(actions);
  [...selectedGroups].sort((a,b)=>b.entries.length-a.entries.length||a.label.localeCompare(b.label)).forEach((g,i)=>selection.append(renderLocation(g,i===0)));
  selection.append(el("p","map-muted","A place may be where the ancestor lived or appears in a record, not necessarily where they were born."));
}
$("mapConfidence").addEventListener("change",e=>{
  filter=e.target.value;selectedGroups=[];draw();renderSelection();
});
for(const b of document.querySelectorAll("[data-map-region]"))b.addEventListener("click",()=>focusRegion(b.dataset.mapRegion));
$("mapZoomIn").addEventListener("click",()=>zoom(cam.k*1.45));
$("mapZoomOut").addEventListener("click",()=>zoom(cam.k/1.45));
$("mapFit").addEventListener("click",()=>focusRegion("world"));
const mapControls=".map-nav-controls";
let pointers=new Map(),gesture=null,suppressUntil=0;
function point(e){const r=viewport.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
function startPinch(){
  const [a,b]=[...pointers.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  gesture={type:"pinch",dist:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),scale:cam.k,wx:(mid.x-cam.x)/cam.k,wy:(mid.y-cam.y)/cam.k,moved:true};
  viewport.classList.add("dragging");for(const id of pointers.keys()){try{viewport.setPointerCapture(id);}catch{}}
}
viewport.addEventListener("pointerdown",e=>{
  if(e.target.closest(mapControls)||e.pointerType==="mouse"&&e.button!==0)return;
  const p=point(e);pointers.set(e.pointerId,p);
  if(pointers.size===2){startPinch();return;}
  if(pointers.size===1)gesture={type:"pan",start:p,x:cam.x,y:cam.y,moved:false};
});
viewport.addEventListener("pointermove",e=>{
  if(!pointers.has(e.pointerId)||!gesture)return;
  const p=point(e);pointers.set(e.pointerId,p);
  if(gesture.type==="pinch"&&pointers.size>=2){
    const [a,b]=[...pointers.values()],mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
    cam.k=clamp(gesture.scale*Math.hypot(a.x-b.x,a.y-b.y)/gesture.dist,baseScale()*.65,130);
    cam.x=mx-gesture.wx*cam.k;cam.y=my-gesture.wy*cam.k;
    currentRegion="";regPressed();draw();
  }else if(gesture.type==="pan"){
    const dx=p.x-gesture.start.x,dy=p.y-gesture.start.y;
    if(!gesture.moved&&Math.hypot(dx,dy)>6){gesture.moved=true;viewport.classList.add("dragging");try{viewport.setPointerCapture(e.pointerId);}catch{}}
    if(gesture.moved){cam.x=gesture.x+dx;cam.y=gesture.y+dy;currentRegion="";regPressed();draw();}
  }
});
function endPointer(e){
  if(!pointers.has(e.pointerId))return;
  if(gesture?.moved)suppressUntil=performance.now()+300;
  pointers.delete(e.pointerId);
  if(pointers.size===1){const p=[...pointers.values()][0];gesture={type:"pan",start:p,x:cam.x,y:cam.y,moved:true};}
  else if(!pointers.size){gesture=null;viewport.classList.remove("dragging");}
}
viewport.addEventListener("pointerup",endPointer);viewport.addEventListener("pointercancel",endPointer);
viewport.addEventListener("pointerleave",e=>{if(!viewport.hasPointerCapture(e.pointerId)&&e.pointerType==="mouse")endPointer(e);});
viewport.addEventListener("click",e=>{if(performance.now()<suppressUntil&&e.detail>0){e.preventDefault();e.stopImmediatePropagation();}},true);
viewport.addEventListener("wheel",e=>{e.preventDefault();const p=point(e);zoom(cam.k*Math.exp(-e.deltaY*.0018),p.x,p.y);},{passive:false});
viewport.addEventListener("keydown",e=>{
  if(e.target!==viewport)return;
  if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","+","=","-","Home","f"].includes(e.key))return;
  e.preventDefault();
  if(e.key==="+"||e.key==="="){zoom(cam.k*1.45);return;}if(e.key==="-"){zoom(cam.k/1.45);return;}if(e.key==="Home"||e.key==="f"){focusRegion("world");return;}
  if(e.key==="ArrowUp")cam.y+=70;else if(e.key==="ArrowDown")cam.y-=70;else if(e.key==="ArrowLeft")cam.x+=70;else cam.x-=70;
  currentRegion="";regPressed();draw();
});
let previousWidth=0,previousHeight=0;
if(typeof ResizeObserver!=="undefined")new ResizeObserver(()=>{
  const w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;
  if(initialized&&previousWidth&&previousHeight){cam.x+=(w-previousWidth)/2;cam.y+=(h-previousHeight)/2;draw();}
  previousWidth=w;previousHeight=h;
}).observe(viewport);
function setView(view){
  const map=view==="map";
  $("treeView").hidden=map;$("mapView").hidden=!map;
  $("treeTab").setAttribute("aria-pressed",String(!map));$("mapTab").setAttribute("aria-pressed",String(map));
  if(map){
    if(!initialized){initialized=true;previousWidth=viewport.clientWidth;previousHeight=viewport.clientHeight;focusRegion("world");renderSelection();}
    else draw();
  }
}
$("treeTab").addEventListener("click",()=>setView("tree"));$("mapTab").addEventListener("click",()=>setView("map"));
return {matchPlace,groups,unmapped,best,setView}; // local controller; no external network calls
}
