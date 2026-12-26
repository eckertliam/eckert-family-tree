import "./styles.css";
import {
  asText,
  buildArchiveIndex,
  normalizeText,
  shortPlace,
  validStatus,
} from "./data.js";
import { initTree } from "./tree.js";
import { initMap } from "./map.js";
import { initLeads } from "./leads.js";

const el = (tag, cls, txt) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
};

async function readJSON(path) {
  const response = await fetch(path, { cache: "no-cache", credentials: "same-origin" });
  if (!response.ok) throw new Error(`Unable to load ${path} (HTTP ${response.status}).`);
  return response.json();
}

function setupLightbox() {
  const dialog = document.getElementById("lightbox");
  const img = document.getElementById("lightboxImg");
  const caption = document.getElementById("lightboxCaption");
  const external = document.getElementById("lightboxExternal");
  const closeBtn = document.getElementById("lightboxClose");

  function open(previewUrl, label, externalUrl) {
    img.hidden = false;
    const prevErr = dialog.querySelector(".lightbox-err");
    if (prevErr) prevErr.remove();
    img.onerror = () => {
      img.hidden = true;
      const msg = el("p", "lightbox-err", "Preview image could not be loaded here. Use “Open original ↗” to view it directly.");
      dialog.querySelector(".lightbox-stage").append(msg);
    };
    img.src = previewUrl;
    img.alt = label || "Historical record scan";
    caption.textContent = label || "Historical record";
    if (externalUrl) {
      external.href = externalUrl;
      external.hidden = false;
    } else {
      external.hidden = true;
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  function close() {
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
    img.onerror = null;
    img.src = "";
  }

  closeBtn.addEventListener("click", close);
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close();
  });

  return { open, close };
}

async function startArchive() {
  const loading = document.getElementById("archiveLoading");
  const main = document.getElementById("archiveMain");
  const backdrop = document.getElementById("drawerBackdrop");

  try {
    const [family, gazetteer] = await Promise.all([
      readJSON("./family.json"),
      readJSON("./map-places.json"),
    ]);

    if (!family?.people?.[family.root] || !Array.isArray(gazetteer)) {
      throw new Error("Archive data is not in the expected format.");
    }

    const archive = buildArchiveIndex(family, gazetteer);
    const rootName = asText(archive.people[archive.root].name);
    document.getElementById("archiveTitle").textContent = `${rootName}’s Family Tree`;
    document.title = `${rootName}’s Family Tree`;

    const statParts = [
      `${archive.stats.totalPeople} people`,
      `${archive.stats.maxGenerations} generations`,
    ];
    if (archive.stats.earliestSupportedYear) {
      statParts.push(`since ${archive.stats.earliestSupportedYear}`);
    }
    document.getElementById("brandStats").textContent = statParts.join(" · ");

    main.hidden = false;
    loading.hidden = true;

    const lightbox = setupLightbox();

    let activeView = "tree";
    let treeCtrl = null;
    let mapCtrl = null;

    function setBackdrop(show) {
      backdrop.classList.toggle("show", show);
    }

    function setView(view) {
      activeView = view;
      setBackdrop(false);
      document.getElementById("treeView").hidden = view !== "tree";
      document.getElementById("mapView").hidden = view !== "map";
      document.getElementById("leadsView").hidden = view !== "leads";

      for (const tab of document.querySelectorAll(".view-tab")) {
        tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
      }
      if (view === "tree") {
        mapCtrl?.onHide?.();
        treeCtrl?.onShow();
      } else if (view === "map") {
        mapCtrl?.onShow();
      } else {
        mapCtrl?.onHide?.();
      }
    }

    treeCtrl = initTree(archive, {
      onShowOnMap: (personId) => {
        setView("map");
        requestAnimationFrame(() => mapCtrl?.focusPerson(personId));
      },
      onMapBranch: (personId) => {
        setView("map");
        requestAnimationFrame(() => mapCtrl?.filterToSubtree(personId));
      },
      onOpenLightbox: lightbox.open,
      onDrawerBackdrop: setBackdrop,
    });

    mapCtrl = initMap(archive, {
      onShowInTree: (personId) => {
        setView("tree");
        requestAnimationFrame(() => treeCtrl?.showProfile(personId));
      },
      onOpenLightbox: lightbox.open,
      onDrawerBackdrop: setBackdrop,
    });

    initLeads(archive, { onOpenLightbox: lightbox.open });

    // Topbar tab switching
    for (const tab of document.querySelectorAll(".view-tab")) {
      tab.addEventListener("click", () => setView(tab.dataset.view));
    }

    document.getElementById("brandHome").addEventListener("click", () => {
      setView("tree");
      treeCtrl?.resetToRoot();
    });

    backdrop.addEventListener("click", () => {
      treeCtrl?.closeMobileDrawer();
      mapCtrl?.closeMobileDrawer();
      setBackdrop(false);
    });

    // Global Quick Search (multi-word token matching across names, places, notes, sources; "/" or Cmd/Ctrl+K)
    const searchInput = document.getElementById("globalSearch");
    const searchResults = document.getElementById("searchResults");
    const searchIndex = [...archive.paths.keys()].map((id) => {
      const p = archive.people[id];
      const nameN = normalizeText(p.name);
      const placeN = normalizeText(p.place);
      const yearsN = normalizeText(p.years);
      const branchN = normalizeText(p.branch);
      const noteN = normalizeText(p.note);
      const sourcesN = normalizeText((p.sources || []).map((s) => `${s?.label || ""} ${s?.url || ""}`).join(" "));
      return {
        id,
        nameN,
        placeN,
        yearsN,
        branchN,
        combined: `${nameN} ${placeN} ${yearsN} ${branchN} ${noteN} ${sourcesN}`,
      };
    });

    function hideSearch() {
      searchResults.classList.remove("show");
      searchInput.setAttribute("aria-expanded", "false");
    }

    function runSearch() {
      const q = normalizeText(searchInput.value);
      searchResults.replaceChildren();
      if (!q) {
        hideSearch();
        return;
      }

      const tokens = q.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const row of searchIndex) {
        if (!tokens.every((t) => row.combined.includes(t))) continue;
        let score = 1;
        if (row.nameN.startsWith(q)) score = 6;
        else if (row.nameN.includes(q)) score = 5;
        else if (tokens.every((t) => row.nameN.includes(t))) score = 4;
        else if (tokens.some((t) => row.nameN.includes(t))) score = 3;
        else if (row.placeN.includes(q) || row.yearsN.includes(q) || row.branchN.includes(q)) score = 2;
        scored.push({ id: row.id, score });
      }
      scored.sort((a, b) => b.score - a.score || archive.people[a.id].name.localeCompare(archive.people[b.id].name));

      searchResults.classList.add("show");
      searchInput.setAttribute("aria-expanded", "true");

      if (!scored.length) {
        searchResults.append(el("div", "search-empty", "No matching ancestors found."));
        return;
      }

      for (const { id } of scored.slice(0, 30)) {
        const p = archive.people[id];
        const branchKey = archive.getBranchKey(p);
        const btn = el("button", "search-item");
        btn.type = "button";
        btn.role = "option";

        const mainCol = el("div", "search-item-main");
        const nameLine = el("div", "search-item-name");
        const dot = el("span", "branch-dot");
        dot.style.background = archive.getBranchColor(p).accent;
        nameLine.append(dot, document.createTextNode(p.name));
        mainCol.append(nameLine);

        const sub = [shortPlace(p.place), `${branchKey} branch`].filter(Boolean).join(" · ");
        mainCol.append(el("div", "search-item-sub", sub));

        const metaCol = el("div", "search-item-meta");
        if (p.years) metaCol.append(el("span", "search-item-years", asText(p.years)));
        metaCol.append(el("span", `badge ${validStatus(p.status)}`, validStatus(p.status)));

        btn.append(mainCol, metaCol);
        btn.addEventListener("click", () => {
          hideSearch();
          searchInput.value = "";
          if (activeView === "map" && archive.personPlace.has(id)) {
            mapCtrl.focusPerson(id);
          } else {
            setView("tree");
            requestAnimationFrame(() => treeCtrl.showProfile(id));
          }
        });
        searchResults.append(btn);
      }
    }

    searchInput.addEventListener("input", runSearch);
    searchInput.addEventListener("focus", runSearch);
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        hideSearch();
        searchInput.blur();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        searchResults.querySelector("button")?.focus();
      } else if (e.key === "Enter") {
        const first = searchResults.querySelector("button");
        if (first) {
          e.preventDefault();
          first.click();
        }
      }
    });

    searchResults.addEventListener("keydown", (e) => {
      const items = [...searchResults.querySelectorAll("button")];
      const idx = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        items[(idx + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      } else if (e.key === "Escape") {
        hideSearch();
        searchInput.focus();
      }
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#searchBox")) hideSearch();
    });

    document.addEventListener("keydown", (e) => {
      if ((e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) &&
          !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      } else if (e.key === "Escape") {
        treeCtrl?.closeMobileDrawer();
        mapCtrl?.closeMobileDrawer();
        setBackdrop(false);
      }
    });
  } catch (error) {
    main.hidden = true;
    loading.hidden = false;
    document.getElementById("archiveLoadTitle").textContent = "Archive could not be loaded";
    document.getElementById("archiveLoadMessage").textContent =
      "Check that public/family.json and public/map-places.json are intact and serve via npm run dev or a static HTTP server.";
    document.getElementById("archiveRetry").hidden = false;
    console.error("Family archive initialization failed:", error);
  }
}

document.getElementById("archiveRetry").addEventListener("click", () => location.reload());
startArchive();
