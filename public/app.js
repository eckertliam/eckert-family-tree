(() => {
"use strict";
const F=window.FAMILY, $=id=>document.getElementById(id);
if(!F || !F.people || !F.people[F.root]){
  $("tree").innerHTML='<div class="error">Family records have not loaded. Please refresh the page.</div>';
  return;
}
const people=F.people, root=F.root, leads=F.leads || [];
const validStatus=s=>["confirmed","supported","provisional"].includes(s)?s:"supported";
const statusTitle={confirmed:"Confirmed",supported:"Supported",provisional:"Provisional"};
const statusHelp={confirmed:"Directly confirmed by family information or strong records.",supported:"Supported by available records or consistent published sources.",provisional:"A tentative connection that needs additional verification."};
const el=(tag,cls,txt)=>{const a=document.createElement(tag);if(cls)a.className=cls;if(txt!=null)a.textContent=txt;return a;};
const asText=v=>Array.isArray(v)?v.join(" – "):v==null?"":String(v);
const parents=id=>(people[id]?.parents||[]).filter(x=>people[x] && x!==id);
const state={selected:root,focus:root,open:new Set(),lastFocused:null};
const rootName=asText(people[root].name),rootShort=rootName.split(/\s+/)[0]||"root";
$("archiveTitle").textContent=rootName+"’s Family Tree";
document.title=rootName+"’s Family Tree";
$("home").textContent="Back to "+rootShort;
function branchName(id){
  const p=people[id],b=asText(p.branch);
  if(b&&!/^(direct|family|unknown)$/i.test(b))return b;
  const name=asText(p.name), maiden=name.match(/(?:née|nee|born)\s+([^\s,)]+)/i);
  return maiden?.[1]||asText(p.maidenName)||name.split(/\s+/).at(-1)||"Family";
}
function findBranchAnchors(id,seen=new Set()){
  if(seen.has(id))return [];seen.add(id);
  const p=people[id],branch=asText(p.branch),ps=parents(id);
  if(!ps.length||(branch&&!/^(direct|family|unknown)$/i.test(branch)))return [id];
  return ps.flatMap(k=>findBranchAnchors(k,seen));
}
const focusIds=parents(root).flatMap(id=>(parents(id).length?parents(id):[id]).flatMap(k=>findBranchAnchors(k)));
const shortcuts=F.branches?.filter(b=>people[b.id])||[...new Set(focusIds)].map(id=>({id,label:branchName(id)+" branch"}));
const makeShortcut=(id,label)=>{const b=el("button","",label);b.type="button";b.dataset.focus=id;b.setAttribute("aria-pressed",String(id===root));$("branchBar").append(b);};
makeShortcut(root,"Whole tree");shortcuts.forEach(b=>makeShortcut(b.id,b.label||branchName(b.id)+" branch"));
// On a phone, two generations keep cards comfortably readable; the branch
// shortcuts and parent + buttons reveal all grandparents in one tap.
function openInitial(){
  state.open.clear();state.open.add(root);
  if(parents(root).length<2||!window.matchMedia("(max-width:750px)").matches)parents(root).forEach(id=>state.open.add(id));
}

const paths=new Map(), depths=new Map();
function mapTree(id,path=[]){
  if(path.includes(id))return;
  const p=[...path,id];
  if(!paths.has(id)||paths.get(id).length>p.length)paths.set(id,p);
  depths.set(id,Math.max(depths.get(id)||0,path.length+1));
  if(path.length<40)parents(id).forEach(k=>mapTree(k,p));
}
mapTree(root);
openInitial();
$("statCount").textContent=paths.size;
$("statGen").textContent=Math.max(1,...depths.values());
const births=[...paths.keys()].filter(id=>paths.get(id).every(key=>validStatus(people[key].status)!=="provisional")).map(id=>asText(people[id].years).match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[0]).filter(Boolean).map(Number);
$("statEra").textContent=births.length?Math.min(...births):"—";
function badge(status){
  const b=el("span","badge "+validStatus(status),statusTitle[validStatus(status)]);
  b.title=statusHelp[validStatus(status)];return b;
}

// Parent generations are drawn above their children. Each visible subtree has
// a measured width, so siblings never overlap even when expanded unevenly.
const W=160,H=94,XG=16,YG=52,PAD=12,STEP=H+YG;
const viewport=$("tree");
const stage=el("div","graph-stage");
const NS="http://www.w3.org/2000/svg";
const svg=document.createElementNS(NS,"svg");
svg.classList.add("graph-links");svg.setAttribute("aria-hidden","true");
const cards=el("div","graph-cards");
stage.append(svg,cards);viewport.replaceChildren(stage);
const camera={x:0,y:0,k:1};
let visible=[], byId=new Map(), worldBounds={left:0,right:W,top:0,bottom:H}, initialized=false;
function transform(){stage.style.transform=`translate(${camera.x}px,${camera.y}px) scale(${camera.k})`;$("zoomLevel").textContent=Math.round(camera.k*100)+"%";}
function capZoom(k){return Math.max(.025,Math.min(2.5,k));}
function setZoom(k,x=viewport.clientWidth/2,y=viewport.clientHeight/2){
  const next=capZoom(k), wx=(x-camera.x)/camera.k, wy=(y-camera.y)/camera.k;
  camera.k=next;camera.x=x-wx*next;camera.y=y-wy*next;transform();
}
function fitGraph(){
  const b=worldBounds,w=b.right-b.left,h=b.bottom-b.top;
  camera.k=capZoom(Math.min(1.1,(viewport.clientWidth-PAD*2)/Math.max(w,1),(viewport.clientHeight-PAD*2)/Math.max(h,1)));
  camera.x=(viewport.clientWidth-w*camera.k)/2-b.left*camera.k;
  camera.y=(viewport.clientHeight-h*camera.k)/2-b.top*camera.k;transform();
}
function centerNode(id,minZoom=.83){
  const n=byId.get(id);if(!n)return;
  camera.k=capZoom(Math.max(camera.k,minZoom));
  camera.x=viewport.clientWidth/2-(n.x+W/2)*camera.k;
  camera.y=viewport.clientHeight/2-(n.y+H/2)*camera.k;transform();
}
function makeGraph(){
  const seen=new Set();
  // Represent a collapsed pedigree as a clearly labelled repeat card, rather
  // than recursively duplicating a large shared ancestral branch.
  function collect(id,d=0,trail=[]){
    if(d>40||trail.includes(id))return null;
    const repeated=seen.has(id);seen.add(id);
    const n={id,d,repeat:repeated,children:[],key:trail.concat(id).join("|")};
    if(!repeated&&state.open.has(id))n.children=parents(id).map(p=>collect(p,d+1,trail.concat(id))).filter(Boolean);
    n.width=n.children.length?Math.max(W,n.children.reduce((sum,c)=>sum+c.width,0)+XG*(n.children.length-1)):W;
    return n;
  }
  const top=collect(state.focus);
  visible=[];byId=new Map();
  function place(n,left){
    n.x=left+(n.width-W)/2;n.y=-n.d*STEP;visible.push(n);
    if(!byId.has(n.id))byId.set(n.id,n);
    let x=left;for(const c of n.children){place(c,x);x+=c.width+XG;}
  }
  place(top,0);
  worldBounds={left:0,right:top.width,top:Math.min(...visible.map(n=>n.y))-13,bottom:H};
}
function drawPath(n,p){
  const childX=n.x+W/2,childY=n.y,parentX=p.x+W/2,parentY=p.y+H,mid=(parentY+childY)/2;
  const path=document.createElementNS(NS,"path");
  path.setAttribute("d",`M ${childX} ${childY} V ${mid} H ${parentX} V ${parentY}`);
  path.classList.add("graph-line");
  if(validStatus(people[p.id].status)==="provisional")path.classList.add("tentative");
  svg.append(path);
}
function personCard(n){
  const id=n.id,p=people[id],keys=parents(id),isOpen=state.open.has(id);
  const holder=el("div","graph-node");holder.style.left=n.x+"px";holder.style.top=n.y+"px";holder.dataset.person=id;
  const button=el("button","person graph-person "+validStatus(p.status)+(asText(p.branch).toLowerCase().includes("walsh")?" walsh":"")+(id===state.selected?" selected":""));
  button.type="button";button.dataset.select=id;button.setAttribute("aria-label","Open "+p.name+"'s profile");button.setAttribute("aria-pressed",String(id===state.selected));
  button.append(el("div","person-name",p.name));
  const meta=el("div","person-meta");
  if(p.years)meta.append(el("span","card-years",asText(p.years)));
  else if(id===root)meta.append(el("span","card-years","Starting person"));
  else if(parents(root).includes(id))meta.append(el("span","card-years","Parent"));
  meta.append(badge(p.status));button.append(meta);
  if(n.repeat)button.append(el("div","repeat-note","Shared ancestor"));
  button.addEventListener("click",()=>select(id,true));
  holder.append(button);
  if(keys.length&&!n.repeat){
    const toggle=el("button","graph-toggle");toggle.type="button";toggle.dataset.toggle=id;toggle.setAttribute("aria-label",(isOpen?"Hide":"Show")+" parents of "+p.name);toggle.setAttribute("aria-expanded",String(isOpen));
    toggle.textContent=isOpen?"−":"+";
    toggle.title=(isOpen?"Hide":"Show")+" "+keys.length+" recorded parent"+(keys.length===1?"":"s");
    holder.append(toggle);
    toggle.addEventListener("click",()=>{
      const screenX=n.x*camera.k+camera.x,screenY=n.y*camera.k+camera.y;
      if(state.open.has(id))state.open.delete(id);else state.open.add(id);
      renderTree();
      const current=byId.get(id);
      if(current){camera.x=screenX-current.x*camera.k;camera.y=screenY-current.y*camera.k;transform();}
      [...document.querySelectorAll("[data-toggle]")].find(b=>b.dataset.toggle===id)?.focus({preventScroll:true});
    });
  }else if(n.repeat){
    const repeat=el("button","graph-toggle repeat-toggle","↗");repeat.type="button";repeat.title="Center the shared ancestor's primary card";repeat.setAttribute("aria-label","Center primary card for "+p.name);
    repeat.addEventListener("click",()=>{centerNode(id);select(id,false);});
    holder.append(repeat);
  }
  return holder;
}
function updateFocusUI(){
  $("focusLabel").textContent=state.focus===root?"All family ancestry":people[state.focus].name+"'s ancestry";
  for(const b of document.querySelectorAll("[data-focus]"))b.setAttribute("aria-pressed",String(b.dataset.focus===state.focus));
  $("visibleCount").textContent=new Set(visible.map(n=>n.id)).size+" visible";
}
function renderTree(){
  makeGraph();svg.replaceChildren();cards.replaceChildren();
  for(const n of visible){n.children.forEach(p=>drawPath(n,p));cards.append(personCard(n));}
  updateFocusUI();
  if(!initialized){initialized=true;fitGraph();}else transform();
}
function focusBranch(id){
  if(!people[id])return;
  state.focus=id;
  state.open.add(id);
  parents(id).forEach(p=>state.open.add(p));
  renderTree();fitGraph();select(id,false);closeProfile();
}
function initialFocus(){
  state.focus=root;openInitial();
  renderTree();fitGraph();select(root,false);closeProfile();
}
function contains(branch,id){
  if(branch===id)return true;
  const seen=new Set(), todo=[branch];
  while(todo.length){const k=todo.pop();if(k===id)return true;if(seen.has(k))continue;seen.add(k);todo.push(...parents(k));}
  return false;
}
function pathFrom(start,id){
  const todo=[[start]],seen=new Set();
  for(let i=0;i<todo.length;i++){const p=todo[i],k=p.at(-1);if(k===id)return p;if(seen.has(k))continue;seen.add(k);for(const x of parents(k))todo.push([...p,x]);}
  return null;
}
// Direct manipulation: one-finger/pointer drag, two-finger pinch, wheel, keyboard.
let pointers=new Map(),gesture=null,suppressUntil=0;
function regionPoint(e){const r=viewport.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
function startPinch(){
  const [a,b]=[...pointers.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  gesture={type:"pinch",dist:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),scale:camera.k,worldX:(mid.x-camera.x)/camera.k,worldY:(mid.y-camera.y)/camera.k,moved:true};
  viewport.classList.add("dragging");for(const id of pointers.keys()){try{viewport.setPointerCapture(id);}catch{}}
}
viewport.addEventListener("pointerdown",e=>{
  if(e.button!==0&&e.pointerType==="mouse")return;
  const p=regionPoint(e);pointers.set(e.pointerId,p);
  if(pointers.size===2){startPinch();return;}
  if(pointers.size===1)gesture={type:"pan",start:p,x:camera.x,y:camera.y,moved:false};
});
viewport.addEventListener("pointermove",e=>{
  if(!pointers.has(e.pointerId)||!gesture)return;
  const p=regionPoint(e);pointers.set(e.pointerId,p);
  if(pointers.size>=2&&gesture.type==="pinch"){
    const [a,b]=[...pointers.values()],mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
    camera.k=capZoom(gesture.scale*Math.hypot(a.x-b.x,a.y-b.y)/gesture.dist);camera.x=mx-gesture.worldX*camera.k;camera.y=my-gesture.worldY*camera.k;transform();
  }else if(gesture.type==="pan"){
    const dx=p.x-gesture.start.x,dy=p.y-gesture.start.y;
    if(!gesture.moved&&Math.hypot(dx,dy)>6){gesture.moved=true;viewport.classList.add("dragging");try{viewport.setPointerCapture(e.pointerId);}catch{}}
    if(gesture.moved){camera.x=gesture.x+dx;camera.y=gesture.y+dy;transform();}
  }
});
function endPointer(e){
  if(!pointers.has(e.pointerId))return;
  if(gesture?.moved)suppressUntil=performance.now()+300;
  pointers.delete(e.pointerId);
  if(pointers.size===1){const p=[...pointers.values()][0];gesture={type:"pan",start:p,x:camera.x,y:camera.y,moved:true};}
  else if(!pointers.size){gesture=null;viewport.classList.remove("dragging");}
}
viewport.addEventListener("pointerup",endPointer);viewport.addEventListener("pointercancel",endPointer);
viewport.addEventListener("pointerleave",e=>{if(!viewport.hasPointerCapture(e.pointerId)&&e.pointerType==="mouse")endPointer(e);});
viewport.addEventListener("click",e=>{if(performance.now()<suppressUntil&&e.detail>0){e.preventDefault();e.stopImmediatePropagation();}},true);
viewport.addEventListener("wheel",e=>{e.preventDefault();const p=regionPoint(e);setZoom(camera.k*Math.exp(-e.deltaY*.0016),p.x,p.y);},{passive:false});
viewport.addEventListener("keydown",e=>{
  if(e.target!==viewport)return;
  if(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","+","=","-","Home","f"].includes(e.key)){e.preventDefault();
    if(e.key==="ArrowUp")camera.y+=80;else if(e.key==="ArrowDown")camera.y-=80;else if(e.key==="ArrowLeft")camera.x+=80;else if(e.key==="ArrowRight")camera.x-=80;
    else if(e.key==="+"||e.key==="="){setZoom(camera.k*1.25);return;}else if(e.key==="-"){setZoom(camera.k/1.25);return;}else{fitGraph();return;}transform();
  }
});
$("zoomIn").addEventListener("click",()=>setZoom(camera.k*1.25));
$("zoomOut").addEventListener("click",()=>setZoom(camera.k/1.25));
$("fit").addEventListener("click",fitGraph);
for(const b of document.querySelectorAll("[data-focus]"))b.addEventListener("click",()=>b.dataset.focus===root?initialFocus():focusBranch(b.dataset.focus));
let previousWidth=viewport.clientWidth,previousHeight=viewport.clientHeight;
if(typeof ResizeObserver!=="undefined")new ResizeObserver(()=>{
  const w=viewport.clientWidth,h=viewport.clientHeight;
  if(initialized&&previousWidth&&previousHeight){camera.x+=(w-previousWidth)/2;camera.y+=(h-previousHeight)/2;transform();}
  previousWidth=w;previousHeight=h;
}).observe(viewport);
function safeSources(sources){
  const u=el("ul");
  (sources||[]).forEach(s=>{
    if(!s)return;
    const li=el("li");const label=asText(s.label||s.title||s.url||s);
    let url;try{url=new URL(s.url);if(!["https:","http:"].includes(url.protocol))url=null;}catch{}
    if(url){const a=el("a","",label);a.href=url.href;a.target="_blank";a.rel="noopener noreferrer";li.append(a);}
    else li.textContent=label;
    u.append(li);
  });return u;
}
function detailSection(title,content){
  const section=el("section","detail-section");section.append(el("h3","",title),content);return section;
}
function closeProfile(){
  $("detail").classList.remove("show");$("backdrop").classList.remove("show");
  $("detail").removeAttribute("role");$("detail").removeAttribute("aria-modal");
  if(state.lastFocused && state.lastFocused.isConnected)state.lastFocused.focus({preventScroll:true});
}
function renderDetail(){
  const p=people[state.selected], container=$("detail"), top=el("div","detail-top");
  top.append(el("div","detail-branch",asText(p.branch)||"Family"));
  const close=el("button","mobile-close","×");close.type="button";close.setAttribute("aria-label","Close profile");close.addEventListener("click",closeProfile);top.append(close);
  const name=el("h2","",p.name);name.id="detailName";
  container.replaceChildren(top,name);
  if(p.years)container.append(el("p","detail-years",asText(p.years)));
  if(p.place)container.append(el("p","detail-place",asText(p.place)));
  container.append(badge(p.status));
  if(p.note)container.append(el("p","detail-note",asText(p.note)));
  if(parents(state.selected).length && state.selected!==state.focus){const f=el("button","focus-action","Focus on this branch");f.type="button";f.addEventListener("click",()=>focusBranch(state.selected));container.append(f);}
  const relations=parents(state.selected);
  if(relations.length){
    const ul=el("ul");
    relations.forEach(id=>{const li=el("li"), b=el("button","relative-link",people[id].name);b.type="button";b.addEventListener("click",()=>jump(id,true));li.append(b);ul.append(li);});
    container.append(detailSection("Recorded parents",ul));
  }
  const children=Object.keys(people).filter(id=>parents(id).includes(state.selected));
  if(children.length){
    const ul=el("ul");children.forEach(id=>{const li=el("li"),b=el("button","relative-link",people[id].name);b.type="button";b.addEventListener("click",()=>jump(id,true));li.append(b);ul.append(li);});
    container.append(detailSection("Recorded children",ul));
  }
  if(p.sources?.length)container.append(detailSection("Sources & records",safeSources(p.sources)));
  else container.append(detailSection("Sources & records",el("p","detail-place","No external record linked to this profile yet.")));
  const evidence=el("p","detail-place",statusHelp[validStatus(p.status)]);container.append(detailSection("Evidence level",evidence));
}
const isMobile=()=>window.matchMedia("(max-width:750px)").matches;
function select(id,interactive){
  if(!people[id])return;state.selected=id;
  state.lastFocused=document.activeElement;
  for(const b of document.querySelectorAll("[data-select]")){
    const active=b.dataset.select===id;b.classList.toggle("selected",active);b.setAttribute("aria-pressed",String(active));
  }
  renderDetail();
  if(interactive && isMobile()) {
    $("detail").classList.add("show");$("backdrop").classList.add("show");
    $("detail").setAttribute("role","dialog");$("detail").setAttribute("aria-modal","true");
    $("detail").scrollTop=0;$("detail").querySelector(".mobile-close")?.focus();
  }
}
function jump(id,interactive){
  if(!contains(state.focus,id))state.focus=root;
  const path=pathFrom(state.focus,id);
  if(!path)return;
  path.slice(0,-1).forEach(i=>state.open.add(i));renderTree();
  centerNode(id);
  const btn=[...document.querySelectorAll("[data-select]")].find(b=>b.dataset.select===id);
  if(btn)btn.focus({preventScroll:true});
  select(id,interactive);
}
window.FAMILY_TREE_SHOW_PROFILE=id=>jump(id,true);
function hideSearch(){$("results").classList.remove("show");$("search").setAttribute("aria-expanded","false");}
function search(){
  const q=$("search").value.trim().toLowerCase();
  const results=$("results");results.replaceChildren();
  if(!q){hideSearch();return;}
  const items=[...paths.keys()].filter(id=>[people[id].name,people[id].years,people[id].place,people[id].branch].some(v=>asText(v).toLowerCase().includes(q)));
  results.classList.add("show");$("search").setAttribute("aria-expanded","true");
  if(!items.length)results.append(el("div","empty","No matching family members."));
  items.forEach(id=>{
    const p=people[id],button=el("button","result");button.type="button";button.append(el("span","",p.name),el("small","",asText(p.years)||asText(p.branch)));
    button.addEventListener("click",()=>{hideSearch();$("search").value="";jump(id,true);});results.append(button);
  });
}
$("search").addEventListener("input",search);
$("search").addEventListener("focus",search);
$("search").addEventListener("keydown",e=>{
  if(e.key==="Escape"){hideSearch();e.stopPropagation();}
  if(e.key==="ArrowDown"){e.preventDefault();$("results").querySelector("button")?.focus();}
  if(e.key==="Enter"){const b=$("results").querySelector("button");if(b){e.preventDefault();b.click();}}
});
document.addEventListener("click",e=>{if(!e.target.closest(".search-wrap"))hideSearch();});
$("results").addEventListener("keydown",e=>{
  const buttons=[...$("results").querySelectorAll("button")],i=buttons.indexOf(document.activeElement);
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();buttons[(i+(e.key==="ArrowDown"?1:buttons.length-1))%buttons.length]?.focus();}
  if(e.key==="Escape"){hideSearch();$("search").focus();}
});
$("expand").addEventListener("click",()=>{for(const id of paths.keys())if(parents(id).length)state.open.add(id);renderTree();centerNode(byId.has(state.selected)?state.selected:state.focus);});
$("collapse").addEventListener("click",()=>{state.open.clear();renderTree();fitGraph();select(state.focus,false);});
$("home").addEventListener("click",initialFocus);
$("backdrop").addEventListener("click",closeProfile);
document.addEventListener("keydown",e=>{
  const panel=$("detail");
  if(e.key==="Escape"&&panel.classList.contains("show"))closeProfile();
  if(e.key==="Tab"&&panel.classList.contains("show")){
    const a=[...panel.querySelectorAll("button,a[href]")];if(!a.length)return;
    if(e.shiftKey&&document.activeElement===a[0]){e.preventDefault();a.at(-1).focus();}
    else if(!e.shiftKey&&document.activeElement===a.at(-1)){e.preventDefault();a[0].focus();}
  }
});
if(leads.length){
  $("leads").hidden=false;
  leads.forEach(l=>{const card=el("article","lead");card.append(badge("provisional"),el("h3","",l.title),el("p","",asText(l.note)));if(l.sources?.length)card.append(safeSources(l.sources));$("leadList").append(card);});
}
renderTree();renderDetail();
})();
