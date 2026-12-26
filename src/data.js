// Pure read-only analysis helpers for family.json and map-places.json.
// Never mutates the source archive data or format.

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

export const BRANCH_COLORS = {
  Eckert: { accent: "#2a634b", soft: "#e5f0ea", border: "#9ec4b0" },
  Walsh: { accent: "#a56628", soft: "#f8ede0", border: "#d8b489" },
  Clark: { accent: "#3b5978", soft: "#e8eff6", border: "#a5bdd4" },
  Fry: { accent: "#934743", soft: "#f6e9e8", border: "#d6a5a2" },
  Direct: { accent: "#143027", soft: "#e3ebe7", border: "#8ead9f" },
};

// Local digitized scans bundled in public/ that may be linked via legacy host URLs in family.json
const BUNDLED_LOCAL_IMAGES = new Set([
  "barbara-will-obituary-1888.png",
  "catharine-brubaker-obituary-1896.png",
  "job-white-1887.jpg",
]);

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

export function getBranchKey(person) {
  const b = asText(person?.branch).toLowerCase();
  if (b.includes("eckert")) return "Eckert";
  if (b.includes("walsh")) return "Walsh";
  if (b.includes("clark")) return "Clark";
  if (b.includes("fry")) return "Fry";
  return "Direct";
}

export function getBranchColor(person) {
  return BRANCH_COLORS[getBranchKey(person)] || BRANCH_COLORS.Direct;
}

export function shortPlace(raw) {
  const text = asText(raw).trim();
  if (!text) return "";
  const first = text.split(/\s*(?:→|\/|;|->)\s*/)[0].trim();
  // Keep town + state/country concise for cards
  const parts = first.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 2) return first;
  return `${parts[0]}, ${parts[parts.length - 1]}`;
}

export function parseFirstYear(yearsText) {
  const m = asText(yearsText).match(/\b(1[4-9]\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

export function classifyEra(yearsText) {
  const y = parseFirstYear(yearsText);
  if (!y) return "unknown";
  if (y < 1700) return "pre1700";
  if (y < 1800) return "1700s";
  if (y < 1900) return "1800s";
  return "1900s";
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
    /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url) ||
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
  try {
    const u = new URL(urlStr);
    if (!["https:", "http:"].includes(u.protocol)) return null;
    const base = u.pathname.split("/").pop() || "";
    if (BUNDLED_LOCAL_IMAGES.has(base)) {
      return { previewUrl: `./${base}`, externalUrl: u.href, isLocalAsset: true };
    }
    const isDirectImage = /\.(png|jpe?g|webp|gif)(\?|$)/i.test(u.pathname) || u.pathname.includes("/iiif/");
    if (isDirectImage) {
      return { previewUrl: u.href, externalUrl: u.href, isLocalAsset: false };
    }
    return { previewUrl: null, externalUrl: u.href, isLocalAsset: false };
  } catch {
    return null;
  }
}

export function buildArchiveIndex(family, gazetteer) {
  const people = family.people;
  const root = family.root;

  const parentsOf = (id) => (people[id]?.parents || []).filter((x) => people[x] && x !== id);

  // Build reverse children map
  const childrenMap = new Map();
  for (const id of Object.keys(people)) {
    for (const par of parentsOf(id)) {
      if (!childrenMap.has(par)) childrenMap.set(par, []);
      childrenMap.get(par).push(id);
    }
  }
  const childrenOf = (id) => childrenMap.get(id) || [];

  // Shortest paths, max depths, and path-propagated confidence from root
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

  // Count unique ancestors behind each person (for informative "+N" badges)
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

  // Gazetteer place matcher (preserves original matching semantics faithfully)
  const gaz = gazetteer.map(([aliases, label, lat, lon, precision]) => ({
    aliases: aliases.split("|").map(normalizeText),
    label,
    lat,
    lon,
    precision,
    key: label,
  }));
  const starts = (str, alias) =>
    str === alias || (str.startsWith(alias) && /^[\s,;(:-]/.test(str.slice(alias.length)));
  const aliasRows = gaz
    .flatMap((g) => g.aliases.map((alias) => ({ alias, g })))
    .sort((a, b) => b.alias.length - a.alias.length);

  function countryIn(text) {
    const t = normalizeText(text);
    if (/\b(?:pennsylvania|pa|ohio|illinois|north carolina|new york|connecticut|ct|usa|united states)\b/.test(t)) return "US";
    if (/\b(?:germany|deutschland|palatinate|pfalz|bavaria|baden|hesse|hessen|wurttemberg)\b/.test(t)) return "DE";
    if (/\b(?:france|alsace)\b/.test(t)) return "FR";
    if (/\b(?:switzerland|schweiz|aargau|zurich|bern)\b/.test(t)) return "CH";
    if (/\b(?:england|sussex|warwickshire|united kingdom|great britain|scotland|wales)\b/.test(t)) return "GB";
    if (/\bireland\b/.test(t)) return "IE";
    if (/\b(?:galicia|austria-hungary)\b/.test(t)) return "HIST";
    if (/\bpoland\b/.test(t)) return "PL";
    if (/\bukraine\b/.test(t)) return "UA";
    if (/\baustria\b/.test(t)) return "AT";
    if (/\b(?:netherlands|holland)\b/.test(t)) return "NL";
    if (/\b(?:czechia|czech republic|bohemia)\b/.test(t)) return "CZ";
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
    const expected = countryIn(first);
    let found = aliasRows.find(
      ({ alias, g }) => starts(phrase, alias) && (!expected || countryIn(g.label) === expected)
    );
    if (!found && expected) {
      const candidates = gaz.filter(
        (g) => countryIn(g.label) === expected && ["Country", "State", "Region"].includes(g.precision)
      );
      const exactBroad = candidates.find((g) =>
        g.aliases.some((a) =>
          new RegExp("(^|[ ,(])" + a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[ ,)])").test(phrase)
        )
      );
      if (exactBroad) {
        found = { g: exactBroad };
      } else {
        const specific = {
          US: "united states",
          DE: "germany",
          FR: "france",
          CH: "switzerland",
          GB: "england",
          IE: "ireland",
          HIST: "galicia",
          PL: "poland",
          UA: "ukraine",
          AT: "austria",
          NL: "netherlands",
          CZ: "czechia",
        };
        const general = gaz.find((g) => g.aliases.includes(specific[expected]));
        if (general) found = { g: general };
      }
    }
    if (!found) return null;
    return { ...found.g, raw: rawStr, multiple: rawStr !== first, first };
  }

  // Precompute matched places per person + map groups + parent-child geographic arcs
  const personPlace = new Map();
  const groupMap = new Map();
  const unmapped = [];

  for (const [id, statusScore] of pathConfidence) {
    if (id === root) continue;
    const p = people[id];
    const match = matchPlace(p.place);
    const status = statusScore === 2 ? "confirmed" : statusScore === 1 ? "supported" : "provisional";
    const branch = getBranchKey(p);
    const era = classifyEra(p.years);
    const entry = { id, p, status, branch, era, match };
    if (!match) {
      unmapped.push(entry);
      continue;
    }
    personPlace.set(id, entry);
    let g = groupMap.get(match.key);
    if (!g) {
      g = { ...match, entries: [] };
      groupMap.set(match.key, g);
    }
    g.entries.push(entry);
  }

  const placeGroups = [...groupMap.values()].sort((a, b) => a.label.localeCompare(b.label));

  // Build parent -> child geographic lineage links (between distinct mapped coordinates)
  const lineageArcs = [];
  const arcSeen = new Set();
  for (const [childId, childEntry] of personPlace) {
    for (const parId of parentsOf(childId)) {
      const parEntry = personPlace.get(parId);
      if (!parEntry) continue;
      const dist = Math.hypot(parEntry.match.lon - childEntry.match.lon, parEntry.match.lat - childEntry.match.lat);
      if (dist < 0.15) continue; // Same locality
      const key = `${parEntry.match.key}>>${childEntry.match.key}>>${parEntry.branch}>>${parEntry.status}`;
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
        status: parEntry.status,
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
    branches: family.branches || [],
    parentsOf,
    childrenOf,
    paths,
    depths,
    pathConfidence,
    getSubtreeIds,
    countAncestors,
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
