import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { STATUS_ORDER, STATUS_TITLE, asText, resolveSourcePreview } from "./data.js";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

const el = (tag, cls, txt) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
};

function plural(n, word, pluralForm) {
  return `${n} ${n === 1 ? word : pluralForm || `${word}s`}`;
}

function countsOf(entries) {
  const c = { confirmed: 0, supported: 0, provisional: 0 };
  for (const e of entries) c[e.status]++;
  return c;
}

// Interpolate a smooth curved arc between two [lon, lat] points
function makeArcCoords(from, to, steps = 28) {
  const [lon1, lat1] = from;
  const [lon2, lat2] = to;
  const dLon = lon2 - lon1;
  const dLat = lat2 - lat1;
  const dist = Math.hypot(dLon, dLat);
  const arch = Math.min(14, dist * 0.22);
  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lon = lon1 + dLon * t;
    const lat = lat1 + dLat * t + Math.sin(Math.PI * t) * arch;
    coords.push([lon, Math.max(-85, Math.min(85, lat))]);
  }
  return coords;
}

// Angular distance in degrees between two [lon, lat] points (3D globe front-hemisphere check)
function angularDistDeg(lon1, lat1, lon2, lat2) {
  const rad = Math.PI / 180;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dp = (lon2 - lon1) * rad;
  const cos = Math.max(
    -1,
    Math.min(1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dp))
  );
  return Math.acos(cos) / rad;
}

// Compute weighted geographic centroid of a set of placeGroups
function centroidOf(groups) {
  if (!groups.length) return [-20, 40];
  let lonSum = 0;
  let latSum = 0;
  let wSum = 0;
  for (const g of groups) {
    const w = Math.max(1, g.entries?.length || 1);
    lonSum += g.lon * w;
    latSum += g.lat * w;
    wSum += w;
  }
  return [lonSum / wSum, latSum / wSum];
}

// Transform OpenFreeMap vector style into a serene, uncluttered archival historical atlas
function applyArchivalAtlasStyle(map) {
  const style = map.getStyle();
  if (!style?.layers) return;

  for (const layer of style.layers) {
    const id = layer.id.toLowerCase();
    const type = layer.type;

    // Strip street-level clutter so the map stays calm and readable as a historical atlas
    if (
      /road|highway|motorway|trunk|street|path|rail|tunnel|bridge|aeroway|airport|building|housenumber|poi|transit|ferry|oneway/.test(
        id
      )
    ) {
      try {
        map.setLayoutProperty(layer.id, "visibility", "none");
      } catch {}
      continue;
    }

    if (type === "background") {
      try {
        map.setPaintProperty(layer.id, "background-color", "#f2ede1");
      } catch {}
      continue;
    }

    if (id.includes("water") && type === "fill") {
      try {
        map.setPaintProperty(layer.id, "fill-color", "#c9dad8");
      } catch {}
      continue;
    }

    if (id.includes("waterway") && type === "line") {
      try {
        map.setPaintProperty(layer.id, "line-color", "#b2c8c6");
        map.setPaintProperty(layer.id, "line-opacity", 0.75);
      } catch {}
      continue;
    }

    if (/park|wood|forest|grass|landcover|landuse|glacier|ice/.test(id) && type === "fill") {
      try {
        map.setPaintProperty(
          layer.id,
          "fill-color",
          id.includes("ice") || id.includes("glacier") ? "#f7f5ef" : "#e7ebd9"
        );
        map.setPaintProperty(layer.id, "fill-opacity", 0.55);
      } catch {}
      continue;
    }

    if (/boundary|border|admin/.test(id) && type === "line") {
      try {
        const isCountry = /country|2/.test(id);
        map.setPaintProperty(layer.id, "line-color", isCountry ? "#a59e8d" : "#cbc4b4");
        map.setPaintProperty(layer.id, "line-opacity", isCountry ? 0.8 : 0.6);
      } catch {}
      continue;
    }

    if (type === "symbol") {
      if (/water|ocean|sea/.test(id)) {
        try {
          map.setPaintProperty(layer.id, "text-color", "#5f7d7d");
          map.setPaintProperty(layer.id, "text-halo-color", "#d2e1df");
        } catch {}
      } else if (/country|continent|state|region|province|city|town|capital|place|label/.test(id)) {
        try {
          map.setPaintProperty(layer.id, "text-color", "#2f4139");
          map.setPaintProperty(layer.id, "text-halo-color", "#f5f1e7");
          map.setPaintProperty(layer.id, "text-halo-width", 1.5);
        } catch {}
      } else {
        try {
          map.setLayoutProperty(layer.id, "visibility", "none");
        } catch {}
      }
    }
  }
}

export function initMap(archive, { onShowInTree, onOpenLightbox, onDrawerBackdrop }) {
  const {
    people,
    root,
    parentsOf,
    branches,
    placeGroups,
    unmapped,
    lineageArcs,
    personPlace,
    getSubtreeIds,
    yearRange,
  } = archive;

  const container = document.getElementById("mapCanvas");
  const drawer = document.getElementById("mapDrawer");
  const reopenBtn = document.getElementById("mapDrawerOpenBtn");
  const summaryEl = document.getElementById("mappedSummary");
  const unplacedCountEl = document.getElementById("mapUnplacedCount");
  const arcsToggleBtn = document.getElementById("mapArcsToggle");
  const projToggleBtn = document.getElementById("mapProjectionToggle");
  const branchSelect = document.getElementById("mapBranch");
  const regionButtonsEl = document.getElementById("mapRegionButtons");

  // Timeline Scrubber DOM
  const timelinePlayBtn = document.getElementById("timelinePlay");
  const timelineLabel = document.getElementById("timelineLabel");
  const timelineSub = document.getElementById("timelineSub");
  const timelineSlider = document.getElementById("timelineSlider");
  const timelineHistogram = document.getElementById("timelineHistogram");
  const timelineTicks = document.getElementById("timelineTicks");
  const timelineResetBtn = document.getElementById("timelineReset");

  unplacedCountEl.textContent = String(unmapped.length);
  if (!unmapped.length) document.getElementById("mapUnplacedBtn").hidden = true;

  const TL_MIN = yearRange.min;
  const TL_MAX = Math.max(yearRange.min + 10, yearRange.max);
  const TL_STEP = 10;
  const TL_HALF_WINDOW = 40; // +/- 40 years (80-year cohort in Era slice mode)

  timelineSlider.min = String(TL_MIN);
  timelineSlider.max = String(TL_MAX);
  timelineSlider.step = String(TL_STEP);
  timelineSlider.value = String(TL_MAX);

  // Build century tick labels dynamically across TL_MIN..TL_MAX
  function buildTimelineTicks() {
    timelineTicks.replaceChildren();
    const span = Math.max(1, TL_MAX - TL_MIN);
    const firstCentury = Math.ceil(TL_MIN / 100) * 100;
    for (let y = firstCentury; y <= TL_MAX; y += 100) {
      const pct = ((y - TL_MIN) / span) * 100;
      if (pct < 4 || pct > 96) continue;
      const tick = el("span", "timeline-tick", String(y));
      tick.style.left = `${pct.toFixed(1)}%`;
      timelineTicks.append(tick);
    }
  }
  buildTimelineTicks();

  // Populate Side / Subtree selector dynamically from root's parents, grandparents, and archive.branches
  function buildBranchOptions(customAnchorId = null) {
    branchSelect.replaceChildren();
    const seenIds = new Set();

    const addOption = (parentEl, value, label) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      parentEl.append(opt);
      seenIds.add(value);
    };

    addOption(branchSelect, "all", "Whole family");

    const rootParents = parentsOf(root);
    if (rootParents.length) {
      const sideGroup = document.createElement("optgroup");
      sideGroup.label = "Side of tree";
      for (const pid of rootParents) {
        const firstName = asText(people[pid]?.name).split(/\s+/)[0] || people[pid]?.name;
        addOption(sideGroup, pid, `${firstName}’s side`);
      }
      branchSelect.append(sideGroup);
    }

    const branchIdSet = new Set((branches || []).map((b) => b.id));
    const grandparents = rootParents
      .flatMap((pid) => parentsOf(pid))
      .filter((gid) => !seenIds.has(gid) && !branchIdSet.has(gid) && parentsOf(gid).length > 0);
    if (grandparents.length) {
      const gpGroup = document.createElement("optgroup");
      gpGroup.label = "Grandparent line";
      for (const gid of grandparents) {
        const name = asText(people[gid]?.name).split(/\s+/)[0] || people[gid]?.name;
        addOption(gpGroup, gid, `${name}’s side`);
      }
      branchSelect.append(gpGroup);
    }

    const validBranches = (branches || []).filter((b) => people[b.id] && !seenIds.has(b.id));
    if (validBranches.length) {
      const brGroup = document.createElement("optgroup");
      brGroup.label = "Family branch";
      for (const b of validBranches) {
        addOption(brGroup, b.id, b.label || `${people[b.id].name} branch`);
      }
      branchSelect.append(brGroup);
    }

    if (customAnchorId && people[customAnchorId] && !seenIds.has(customAnchorId)) {
      const customGroup = document.createElement("optgroup");
      customGroup.label = "Selected lineage";
      addOption(customGroup, customAnchorId, `${people[customAnchorId].name}’s ancestors`);
      branchSelect.append(customGroup);
    }
  }
  buildBranchOptions();

  function summarizeRegions(groups) {
    const byRegion = new Map();
    for (const g of groups) {
      const key = g.region || "Other";
      if (!byRegion.has(key)) byRegion.set(key, { key, label: key, count: 0, groups: [] });
      const bucket = byRegion.get(key);
      bucket.count += g.entries.length;
      bucket.groups.push(g);
    }
    return [...byRegion.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }

  const topRegions = summarizeRegions(placeGroups).slice(0, 4);

  function buildRegionButtons() {
    regionButtonsEl.replaceChildren();
    const items = [
      { key: "all", label: "All places" },
      ...topRegions.map((r) => ({ key: `region:${r.key}`, label: r.label })),
      { key: "globe", label: "Globe" },
    ];
    for (const item of items) {
      const btn = el("button", "", item.label);
      btn.type = "button";
      btn.dataset.mapRegion = item.key;
      btn.setAttribute("aria-pressed", String(item.key === state.currentRegion));
      btn.addEventListener("click", () => focusRegionKey(item.key));
      regionButtonsEl.append(btn);
    }
  }

  const state = {
    subtreeAnchor: "all",
    confidence: "all",
    timelineActive: false,
    timelineYear: TL_MAX,
    timelineMode: "cumulative", // "cumulative" | "window"
    playing: false,
    showArcs: true,
    isGlobe: false,
    currentRegion: "all",
    selectedGroups: [],
    showingUnmapped: false,
    drawerOpen: true,
    initialized: false,
    usingFallback: false,
  };

  buildRegionButtons();

  let map = null;
  let styleReady = false;
  let activeMarkers = [];
  let hoverPopup = null;
  let fallbackCtrl = null;
  let playTimer = null;

  const isMobile = () => window.matchMedia("(max-width: 860px)").matches;

  function setDrawerOpen(open) {
    state.drawerOpen = open;
    if (isMobile()) {
      drawer.classList.toggle("mobile-open", open);
      onDrawerBackdrop?.(open);
      reopenBtn.hidden = open;
    } else {
      drawer.classList.toggle("collapsed", !open);
      reopenBtn.hidden = open;
      requestAnimationFrame(() => map?.resize());
    }
  }

  reopenBtn.addEventListener("click", () => setDrawerOpen(true));

  function getAllowedSubtreeSet() {
    if (state.subtreeAnchor === "all" || !people[state.subtreeAnchor]) return null;
    return getSubtreeIds(state.subtreeAnchor);
  }

  function passesBaseFilters(item, allowedSet = getAllowedSubtreeSet()) {
    if (allowedSet && !allowedSet.has(item.id)) return false;
    if (state.confidence === "supported" && item.status === "provisional") return false;
    if (state.confidence === "confirmed" && item.status !== "confirmed") return false;
    if (state.confidence === "provisional" && item.status !== "provisional") return false;
    return true;
  }

  function passesTimeline(year) {
    if (!state.timelineActive) return true;
    if (year == null) return false;
    if (state.timelineMode === "cumulative") return year <= state.timelineYear;
    return year >= state.timelineYear - TL_HALF_WINDOW && year <= state.timelineYear + TL_HALF_WINDOW;
  }

  function entryAllowed(e, allowedSet = getAllowedSubtreeSet()) {
    if (!passesBaseFilters(e, allowedSet)) return false;
    return passesTimeline(e.year);
  }

  function getActiveGroups() {
    const allowedSet = getAllowedSubtreeSet();
    return placeGroups
      .map((g) => ({ ...g, entries: g.entries.filter((e) => entryAllowed(e, allowedSet)) }))
      .filter((g) => g.entries.length > 0);
  }

  function getActiveArcs() {
    if (!state.showArcs) return [];
    const allowedSet = getAllowedSubtreeSet();
    return lineageArcs.filter((arc) => {
      if (allowedSet && (!allowedSet.has(arc.parentId) || !allowedSet.has(arc.childId))) return false;
      if (state.confidence === "supported" && arc.status === "provisional") return false;
      if (state.confidence === "confirmed" && arc.status !== "confirmed") return false;
      if (state.confidence === "provisional" && arc.status !== "provisional") return false;
      if (!passesTimeline(arc.year)) return false;
      return true;
    });
  }

  // Render mini density histogram behind the timeline slider (dynamically reflects current branch & evidence filter)
  const HIST_BUCKETS = 30;
  function renderTimelineHistogram() {
    const allowedSet = getAllowedSubtreeSet();
    const counts = new Array(HIST_BUCKETS).fill(0);
    const span = Math.max(1, TL_MAX - TL_MIN);

    for (const g of placeGroups) {
      for (const e of g.entries) {
        if (!passesBaseFilters(e, allowedSet) || e.year == null) continue;
        const idx = Math.min(HIST_BUCKETS - 1, Math.max(0, Math.floor(((e.year - TL_MIN) / span) * HIST_BUCKETS)));
        counts[idx]++;
      }
    }
    const maxCount = Math.max(1, ...counts);
    timelineHistogram.replaceChildren();
    for (let i = 0; i < HIST_BUCKETS; i++) {
      const bucketYear = TL_MIN + ((i + 0.5) / HIST_BUCKETS) * span;
      const active = passesTimeline(bucketYear);
      const bar = el("span", `tl-bar${active ? " active" : ""}`);
      const hPct = counts[i] === 0 ? 8 : Math.max(18, Math.round((counts[i] / maxCount) * 100));
      bar.style.height = `${hPct}%`;
      timelineHistogram.append(bar);
    }
  }

  function updateTimelineUI() {
    timelineSlider.value = String(state.timelineYear);
    timelineResetBtn.hidden = !state.timelineActive;

    const playIcon = timelinePlayBtn.querySelector(".icon-play");
    const pauseIcon = timelinePlayBtn.querySelector(".icon-pause");
    if (playIcon && pauseIcon) {
      playIcon.hidden = state.playing;
      pauseIcon.hidden = !state.playing;
    }
    timelinePlayBtn.setAttribute("aria-pressed", String(state.playing));
    timelinePlayBtn.setAttribute("aria-label", state.playing ? "Pause timeline animation" : "Play timeline animation");

    if (!state.timelineActive) {
      timelineLabel.textContent = "All time";
      timelineSub.textContent = `${TL_MIN}–${TL_MAX} · Drag or Play`;
    } else if (state.timelineMode === "cumulative") {
      timelineLabel.textContent = `Through ${state.timelineYear}`;
      timelineSub.textContent = `Cumulative from ${TL_MIN}`;
    } else {
      const lo = Math.max(TL_MIN, state.timelineYear - TL_HALF_WINDOW);
      const hi = Math.min(TL_MAX, state.timelineYear + TL_HALF_WINDOW);
      timelineLabel.textContent = `${lo}–${hi}`;
      timelineSub.textContent = "80-year cohort";
    }

    for (const btn of document.querySelectorAll("[data-tl-mode]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.tlMode === state.timelineMode));
    }
    renderTimelineHistogram();
  }

  function stopPlayback() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
    if (state.playing) {
      state.playing = false;
      updateTimelineUI();
      renderDrawer();
    }
  }

  function startPlayback() {
    stopPlayback();
    // Find earliest dated ancestor in current scope so playback starts right where history begins
    const allowedSet = getAllowedSubtreeSet();
    let firstYear = TL_MIN;
    const datedYears = [];
    for (const g of placeGroups) {
      for (const e of g.entries) {
        if (passesBaseFilters(e, allowedSet) && e.year != null) datedYears.push(e.year);
      }
    }
    if (datedYears.length) {
      firstYear = Math.max(TL_MIN, Math.floor(Math.min(...datedYears) / TL_STEP) * TL_STEP);
    }

    if (!state.timelineActive || state.timelineYear >= TL_MAX) {
      state.timelineYear = firstYear;
    }
    state.timelineActive = true;
    state.playing = true;
    state.selectedGroups = [];
    updateTimelineUI();
    updateArcsSource();
    renderClusters();

    playTimer = setInterval(() => {
      const next = state.timelineYear + TL_STEP;
      if (next >= TL_MAX) {
        state.timelineYear = TL_MAX;
        updateTimelineUI();
        updateArcsSource();
        renderClusters();
        stopPlayback();
        return;
      }
      state.timelineYear = next;
      updateTimelineUI();
      updateArcsSource();
      renderClusters();
    }, 240);
  }

  updateTimelineUI();

  function updateSummaryPill(active) {
    const peopleTotal = active.reduce((sum, g) => sum + g.entries.length, 0);
    summaryEl.textContent = `${plural(peopleTotal, "ancestor")} · ${plural(active.length, "place")}`;
  }

  function setRegionPressed(regionKey) {
    state.currentRegion = regionKey;
    for (const btn of regionButtonsEl.querySelectorAll("[data-map-region]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mapRegion === regionKey));
    }
  }

  // =========================================================================
  // MapLibre WebGL Setup
  // =========================================================================
  function initWebGLMap() {
    try {
      const initialCenter = centroidOf(placeGroups);
      map = new maplibregl.Map({
        container,
        style: STYLE_URL,
        center: initialCenter,
        zoom: 2.3,
        minZoom: 1.2,
        maxZoom: 9.5,
        pitchWithRotate: false,
        dragRotate: false,
        attributionControl: { compact: true },
      });

      hoverPopup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 18,
      });

      map.on("style.load", () => {
        styleReady = true;
        applyArchivalAtlasStyle(map);
        if (state.isGlobe) {
          try {
            map.setProjection({ type: "globe" });
          } catch {}
        }
        setupArcLayers();
        refreshData();
        // Frame all mapped places cleanly on first load
        const active = getActiveGroups();
        if (active.length) fitGroupsImmediate(active);
      });

      map.on("error", (e) => {
        if (!styleReady && !state.usingFallback && e?.error) {
          console.warn("MapLibre tile style failed, falling back to local atlas:", e.error);
          activateFallbackMap();
        }
      });

      map.on("move", () => renderClusters());
      map.on("dragstart", () => setRegionPressed(""));
      map.on("wheel", () => setRegionPressed(""));

      setTimeout(() => {
        if (!styleReady && !state.usingFallback) {
          activateFallbackMap();
        }
      }, 6500);
    } catch (err) {
      console.warn("WebGL unavailable, falling back to local SVG atlas:", err);
      activateFallbackMap();
    }
  }

  function setupArcLayers() {
    if (!map || !styleReady || map.getSource("lineage-arcs")) return;

    map.addSource("lineage-arcs", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    map.addLayer({
      id: "lineage-arcs-solid",
      type: "line",
      source: "lineage-arcs",
      filter: ["!=", ["get", "status"], "provisional"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["case", ["boolean", ["get", "highlighted"], false], 2.8, 1.6],
        "line-opacity": ["case", ["boolean", ["get", "highlighted"], false], 0.85, 0.42],
      },
    });

    map.addLayer({
      id: "lineage-arcs-provisional",
      type: "line",
      source: "lineage-arcs",
      filter: ["==", ["get", "status"], "provisional"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["case", ["boolean", ["get", "highlighted"], false], 2.3, 1.3],
        "line-opacity": ["case", ["boolean", ["get", "highlighted"], false], 0.78, 0.3],
        "line-dasharray": [2.5, 2.5],
      },
    });
  }

  function updateArcsSource() {
    if (!map || !styleReady || !map.getSource("lineage-arcs")) return;
    const selectedKeys = new Set(state.selectedGroups.map((g) => g.key));
    const arcs = getActiveArcs();
    const features = arcs.map((arc) => {
      const hi = selectedKeys.size > 0 && (selectedKeys.has(arc.fromLabel) || selectedKeys.has(arc.toLabel));
      return {
        type: "Feature",
        properties: {
          color: arc.color,
          status: arc.status,
          highlighted: hi,
        },
        geometry: {
          type: "LineString",
          coordinates: makeArcCoords(arc.from, arc.to),
        },
      };
    });
    map.getSource("lineage-arcs").setData({ type: "FeatureCollection", features });
  }

  // Dynamic Screen-Space Clustering over WebGL MapLibre
  function clearMarkers() {
    for (const m of activeMarkers) m.remove();
    activeMarkers = [];
  }

  function renderClusters() {
    if (state.usingFallback) {
      fallbackCtrl?.draw();
      return;
    }
    if (!map || !state.initialized) return;

    const active = getActiveGroups();
    updateSummaryPill(active);

    const vw = container.clientWidth;
    const vh = container.clientHeight;
    if (!vw || !vh) return;

    const center = map.getCenter();
    const clusters = [];
    const threshold = 44;
    const margin = 40;

    for (const g of active) {
      if (state.isGlobe && angularDistDeg(center.lng, center.lat, g.lon, g.lat) > 84) {
        continue;
      }
      const pt = map.project([g.lon, g.lat]);
      if (pt.x < -margin || pt.y < -margin || pt.x > vw + margin || pt.y > vh + margin) continue;

      let chosen = null;
      let bestDist = threshold;
      for (const c of clusters) {
        const d = Math.hypot(pt.x - c.px, pt.y - c.py);
        if (d < bestDist) {
          chosen = c;
          bestDist = d;
        }
      }
      if (chosen) {
        const oldN = chosen.n;
        const addN = g.entries.length;
        chosen.px = (chosen.px * oldN + pt.x * addN) / (oldN + addN);
        chosen.py = (chosen.py * oldN + pt.y * addN) / (oldN + addN);
        chosen.lon = (chosen.lon * oldN + g.lon * addN) / (oldN + addN);
        chosen.lat = (chosen.lat * oldN + g.lat * addN) / (oldN + addN);
        chosen.n += addN;
        chosen.groups.push(g);
      } else {
        clusters.push({ px: pt.x, py: pt.y, lon: g.lon, lat: g.lat, n: g.entries.length, groups: [g] });
      }
    }

    clearMarkers();
    const selectedKeys = new Set(state.selectedGroups.map((g) => g.key));

    for (const c of clusters) {
      const btn = buildClusterButton(c, selectedKeys);
      const marker = new maplibregl.Marker({ element: btn, anchor: "center" })
        .setLngLat([c.lon, c.lat])
        .addTo(map);
      activeMarkers.push(marker);
    }
  }

  function buildClusterButton(c, selectedKeys) {
    const entries = c.groups.flatMap((g) => g.entries);
    const counts = countsOf(entries);
    const used = Object.keys(counts).filter((k) => counts[k] > 0);
    const styleCls = used.length === 1 ? used[0] : "mixed";

    const size = Math.round(Math.min(48, Math.max(30, 26 + Math.sqrt(entries.length) * 3.1)));
    const btn = el("button", `atlas-marker ${styleCls}`);
    btn.type = "button";
    btn.style.width = `${size}px`;
    btn.style.height = `${size}px`;
    btn.style.fontSize = `${size >= 42 ? 13 : 12}px`;

    if (styleCls === "mixed") {
      const a = (100 * counts.confirmed) / entries.length;
      const b = a + (100 * counts.supported) / entries.length;
      btn.style.setProperty("--marker-mix", `conic-gradient(#236744 0 ${a}%, #5b8269 ${a}% ${b}%, #b67a38 ${b}% 100%)`);
      btn.append(el("span", "marker-inner", String(entries.length)));
    } else {
      btn.textContent = String(entries.length);
    }

    const topGroup = [...c.groups].sort((a, b) => b.entries.length - a.entries.length)[0];
    const title = c.groups.length === 1 ? topGroup.label : `${plural(c.groups.length, "place")} near ${topGroup.label}`;
    const isSelected = c.groups.some((g) => selectedKeys.has(g.key));
    if (isSelected) btn.classList.add("selected");

    btn.setAttribute("aria-label", `${title}, ${plural(entries.length, "ancestor")}`);

    if (!state.usingFallback && hoverPopup) {
      btn.addEventListener("mouseenter", () => {
        if (isMobile()) return;
        const previewNames = entries
          .slice(0, 3)
          .map((e) => e.p.name)
          .join(", ");
        const more = entries.length > 3 ? ` +${entries.length - 3} more` : "";
        const wrap = el("div", "");
        wrap.append(
          el("div", "popup-title", title),
          el("div", "popup-sub", plural(entries.length, "ancestor")),
          el("div", "popup-names", previewNames + more)
        );
        hoverPopup.setLngLat([c.lon, c.lat]).setDOMContent(wrap).addTo(map);
      });
      btn.addEventListener("mouseleave", () => hoverPopup.remove());
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      hoverPopup?.remove();
      selectGroups(c.groups, true);
    });

    return btn;
  }

  function refreshData() {
    updateTimelineUI();
    updateArcsSource();
    renderClusters();
    renderDrawer();
  }

  // Dynamic Camera Framing
  function getMapPadding() {
    const topH = document.getElementById("mapTopDock")?.getBoundingClientRect().height || 92;
    const botH = document.querySelector(".map-bottom-dock")?.getBoundingClientRect().height || 132;
    return { top: Math.round(topH + 30), bottom: Math.round(botH + 26), left: 56, right: 56 };
  }

  function fitGroupsImmediate(groups) {
    if (!groups.length || !map) return;
    if (groups.length === 1) {
      const g = groups[0];
      map.jumpTo({ center: [g.lon, g.lat], zoom: ["Country", "State", "Region"].includes(g.precision) ? 5.2 : 7.2 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const g of groups) bounds.extend([g.lon, g.lat]);
    map.fitBounds(bounds, { padding: getMapPadding(), maxZoom: 8.0, duration: 0 });
  }

  function flyToGroups(groups, maxZoom = 8.0) {
    if (!groups.length) return;
    if (state.usingFallback) {
      fallbackCtrl?.fitGroups(groups);
      return;
    }
    if (groups.length === 1) {
      const g = groups[0];
      const broad = ["Country", "State", "Region"].includes(g.precision);
      map?.flyTo({
        center: [g.lon, g.lat],
        zoom: broad ? 5.5 : Math.min(maxZoom, 7.6),
        duration: 820,
        essential: true,
      });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      for (const g of groups) bounds.extend([g.lon, g.lat]);
      map?.fitBounds(bounds, { padding: getMapPadding(), maxZoom, duration: 850 });
    }
  }

  function focusRegionKey(regionKey) {
    setRegionPressed(regionKey);
    const active = getActiveGroups();

    if (regionKey === "globe") {
      if (!state.usingFallback) {
        setGlobeMode(true);
        map?.flyTo({ center: centroidOf(active.length ? active : placeGroups), zoom: 1.75, duration: 900, essential: true });
      } else {
        fallbackCtrl?.fitGroups(placeGroups);
      }
      return;
    }

    if (regionKey === "all") {
      flyToGroups(active.length ? active : placeGroups, 7.2);
      return;
    }

    if (regionKey.startsWith("region:")) {
      const targetRegion = regionKey.slice("region:".length);
      const matching = active.filter((g) => g.region === targetRegion);
      const fallbackMatching = placeGroups.filter((g) => g.region === targetRegion);
      flyToGroups(matching.length ? matching : fallbackMatching, 7.6);
    }
  }

  function setGlobeMode(enabled) {
    state.isGlobe = enabled;
    projToggleBtn.setAttribute("aria-pressed", String(enabled));
    if (map && styleReady) {
      try {
        map.setProjection({ type: enabled ? "globe" : "mercator" });
      } catch {}
      renderClusters();
    }
  }

  // =========================================================================
  // Inspector Drawer Rendering (Overview, Selected Place(s), or Unmapped)
  // =========================================================================
  function selectGroups(groups, openDrawer = true) {
    state.showingUnmapped = false;
    state.selectedGroups = groups;
    updateArcsSource();
    renderClusters();
    renderDrawer();
    if (openDrawer) setDrawerOpen(true);
  }

  function makeBadge(status) {
    return el("span", `badge ${status}`, STATUS_TITLE[status]);
  }

  function renderDrawer() {
    drawer.replaceChildren();

    const header = el("div", "drawer-header");
    header.append(
      el(
        "div",
        "drawer-kicker",
        state.showingUnmapped ? "Unmapped records" : state.selectedGroups.length ? "Selected locality" : "Origins Atlas"
      )
    );
    const closeBtn = el("button", "drawer-close-btn", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close place panel");
    closeBtn.addEventListener("click", () => setDrawerOpen(false));
    header.append(closeBtn);
    drawer.append(header);

    // 1. Unmapped Ancestors list
    if (state.showingUnmapped) {
      const allowedSet = getAllowedSubtreeSet();
      const filteredUnmapped = unmapped.filter((e) => entryAllowed(e, allowedSet));
      drawer.append(
        el("h2", "profile-name", `Unmapped (${filteredUnmapped.length})`),
        el("p", "drawer-muted", "Ancestors with unknown or ambiguous places aren’t assigned arbitrary pins.")
      );
      const backBtn = el("button", "btn-secondary", "← Back to overview");
      backBtn.type = "button";
      backBtn.style.margin = "0.75rem 0";
      backBtn.addEventListener("click", () => {
        state.showingUnmapped = false;
        renderDrawer();
      });
      drawer.append(backBtn);

      const list = el("div", "");
      for (const entry of filteredUnmapped) {
        const row = el("div", "unmapped-item");
        const left = el("div", "");
        const btn = el("button", "text-action-btn", entry.p.name);
        btn.type = "button";
        btn.addEventListener("click", () => onShowInTree?.(entry.id));
        left.append(btn);
        row.append(left, el("small", "", asText(entry.p.place) || "No place recorded"));
        list.append(row);
      }
      drawer.append(list);
      drawer.scrollTop = 0;
      return;
    }

    // 2. Dynamic Atlas Overview
    if (!state.selectedGroups.length) {
      const active = getActiveGroups();
      const total = active.reduce((sum, g) => sum + g.entries.length, 0);
      const scopeLabel = branchSelect.selectedOptions?.[0]?.textContent || "Whole family";

      drawer.append(
        el("h2", "profile-name", state.subtreeAnchor === "all" ? "Where everyone came from" : scopeLabel),
        el(
          "p",
          "drawer-muted",
          "Select any numbered marker on the map to see the ancestors connected to that place, or jump straight to a region below."
        )
      );

      // Data-driven region summary list
      const regions = summarizeRegions(active);
      if (regions.length) {
        const regList = el("div", "region-summary-list");
        for (const r of regions.slice(0, 8)) {
          const btn = el("button", "region-summary-btn", r.label);
          btn.type = "button";
          btn.append(el("span", "region-summary-count", String(r.count)));
          btn.addEventListener("click", () => {
            setRegionPressed(`region:${r.key}`);
            flyToGroups(r.groups, 7.6);
            if (isMobile()) setDrawerOpen(false);
          });
          regList.append(btn);
        }
        drawer.append(regList);
      }

      // Top recorded localities list
      const topSec = el("section", "drawer-section");
      topSec.append(el("h3", "", `Top recorded localities (${total} shown)`));
      const topList = el("div", "region-summary-list");
      const sortedTop = [...active].sort((a, b) => b.entries.length - a.entries.length).slice(0, 10);
      for (const g of sortedTop) {
        const btn = el("button", "region-summary-btn", g.label);
        btn.type = "button";
        btn.append(el("span", "region-summary-count", String(g.entries.length)));
        btn.addEventListener("click", () => {
          selectGroups([g], true);
          flyToGroups([g]);
        });
        topList.append(btn);
      }
      topSec.append(topList);
      drawer.append(topSec);

      const caveat = el("section", "drawer-section");
      caveat.append(
        el("h3", "", "About these localities"),
        el(
          "p",
          "drawer-muted",
          "Pins plot the first recorded locality for each ancestor using approximate town or regional centers. Optional lineage arcs connect parent and child localities and don’t imply a proven migration route. Present-day borders are for orientation."
        )
      );
      drawer.append(caveat);
      drawer.scrollTop = 0;
      return;
    }

    // 3. Selected Place / Cluster Detail
    const entries = state.selectedGroups.flatMap((g) => g.entries);
    const counts = countsOf(entries);
    const title =
      state.selectedGroups.length === 1
        ? state.selectedGroups[0].label
        : `${plural(state.selectedGroups.length, "locality", "localities")} in cluster`;

    drawer.append(
      el("h2", "profile-name", title),
      el(
        "p",
        "drawer-muted",
        `${plural(entries.length, "ancestor")} · ${Object.keys(counts)
          .filter((k) => counts[k])
          .map((k) => `${counts[k]} ${k}`)
          .join(" · ")}`
      )
    );

    const actions = el("div", "profile-actions");
    actions.style.marginTop = "0.75rem";
    const zoomBtn = el("button", "btn-primary", "Zoom to area");
    zoomBtn.type = "button";
    zoomBtn.addEventListener("click", () => {
      flyToGroups(state.selectedGroups);
      if (isMobile()) setDrawerOpen(false);
    });
    const clearBtn = el("button", "btn-secondary", "All places");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => selectGroups([], true));
    actions.append(zoomBtn, clearBtn);
    drawer.append(actions);

    const sortedGroups = [...state.selectedGroups].sort(
      (a, b) => b.entries.length - a.entries.length || a.label.localeCompare(b.label)
    );

    sortedGroups.forEach((group, idx) => {
      const acc = el("details", "place-accordion");
      acc.open = idx === 0;
      const sum = el("summary", "");
      const titleWrap = el("div", "place-summary-title");
      titleWrap.append(
        el("span", "", group.label),
        el(
          "small",
          "",
          group.precision === "Town" ? "Approximate town center" : `${group.precision} center (approximate)`
        )
      );
      sum.append(titleWrap, el("span", "region-summary-count", String(group.entries.length)));
      acc.append(sum);

      const body = el("div", "place-accordion-body");
      const sortedEntries = [...group.entries].sort(
        (a, b) =>
          STATUS_ORDER[b.status] - STATUS_ORDER[a.status] ||
          asText(a.p.years).localeCompare(asText(b.p.years)) ||
          a.p.name.localeCompare(b.p.name)
      );

      for (const e of sortedEntries) {
        const row = el("div", "place-ancestor-row");
        const top = el("div", "place-ancestor-top");
        const nameText = e.p.name + (e.p.years ? ` · ${asText(e.p.years)}` : "");
        top.append(el("div", "place-ancestor-name", nameText), makeBadge(e.status));
        row.append(top);

        row.append(el("div", "place-ancestor-raw", e.match.raw));
        if (e.status === "provisional" && e.p.status !== "provisional") {
          row.append(el("div", "place-ancestor-raw", "Note: An intervening lineage link is provisional."));
        }

        const links = el("div", "place-ancestor-links");
        const treeBtn = el("button", "text-action-btn", "Open in Pedigree");
        treeBtn.type = "button";
        treeBtn.addEventListener("click", () => onShowInTree?.(e.id));
        links.append(treeBtn);

        for (const s of (e.p.sources || []).slice(0, 2)) {
          if (!s?.url) continue;
          const resolved = resolveSourcePreview(s.url);
          if (!resolved) continue;
          const label = asText(s.label || s.title || "Source");
          if (resolved.previewUrl) {
            const scanBtn = el("button", "text-action-btn", "Preview scan");
            scanBtn.type = "button";
            scanBtn.addEventListener("click", () =>
              onOpenLightbox?.(resolved.previewUrl, label, resolved.isLocalAsset ? resolved.previewUrl : resolved.externalUrl)
            );
            links.append(scanBtn);
          } else {
            const a = el("a", "text-action-btn", label);
            a.href = resolved.externalUrl;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            links.append(a);
          }
        }

        row.append(links);
        body.append(row);
      }

      acc.append(body);
      drawer.append(acc);
    });

    drawer.scrollTop = 0;
  }

  // =========================================================================
  // Offline / No-WebGL Graceful Fallback (Bundled world-land.svg)
  // =========================================================================
  function activateFallbackMap() {
    if (state.usingFallback) return;
    state.usingFallback = true;
    projToggleBtn.hidden = true;
    arcsToggleBtn.hidden = true;
    try {
      map?.remove();
    } catch {}
    map = null;
    container.replaceChildren();

    const rootEl = el("div", "fallback-map-root");
    const art = el("img", "fallback-world-art");
    art.src = "./world-land.svg";
    art.alt = "";
    art.draggable = false;
    const mLayer = el("div", "fallback-markers");
    rootEl.append(art, mLayer);
    container.append(rootEl);

    const cam = { x: 0, y: 0, k: 2 };
    const worldPt = (g) => ({ x: g.lon + 180, y: 90 - g.lat });

    function fitBox(b) {
      const w = Math.max(1, b.right - b.left);
      const h = Math.max(1, b.bottom - b.top);
      cam.k = Math.max(0.5, Math.min((container.clientWidth - 40) / w, (container.clientHeight - 40) / h, 45));
      cam.x = container.clientWidth / 2 - ((b.left + b.right) / 2) * cam.k;
      cam.y = container.clientHeight / 2 - ((b.top + b.bottom) / 2) * cam.k;
      draw();
    }

    function fitGroupsFB(gs) {
      const list = gs.length ? gs : placeGroups;
      if (!list.length) {
        fitBox({ left: 0, right: 360, top: 0, bottom: 180 });
        return;
      }
      const pts = list.map(worldPt);
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const padX = Math.max(3, (Math.max(...xs) - Math.min(...xs)) * 0.12);
      const padY = Math.max(3, (Math.max(...ys) - Math.min(...ys)) * 0.12);
      fitBox({ left: Math.min(...xs) - padX, right: Math.max(...xs) + padX, top: Math.min(...ys) - padY, bottom: Math.max(...ys) + padY });
    }

    function draw() {
      art.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
      mLayer.replaceChildren();
      const active = getActiveGroups();
      updateSummaryPill(active);
      const selectedKeys = new Set(state.selectedGroups.map((g) => g.key));
      const clusters = [];
      for (const g of active) {
        const w = worldPt(g);
        const sx = cam.x + w.x * cam.k;
        const sy = cam.y + w.y * cam.k;
        if (sx < -30 || sy < -30 || sx > container.clientWidth + 30 || sy > container.clientHeight + 30) continue;
        let chosen = clusters.find((c) => Math.hypot(sx - c.px, sy - c.py) < 42);
        if (chosen) {
          const old = chosen.n;
          const add = g.entries.length;
          chosen.px = (chosen.px * old + sx * add) / (old + add);
          chosen.py = (chosen.py * old + sy * add) / (old + add);
          chosen.n += add;
          chosen.groups.push(g);
        } else {
          clusters.push({ px: sx, py: sy, lon: g.lon, lat: g.lat, n: g.entries.length, groups: [g] });
        }
      }
      for (const c of clusters) {
        const btn = buildClusterButton(c, selectedKeys);
        btn.style.left = `${c.px}px`;
        btn.style.top = `${c.py}px`;
        mLayer.append(btn);
      }
    }

    let drag = null;
    rootEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y };
      rootEl.classList.add("dragging");
      rootEl.setPointerCapture(e.pointerId);
    });
    rootEl.addEventListener("pointermove", (e) => {
      if (!drag) return;
      cam.x = drag.cx + (e.clientX - drag.x);
      cam.y = drag.cy + (e.clientY - drag.y);
      draw();
    });
    rootEl.addEventListener("pointerup", () => {
      drag = null;
      rootEl.classList.remove("dragging");
    });
    rootEl.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const r = rootEl.getBoundingClientRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        const nextK = Math.max(0.5, Math.min(60, cam.k * Math.exp(-e.deltaY * 0.0015)));
        const wx = (mx - cam.x) / cam.k;
        const wy = (my - cam.y) / cam.k;
        cam.k = nextK;
        cam.x = mx - wx * nextK;
        cam.y = my - wy * nextK;
        draw();
      },
      { passive: false }
    );

    fallbackCtrl = {
      draw,
      fitGroups: fitGroupsFB,
      zoomBy: (f) => {
        const mx = container.clientWidth / 2;
        const my = container.clientHeight / 2;
        const nextK = Math.max(0.5, Math.min(60, cam.k * f));
        const wx = (mx - cam.x) / cam.k;
        const wy = (my - cam.y) / cam.k;
        cam.k = nextK;
        cam.x = mx - wx * nextK;
        cam.y = my - wy * nextK;
        draw();
      },
    };

    fitGroupsFB(placeGroups);
    renderDrawer();
  }

  // =========================================================================
  // Control Bindings
  // =========================================================================
  branchSelect.addEventListener("change", (e) => {
    stopPlayback();
    state.subtreeAnchor = e.target.value;
    state.selectedGroups = [];
    refreshData();
    const active = getActiveGroups();
    setRegionPressed("all");
    if (active.length) flyToGroups(active, 7.4);
  });

  document.getElementById("mapConfidence").addEventListener("change", (e) => {
    stopPlayback();
    state.confidence = e.target.value;
    state.selectedGroups = [];
    refreshData();
  });

  timelinePlayBtn.addEventListener("click", () => {
    if (state.playing) stopPlayback();
    else startPlayback();
  });

  timelineSlider.addEventListener("input", () => {
    stopPlayback();
    state.timelineYear = Number(timelineSlider.value);
    state.timelineActive = true;
    state.selectedGroups = [];
    updateTimelineUI();
    updateArcsSource();
    renderClusters();
  });

  timelineSlider.addEventListener("change", () => {
    renderDrawer();
  });

  for (const btn of document.querySelectorAll("[data-tl-mode]")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.tlMode;
      if (next === state.timelineMode) return;
      state.timelineMode = next;
      if (!state.timelineActive) {
        state.timelineActive = true;
        // Start Era slice near the midpoint of the family's history so it immediately shows something meaningful
        if (next === "window") {
          state.timelineYear = Math.round(((TL_MIN + TL_MAX) / 2) / TL_STEP) * TL_STEP;
        }
      }
      state.selectedGroups = [];
      refreshData();
    });
  }

  timelineResetBtn.addEventListener("click", () => {
    stopPlayback();
    state.timelineActive = false;
    state.timelineYear = TL_MAX;
    state.selectedGroups = [];
    refreshData();
  });

  arcsToggleBtn.addEventListener("click", () => {
    state.showArcs = !state.showArcs;
    arcsToggleBtn.setAttribute("aria-pressed", String(state.showArcs));
    updateArcsSource();
  });

  projToggleBtn.addEventListener("click", () => {
    setGlobeMode(!state.isGlobe);
    if (state.isGlobe && map && map.getZoom() > 3.2) {
      map.flyTo({ center: centroidOf(getActiveGroups()), zoom: 1.85, duration: 800 });
    }
  });

  document.getElementById("mapUnplacedBtn").addEventListener("click", () => {
    state.showingUnmapped = true;
    renderDrawer();
    setDrawerOpen(true);
  });

  document.getElementById("mapZoomIn").addEventListener("click", () => {
    if (state.usingFallback) fallbackCtrl?.zoomBy(1.45);
    else map?.zoomIn({ duration: 260 });
  });

  document.getElementById("mapZoomOut").addEventListener("click", () => {
    if (state.usingFallback) fallbackCtrl?.zoomBy(1 / 1.45);
    else map?.zoomOut({ duration: 260 });
  });

  document.getElementById("mapFit").addEventListener("click", () => focusRegionKey("all"));

  function ensureInitialized() {
    if (state.initialized) {
      requestAnimationFrame(() => {
        map?.resize();
        renderClusters();
      });
      return;
    }
    state.initialized = true;
    if (isMobile()) setDrawerOpen(false);
    else setDrawerOpen(true);
    renderDrawer();
    initWebGLMap();
  }

  function focusPerson(personId) {
    ensureInitialized();
    stopPlayback();
    const entry = personPlace.get(personId);
    if (!entry) return;
    if (!entryAllowed(entry)) {
      state.subtreeAnchor = "all";
      state.timelineActive = false;
      state.timelineYear = TL_MAX;
      state.confidence = "all";
      buildBranchOptions();
      branchSelect.value = "all";
      document.getElementById("mapConfidence").value = "all";
      updateTimelineUI();
    }
    const active = getActiveGroups();
    const group = active.find((g) => g.key === entry.match.key);
    if (group) {
      selectGroups([group], true);
      setTimeout(() => flyToGroups([group]), styleReady ? 60 : 500);
    }
  }

  function filterToSubtree(anchorId) {
    ensureInitialized();
    stopPlayback();
    if (!people[anchorId]) return;
    buildBranchOptions(anchorId);
    state.subtreeAnchor = anchorId;
    branchSelect.value = anchorId;
    state.selectedGroups = [];
    state.showingUnmapped = false;
    refreshData();
    setRegionPressed("all");
    const active = getActiveGroups();
    if (active.length) {
      setTimeout(() => flyToGroups(active, 7.4), styleReady ? 60 : 500);
    }
    setDrawerOpen(true);
  }

  return {
    onShow: ensureInitialized,
    onHide: stopPlayback,
    focusPerson,
    filterToSubtree,
    closeMobileDrawer: () => {
      if (isMobile()) setDrawerOpen(false);
    },
  };
}
