// Pure read-only, data-driven analysis helpers for family.json and map-places.json.
// Never mutates source archive data or assumes specific family names, branches, places, or eras.

import publicImages from "virtual:public-images";

export const STATUS_ORDER = { confirmed: 2, supported: 1, provisional: 0 };

export const STATUS_TITLE = {
  confirmed: "Confirmed",
  supported: "Supported",
  provisional: "Provisional",
};

export const STATUS_HELP = {
  confirmed: "Directly confirmed by family information or strong primary records.",
  supported: "Supported by available records or consistent published sources.",
  provisional: "A tentative connection that needs additional verification.",
};

// Curated harmonious archival palette assigned dynamically to discovered branches
const DIRECT_COLOR = { accent: "#143027", soft: "#e3ebe7", border: "#8ead9f" };

const BRANCH_PALETTE = [
  { accent: "#2a634b", soft: "#e5f0ea", border: "#9ec4b0" }, // Botanical pine
  { accent: "#a56628", soft: "#f8ede0", border: "#d8b489" }, // Burnished amber
  { accent: "#3b5978", soft: "#e8eff6", border: "#a5bdd4" }, // Heritage slate
  { accent: "#934743", soft: "#f6e9e8", border: "#d6a5a2" }, // Warm claret
  { accent: "#2f6b6c", soft: "#e4f0f0", border: "#9bc1c2" }, // Deep coastal teal
  { accent: "#6d4c73", soft: "#f1eaf3", border: "#c3adc7" }, // Antique plum
  { accent: "#677234", soft: "#eef1e3", border: "#bcc59a" }, // Olive moss
  { accent: "#a15335", soft: "#f7eae5", border: "#d6ad9e" }, // Burnt sienna
  { accent: "#486588", soft: "#e9eff6", border: "#aabfd6" }, // Steel indigo
  { accent: "#8c6d2c", soft: "#f5efe0", border: "#cfbd91" }, // Antique ochre
];

const BUNDLED_LOCAL_IMAGES = new Set(Array.isArray(publicImages) ? publicImages : []);

export function asText(v) {
  if (Array.isArray(v)) return v.join(" – ");
  return v == null ? "" : String(v);
}

export function validStatus(s) {
  return s === "confirmed" || s === "supported" || s === "provisional" ? s : "supported";
}

export function normalizeText(x) {
  return asText(x)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .trim();
}

export function primaryBranchName(rawBranch) {
  const clean = asText(rawBranch).trim();
  if (!clean || /^(direct|family|unknown)$/i.test(clean)) return "Direct";
  // If a shared ancestor has a compound branch label like "Eckert / Fry", use the first segment for color identity
  return clean.split(/\s*(?:\/|&|,|–|—|-)\s*/)[0].trim() || clean;
}

export function shortPlace(raw) {
  const text = asText(raw).trim();
  if (!text) return "";
  const first = text.split(/\s*(?:→|\/|;|->)\s*/)[0].trim();
  const parts = first.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 2) return first;
  return `${parts[0]}, ${parts[parts.length - 1]}`;
}

export function parseFirstYear(yearsText) {
  const m = asText(yearsText).match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? Number(m[1]) : null;
}

export function parseCenturyKey(yearsText) {
  const y = parseFirstYear(yearsText);
  if (!y) return null;
  return `${Math.floor(y / 100) * 100}s`;
}

export function relationshipLabel(depth) {
  if (depth === 0) return "Starting person";
  if (depth === 1) return "Parent";
  if (depth === 2) return "Grandparent";
  if (depth === 3) return "Great-grandparent";
  const n = depth - 2;
  const mod100 = n % 100;
  const suffix =
    mod100 >= 11 && mod100 <= 13
      ? "th"
      : n % 10 === 1
      ? "st"
      : n % 10 === 2
      ? "nd"
      : n % 10 === 3
      ? "rd"
      : "th";
  return `${n}${suffix} great-grandparent`;
}

export function classifySource(source) {
  const label = asText(source?.label || source?.title || "").toLowerCase();
  const url = asText(source?.url || "").toLowerCase();
  const isImage =
    /\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(url) ||
    url.includes("/iiif/") ||
    label.includes("scan") ||
    label.includes("photo");
  if (label.includes("census")) return { kind: "Census", isImage };
  if (label.includes("obituary") || label.includes("obituaries")) return { kind: "Obituary", isImage };
  if (label.includes("grave") || url.includes("findagrave") || label.includes("memorial") || label.includes("cemetery"))
    return { kind: "Memorial", isImage };
  if (label.includes("manifest") || label.includes("ship") || label.includes("immigration") || label.includes("passenger"))
    return { kind: "Immigration", isImage };
  if (label.includes("church") || label.includes("baptism") || label.includes("marriage") || label.includes("parish") || label.includes("bible"))
    return { kind: "Parish", isImage };
  if (label.includes("deed") || label.includes("will") || label.includes("probate") || label.includes("estate") || label.includes("court"))
    return { kind: "Legal", isImage };
  if (label.includes("dna")) return { kind: "DNA", isImage };
  if (isImage) return { kind: "Scan", isImage: true };
  return { kind: "Record", isImage };
}

export function resolveSourcePreview(urlStr) {
  const raw = asText(urlStr).trim();
  if (!raw) return null;

  // Support relative local links (e.g. "obituary.png" or "./obituary.png")
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    const clean = raw.replace(/^\.?\//, "");
    const isDirectImage = /\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(clean);
    return {
      previewUrl: isDirectImage ? `./${clean}` : null,
      externalUrl: `./${clean}`,
      isLocalAsset: true,
    };
  }

  try {
    const u = new URL(raw);
    if (!["https:", "http:"].includes(u.protocol)) return null;
    const base = decodeURIComponent(u.pathname.split("/").pop() || "");
    if (base && BUNDLED_LOCAL_IMAGES.has(base)) {
      return { previewUrl: `./${base}`, externalUrl: u.href, isLocalAsset: true };
    }
    const isDirectImage = /\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(u.pathname) || u.pathname.includes("/iiif/");
    if (isDirectImage) {
      return { previewUrl: u.href, externalUrl: u.href, isLocalAsset: false };
    }
    return { previewUrl: null, externalUrl: u.href, isLocalAsset: false };
  } catch {
    return null;
  }
}

// Extract a clean geographic region/country label from a gazetteer label (e.g. "Lititz, Pennsylvania" -> "Pennsylvania", "Sumiswald, Bern, Switzerland" -> "Switzerland")
export function extractPlaceRegion(label, precision) {
  const parts = asText(label)
    .split(",")
    .map((s) => s.replace(/\s*\([^)]*\)\s*/g, "").trim())
    .filter(Boolean);
  if (!parts.length) return "Other";
  const last = parts[parts.length - 1];
  if (/^(usa|united states|us)$/i.test(last) && parts.length >= 2) {
    return parts[parts.length - 2];
  }
  if (precision === "Country" || precision === "State" || precision === "Region") {
    return parts[0];
  }
  return last;
}

export function buildArchiveIndex(family, gazetteer) {
  const people = family.people;
  const root = family.root;

  const parentsOf = (id) => (people[id]?.parents || []).filter((x) => people[x] && x !== id);

  // Reverse children index
  const childrenMap = new Map();
  for (const id of Object.keys(people)) {
    for (const par of parentsOf(id)) {
      if (!childrenMap.has(par)) childrenMap.set(par, []);
      childrenMap.get(par).push(id);
    }
  }
  const childrenOf = (id) => childrenMap.get(id) || [];

  // Shortest paths and max depths from root
  const paths = new Map();
  const depths = new Map();
  function walk(id, trail = []) {
    if (trail.includes(id) || trail.length > 40) return;
    const nextTrail = [...trail, id];
    if (!paths.has(id) || paths.get(id).length > nextTrail.length) {
      paths.set(id, nextTrail);
    }
    depths.set(id, Math.max(depths.get(id) || 0, trail.length));
    for (const par of parentsOf(id)) walk(par, nextTrail);
  }
  walk(root);

  // Discover branch anchors dynamically from family.branches, or infer from pedigree if omitted
  function inferBranchLabel(id) {
    const p = people[id];
    const b = primaryBranchName(p?.branch);
    if (b !== "Direct") return `${b} branch`;
    const name = asText(p?.name);
    const maiden = name.match(/(?:née|nee|born)\s+([^\s,)]+)/i);
    const surname = maiden?.[1] || asText(p?.maidenName) || name.split(/\s+/).at(-1) || "Family";
    return `${surname} branch`;
  }

  function findFallbackBranchAnchors(id, seen = new Set()) {
    if (seen.has(id)) return [];
    seen.add(id);
    const ps = parentsOf(id);
    const b = primaryBranchName(people[id]?.branch);
    if (!ps.length || b !== "Direct") return [id];
    return ps.flatMap((k) => findFallbackBranchAnchors(k, seen));
  }

  let branches = (family.branches || []).filter((b) => b?.id && people[b.id]);
  if (!branches.length) {
    const inferredIds = parentsOf(root).flatMap((id) =>
      (parentsOf(id).length ? parentsOf(id) : [id]).flatMap((k) => findFallbackBranchAnchors(k))
    );
    branches = [...new Set(inferredIds)].map((id) => ({ id, label: inferBranchLabel(id) }));
  }

  // Dynamically assign harmonious archival colors to every discovered branch name
  const branchColorMap = new Map([["Direct", DIRECT_COLOR]]);
  let colorCursor = 0;
  function ensureBranchColor(rawBranch) {
    const key = primaryBranchName(rawBranch);
    if (!branchColorMap.has(key)) {
      branchColorMap.set(key, BRANCH_PALETTE[colorCursor % BRANCH_PALETTE.length]);
      colorCursor++;
    }
    return branchColorMap.get(key);
  }

  // Seed order from declared branches first so primary lines get distinct lead colors
  for (const b of branches) {
    ensureBranchColor(people[b.id]?.branch || b.label?.replace(/\s+branch$/i, ""));
  }
  for (const id of paths.keys()) {
    ensureBranchColor(people[id]?.branch);
  }

  function getBranchKey(person) {
    return primaryBranchName(person?.branch);
  }

  function getBranchColor(personOrName) {
    const raw = typeof personOrName === "string" ? personOrName : personOrName?.branch;
    return ensureBranchColor(raw);
  }

  // Path-propagated confidence (weakest link along the strongest path from root)
  const pathConfidence = new Map([[root, 2]]);
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const scoreHere = pathConfidence.get(id);
    for (const par of parentsOf(id)) {
      const next = Math.min(scoreHere, STATUS_ORDER[validStatus(people[par].status)] ?? 0);
      if (!pathConfidence.has(par) || pathConfidence.get(par) < next) {
        pathConfidence.set(par, next);
        queue.push(par);
      }
    }
  }

  // Subtree ancestor-set helper (for O(1) side/branch map filtering and "+N" counts)
  const subtreeCache = new Map();
  function getSubtreeIds(id) {
    if (subtreeCache.has(id)) return subtreeCache.get(id);
    const seen = new Set([id]);
    const stack = [...parentsOf(id)];
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const p of parentsOf(cur)) stack.push(p);
    }
    subtreeCache.set(id, seen);
    return seen;
  }

  function countAncestors(id) {
    return Math.max(0, getSubtreeIds(id).size - 1);
  }

  // Data-driven gazetteer matcher: derives broad country/state/region lookup directly from map-places.json
  const gaz = gazetteer.map(([aliases, label, lat, lon, precision]) => ({
    aliases: aliases.split("|").map(normalizeText).filter(Boolean),
    label,
    lat,
    lon,
    precision,
    key: label,
    region: extractPlaceRegion(label, precision),
  }));

  const starts = (str, alias) =>
    str === alias || (str.startsWith(alias) && /^[\s,;(:-]/.test(str.slice(alias.length)));
  const aliasRows = gaz
    .flatMap((g) => g.aliases.map((alias) => ({ alias, g })))
    .sort((a, b) => b.alias.length - a.alias.length);

  // Build broad country/state/region token matcher automatically from gazetteer rows
  const broadRows = gaz.filter((g) => ["Country", "State", "Region"].includes(g.precision));
  const countryRows = gaz.filter((g) => g.precision === "Country");

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function hasWord(haystack, token) {
    if (!token) return false;
    return new RegExp(`(^|[\\s,;(:-])${escapeRegex(token)}($|[\\s,;):.-])`).test(haystack);
  }

  // Determine country/broad-area tag purely from gazetteer's own Country/State/Region labels & aliases
  const countryTags = new Map();
  for (const g of countryRows) {
    const tag = normalizeText(g.label);
    countryTags.set(tag, { g, tokens: new Set([tag, ...g.aliases]) });
  }
  // Attach states/regions to their parent country tag based on their label suffix (e.g. "Pennsylvania, USA")
  for (const g of gaz) {
    const suffix = normalizeText(g.label.split(",").at(-1) || "");
    for (const [tag, info] of countryTags) {
      if (info.tokens.has(suffix) || suffix.includes(tag)) {
        if (["State", "Region"].includes(g.precision)) {
          for (const a of g.aliases) {
            if (a.length >= 2) info.tokens.add(a);
          }
        }
        break;
      }
    }
  }

  function detectCountryTag(text) {
    const t = normalizeText(text);
    for (const [tag, info] of countryTags) {
      for (const tok of info.tokens) {
        if (tok.length >= 2 && hasWord(t, tok)) return tag;
      }
    }
    return "";
  }

  function matchPlace(raw) {
    const rawStr = asText(raw);
    const first = rawStr.split(/\s*(?:→|\/|;|->)\s*/)[0].trim();
    const phrase = normalizeText(first);
    if (
      !phrase ||
      (/\b(?:unknown|unidentified|uncertain|or|possibly)\b/.test(phrase) &&
        !gaz.some((g) => g.aliases.includes(phrase)))
    ) {
      return null;
    }

    const expectedCountry = detectCountryTag(first);
    let found = aliasRows.find(
      ({ alias, g }) => starts(phrase, alias) && (!expectedCountry || detectCountryTag(g.label) === expectedCountry)
    );

    if (!found) {
      // Fallback: match any broad State/Region/Country alias appearing inside the place phrase
      const broadMatches = broadRows
        .filter((g) => g.aliases.some((a) => a.length >= 2 && hasWord(phrase, a)))
        .sort((a, b) => {
          const rank = { State: 3, Region: 2, Country: 1 };
          return (rank[b.precision] || 0) - (rank[a.precision] || 0);
        });
      if (broadMatches.length) {
        const countryMatched = expectedCountry
          ? broadMatches.find((g) => detectCountryTag(g.label) === expectedCountry)
          : null;
        found = { g: countryMatched || broadMatches[0] };
      } else if (expectedCountry && countryTags.has(expectedCountry)) {
        found = { g: countryTags.get(expectedCountry).g };
      }
    }

    if (!found) return null;
    return { ...found.g, raw: rawStr, multiple: rawStr !== first, first };
  }

  // Precompute matched places, years, eras, and parent->child geographic arcs
  const personPlace = new Map();
  const groupMap = new Map();
  const unmapped = [];
  const eraSet = new Set();
  const allMappedYears = [];

  for (const [id, statusScore] of pathConfidence) {
    if (id === root) continue;
    const p = people[id];
    const match = matchPlace(p.place);
    const status = statusScore === 2 ? "confirmed" : statusScore === 1 ? "supported" : "provisional";
    const branch = getBranchKey(p);
    const year = parseFirstYear(p.years);
    const era = parseCenturyKey(p.years);
    if (era) eraSet.add(era);
    const entry = { id, p, status, branch, year, era, match };
    if (!match) {
      unmapped.push(entry);
      continue;
    }
    if (year != null) allMappedYears.push(year);
    personPlace.set(id, entry);
    let g = groupMap.get(match.key);
    if (!g) {
      g = { ...match, entries: [] };
      groupMap.set(match.key, g);
    }
    g.entries.push(entry);
  }

  const placeGroups = [...groupMap.values()].sort((a, b) => a.label.localeCompare(b.label));
  const availableEras = [...eraSet].sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  const yearRange = allMappedYears.length
    ? {
        min: Math.floor(Math.min(...allMappedYears) / 10) * 10,
        max: Math.ceil(Math.max(...allMappedYears) / 10) * 10,
      }
    : { min: 1500, max: 2000 };

  // Build parent -> child geographic lineage arcs between distinct mapped coordinates
  const lineageArcs = [];
  const arcSeen = new Set();
  for (const [childId, childEntry] of personPlace) {
    for (const parId of parentsOf(childId)) {
      const parEntry = personPlace.get(parId);
      if (!parEntry) continue;
      const dist = Math.hypot(parEntry.match.lon - childEntry.match.lon, parEntry.match.lat - childEntry.match.lat);
      if (dist < 0.15) continue;
      const arcYear = childEntry.year ?? parEntry.year ?? null;
      const key = `${parEntry.match.key}>>${childEntry.match.key}>>${parEntry.branch}>>${parEntry.status}>>${arcYear ?? ""}`;
      if (arcSeen.has(key)) continue;
      arcSeen.add(key);
      lineageArcs.push({
        from: [parEntry.match.lon, parEntry.match.lat],
        to: [childEntry.match.lon, childEntry.match.lat],
        fromLabel: parEntry.match.label,
        toLabel: childEntry.match.label,
        parentId: parId,
        childId,
        branch: parEntry.branch,
        color: getBranchColor(parEntry.branch).accent,
        status: parEntry.status,
        year: arcYear,
        parentYear: parEntry.year,
        childYear: childEntry.year,
        era: parEntry.era,
      });
    }
  }

  // Stats
  const maxGenerations = Math.max(1, ...[...depths.values()].map((d) => d + 1));
  const supportedBirths = [...paths.keys()]
    .filter((id) => paths.get(id).every((k) => validStatus(people[k].status) !== "provisional"))
    .map((id) => parseFirstYear(people[id].years))
    .filter(Boolean);
  const earliestSupportedYear = supportedBirths.length ? Math.min(...supportedBirths) : null;

  return {
    family,
    people,
    root,
    leads: family.leads || [],
    branches,
    parentsOf,
    childrenOf,
    paths,
    depths,
    pathConfidence,
    getSubtreeIds,
    countAncestors,
    getBranchKey,
    getBranchColor,
    availableEras,
    yearRange,
    matchPlace,
    personPlace,
    placeGroups,
    unmapped,
    lineageArcs,
    stats: {
      totalPeople: paths.size,
      maxGenerations,
      earliestSupportedYear,
      mappedPeople: personPlace.size,
      mappedPlaces: placeGroups.length,
    },
  };
}
