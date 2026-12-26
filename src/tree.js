import {
  STATUS_HELP,
  STATUS_ORDER,
  STATUS_TITLE,
  asText,
  classifySource,
  relationshipLabel,
  resolveSourcePreview,
  shortPlace,
  validStatus,
} from "./data.js";
import { renderFanChart } from "./fan.js";

const NS = "http://www.w3.org/2000/svg";
const CARD_W = 204;
const CARD_H = 108;
const V_XGAP = 22;
const V_YGAP = 64;
const H_XGAP = 74;
const H_YGAP = 20;
const PAD = 32;

const el = (tag, cls, txt) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
};

export function initTree(archive, { onShowOnMap, onMapBranch, onOpenLightbox, onDrawerBackdrop }) {
  const {
    people,
    root,
    parentsOf,
    childrenOf,
    paths,
    depths,
    countAncestors,
    personPlace,
    getBranchKey,
    getBranchColor,
  } = archive;
  const viewport = document.getElementById("treeViewport");
  const topDock = document.getElementById("treeTopDock");
  const genRuler = document.getElementById("treeGenRuler");
  const drawer = document.getElementById("detailDrawer");
  const reopenBtn = document.getElementById("treeDrawerOpenBtn");
  const branchBar = document.getElementById("branchBar");
  const minimapCanvas = document.getElementById("treeMinimap");
  const minimapWrap = document.getElementById("minimapWrap");
  const minimapShowBtn = document.getElementById("minimapShowBtn");
  const fanTooltip = document.getElementById("fanTooltip");
  const treeExpandControls = document.getElementById("treeExpandControls");
  const fanControls = document.getElementById("fanControls");

  const stage = el("div", "graph-stage");
  const svg = document.createElementNS(NS, "svg");
  svg.classList.add("graph-links");
  svg.setAttribute("aria-hidden", "true");
  const fanSvg = document.createElementNS(NS, "svg");
  fanSvg.classList.add("fan-svg");
  fanSvg.setAttribute("aria-label", "Radial fan pedigree chart");
  fanSvg.style.display = "none";
  const cardsLayer = el("div", "graph-cards");
  stage.append(svg, fanSvg, cardsLayer);
  viewport.prepend(stage);

  const state = {
    selected: root,
    focus: root,
    open: new Set(),
    orientation: "vertical", // "vertical" | "horizontal" | "fan"
    fanDepth: 7,
    fanColorMode: "branch", // "branch" | "evidence"
    confidenceFilter: "all", // "all" | "supported" | "confirmed"
    drawerOpen: true,
    minimapVisible: true,
  };

  const camera = { x: 0, y: 0, k: 1 };
  let animRaf = null;
  let visible = [];
  let fanVisibleIds = new Set();
  let byId = new Map();
  let worldBounds = { left: 0, right: CARD_W, top: 0, bottom: CARD_H };
  let initialized = false;

  const isMobile = () => window.matchMedia("(max-width: 860px)").matches;
  const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function statusAllowed(id) {
    if (id === state.focus || id === root) return true;
    const s = validStatus(people[id]?.status);
    if (state.confidenceFilter === "all") return true;
    if (state.confidenceFilter === "supported") return s !== "provisional";
    if (state.confidenceFilter === "confirmed") return s === "confirmed";
    return true;
  }

  function filteredParents(id) {
    return parentsOf(id).filter(statusAllowed);
  }

  // Branch quick-focus buttons (100% dynamic from archive.branches)
  function buildBranchBar() {
    branchBar.replaceChildren();
    const shortcuts = archive.branches.filter((b) => people[b.id]);
    const items = [
      { id: root, label: "Whole tree", color: getBranchColor("Direct").accent },
      ...shortcuts.map((b) => ({
        id: b.id,
        label: (b.label || people[b.id].name).replace(/\s+branch$/i, ""),
        color: getBranchColor(people[b.id]).accent,
      })),
    ];
    for (const item of items) {
      const btn = el("button", "");
      btn.type = "button";
      btn.dataset.focus = item.id;
      btn.setAttribute("aria-pressed", String(item.id === state.focus));
      const dot = el("span", "branch-dot");
      dot.style.background = item.color;
      btn.append(dot, document.createTextNode(item.label));
      btn.addEventListener("click", () => {
        if (item.id === root) resetToRoot();
        else focusBranch(item.id);
      });
      branchBar.append(btn);
    }
  }

  function openInitial() {
    state.open.clear();
    state.open.add(root);
    if (!isMobile()) {
      for (const p of parentsOf(root)) {
        state.open.add(p);
        for (const gp of parentsOf(p)) state.open.add(gp);
      }
    } else {
      for (const p of parentsOf(root)) state.open.add(p);
    }
  }

  // Camera & Smooth Animation
  function cancelAnim() {
    if (animRaf) {
      cancelAnimationFrame(animRaf);
      animRaf = null;
    }
  }

  function capZoom(k) {
    return Math.max(0.08, Math.min(2.2, k));
  }

  function applyTransform() {
    stage.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.k})`;
    document.getElementById("zoomLevel").textContent = `${Math.round(camera.k * 100)}%`;
    renderGenRuler();
    drawMinimap();
  }

  function animateCamera(target, duration = 360) {
    cancelAnim();
    if (prefersReducedMotion() || duration <= 0) {
      camera.x = target.x;
      camera.y = target.y;
      camera.k = target.k;
      applyTransform();
      return;
    }
    const start = { x: camera.x, y: camera.y, k: camera.k };
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    function tick(now) {
      const p = Math.min(1, (now - t0) / duration);
      const e = ease(p);
      camera.x = start.x + (target.x - start.x) * e;
      camera.y = start.y + (target.y - start.y) * e;
      camera.k = start.k + (target.k - start.k) * e;
      applyTransform();
      if (p < 1) animRaf = requestAnimationFrame(tick);
      else animRaf = null;
    }
    animRaf = requestAnimationFrame(tick);
  }

  function setZoom(k, cx = viewport.clientWidth / 2, cy = viewport.clientHeight / 2, animate = false) {
    const next = capZoom(k);
    const wx = (cx - camera.x) / camera.k;
    const wy = (cy - camera.y) / camera.k;
    const target = { k: next, x: cx - wx * next, y: cy - wy * next };
    if (animate) animateCamera(target, 200);
    else {
      cancelAnim();
      camera.k = target.k;
      camera.x = target.x;
      camera.y = target.y;
      applyTransform();
    }
  }

  function getTopDockClearance() {
    const h = topDock?.getBoundingClientRect().height || 48;
    return Math.round(h + 22);
  }

  function computeFitCamera() {
    const vw = Math.max(200, viewport.clientWidth);
    const vh = Math.max(200, viewport.clientHeight);
    const topSafe = getTopDockClearance() + (state.orientation === "horizontal" ? 26 : 6);
    const bottomSafe = 68;
    const leftSafe = state.orientation === "vertical" && !isMobile() ? 78 : PAD;
    const rightSafe = PAD;
    const availW = Math.max(120, vw - leftSafe - rightSafe);
    const availH = Math.max(120, vh - topSafe - bottomSafe);
    const b = worldBounds;
    const w = Math.max(1, b.right - b.left);
    const h = Math.max(1, b.bottom - b.top);
    const k = capZoom(Math.min(1.04, availW / w, availH / h));
    const x = leftSafe + (availW - w * k) / 2 - b.left * k;
    const y = topSafe + (availH - h * k) / 2 - b.top * k;
    return { x, y, k };
  }

  function fitGraph(animate = true) {
    animateCamera(computeFitCamera(), animate ? 380 : 0);
  }

  function centerNode(id, minZoom = 0.88, animate = true) {
    const n = byId.get(id);
    if (!n) return;
    const k = capZoom(Math.max(camera.k, minZoom));
    const x = viewport.clientWidth / 2 - (n.x + CARD_W / 2) * k;
    const y = viewport.clientHeight / 2 - (n.y + CARD_H / 2) * k;
    animateCamera({ x, y, k }, animate ? 420 : 0);
  }

  // Graph Layout Engine (Vertical & Horizontal)
  function makeGraph() {
    const seen = new Set();

    function collect(id, d = 0, trail = []) {
      if (d > 40 || trail.includes(id)) return null;
      const repeated = seen.has(id);
      seen.add(id);
      const node = {
        id,
        d,
        repeat: repeated,
        children: [],
        key: trail.concat(id).join("|"),
      };
      if (!repeated && state.open.has(id)) {
        node.children = filteredParents(id)
          .map((p) => collect(p, d + 1, trail.concat(id)))
          .filter(Boolean);
      }
      if (state.orientation === "vertical") {
        node.span = node.children.length
          ? Math.max(CARD_W, node.children.reduce((sum, c) => sum + c.span, 0) + V_XGAP * (node.children.length - 1))
          : CARD_W;
      } else {
        node.span = node.children.length
          ? Math.max(CARD_H, node.children.reduce((sum, c) => sum + c.span, 0) + H_YGAP * (node.children.length - 1))
          : CARD_H;
      }
      return node;
    }

    const top = collect(state.focus);
    visible = [];
    byId = new Map();

    if (state.orientation === "vertical") {
      const stepY = CARD_H + V_YGAP;
      function placeV(n, left) {
        n.x = left + (n.span - CARD_W) / 2;
        n.y = -n.d * stepY;
        visible.push(n);
        if (!byId.has(n.id)) byId.set(n.id, n);
        let x = left;
        for (const c of n.children) {
          placeV(c, x);
          x += c.span + V_XGAP;
        }
      }
      placeV(top, 0);
    } else {
      const stepX = CARD_W + H_XGAP;
      function placeH(n, topPos) {
        n.x = n.d * stepX;
        n.y = topPos + (n.span - CARD_H) / 2;
        visible.push(n);
        if (!byId.has(n.id)) byId.set(n.id, n);
        let y = topPos;
        for (const c of n.children) {
          placeH(c, y);
          y += c.span + H_YGAP;
        }
      }
      placeH(top, 0);
    }

    const xs = visible.map((n) => n.x);
    const ys = visible.map((n) => n.y);
    worldBounds = {
      left: Math.min(...xs) - 18,
      right: Math.max(...xs) + CARD_W + 18,
      top: Math.min(...ys) - 24,
      bottom: Math.max(...ys) + CARD_H + 18,
    };
  }

  // Active lineage path set (for glowing path highlighting)
  function getActiveLineageSet() {
    const p = pathFrom(state.focus, state.selected);
    return new Set(p || [state.selected]);
  }

  function drawLink(childNode, parentNode, activeSet) {
    const path = document.createElementNS(NS, "path");
    let d;
    if (state.orientation === "vertical") {
      const x1 = childNode.x + CARD_W / 2;
      const y1 = childNode.y;
      const x2 = parentNode.x + CARD_W / 2;
      const y2 = parentNode.y + CARD_H;
      const midY = (y1 + y2) / 2;
      d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
    } else {
      const x1 = childNode.x + CARD_W;
      const y1 = childNode.y + CARD_H / 2;
      const x2 = parentNode.x;
      const y2 = parentNode.y + CARD_H / 2;
      const midX = (x1 + x2) / 2;
      d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
    }
    path.setAttribute("d", d);
    path.classList.add("graph-line");
    if (validStatus(people[parentNode.id].status) === "provisional") {
      path.classList.add("tentative");
    }
    const isHighlighted =
      activeSet.size > 1 && activeSet.has(childNode.id) && activeSet.has(parentNode.id);
    if (isHighlighted) {
      path.classList.add("highlighted");
    } else if (state.selected !== state.focus && activeSet.size > 1) {
      path.classList.add("dimmed");
    }
    path.dataset.from = childNode.id;
    path.dataset.to = parentNode.id;
    svg.append(path);
  }

  function makeBadge(status) {
    const st = validStatus(status);
    const b = el("span", `badge ${st}`, STATUS_TITLE[st]);
    b.title = STATUS_HELP[st];
    return b;
  }

  function buildPersonCard(n, activeSet) {
    const id = n.id;
    const p = people[id];
    const keys = filteredParents(id);
    const isOpen = state.open.has(id);
    const branchColor = getBranchColor(p);
    const isSelected = id === state.selected;
    const onPath = activeSet.size > 1 && activeSet.has(id);

    const holder = el("div", "graph-node");
    holder.style.left = `${n.x}px`;
    holder.style.top = `${n.y}px`;
    holder.dataset.person = id;
    if (state.selected !== state.focus && activeSet.size > 1 && !onPath) {
      holder.classList.add("dimmed");
    }

    const card = el(
      "button",
      `graph-person ${validStatus(p.status)}${isSelected ? " selected" : ""}${onPath ? " on-path" : ""}`
    );
    card.type = "button";
    card.style.setProperty("--node-accent", branchColor.accent);
    card.dataset.select = id;
    card.setAttribute("aria-label", `Open ${p.name}'s profile`);
    card.setAttribute("aria-pressed", String(isSelected));

    const head = el("div", "card-head");
    head.append(el("div", "person-name", p.name));
    card.append(head);

    const placeStr = shortPlace(p.place);
    if (placeStr) {
      card.append(el("div", "card-place", placeStr));
    }

    const foot = el("div", "card-foot");
    const yearsStr =
      asText(p.years) || (id === root ? "Starting person" : parentsOf(root).includes(id) ? "Parent" : "");
    foot.append(el("span", "card-years", yearsStr));
    if (n.repeat) {
      foot.append(el("span", "repeat-chip", "Shared line"));
    } else {
      foot.append(makeBadge(p.status));
    }
    card.append(foot);

    card.addEventListener("click", () => {
      select(id, true);
    });
    card.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      if (keys.length && !n.repeat) toggleNode(id, n);
    });

    holder.append(card);

    if (keys.length && !n.repeat) {
      const hiddenAnc = countAncestors(id);
      const toggle = el(
        "button",
        `graph-toggle ${state.orientation}${isOpen ? " is-open" : ""}`,
        isOpen ? "−" : `+${hiddenAnc > keys.length ? hiddenAnc : keys.length}`
      );
      toggle.type = "button";
      toggle.dataset.toggle = id;
      toggle.setAttribute("aria-label", `${isOpen ? "Hide" : "Show"} parents of ${p.name}`);
      toggle.setAttribute("aria-expanded", String(isOpen));
      toggle.title = isOpen
        ? `Hide parents of ${p.name}`
        : `Reveal ${keys.length} recorded parent${keys.length === 1 ? "" : "s"} (${hiddenAnc} total in line)`;
      toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleNode(id, n);
      });
      holder.append(toggle);
    } else if (n.repeat) {
      const jumpPrimary = el("button", `graph-toggle ${state.orientation} repeat-toggle`, "↗");
      jumpPrimary.type = "button";
      jumpPrimary.title = "Jump to primary card for this shared ancestor";
      jumpPrimary.setAttribute("aria-label", `Jump to primary card for ${p.name}`);
      jumpPrimary.addEventListener("click", (e) => {
        e.stopPropagation();
        centerNode(id, 0.95, true);
        select(id, false);
        pulseCard(id);
      });
      holder.append(jumpPrimary);
    }

    return holder;
  }

  function pulseCard(id) {
    const elNode = cardsLayer.querySelector(`.graph-node[data-person="${CSS.escape(id)}"]`);
    if (!elNode) return;
    elNode.classList.remove("pulse");
    void elNode.offsetWidth;
    elNode.classList.add("pulse");
  }

  function toggleNode(id, nodeSnapshot) {
    const screenX = nodeSnapshot.x * camera.k + camera.x;
    const screenY = nodeSnapshot.y * camera.k + camera.y;
    const opening = !state.open.has(id);
    if (opening) state.open.add(id);
    else state.open.delete(id);
    renderTree();
    const updated = byId.get(id);
    if (updated) {
      cancelAnim();
      camera.x = screenX - updated.x * camera.k;
      camera.y = screenY - updated.y * camera.k;
      applyTransform();

      // When expanding parents, gently pan if newly revealed parent cards fall outside the safe viewport
      if (opening && updated.children?.length) {
        const vw = viewport.clientWidth;
        const vh = viewport.clientHeight;
        const leftSafe = state.orientation === "vertical" && !isMobile() ? 78 : 24;
        const rightSafe = vw - 24;
        const topSafe = getTopDockClearance() + 14;
        const bottomSafe = vh - 68;
        const minX = Math.min(...updated.children.map((c) => c.x * camera.k + camera.x));
        const maxX = Math.max(...updated.children.map((c) => (c.x + CARD_W) * camera.k + camera.x));
        const minY = Math.min(...updated.children.map((c) => c.y * camera.k + camera.y));
        const maxY = Math.max(...updated.children.map((c) => (c.y + CARD_H) * camera.k + camera.y));
        let dx = 0;
        let dy = 0;
        if (minX < leftSafe) dx = leftSafe - minX;
        else if (maxX > rightSafe) dx = rightSafe - maxX;
        if (minY < topSafe) dy = topSafe - minY;
        else if (maxY > bottomSafe) dy = bottomSafe - maxY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
          animateCamera({ x: camera.x + dx, y: camera.y + dy, k: camera.k }, 260);
        }
      }
    }
    const toggleBtn = cardsLayer.querySelector(`[data-toggle="${CSS.escape(id)}"]`);
    toggleBtn?.focus({ preventScroll: true });
  }

  function renderGenRuler() {
    genRuler.replaceChildren();
    if (state.orientation === "fan" || !visible.length) return;
    const focusBaseGen = (depths.get(state.focus) || 0) + 1;
    const byDepth = new Map();
    for (const n of visible) {
      if (!byDepth.has(n.d)) byDepth.set(n.d, n);
    }
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const topClear = getTopDockClearance();
    for (const [d, sample] of byDepth) {
      const genNum = focusBaseGen + d;
      if (state.orientation === "vertical") {
        const sy = (sample.y + CARD_H / 2) * camera.k + camera.y;
        if (sy < topClear + 8 || sy > vh - 58) continue;
        const lbl = el("div", "gen-label", `Gen ${genNum}`);
        lbl.style.top = `${sy}px`;
        genRuler.append(lbl);
      } else {
        const sx = (sample.x + CARD_W / 2) * camera.k + camera.x;
        if (sx < 40 || sx > vw - 40) continue;
        const lbl = el("div", "gen-label horizontal", `Gen ${genNum}`);
        lbl.style.left = `${sx}px`;
        lbl.style.top = `${topClear + 6}px`;
        genRuler.append(lbl);
      }
    }
  }

  // Interactive Canvas 2D Minimap
  let minimapMetrics = null;
  function drawMinimap() {
    if (state.orientation === "fan" || !state.minimapVisible || !minimapCanvas || isMobile()) return;
    const ctx = minimapCanvas.getContext("2d");
    if (!ctx) return;
    const cw = minimapCanvas.width;
    const ch = minimapCanvas.height;
    ctx.clearRect(0, 0, cw, ch);

    const b = worldBounds;
    const bw = Math.max(1, b.right - b.left);
    const bh = Math.max(1, b.bottom - b.top);
    const pad = 10;
    const scale = Math.min((cw - pad * 2) / bw, (ch - pad * 2) / bh);
    const ox = (cw - bw * scale) / 2 - b.left * scale;
    const oy = (ch - bh * scale) / 2 - b.top * scale;
    minimapMetrics = { scale, ox, oy };

    // Draw nodes
    for (const n of visible) {
      const color = getBranchColor(people[n.id]).accent;
      ctx.fillStyle = n.id === state.selected ? "#122922" : color;
      ctx.globalAlpha = n.id === state.selected ? 1 : 0.72;
      const nx = ox + n.x * scale;
      const ny = oy + n.y * scale;
      const nw = Math.max(3, CARD_W * scale);
      const nh = Math.max(2, CARD_H * scale);
      ctx.fillRect(nx, ny, nw, nh);
    }
    ctx.globalAlpha = 1;

    // Draw viewport frame
    const vx1 = (-camera.x / camera.k) * scale + ox;
    const vy1 = (-camera.y / camera.k) * scale + oy;
    const vw = (viewport.clientWidth / camera.k) * scale;
    const vh = (viewport.clientHeight / camera.k) * scale;
    ctx.strokeStyle = "#18362c";
    ctx.lineWidth = 1.5;
    ctx.fillStyle = "rgba(42, 99, 75, 0.12)";
    ctx.fillRect(vx1, vy1, vw, vh);
    ctx.strokeRect(vx1, vy1, vw, vh);
  }

  function panFromMinimap(e) {
    if (!minimapMetrics) return;
    const rect = minimapCanvas.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * minimapCanvas.width;
    const my = ((e.clientY - rect.top) / rect.height) * minimapCanvas.height;
    const worldX = (mx - minimapMetrics.ox) / minimapMetrics.scale;
    const worldY = (my - minimapMetrics.oy) / minimapMetrics.scale;
    cancelAnim();
    camera.x = viewport.clientWidth / 2 - worldX * camera.k;
    camera.y = viewport.clientHeight / 2 - worldY * camera.k;
    applyTransform();
  }

  let minimapDragging = false;
  minimapCanvas.addEventListener("pointerdown", (e) => {
    minimapDragging = true;
    minimapCanvas.setPointerCapture(e.pointerId);
    panFromMinimap(e);
  });
  minimapCanvas.addEventListener("pointermove", (e) => {
    if (minimapDragging) panFromMinimap(e);
  });
  minimapCanvas.addEventListener("pointerup", () => {
    minimapDragging = false;
  });

  document.getElementById("minimapToggle").addEventListener("click", () => {
    state.minimapVisible = false;
    minimapWrap.hidden = true;
    minimapShowBtn.hidden = false;
  });
  minimapShowBtn.addEventListener("click", () => {
    state.minimapVisible = true;
    minimapWrap.hidden = false;
    minimapShowBtn.hidden = true;
    drawMinimap();
  });

  function positionFanTooltip(clientX, clientY) {
    const area = viewport.getBoundingClientRect();
    const tw = fanTooltip.offsetWidth || 210;
    const th = fanTooltip.offsetHeight || 72;
    let x = clientX - area.left + 14;
    let y = clientY - area.top - th - 12;
    if (x + tw > area.width - 12) x = clientX - area.left - tw - 14;
    if (x < 12) x = 12;
    if (y < 12) y = clientY - area.top + 18;
    fanTooltip.style.left = `${x}px`;
    fanTooltip.style.top = `${y}px`;
  }

  function handleFanHover(info) {
    if (!info) {
      fanTooltip.hidden = true;
      return;
    }
    if (info.moveOnly) {
      if (!fanTooltip.hidden) positionFanTooltip(info.clientX, info.clientY);
      return;
    }
    fanTooltip.replaceChildren();
    const head = el("div", "fan-tt-head");
    head.append(el("strong", "", info.person.name), makeBadge(info.person.status));
    fanTooltip.append(head);
    const meta = [info.rel, `Gen ${info.gen}`, asText(info.person.years)].filter(Boolean).join(" · ");
    fanTooltip.append(el("div", "fan-tt-meta", meta));
    if (info.place) fanTooltip.append(el("div", "fan-tt-place", info.place));
    fanTooltip.append(el("div", "fan-tt-hint", "Click for profile · Double-click to center fan"));
    fanTooltip.hidden = false;
    positionFanTooltip(info.clientX, info.clientY);
  }

  function syncModeChrome() {
    const isFan = state.orientation === "fan";
    treeExpandControls.hidden = isFan;
    fanControls.hidden = !isFan;
    svg.style.display = isFan ? "none" : "";
    cardsLayer.style.display = isFan ? "none" : "";
    fanSvg.style.display = isFan ? "block" : "none";
    if (isFan) {
      minimapWrap.hidden = true;
      minimapShowBtn.hidden = true;
    } else {
      minimapWrap.hidden = !state.minimapVisible;
      minimapShowBtn.hidden = state.minimapVisible;
      fanTooltip.hidden = true;
    }
  }

  function updateFocusUI() {
    const focusName = state.focus === root ? "Whole family" : `${people[state.focus].name}’s ancestry`;
    document.getElementById("focusLabel").textContent = focusName;
    const uniqueCount =
      state.orientation === "fan" ? fanVisibleIds.size : new Set(visible.map((n) => n.id)).size;
    document.getElementById("visibleCount").textContent = `${uniqueCount} visible`;
    for (const btn of branchBar.querySelectorAll("[data-focus]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.focus === state.focus));
    }
  }

  function renderTree() {
    syncModeChrome();
    if (state.orientation === "fan") {
      visible = [];
      byId = new Map();
      const result = renderFanChart({
        svgEl: fanSvg,
        archive,
        focusId: state.focus,
        selectedId: state.selected,
        maxGens: state.fanDepth,
        colorMode: state.fanColorMode,
        filteredParents,
        onSelect: (id) => select(id, true),
        onFocus: (id) => {
          fanTooltip.hidden = true;
          focusBranch(id);
        },
        onHover: handleFanHover,
      });
      fanVisibleIds = result.visibleIds;
      worldBounds = result.bounds;
      updateFocusUI();
      if (!initialized) {
        initialized = true;
        fitGraph(false);
      } else {
        applyTransform();
      }
      return;
    }

    makeGraph();
    svg.replaceChildren();
    cardsLayer.replaceChildren();
    const activeSet = getActiveLineageSet();
    // Draw dimmed links first, highlighted links on top
    const linkPairs = [];
    for (const n of visible) {
      for (const par of n.children) linkPairs.push([n, par]);
    }
    const normalPairs = [];
    const highlightPairs = [];
    for (const pair of linkPairs) {
      if (activeSet.size > 1 && activeSet.has(pair[0].id) && activeSet.has(pair[1].id)) {
        highlightPairs.push(pair);
      } else {
        normalPairs.push(pair);
      }
    }
    for (const [c, p] of normalPairs) drawLink(c, p, activeSet);
    for (const [c, p] of highlightPairs) drawLink(c, p, activeSet);
    for (const n of visible) cardsLayer.append(buildPersonCard(n, activeSet));

    updateFocusUI();
    if (!initialized) {
      initialized = true;
      fitGraph(false);
    } else {
      applyTransform();
    }
  }

  function updateSelectionHighlights() {
    if (state.orientation === "fan") {
      renderTree();
      return;
    }
    const activeSet = getActiveLineageSet();
    const hasLineageFocus = state.selected !== state.focus && activeSet.size > 1;
    for (const nodeEl of cardsLayer.querySelectorAll(".graph-node")) {
      const id = nodeEl.dataset.person;
      const isSelected = id === state.selected;
      const onPath = hasLineageFocus && activeSet.has(id);
      nodeEl.classList.toggle("dimmed", hasLineageFocus && !onPath);
      const btn = nodeEl.querySelector(".graph-person");
      if (btn) {
        btn.classList.toggle("selected", isSelected);
        btn.classList.toggle("on-path", onPath);
        btn.setAttribute("aria-pressed", String(isSelected));
      }
    }
    for (const line of svg.querySelectorAll(".graph-line")) {
      const hi = hasLineageFocus && activeSet.has(line.dataset.from) && activeSet.has(line.dataset.to);
      line.classList.toggle("highlighted", hi);
      line.classList.toggle("dimmed", hasLineageFocus && !hi);
      if (hi) svg.append(line); // Bring highlighted path to front
    }
    drawMinimap();
  }

  // Graph Traversal Helpers
  function contains(branchId, targetId) {
    if (branchId === targetId) return true;
    const seen = new Set();
    const stack = [branchId];
    while (stack.length) {
      const cur = stack.pop();
      if (cur === targetId) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const p of filteredParents(cur)) stack.push(p);
    }
    return false;
  }

  function pathFrom(startId, targetId) {
    const queue = [[startId]];
    const seen = new Set();
    for (let i = 0; i < queue.length; i++) {
      const path = queue[i];
      const last = path[path.length - 1];
      if (last === targetId) return path;
      if (seen.has(last)) continue;
      seen.add(last);
      for (const p of filteredParents(last)) queue.push([...path, p]);
    }
    return null;
  }

  // Drawer Open / Close
  function setDrawerOpen(open) {
    state.drawerOpen = open;
    if (isMobile()) {
      drawer.classList.toggle("mobile-open", open);
      onDrawerBackdrop?.(open);
      reopenBtn.hidden = open;
    } else {
      drawer.classList.toggle("collapsed", !open);
      reopenBtn.hidden = open;
    }
  }

  reopenBtn.addEventListener("click", () => setDrawerOpen(true));

  // Rich Profile Drawer Renderer
  function renderDetail() {
    const id = state.selected;
    const p = people[id];
    if (!p) return;

    drawer.replaceChildren();
    const branchKey = getBranchKey(p);
    const branchColor = getBranchColor(p);

    const header = el("div", "drawer-header");
    const kicker = el("div", "drawer-kicker");
    const dot = el("span", "branch-dot");
    dot.style.background = branchColor.accent;
    kicker.append(dot, document.createTextNode(`${asText(p.branch) || "Family"} branch`));
    const closeBtn = el("button", "drawer-close-btn", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close profile panel");
    closeBtn.addEventListener("click", () => setDrawerOpen(false));
    header.append(kicker, closeBtn);
    drawer.append(header);

    const title = el("h2", "profile-name", p.name);
    title.id = "detailName";
    drawer.append(title);

    const trailFromRoot = paths.get(id) || [id];
    const genDepth = trailFromRoot.length - 1;
    const relText = `${relationshipLabel(genDepth)} · Generation ${genDepth + 1}`;
    drawer.append(el("p", "profile-relation", relText));

    // Breadcrumb trail back to Vera
    if (trailFromRoot.length > 1) {
      const trailEl = el("div", "lineage-trail");
      trailEl.setAttribute("aria-label", "Direct lineage path");
      trailFromRoot.forEach((stepId, idx) => {
        if (idx > 0) trailEl.append(el("span", "trail-sep", "→"));
        const shortName = people[stepId].name.split(/\s+/)[0];
        if (idx === trailFromRoot.length - 1) {
          trailEl.append(el("span", "trail-current", shortName));
        } else {
          const btn = el("button", "trail-btn", shortName);
          btn.type = "button";
          btn.title = people[stepId].name;
          btn.addEventListener("click", () => jump(stepId, true));
          trailEl.append(btn);
        }
      });
      drawer.append(trailEl);
    }

    // Key facts summary box
    const facts = el("div", "profile-facts");
    if (p.years) {
      const r = el("div", "fact-row");
      r.append(el("span", "fact-label", "Lifespan"), el("span", "fact-value", asText(p.years)));
      facts.append(r);
    }
    if (p.place) {
      const r = el("div", "fact-row");
      r.append(el("span", "fact-label", "Place"), el("span", "fact-value", asText(p.place)));
      facts.append(r);
    }
    const evRow = el("div", "fact-row");
    evRow.append(el("span", "fact-label", "Evidence"), makeBadge(p.status));
    facts.append(evRow);
    drawer.append(facts);

    // Quick Action Buttons
    const actions = el("div", "profile-actions");
    if (parentsOf(id).length && id !== state.focus) {
      const focusBtn = el("button", "btn-primary", "Focus this branch");
      focusBtn.type = "button";
      focusBtn.addEventListener("click", () => focusBranch(id));
      actions.append(focusBtn);
    }
    if (personPlace.has(id)) {
      const mapBtn = el("button", "btn-secondary", "Show on Atlas");
      mapBtn.type = "button";
      mapBtn.addEventListener("click", () => onShowOnMap?.(id));
      actions.append(mapBtn);
    }
    if (parentsOf(id).length && id !== root) {
      const branchMapBtn = el("button", "btn-secondary", "Map this lineage");
      branchMapBtn.type = "button";
      branchMapBtn.title = `Filter Origins Atlas to ${p.name}'s ancestors`;
      branchMapBtn.addEventListener("click", () => onMapBranch?.(id));
      actions.append(branchMapBtn);
    }
    if (actions.children.length) drawer.append(actions);

    // Biographical Note
    if (p.note) {
      const sec = el("section", "drawer-section");
      sec.append(el("h3", "", "Historical notes"), el("p", "profile-note", asText(p.note)));
      drawer.append(sec);
    }

    // Recorded Parents
    const parIds = parentsOf(id);
    if (parIds.length) {
      const sec = el("section", "drawer-section");
      sec.append(el("h3", "", "Recorded parents"));
      const list = el("div", "relative-list");
      for (const pid of parIds) {
        list.append(makeRelativeCard(pid));
      }
      sec.append(list);
      drawer.append(sec);
    }

    // Recorded Children
    const childIds = childrenOf(id);
    if (childIds.length) {
      const sec = el("section", "drawer-section");
      sec.append(el("h3", "", "Recorded children"));
      const list = el("div", "relative-list");
      for (const cid of childIds) {
        list.append(makeRelativeCard(cid));
      }
      sec.append(list);
      drawer.append(sec);
    }

    // Sources & Records
    const srcSec = el("section", "drawer-section");
    srcSec.append(el("h3", "", `Sources & records${p.sources?.length ? ` (${p.sources.length})` : ""}`));
    if (p.sources?.length) {
      const list = el("div", "sources-list");
      for (const s of p.sources) {
        if (!s) continue;
        const item = el("div", "source-item");
        const top = el("div", "source-top");
        const label = asText(s.label || s.title || s.url || s);
        const { kind } = classifySource(s);
        const resolved = s.url ? resolveSourcePreview(s.url) : null;

        if (resolved?.externalUrl) {
          const a = el("a", "source-link", label);
          a.href = resolved.isLocalAsset ? resolved.previewUrl : resolved.externalUrl;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          top.append(a);
        } else {
          top.append(el("span", "source-text", label));
        }
        top.append(el("span", "source-kind", kind));
        item.append(top);

        if (resolved?.previewUrl) {
          const previewBtn = el("button", "source-thumb-btn", "Preview scan");
          previewBtn.type = "button";
          previewBtn.addEventListener("click", () => {
            onOpenLightbox?.(resolved.previewUrl, label, resolved.isLocalAsset ? resolved.previewUrl : resolved.externalUrl);
          });
          item.append(previewBtn);
        }
        list.append(item);
      }
      srcSec.append(list);
    } else {
      srcSec.append(el("p", "drawer-muted", "No external record linked to this profile yet."));
    }
    drawer.append(srcSec);

    // Evidence context
    const evSec = el("section", "drawer-section");
    evSec.append(
      el("h3", "", "Evidence standard"),
      el("p", "drawer-muted", STATUS_HELP[validStatus(p.status)])
    );
    drawer.append(evSec);

    drawer.scrollTop = 0;
  }

  function makeRelativeCard(relId) {
    const rp = people[relId];
    const btn = el("button", "relative-card");
    btn.type = "button";
    const info = el("div", "relative-card-info");
    info.append(el("span", "relative-card-name", rp.name));
    const sub = [asText(rp.years), shortPlace(rp.place)].filter(Boolean).join(" · ");
    if (sub) info.append(el("span", "relative-card-years", sub));
    btn.append(info, makeBadge(rp.status));
    btn.addEventListener("click", () => jump(relId, true));
    return btn;
  }

  function select(id, openDrawer = true) {
    if (!people[id]) return;
    state.selected = id;
    updateSelectionHighlights();
    renderDetail();
    if (openDrawer) setDrawerOpen(true);
  }

  function jump(id, openDrawer = true) {
    if (!people[id]) return;
    if (!statusAllowed(id)) {
      state.confidenceFilter = "all";
      document.getElementById("treeConfidence").value = "all";
    }
    if (!contains(state.focus, id)) state.focus = root;
    const p = pathFrom(state.focus, id);
    if (!p) return;

    if (state.orientation === "fan") {
      // If target is deeper than the current fan rings, shift focus closer so the person sits clearly inside the fan
      if (p.length > state.fanDepth) {
        state.focus = p[Math.max(0, p.length - 3)];
      }
      state.selected = id;
      renderTree();
      fitGraph(true);
      renderDetail();
      if (openDrawer) setDrawerOpen(true);
      return;
    }

    p.slice(0, -1).forEach((k) => state.open.add(k));
    renderTree();
    centerNode(id, 0.9, true);
    select(id, openDrawer);
    pulseCard(id);
  }

  function focusBranch(id) {
    if (!people[id]) return;
    state.focus = id;
    state.open.add(id);
    for (const p of filteredParents(id)) state.open.add(p);
    renderTree();
    fitGraph(true);
    select(id, !isMobile());
  }

  function resetToRoot() {
    state.focus = root;
    state.confidenceFilter = "all";
    document.getElementById("treeConfidence").value = "all";
    openInitial();
    renderTree();
    fitGraph(true);
    select(root, !isMobile());
  }

  // Expand +1 generation of currently visible leaf nodes
  function expandOneGeneration() {
    let added = 0;
    for (const n of visible) {
      if (!n.repeat && !state.open.has(n.id) && filteredParents(n.id).length) {
        state.open.add(n.id);
        added++;
      }
    }
    if (added > 0) {
      renderTree();
      fitGraph(true);
    }
  }

  // Direct Manipulation: Drag, Pinch, Wheel, Keyboard
  const pointers = new Map();
  let gesture = null;
  let suppressClickUntil = 0;

  function regionPoint(e) {
    const r = viewport.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function startPinch() {
    cancelAnim();
    const [a, b] = [...pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    gesture = {
      type: "pinch",
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      scale: camera.k,
      wx: (mid.x - camera.x) / camera.k,
      wy: (mid.y - camera.y) / camera.k,
      moved: true,
    };
    viewport.classList.add("dragging");
    for (const pid of pointers.keys()) {
      try {
        viewport.setPointerCapture(pid);
      } catch {}
    }
  }

  viewport.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = regionPoint(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      startPinch();
      return;
    }
    if (pointers.size === 1) {
      cancelAnim();
      gesture = { type: "pan", start: p, x: camera.x, y: camera.y, moved: false };
    }
  });

  viewport.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId) || !gesture) return;
    const p = regionPoint(e);
    pointers.set(e.pointerId, p);
    if (pointers.size >= 2 && gesture.type === "pinch") {
      const [a, b] = [...pointers.values()];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      camera.k = capZoom((gesture.scale * Math.hypot(a.x - b.x, a.y - b.y)) / gesture.dist);
      camera.x = mx - gesture.wx * camera.k;
      camera.y = my - gesture.wy * camera.k;
      applyTransform();
    } else if (gesture.type === "pan") {
      const dx = p.x - gesture.start.x;
      const dy = p.y - gesture.start.y;
      if (!gesture.moved && Math.hypot(dx, dy) > 5) {
        gesture.moved = true;
        viewport.classList.add("dragging");
        try {
          viewport.setPointerCapture(e.pointerId);
        } catch {}
      }
      if (gesture.moved) {
        camera.x = gesture.x + dx;
        camera.y = gesture.y + dy;
        applyTransform();
      }
    }
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    if (gesture?.moved) suppressClickUntil = performance.now() + 260;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const [p] = pointers.values();
      gesture = { type: "pan", start: p, x: camera.x, y: camera.y, moved: true };
    } else if (!pointers.size) {
      gesture = null;
      viewport.classList.remove("dragging");
    }
  }

  viewport.addEventListener("pointerup", endPointer);
  viewport.addEventListener("pointercancel", endPointer);
  viewport.addEventListener("pointerleave", (e) => {
    if (!viewport.hasPointerCapture(e.pointerId) && e.pointerType === "mouse") endPointer(e);
  });
  viewport.addEventListener(
    "click",
    (e) => {
      if (performance.now() < suppressClickUntil && e.detail > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );

  viewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const p = regionPoint(e);
      setZoom(camera.k * Math.exp(-e.deltaY * 0.0014), p.x, p.y, false);
    },
    { passive: false }
  );

  viewport.addEventListener("keydown", (e) => {
    if (e.target !== viewport) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "+", "=", "-", "Home", "f", "F"].includes(e.key)) {
      e.preventDefault();
      cancelAnim();
      if (e.key === "ArrowUp") camera.y += 90;
      else if (e.key === "ArrowDown") camera.y -= 90;
      else if (e.key === "ArrowLeft") camera.x += 90;
      else if (e.key === "ArrowRight") camera.x -= 90;
      else if (e.key === "+" || e.key === "=") {
        setZoom(camera.k * 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2, true);
        return;
      } else if (e.key === "-") {
        setZoom(camera.k / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2, true);
        return;
      } else {
        fitGraph(true);
        return;
      }
      applyTransform();
    }
  });

  // Toolbar Bindings
  document.getElementById("zoomIn").addEventListener("click", () =>
    setZoom(camera.k * 1.28, viewport.clientWidth / 2, viewport.clientHeight / 2, true)
  );
  document.getElementById("zoomOut").addEventListener("click", () =>
    setZoom(camera.k / 1.28, viewport.clientWidth / 2, viewport.clientHeight / 2, true)
  );
  document.getElementById("fitBtn").addEventListener("click", () => fitGraph(true));
  document.getElementById("expandOne").addEventListener("click", expandOneGeneration);
  document.getElementById("expandAll").addEventListener("click", () => {
    for (const id of paths.keys()) {
      if (filteredParents(id).length) state.open.add(id);
    }
    renderTree();
    centerNode(byId.has(state.selected) ? state.selected : state.focus, 0.72, true);
  });
  document.getElementById("collapseAll").addEventListener("click", () => {
    state.open.clear();
    renderTree();
    fitGraph(true);
    select(state.focus, false);
  });
  document.getElementById("homeBtn").addEventListener("click", resetToRoot);

  document.getElementById("treeConfidence").addEventListener("change", (e) => {
    state.confidenceFilter = e.target.value;
    renderTree();
    fitGraph(true);
  });

  for (const btn of document.querySelectorAll("[data-orient]")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.orient;
      if (next === state.orientation) return;
      state.orientation = next;
      for (const b of document.querySelectorAll("[data-orient]")) {
        b.setAttribute("aria-pressed", String(b.dataset.orient === next));
      }
      renderTree();
      fitGraph(true);
    });
  }

  document.getElementById("fanDepth").addEventListener("change", (e) => {
    state.fanDepth = Number(e.target.value) || 7;
    if (state.orientation === "fan") {
      renderTree();
      fitGraph(true);
    }
  });

  for (const btn of document.querySelectorAll("[data-fan-color]")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.fanColor;
      if (next === state.fanColorMode) return;
      state.fanColorMode = next;
      for (const b of document.querySelectorAll("[data-fan-color]")) {
        b.setAttribute("aria-pressed", String(b.dataset.fanColor === next));
      }
      if (state.orientation === "fan") renderTree();
    });
  }

  let prevW = viewport.clientWidth;
  let prevH = viewport.clientHeight;
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => {
      const w = viewport.clientWidth;
      const h = viewport.clientHeight;
      if (!w || !h) return;
      if (initialized && prevW && prevH) {
        camera.x += (w - prevW) / 2;
        camera.y += (h - prevH) / 2;
        applyTransform();
      }
      prevW = w;
      prevH = h;
    }).observe(viewport);
  }

  // Initial setup
  buildBranchBar();
  openInitial();
  if (isMobile()) setDrawerOpen(false);
  else setDrawerOpen(true);
  renderTree();
  renderDetail();

  return {
    showProfile: (id) => jump(id, true),
    resetToRoot,
    closeMobileDrawer: () => {
      if (isMobile()) setDrawerOpen(false);
    },
    onShow: () => {
      requestAnimationFrame(() => {
        if (!initialized) fitGraph(false);
        else applyTransform();
      });
    },
  };
}
