import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  BRANCH_COLORS,
  STATUS_ORDER,
  STATUS_TITLE,
  asText,
  resolveSourcePreview,
} from "./data.js";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

const REGIONS = {
  transatlantic: { center: [-36, 46], zoom: 2.65, pitch: 0, label: "Transatlantic" },
  pennsylvania: { center: [-76.35, 40.35], zoom: 7.4, pitch: 0, label: "Pennsylvania" },
  newengland: { center: [-75.5, 41.3], zoom: 5.1, pitch: 0, label: "US & New England" },
  centraleurope: { center: [8.4, 48.6], zoom: 5.8, pitch: 0, label: "Central Europe" },
  britishisles: { center: [-3.8, 53.2], zoom: 5.3, pitch: 0, label: "British Isles" },
  world: { center: [-28, 38], zoom: 1.65, pitch: 0, globe: true, label: "Globe" },
};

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

// Interpolate a smooth curved arc between two [lon, lat] points (geodesic-like visual bow)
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

// Angular distance in degrees between two [lon, lat] points (used for 3D globe front-hemisphere check)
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

// Transform the free OpenFreeMap vector style into a serene, uncluttered archival historical atlas
function applyArchivalAtlasStyle(map) {
  const style = map.getStyle();
  if (!style?.layers) return;

  for (const layer of style.layers) {
    const id = layer.id.toLowerCase();
    const type = layer.type;

    // Strip street-level clutter: roads, highways, rails, buildings, POIs, aeroways, bridges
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

    // Background -> warm archival parchment
    if (type === "background") {
      try {
        map.setPaintProperty(layer.id, "background-color", "#f2ede1");
      } catch {}
      continue;
    }

    // Water bodies -> serene coastal mineral slate-teal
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

    // Parks, woodland, landcover -> subtle warm sage washes
    if (/park|wood|forest|grass|landcover|landuse|glacier|ice/.test(id) && type === "fill") {
      try {
        map.setPaintProperty(layer.id, "fill-color", id.includes("ice") || id.includes("glacier") ? "#f7f5ef" : "#e7ebd9");
        map.setPaintProperty(layer.id, "fill-opacity", 0.55);
      } catch {}
      continue;
    }

    // Country and state borders -> refined engraved cartographic hairlines
    if (/boundary|border|admin/.test(id) && type === "line") {
      try {
        const isCountry = /country|2/.test(id);
        map.setPaintProperty(layer.id, "line-color", isCountry ? "#a59e8d" : "#cbc4b4");
        map.setPaintProperty(layer.id, "line-opacity", isCountry ? 0.8 : 0.6);
      } catch {}
      continue;
    }

    // Typography -> warm deep pine ink with warm cream halo, keep only clean geographic labels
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
  const { people, root, parentsOf, branches, placeGroups, unmapped, lineageArcs, personPlace, getSubtreeIds } = archive;
  const container = document.getElementById("mapCanvas");
  const drawer = document.getElementById("mapDrawer");
  const reopenBtn = document.getElementById("mapDrawerOpenBtn");
  const summaryEl = document.getElementById("mappedSummary");
  const unplacedCountEl = document.getElementById("mapUnplacedCount");
  const arcsToggleBtn = document.getElementById("mapArcsToggle");
  const projToggleBtn = document.getElementById("mapProjectionToggle");
  const branchSelect = document.getElementById("mapBranch");

  unplacedCountEl.textContent = String(unmapped.length);
  if (!unmapped.length) document.getElementById("mapUnplacedBtn").hidden = true;

  // Build dynamic Side / Branch of tree options directly from family.json hierarchy
  const presetSubtrees = new Map();
  function buildBranchOptions(customAnchorId = null) {
    branchSelect.replaceChildren();
    presetSubtrees.clear();

    const addOpt = (value, label) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      branchSelect.append(opt);
      presetSubtrees.set(value, label);
    };

    addOpt("all", "Whole family");

    // Parent sides (e.g. Liam's side, Kristina's side)
    const rootParents = parentsOf(root);
    if (rootParents.length) {
      const sideGroup = document.createElement("optgroup");
      sideGroup.label = "Side of tree";
      for (const pid of rootParents) {
        const firstName = asText(people[pid]?.name).split(/\s+/)[0] || people[pid]?.name;
        const opt = document.createElement("option");
        opt.value = pid;
        opt.textContent = `${firstName}’s side`;
        sideGroup.append(opt);
        presetSubtrees.set(pid, opt.textContent);
      }
      branchSelect.append(sideGroup);
    }

    // Grandparent branches (Eckert, Walsh, Clark, Fry)
    const validBranches = (branches || []).filter((b) => people[b.id]);
    if (validBranches.length) {
      const brGroup = document.createElement("optgroup");
      brGroup.label = "Family branch";
      for (const b of validBranches) {
        const opt = document.createElement("option");
        opt.value = b.id;
        opt.textContent = b.label || `${people[b.id].name} branch`;
        brGroup.append(opt);
        presetSubtrees.set(b.id, opt.textContent);
      }
      branchSelect.append(brGroup);
    }

    // Custom ancestor subtree when triggered from a specific person's profile
    if (customAnchorId && people[customAnchorId] && !presetSubtrees.has(customAnchorId)) {
      const customGroup = document.createElement("optgroup");
      customGroup.label = "Selected lineage";
      const opt = document.createElement("option");
      opt.value = customAnchorId;
      opt.textContent = `${people[customAnchorId].name}’s ancestors`;
      customGroup.append(opt);
      branchSelect.append(customGroup);
      presetSubtrees.set(customAnchorId, opt.textContent);
    }
  }
  buildBranchOptions();

  const state = {
    subtreeAnchor: "all", // "all" or any person ID
    era: "all",
    confidence: "all",
    showArcs: true,
    isGlobe: false,
    currentRegion: "transatlantic",
    selectedGroups: [],
    showingUnmapped: false,
    drawerOpen: true,
    initialized: false,
    usingFallback: false,
  };

  let map = null;
  let styleReady = false;
  let activeMarkers = [];
  let hoverPopup = null;
  let fallbackCtrl = null;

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

  function entryAllowed(e, allowedSet = getAllowedSubtreeSet()) {
    if (allowedSet && !allowedSet.has(e.id)) return false;
    if (state.era !== "all" && e.era !== state.era) return false;
    if (state.confidence === "supported" && e.status === "provisional") return false;
    if (state.confidence === "confirmed" && e.status !== "confirmed") return false;
    if (state.confidence === "provisional" && e.status !== "provisional") return false;
    return true;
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
      if (state.era !== "all" && arc.era !== state.era) return false;
      if (state.confidence === "supported" && arc.status === "provisional") return false;
      if (state.confidence === "confirmed" && arc.status !== "confirmed") return false;
      if (state.confidence === "provisional" && arc.status !== "provisional") return false;
      return true;
    });
  }

  function updateSummaryPill(active) {
    const peopleTotal = active.reduce((sum, g) => sum + g.entries.length, 0);
    summaryEl.textContent = `${plural(peopleTotal, "ancestor")} · ${plural(active.length, "place")}`;
  }

  function setRegionPressed(regionKey) {
    state.currentRegion = regionKey;
    for (const btn of document.querySelectorAll("[data-map-region]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mapRegion === regionKey));
    }
  }

  // =========================================================================
  // MapLibre WebGL Setup
  // =========================================================================
  function initWebGLMap() {
    try {
      map = new maplibregl.Map({
        container,
        style: STYLE_URL,
        center: REGIONS.transatlantic.center,
        zoom: REGIONS.transatlantic.zoom,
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
      });

      map.on("error", (e) => {
        // If initial style fails completely (e.g. offline), swap to offline SVG fallback
        if (!styleReady && !state.usingFallback && e?.error) {
          console.warn("MapLibre tile style failed, falling back to local atlas:", e.error);
          activateFallbackMap();
        }
      });

      map.on("move", () => {
        renderClusters();
      });

      map.on("dragstart", () => setRegionPressed(""));
      map.on("wheel", () => setRegionPressed(""));

      // If style hasn't loaded after 6 seconds (e.g. offline sandbox), switch seamlessly to fallback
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
    if (!map || !styleReady) return;
    if (map.getSource("lineage-arcs")) return;

    map.addSource("lineage-arcs", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    // Soft solid arcs for confirmed & supported lineages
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

    // Delicate dashed arcs for provisional lineages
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
          color: (BRANCH_COLORS[arc.branch] || BRANCH_COLORS.Direct).accent,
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
      // Avoid rendering markers on the hidden back hemisphere of the 3D globe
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

    // Proportional diameter based on ancestor count (30px to 48px)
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

    // Hover preview popup on desktop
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
    updateArcsSource();
    renderClusters();
    renderDrawer();
  }

  // Camera Navigation
  function flyToRegion(regionKey) {
    const r = REGIONS[regionKey];
    if (!r) return;
    setRegionPressed(regionKey);

    if (state.usingFallback) {
      fallbackCtrl?.focusRegion(regionKey);
      return;
    }

    if (r.globe && !state.isGlobe) {
      setGlobeMode(true);
    }
    map?.flyTo({
      center: r.center,
      zoom: r.zoom,
      duration: 900,
      essential: true,
    });
  }

  function flyToGroups(groups) {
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
        zoom: broad ? 5.6 : 7.8,
        duration: 850,
        essential: true,
      });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      for (const g of groups) bounds.extend([g.lon, g.lat]);
      map?.fitBounds(bounds, { padding: 80, maxZoom: 8.2, duration: 850 });
    }
    setRegionPressed("");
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
      el("div", "drawer-kicker", state.showingUnmapped ? "Unmapped records" : state.selectedGroups.length ? "Selected locality" : "Origins Atlas")
    );
    const closeBtn = el("button", "drawer-close-btn", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close place panel");
    closeBtn.addEventListener("click", () => setDrawerOpen(false));
    header.append(closeBtn);
    drawer.append(header);

    // 1. Unmapped Ancestors list
    if (state.showingUnmapped) {
      drawer.append(
        el("h2", "profile-name", `Unmapped (${unmapped.length})`),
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
      for (const entry of unmapped) {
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

    // 2. Default Atlas Overview
    if (!state.selectedGroups.length) {
      const active = getActiveGroups();
      const total = active.reduce((sum, g) => sum + g.entries.length, 0);

      drawer.append(
        el("h2", "profile-name", "Where everyone came from"),
        el(
          "p",
          "drawer-muted",
          "Select any numbered marker on the map to see the ancestors connected to that place, or jump straight to a region below."
        )
      );

      const regList = el("div", "region-summary-list");
      const regionStats = [
        ["pennsylvania", "Pennsylvania", (g) => g.lon < -74 && g.lon > -81 && g.lat > 39 && g.lat < 42.5],
        ["newengland", "North America (all)", (g) => g.lon < -45],
        ["centraleurope", "Central Europe & Alps", (g) => g.lon >= 4 && g.lon <= 26 && g.lat >= 45 && g.lat <= 55],
        ["britishisles", "British Isles", (g) => g.lon >= -11 && g.lon <= 2 && g.lat >= 49.5 && g.lat <= 60],
      ];
      for (const [key, label, pred] of regionStats) {
        const count = active.filter(pred).reduce((sum, g) => sum + g.entries.length, 0);
        const btn = el("button", "region-summary-btn", label);
        btn.type = "button";
        btn.append(el("span", "region-summary-count", String(count)));
        btn.addEventListener("click", () => {
          flyToRegion(key);
          if (isMobile()) setDrawerOpen(false);
        });
        regList.append(btn);
      }
      drawer.append(regList);

      // Top localities list for instant browsing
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
    const fbRegions = {
      transatlantic: { left: 85, right: 205, top: 28, bottom: 68 },
      pennsylvania: { left: 97, right: 110, top: 45, bottom: 54 },
      newengland: { left: 90, right: 118, top: 40, bottom: 56 },
      centraleurope: { left: 178, right: 198, top: 36, bottom: 48 },
      britishisles: { left: 168, right: 184, top: 30, bottom: 42 },
      world: { left: 0, right: 360, top: 0, bottom: 180 },
    };

    function fitBox(b) {
      const w = Math.max(1, b.right - b.left);
      const h = Math.max(1, b.bottom - b.top);
      cam.k = Math.max(0.5, Math.min((container.clientWidth - 40) / w, (container.clientHeight - 40) / h, 45));
      cam.x = container.clientWidth / 2 - ((b.left + b.right) / 2) * cam.k;
      cam.y = container.clientHeight / 2 - ((b.top + b.bottom) / 2) * cam.k;
      draw();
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
      focusRegion: (k) => fitBox(fbRegions[k] || fbRegions.transatlantic),
      fitGroups: (gs) => {
        const pts = gs.map(worldPt);
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        fitBox({ left: Math.min(...xs) - 2, right: Math.max(...xs) + 2, top: Math.min(...ys) - 2, bottom: Math.max(...ys) + 2 });
      },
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

    fitBox(fbRegions.transatlantic);
    renderDrawer();
  }

  // =========================================================================
  // Control Bindings
  // =========================================================================
  for (const btn of document.querySelectorAll("[data-map-region]")) {
    btn.addEventListener("click", () => flyToRegion(btn.dataset.mapRegion));
  }

  branchSelect.addEventListener("change", (e) => {
    state.subtreeAnchor = e.target.value;
    state.selectedGroups = [];
    refreshData();
    const active = getActiveGroups();
    if (state.subtreeAnchor !== "all" && active.length) {
      flyToGroups(active);
    } else {
      flyToRegion("transatlantic");
    }
  });

  document.getElementById("mapEra").addEventListener("change", (e) => {
    state.era = e.target.value;
    state.selectedGroups = [];
    refreshData();
  });

  document.getElementById("mapConfidence").addEventListener("change", (e) => {
    state.confidence = e.target.value;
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
      map.flyTo({ center: [-30, 42], zoom: 1.9, duration: 800 });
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

  document.getElementById("mapFit").addEventListener("click", () => flyToRegion("transatlantic"));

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
    const entry = personPlace.get(personId);
    if (!entry) return;
    if (!entryAllowed(entry)) {
      state.subtreeAnchor = "all";
      state.era = "all";
      state.confidence = "all";
      buildBranchOptions();
      branchSelect.value = "all";
      document.getElementById("mapEra").value = "all";
      document.getElementById("mapConfidence").value = "all";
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
    if (!people[anchorId]) return;
    buildBranchOptions(anchorId);
    state.subtreeAnchor = anchorId;
    branchSelect.value = anchorId;
    state.selectedGroups = [];
    state.showingUnmapped = false;
    refreshData();
    const active = getActiveGroups();
    if (active.length) {
      setTimeout(() => flyToGroups(active), styleReady ? 60 : 500);
    }
    setDrawerOpen(true);
  }

  return {
    onShow: ensureInitialized,
    focusPerson,
    filterToSubtree,
    closeMobileDrawer: () => {
      if (isMobile()) setDrawerOpen(false);
    },
  };
}
