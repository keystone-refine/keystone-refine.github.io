// Convergence from any initialization: one row per method, its accuracy alone and after Keystone. The datasets are
// grouped as in the paper's figure (three panels per group). Numbers come from the paper's tables (assets/gain.json,
// written by scripts/export_gain.py).

import { el, lerp, reducedMotion, smooth, svg } from "./anim.js?v=81";

const KIND_COLOR = { ff: "var(--ff)", sfm: "var(--sfm)", hybrid: "var(--hybrid)", video: "var(--video)" };
const KIND_NAME = { ff: "Feed-forward", sfm: "SfM", hybrid: "Hybrid", video: "Video" };
const GROUPS = [
  { label: "ETH3D and Rotunda", ids: ["eth3d", "eth3d_distorted", "rotunda"] },
  { label: "SMERF", ids: ["smerf_low", "smerf_medium", "smerf_high"] },
  { label: "IMC2021", ids: ["imc2021_5", "imc2021_10", "imc2021"] },
  { label: "Video and large scenes", ids: ["eth3d_slam2", "aachen_seq", "lamar_lin"] },
];
const TITLES = {
  eth3d: "ETH3D", eth3d_distorted: "ETH3D distorted", rotunda: "Rotunda", smerf_low: "SMERF, low overlap",
  smerf_medium: "SMERF, medium overlap", smerf_high: "SMERF, high overlap", imc2021_5: "IMC2021 (5 images)",
  imc2021_10: "IMC2021 (10 images)", imc2021: "IMC2021 (25 images)", eth3d_slam2: "ETH3D-SLAM",
  aachen_seq: "Aachen sequences", lamar_lin: "LaMAR LIN",
};

/** One dataset panel; returns its node and a paint(progress) function. */
function buildPanel(dataset, width) {
  const rows = [...dataset.rows].sort((a, b) => b.before - a.before);
  const labelWidth = Math.min(118, width * 0.36), valueWidth = 78, rowHeight = 23;
  const left = labelWidth, right = width - valueWidth, top = 6, height = top + rows.length * rowHeight + 34;
  const x = (value) => left + (value / 100) * (right - left);
  const node = svg("svg", { viewBox: `0 0 ${width} ${height}`, width, height, role: "img",
    "aria-label": `${TITLES[dataset.id]}: ${dataset.metric} of each method alone and after Keystone` });
  for (let tick = 0; tick <= 100; tick += 20) {
    node.append(svg("line", { x1: x(tick), x2: x(tick), y1: top, y2: height - 30, stroke: "var(--line)", "stroke-width": 1 }),
      svg("text", { x: x(tick), y: height - 16, "text-anchor": "middle", "font-size": 10, fill: "var(--faint)", "font-family": "var(--mono)", text: tick }));
  }
  node.append(svg("text", { x: (left + right) / 2, y: height - 2, "text-anchor": "middle", "font-size": 11, "font-weight": 600, fill: "var(--ink)", text: `${dataset.metric} (%)` }));
  const band = svg("rect", { y: top, height: height - 30 - top, fill: "var(--key)", opacity: 0.1 });
  node.append(band);
  // Calibrated rows (known intrinsics) use diamonds, as in the paper.
  const marker = (calibrated, size, attrs) => (calibrated
    ? svg("rect", { width: size * 1.5, height: size * 1.5, x: -size * 0.75, y: -size * 0.75, ...attrs })
    : svg("circle", { r: size, ...attrs }));
  const place = (shape, cx, cy, calibrated) => shape.setAttribute("transform", `translate(${cx} ${cy})${calibrated ? " rotate(45)" : ""}`);
  const items = rows.map((row, i) => {
    const y = top + i * rowHeight + rowHeight / 2, color = KIND_COLOR[row.kind];
    const line = svg("line", { x1: x(row.before), y1: y, y2: y, stroke: color, "stroke-width": 2.4, "stroke-opacity": 0.42, "stroke-linecap": "round" });
    const start = marker(row.calibrated, 3.8, { fill: color, stroke: "#fff", "stroke-width": 1 });
    place(start, x(row.before), y, row.calibrated);
    const after = marker(row.calibrated, 4.6, { fill: "var(--key)", stroke: "#fff", "stroke-width": 1.2 });
    const value = svg("text", { x: right + 9, y: y + 3.5, "font-size": 11, "font-family": "var(--mono)", fill: "var(--key)" });
    const gain = svg("text", { x: width, y: y + 3.5, "text-anchor": "end", "font-size": 9.5, "font-family": "var(--mono)" });
    const name = row.label.replace(" (calib.)", "");
    const label = svg("text", { x: left - 9, y: y + 3.5, "text-anchor": "end", "font-size": 11.5, fill: "var(--ink)", text: name });
    if (row.calibrated) label.append(svg("tspan", { "font-size": 9, fill: "var(--muted)", text: " (calib.)" }));
    node.append(label, line, start, after, value, gain);
    return { row, y, line, after, value, gain };
  });
  const before = rows.map((r) => r.before), final = rows.map((r) => r.after);
  const spread = (values) => Math.max(...values) - Math.min(...values);
  const subtitle = el("p", { text: `spread ${spread(before).toFixed(0)} → ${spread(final).toFixed(0)} pts, all within ${Math.min(...final).toFixed(0)}–${Math.max(...final).toFixed(0)}` });
  const paint = (progress) => {
    let lo = Infinity, hi = -Infinity;
    items.forEach(({ row, y, line, after, value, gain }, i) => {
      const t = smooth(progress * (1 + items.length * 0.035) - i * 0.035);
      const now = lerp(row.before, row.after, t);
      lo = Math.min(lo, now);
      hi = Math.max(hi, now);
      line.setAttribute("x2", x(now));
      place(after, x(now), y, row.calibrated);
      after.setAttribute("opacity", t > 0.01 ? 1 : 0);
      value.textContent = now.toFixed(1);
      const delta = row.after - row.before;
      gain.textContent = t >= 1 ? `${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)}` : "";
      gain.setAttribute("fill", delta >= 0 ? "#2f7d4f" : "#b23a3a");
    });
    band.setAttribute("x", x(lo));
    band.setAttribute("width", Math.max(0, x(hi) - x(lo)));
  };
  return { node: el("div", { class: "gain-panel" }, el("h3", { text: TITLES[dataset.id] }), subtitle, node), paint, rows };
}

export async function mountGain(root) {
  const { datasets } = await (await fetch("assets/gain.json", { cache: "no-cache" })).json();
  const byId = Object.fromEntries(datasets.map((dataset) => [dataset.id, dataset]));
  const tabs = el("div", { class: "gain-tabs", role: "group", "aria-label": "Datasets" });
  const grid = el("div", { class: "gain-grid" });
  const legend = el("div", { class: "gain-legend" });
  const replay = el("button", { class: "gain-replay", type: "button", text: "Replay" });
  root.append(tabs, el("div", { class: "gain-card" }, grid, legend));

  // Each panel plays on its own when it comes into view: side by side on wide screens they start together, stacked on
  // narrow ones each starts when it is reached. A panel's progress survives a rebuild, so a resize does not replay it.
  let group = GROUPS[0], panels = [], frame = 0, observer = null;
  const progress = new Map(); // dataset id -> 0..1
  const visible = new Set();
  const paint = () => panels.forEach((panel) => panel.paint(progress.get(panel.id) ?? 0));

  const loop = () => {
    cancelAnimationFrame(frame);
    let last = 0;
    const step = (now) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      let running = false;
      for (const panel of panels) {
        if (!visible.has(panel.id)) continue;
        const wait = panel.wait ?? 0;
        if (wait > 0) { panel.wait = wait - dt; running = true; continue; }
        const value = progress.get(panel.id) ?? 0;
        if (value < 1) { progress.set(panel.id, Math.min(1, value + dt / 1.5)); running = true; }
      }
      paint();
      if (running) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const observe = () => {
    observer?.disconnect();
    visible.clear();
    // Visible once the panel's top is inside the upper 80% of the window.
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.dataset.id;
        if (entry.isIntersecting) visible.add(id); else visible.delete(id);
      }
      if (panels.some((panel) => visible.has(panel.id) && (progress.get(panel.id) ?? 0) < 1)) loop();
    }, { threshold: 0, rootMargin: "0px 0px -20% 0px" });
    panels.forEach((panel) => observer.observe(panel.node));
  };

  const build = () => {
    const columns = grid.clientWidth < 720 ? 1 : 3, gap = 26;
    const width = Math.max(260, Math.floor((grid.clientWidth - gap * (columns - 1)) / columns));
    panels = group.ids.filter((id) => byId[id]).map((id) => {
      const panel = buildPanel(byId[id], width);
      panel.id = id;
      panel.node.dataset.id = id;
      if (reducedMotion) progress.set(id, 1);
      if (!progress.has(id)) panel.wait = 0.3;
      return panel;
    });
    grid.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    grid.replaceChildren(...panels.map((panel) => panel.node));
    const rows = panels.flatMap((panel) => panel.rows), kinds = [...new Set(rows.map((r) => r.kind))];
    legend.replaceChildren(
      ...kinds.map((kind) => el("span", {}, el("i", { style: `background:${KIND_COLOR[kind]}` }), KIND_NAME[kind])),
      el("span", {}, el("i", { style: "background:var(--key)" }), "+ Keystone"),
      rows.some((r) => r.calibrated) ? el("span", {}, el("i", { class: "diamond" }), "calibrated") : "", replay);
    paint();
    observe();
  };

  // Replay and tab switches start the shown panels from "alone" again.
  const animate = () => {
    if (reducedMotion) return;
    panels.forEach((panel) => { progress.set(panel.id, 0); panel.wait = 0.3; });
    paint();
    loop();
  };

  GROUPS.forEach((entry) => tabs.append(el("button", {
    type: "button", "aria-pressed": String(entry === group), text: entry.label,
    onclick: (event) => {
      group = entry;
      tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === event.currentTarget)));
      build();
      animate();
    },
  })));
  replay.addEventListener("click", animate);
  let lastWidth = 0;
  new ResizeObserver(() => {
    if (Math.abs(grid.clientWidth - lastWidth) < 2) return;
    lastWidth = grid.clientWidth;
    build();
  }).observe(grid);
  build();
  root.gainProgress = () => panels.map((panel) => +(progress.get(panel.id) ?? 0).toFixed(2));
}
