import { asText, classifySource, normalizeText, resolveSourcePreview } from "./data.js";

const el = (tag, cls, txt) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
};

const QUICK_TOPICS = [
  { key: "all", label: "All leads" },
  { key: "eckert", label: "Eckert" },
  { key: "walsh", label: "Walsh" },
  { key: "fry", label: "Fry" },
  { key: "clark", label: "Clark / Hall" },
  { key: "dna", label: "DNA" },
  { key: "swiss", label: "Switzerland / Palatinate" },
  { key: "ireland", label: "Ireland" },
];

export function initLeads(archive, { onOpenLightbox }) {
  const leads = archive.leads || [];
  const listEl = document.getElementById("leadList");
  const countBadge = document.getElementById("leadsCountBadge");
  const showingEl = document.getElementById("leadsShowing");
  const searchInput = document.getElementById("leadsSearch");
  const chipsEl = document.getElementById("leadsChips");

  countBadge.textContent = String(leads.length);

  let activeTopic = "all";
  let query = "";

  // Build quick topic filter chips
  chipsEl.replaceChildren();
  for (const topic of QUICK_TOPICS) {
    const btn = el("button", "", topic.label);
    btn.type = "button";
    btn.dataset.topic = topic.key;
    btn.setAttribute("aria-pressed", String(topic.key === activeTopic));
    btn.addEventListener("click", () => {
      activeTopic = topic.key;
      for (const b of chipsEl.querySelectorAll("button")) {
        b.setAttribute("aria-pressed", String(b.dataset.topic === activeTopic));
      }
      render();
    });
    chipsEl.append(btn);
  }

  function matchesTopic(lead, topic) {
    if (topic === "all") return true;
    const blob = normalizeText(`${lead.title} ${lead.note}`);
    if (topic === "eckert") return /\b(eckert|eckard|egger|eby|royer|deppen|brubaker|keath)\b/.test(blob);
    if (topic === "walsh") return /\b(walsh|flanagan|keim|rychly|simmons|gable)\b/.test(blob);
    if (topic === "fry") return /\b(fry|leisey|zinn|wise|snyder|rice)\b/.test(blob);
    if (topic === "clark") return /\b(clark|hall|heine|green|mckeever|bachman)\b/.test(blob);
    if (topic === "dna") return /\b(dna|y-dna|haplogroup)\b/.test(blob);
    if (topic === "swiss") return /\b(swiss|switzerland|palatinate|pfalz|bern|zurich|sumiswald|baden|hesse|wurttemberg|germany)\b/.test(blob);
    if (topic === "ireland") return /\b(ireland|irish|galway)\b/.test(blob);
    return true;
  }

  function render() {
    listEl.replaceChildren();
    const q = normalizeText(query);
    const filtered = leads.filter((lead) => {
      if (!matchesTopic(lead, activeTopic)) return false;
      if (!q) return true;
      const hay = normalizeText(
        `${lead.title} ${lead.note} ${(lead.sources || []).map((s) => s.label || s.title || "").join(" ")}`
      );
      return hay.includes(q);
    });

    showingEl.textContent =
      filtered.length === leads.length
        ? `Showing all ${leads.length} research leads`
        : `Showing ${filtered.length} of ${leads.length} research leads`;

    if (!filtered.length) {
      listEl.append(el("p", "drawer-muted", "No research leads match that filter."));
      return;
    }

    for (const lead of filtered) {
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
