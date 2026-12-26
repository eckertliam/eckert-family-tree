// Interactive SVG Radial Fan Chart renderer for the Pedigree Explorer.
// 100% data-driven: adapts to any focus person, branch colors, confidence filter, and generation depth.

import { STATUS_TITLE, asText, relationshipLabel, shortPlace, validStatus } from "./data.js";

const NS = "http://www.w3.org/2000/svg";

// 240-degree fan sweep arching gracefully over the center focal person (in radians; -PI/2 is straight up)
const START_ANGLE = (-210 * Math.PI) / 180;
const END_ANGLE = (30 * Math.PI) / 180;
const TOTAL_SWEEP = END_ANGLE - START_ANGLE;

const EVIDENCE_FILLS = {
  confirmed: { fill: "#d5eadc", stroke: "#236744", text: "#143526" },
  supported: { fill: "#e7eee4", stroke: "#60836b", text: "#1e3528" },
  provisional: { fill: "#f9ebd5", stroke: "#b87e3c", text: "#5c3914" },
};

function polar(r, angle) {
  return [r * Math.cos(angle), r * Math.sin(angle)];
}

function describeArcWedge(rIn, rOut, a0, a1) {
  const padAngle = Math.min(0.008, (a1 - a0) * 0.04);
  const s = a0 + padAngle;
  const e = a1 - padAngle;
  if (e <= s) return "";
  const largeArc = e - s > Math.PI ? 1 : 0;
  const [x0, y0] = polar(rOut, s);
  const [x1, y1] = polar(rOut, e);
  const [x2, y2] = polar(rIn, e);
  const [x3, y3] = polar(rIn, s);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${rOut} ${rOut} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)} A ${rIn} ${rIn} 0 ${largeArc} 0 ${x3.toFixed(2)} ${y3.toFixed(2)} Z`;
}

// Compute ring radii for generations 0..maxGens-1
function computeRadii(maxGens) {
  // Ring 0 is the center medallion (r = 0..72)
  const radii = [{ rIn: 0, rOut: 72 }];
  let cur = 76;
  for (let g = 1; g < maxGens; g++) {
    // Inner rings (Gen 2-4) use tangential labels; outer rings (Gen 5-8) are taller for crisp radial text
    const thickness = g <= 2 ? 64 : g === 3 ? 68 : g <= 5 ? 92 : 102;
    radii.push({ rIn: cur, rOut: cur + thickness });
    cur += thickness + 3;
  }
  return radii;
}

function splitNameLines(name, maxChars) {
  const words = asText(name).replace(/\s*\([^)]*\)/g, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  if (words.join(" ").length <= maxChars) return [words.join(" ")];
  const line1 = [];
  const line2 = [];
  for (const w of words) {
    if (!line2.length && (line1.join(" ").length + w.length + 1 <= maxChars || !line1.length)) {
      line1.push(w);
    } else {
      line2.push(w);
    }
  }
  const s1 = line1.join(" ");
  let s2 = line2.join(" ");
  if (s2.length > maxChars) s2 = s2.slice(0, Math.max(1, maxChars - 1)) + "…";
  return s2 ? [s1, s2] : [s1.slice(0, maxChars - 1) + "…"];
}

function compactRadialLabel(name, maxChars) {
  const clean = asText(name).replace(/\s*\([^)]*\)/g, "").trim();
  if (clean.length <= maxChars) return clean;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const abbrev = `${parts[0][0]}. ${parts[parts.length - 1]}`;
    if (abbrev.length <= maxChars) return abbrev;
    const surname = parts[parts.length - 1];
    return surname.length <= maxChars ? surname : surname.slice(0, Math.max(2, maxChars - 1)) + "…";
  }
  return clean.slice(0, Math.max(2, maxChars - 1)) + "…";
}

function blendHex(hex, targetHex, ratio) {
  const parse = (h) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const a = parse(hex);
  const b = parse(targetHex);
  const mix = a.map((v, i) => Math.round(v + (b[i] - v) * ratio));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function renderFanChart({
  svgEl,
  archive,
  focusId,
  selectedId,
  maxGens = 7,
  colorMode = "branch", // "branch" | "evidence"
  filteredParents,
  onSelect,
  onFocus,
  onHover,
}) {
  const { people, getBranchColor, depths } = archive;
  svgEl.replaceChildren();

  const radii = computeRadii(maxGens);
  const outerR = radii[radii.length - 1].rOut;
  const nodes = [];
  const byId = new Map();

  // Build binary fan slots recursively up to maxGens
  function collect(id, gen, a0, a1, trail = []) {
    if (gen >= maxGens || trail.includes(id)) return;
    const p = people[id];
    if (!p) return;
    const node = { id, gen, a0, a1, trail: [...trail, id], p };
    nodes.push(node);
    if (!byId.has(id)) byId.set(id, node);

    if (gen + 1 < maxGens) {
      const pars = filteredParents(id);
      const mid = (a0 + a1) / 2;
      if (pars.length === 1) {
        collect(pars[0], gen + 1, a0, mid, node.trail);
        // Empty sibling slot rendered softly to show research gap
        nodes.push({ empty: true, gen: gen + 1, a0: mid, a1 });
      } else if (pars.length >= 2) {
        // Support 2 parents symmetrically (or >2 evenly divided if ever present)
        const span = (a1 - a0) / pars.length;
        pars.forEach((parId, idx) => {
          collect(parId, gen + 1, a0 + idx * span, a0 + (idx + 1) * span, node.trail);
        });
      } else {
        // Record subtle empty gap arc one ring out for end-of-line visibility
        nodes.push({ empty: true, gen: gen + 1, a0, a1 });
      }
    }
  }

  collect(focusId, 0, START_ANGLE, END_ANGLE);

  // Active lineage highlight set (any node along the selected person's trail inside the fan)
  const selectedNode = nodes.find((n) => !n.empty && n.id === selectedId);
  const activeTrailSet = new Set(selectedNode ? selectedNode.trail : [selectedId]);
  const hasSelectionTrail = selectedId !== focusId && activeTrailSet.size > 1;

  // Subtle decorative generation guide rings + generation numerals on the left edge
  const guidesG = document.createElementNS(NS, "g");
  guidesG.setAttribute("class", "fan-guides");
  const baseGen = (depths.get(focusId) || 0) + 1;
  for (let g = 1; g < maxGens; g++) {
    const { rIn, rOut } = radii[g];
    const rMid = (rIn + rOut) / 2;
    const [lx, ly] = polar(rMid, START_ANGLE - 0.045);
    const lbl = document.createElementNS(NS, "text");
    lbl.setAttribute("x", lx.toFixed(1));
    lbl.setAttribute("y", ly.toFixed(1));
    lbl.setAttribute("class", "fan-ring-label");
    lbl.setAttribute("text-anchor", "end");
    lbl.setAttribute("dominant-baseline", "middle");
    lbl.textContent = `G${baseGen + g}`;
    guidesG.append(lbl);
  }
  svgEl.append(guidesG);

  const wedgesG = document.createElementNS(NS, "g");
  wedgesG.setAttribute("class", "fan-wedges");

  // Render empty gap arcs first (subtle warm parchment outlines)
  for (const n of nodes) {
    if (!n.empty) continue;
    const { rIn, rOut } = radii[n.gen];
    const d = describeArcWedge(rIn, rOut, n.a0, n.a1);
    if (!d) continue;
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("class", "fan-gap");
    wedgesG.append(p);
  }

  // Render populated ancestor wedges (outer to inner or inner to outer)
  for (const n of nodes) {
    if (n.empty || n.gen === 0) continue;
    const { rIn, rOut } = radii[n.gen];
    const d = describeArcWedge(rIn, rOut, n.a0, n.a1);
    if (!d) continue;

    const status = validStatus(n.p.status);
    const branchColor = getBranchColor(n.p);
    const isSelected = n.id === selectedId;
    const onTrail = hasSelectionTrail && activeTrailSet.has(n.id);
    const isDimmed = hasSelectionTrail && !onTrail;

    let fill;
    let stroke;
    if (colorMode === "evidence") {
      const ev = EVIDENCE_FILLS[status] || EVIDENCE_FILLS.supported;
      fill = ev.fill;
      stroke = ev.stroke;
    } else {
      // Branch tint subtly softens on outer generations for a refined heirloom look
      const fade = Math.min(0.84, 0.66 + n.gen * 0.028);
      fill = status === "provisional" ? blendHex(branchColor.accent, "#fdf8ef", 0.84) : blendHex(branchColor.accent, "#fdfcf8", fade);
      stroke = branchColor.accent;
    }

    const gEl = document.createElementNS(NS, "g");
    gEl.setAttribute(
      "class",
      `fan-wedge${isSelected ? " selected" : ""}${onTrail ? " on-trail" : ""}${isDimmed ? " dimmed" : ""}${status === "provisional" ? " provisional" : ""}`
    );
    gEl.dataset.person = n.id;

    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", fill);
    path.setAttribute("stroke", isSelected ? "#122922" : stroke);
    path.setAttribute("stroke-opacity", isSelected ? "1" : status === "provisional" ? "0.55" : "0.38");
    path.setAttribute("stroke-width", isSelected ? "2.6" : onTrail ? "1.8" : "1");
    if (status === "provisional" && !isSelected) {
      path.setAttribute("stroke-dasharray", "3.5 2.5");
    }
    gEl.append(path);

    // Label placement inside wedge
    const midA = (n.a0 + n.a1) / 2;
    const rMid = (rIn + rOut) / 2;
    const arcLen = rMid * (n.a1 - n.a0);
    const radialLen = rOut - rIn;

    if (n.gen <= 3) {
      // Tangential label (runs along the curve, always upright)
      const [tx, ty] = polar(rMid, midA);
      let deg = (midA * 180) / Math.PI + 90;
      if (deg > 90 && deg < 270) deg += 180;
      if (deg < -90) deg += 180;

      const maxChars = Math.max(8, Math.floor(arcLen / (n.gen === 1 ? 8.2 : 7.0)));
      const lines = splitNameLines(n.p.name, maxChars);
      const showYears = n.p.years && radialLen >= 58;
      const textEl = document.createElementNS(NS, "text");
      textEl.setAttribute("transform", `translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) rotate(${deg.toFixed(1)})`);
      textEl.setAttribute("text-anchor", "middle");
      textEl.setAttribute("class", `fan-label fan-label-g${n.gen}`);

      const totalLines = lines.length + (showYears ? 1 : 0);
      const lineHeight = n.gen === 1 ? 15 : 13;
      const startDy = -((totalLines - 1) * lineHeight) / 2 + 4;

      lines.forEach((line, i) => {
        const ts = document.createElementNS(NS, "tspan");
        ts.setAttribute("x", "0");
        ts.setAttribute("y", (startDy + i * lineHeight).toFixed(1));
        ts.textContent = line;
        textEl.append(ts);
      });
      if (showYears) {
        const ts = document.createElementNS(NS, "tspan");
        ts.setAttribute("x", "0");
        ts.setAttribute("y", (startDy + lines.length * lineHeight + 1).toFixed(1));
        ts.setAttribute("class", "fan-label-years");
        ts.textContent = asText(n.p.years);
        textEl.append(ts);
      }
      gEl.append(textEl);
    } else if (arcLen >= 10) {
      // Radial label (runs outward along the wedge centerline, flipped upright on left hemisphere)
      const [tx, ty] = polar(rMid, midA);
      let deg = (midA * 180) / Math.PI;
      const isLeft = Math.cos(midA) < 0;
      if (isLeft) deg += 180;

      const fontSize = n.gen === 4 ? 10.5 : n.gen === 5 ? 9.4 : n.gen === 6 ? 8.2 : 7.0;
      const maxChars = Math.max(6, Math.floor((radialLen - 14) / (fontSize * 0.56)));
      const textEl = document.createElementNS(NS, "text");
      textEl.setAttribute("transform", `translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) rotate(${deg.toFixed(1)})`);
      textEl.setAttribute("text-anchor", "middle");
      textEl.setAttribute("dominant-baseline", "middle");
      textEl.setAttribute("class", "fan-label-radial");
      textEl.style.fontSize = `${fontSize}px`;
      textEl.textContent = compactRadialLabel(n.p.name, maxChars);
      gEl.append(textEl);
    }

    // Interactions
    gEl.addEventListener("click", (e) => {
      e.stopPropagation();
      onSelect?.(n.id);
    });
    gEl.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      onFocus?.(n.id);
    });
    gEl.addEventListener("pointerenter", (e) => {
      onHover?.({
        person: n.p,
        id: n.id,
        gen: baseGen + n.gen,
        rel: relationshipLabel((depths.get(n.id) ?? n.gen)),
        statusTitle: STATUS_TITLE[status],
        place: shortPlace(n.p.place),
        clientX: e.clientX,
        clientY: e.clientY,
      });
    });
    gEl.addEventListener("pointermove", (e) => {
      onHover?.({
        moveOnly: true,
        clientX: e.clientX,
        clientY: e.clientY,
      });
    });
    gEl.addEventListener("pointerleave", () => onHover?.(null));

    wedgesG.append(gEl);
  }

  // Center focal medallion (Gen 0)
  const focusPerson = people[focusId];
  if (focusPerson) {
    const centerG = document.createElementNS(NS, "g");
    const isSelected = focusId === selectedId;
    centerG.setAttribute("class", `fan-center${isSelected ? " selected" : ""}`);
    centerG.dataset.person = focusId;

    const circle = document.createElementNS(NS, "circle");
    circle.setAttribute("cx", "0");
    circle.setAttribute("cy", "0");
    circle.setAttribute("r", String(radii[0].rOut));
    circle.setAttribute("fill", "#fdfcf8");
    circle.setAttribute("stroke", isSelected ? "#143027" : getBranchColor(focusPerson).accent);
    circle.setAttribute("stroke-width", isSelected ? "3.2" : "2.2");
    centerG.append(circle);

    const lines = splitNameLines(focusPerson.name, 14);
    const textEl = document.createElementNS(NS, "text");
    textEl.setAttribute("text-anchor", "middle");
    textEl.setAttribute("class", "fan-center-name");
    const hasYears = Boolean(focusPerson.years);
    const total = lines.length + (hasYears ? 1 : 0);
    const startY = -((total - 1) * 16) / 2 + 5;
    lines.forEach((line, i) => {
      const ts = document.createElementNS(NS, "tspan");
      ts.setAttribute("x", "0");
      ts.setAttribute("y", (startY + i * 16).toFixed(1));
      ts.textContent = line;
      textEl.append(ts);
    });
    if (hasYears) {
      const ts = document.createElementNS(NS, "tspan");
      ts.setAttribute("x", "0");
      ts.setAttribute("y", (startY + lines.length * 16 + 2).toFixed(1));
      ts.setAttribute("class", "fan-label-years");
      ts.textContent = asText(focusPerson.years);
      textEl.append(ts);
    }
    centerG.append(textEl);

    centerG.addEventListener("click", (e) => {
      e.stopPropagation();
      onSelect?.(focusId);
    });
    wedgesG.append(centerG);
  }

  svgEl.append(wedgesG);

  // World bounding box for the 240-degree fan (extends upward to -outerR, downward to outerR * sin(30°) = 0.5*outerR)
  const bounds = {
    left: -outerR - 46,
    right: outerR + 24,
    top: -outerR - 24,
    bottom: Math.max(radii[0].rOut + 24, outerR * Math.sin(END_ANGLE) + 28),
  };

  return {
    visibleIds: new Set(nodes.filter((n) => !n.empty).map((n) => n.id)),
    bounds,
    byId,
    radii,
  };
}
