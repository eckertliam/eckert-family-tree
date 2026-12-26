import { asText, classifySource, normalizeText, resolveSourcePreview } from "./data.js";

const el = (tag, cls, txt) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
};

const STOP_SURNAMES = new Set([
  "unknown",
  "unidentified",
  "wife",
  "husband",
  "mother",
  "father",
  "mrs",
  "mr",
  "jr",
  "sr",
  "nee",
  "born",
  "von",
  "van",
  "der",
  "den",
]);

const RECORD_THEMES = [
  { key: "theme:dna", label: "DNA", regex: /\b(dna|y-dna|mtdna|haplogroup)\b/ },
  { key: "theme:census", label: "Census", regex: /\bcensus\b/ },
  { key: "theme:obituary", label: "Obituary", regex: /\bobituar/ },
  { key: "theme:immigration", label: "Immigration", regex: /\b(immigra|manifest|passenger|ship|emigra|naturaliz)/ },
];

function extractSurnamesFromName(name) {
  const clean = normalizeText(name)
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z\s-]/g, " ")
    .trim();
  const parts = clean.split(/\s+/).filter((w) => w.length >= 3 && !STOP_SURNAMES.has(w));
  const last = parts.at(-1);
  return last ? [last] : [];
}

export function initLeads(archive, { onOpenLightbox }) {
  const leads = archive.leads || [];
  const listEl = document.getElementById("leadList");
  const countBadge = document.getElementById("leadsCountBadge");
  const showingEl = document.getElementById("leadsShowing");
  const searchInput = document.getElementById("leadsSearch");
  const chipsEl = document.getElementById("leadsChips");

  countBadge.textContent = String(leads.length);

  // Precompute normalized search blob for each lead
  const leadDocs = leads.map((lead) => ({
    lead,
    blob: normalizeText(
      `${lead.title} ${lead.note} ${(lead.sources || []).map((s) => s?.label || s?.title || "").join(" ")}`
    ),
  }));

  // Build topic filters 100% dynamically from discovered branches + record themes present in leads
  const topics = [{ key: "all", label: "All leads", match: () => true }];

  for (const b of archive.branches || []) {
    const label = (b.label || archive.people[b.id]?.name || "").replace(/\s+branch$/i, "").trim();
    if (!label) continue;
    const subtreeIds = archive.getSubtreeIds(b.id);
    const terms = new Set([normalizeText(label)]);
    // Collect actual surnames appearing in this branch's subtree so branch filters catch collateral leads automatically
    const surnameCounts = new Map();
    for (const pid of subtreeIds) {
      for (const s of extractSurnamesFromName(archive.people[pid]?.name)) {
        surnameCounts.set(s, (surnameCounts.get(s) || 0) + 1);
      }
    }
    // Include surnames that appear in this branch (prioritizing top surnames to avoid accidental false positives)
    for (const [s] of [...surnameCounts.entries()].sort((a, z) => z[1] - a[1]).slice(0, 14)) {
      terms.add(s);
    }
    const escaped = [...terms].filter((t) => t.length >= 3).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!escaped.length) continue;
    const re = new RegExp(`\\b(${escaped.join("|")})\\b`);
    const matchCount = leadDocs.filter((d) => re.test(d.blob)).length;
    if (matchCount > 0) {
      topics.push({
        key: `branch:${b.id}`,
        label,
        color: archive.getBranchColor(archive.people[b.id]).accent,
        match: (doc) => re.test(doc.blob),
      });
    }
  }

  for (const theme of RECORD_THEMES) {
    const count = leadDocs.filter((d) => theme.regex.test(d.blob)).length;
    if (count >= 2) {
      topics.push({
        key: theme.key,
        label: theme.label,
        match: (doc) => theme.regex.test(doc.blob),
      });
    }
  }

  let activeTopicKey = "all";
  let query = "";

  chipsEl.replaceChildren();
  for (const topic of topics) {
    const btn = el("button", "");
    btn.type = "button";
    btn.dataset.topic = topic.key;
    btn.setAttribute("aria-pressed", String(topic.key === activeTopicKey));
    if (topic.color) {
      const dot = el("span", "branch-dot");
      dot.style.background = topic.color;
      btn.append(dot);
    }
    btn.append(document.createTextNode(topic.label));
    btn.addEventListener("click", () => {
      activeTopicKey = topic.key;
      for (const b of chipsEl.querySelectorAll("button")) {
        b.setAttribute("aria-pressed", String(b.dataset.topic === activeTopicKey));
      }
      render();
    });
    chipsEl.append(btn);
  }

  function render() {
    listEl.replaceChildren();
    const activeTopic = topics.find((t) => t.key === activeTopicKey) || topics[0];
    const tokens = normalizeText(query).split(/\s+/).filter(Boolean);

    const filtered = leadDocs.filter((doc) => {
      if (!activeTopic.match(doc)) return false;
      if (tokens.length && !tokens.every((t) => doc.blob.includes(t))) return false;
      return true;
    });

    showingEl.textContent =
      filtered.length === leads.length
        ? `Showing all ${leads.length} research leads`
        : `Showing ${filtered.length} of ${leads.length} research leads`;

    if (!filtered.length) {
      listEl.append(el("p", "drawer-muted", "No research leads match that filter."));
      return;
    }

    for (const { lead } of filtered) {
      const card = el("article", "lead-card");
      const top = el("div", "lead-card-top");
      top.append(el("span", "badge provisional", "Research lead"));
      if (lead.sources?.length) {
        top.append(el("span", "source-kind", `${lead.sources.length} source${lead.sources.length === 1 ? "" : "s"}`));
      }
      card.append(top, el("h3", "", asText(lead.title)), el("p", "lead-card-note", asText(lead.note)));

      if (lead.sources?.length) {
        const srcWrap = el("div", "lead-sources");
        for (const s of lead.sources) {
          if (!s) continue;
          const label = asText(s.label || s.title || s.url || s);
          const { kind } = classifySource(s);
          const resolved = s.url ? resolveSourcePreview(s.url) : null;
          if (resolved?.previewUrl) {
            const btn = el("button", "lead-source-pill", `${kind}: ${label}`);
            btn.type = "button";
            btn.addEventListener("click", () =>
              onOpenLightbox?.(resolved.previewUrl, label, resolved.isLocalAsset ? resolved.previewUrl : resolved.externalUrl)
            );
            srcWrap.append(btn);
          } else if (resolved?.externalUrl) {
            const a = el("a", "lead-source-pill", label);
            a.href = resolved.externalUrl;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            srcWrap.append(a);
          } else {
            srcWrap.append(el("span", "lead-source-pill", label));
          }
        }
        card.append(srcWrap);
      }

      listEl.append(card);
    }
  }

  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    render();
  });

  render();
}
