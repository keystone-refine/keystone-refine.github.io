// The pipeline as an animated diagram. It replays the snapshots of a real run: the dot walks the loop step by
// step, and the row of chips shows every camera's pose error at that moment.

import { loadScene } from "./scene.js?v=76";
import { clamp, el, errorColor, onVisible, pulse, reducedMotion, smooth, svg } from "./anim.js?v=76";

const NODES = {
  images: { x: 16, y: 150, w: 112, h: 96 },
  init: { x: 168, y: 96, w: 150, h: 84, title: "Initial cameras", sub: "any method" },
  matches: { x: 168, y: 216, w: 150, h: 84, title: "Feature matches", sub: "LoMa, RANSAC-verified" },
  tri: { x: 376, y: 150, w: 124, h: 84, title: "Triangulate", sub: "all tracks, 2° threshold" },
  ba: { x: 540, y: 150, w: 140, h: 84, title: "Bundle adjust", sub: "cameras + points" },
  tracks: { x: 704, y: 150, w: 140, h: 84, title: "Update tracks", sub: "complete, merge, filter" },
  out: { x: 904, y: 150, w: 120, h: 84, title: "Refined cameras", sub: "+ sparse points" },
};
const EDGES = {
  "images-init": "M128 180 C150 180 146 138 168 138",
  "images-matches": "M128 216 C150 216 146 258 168 258",
  "init-tri": "M318 138 C352 138 342 184 376 184",
  "matches-tri": "M318 258 C352 258 342 202 376 202",
  "tri-ba": "M500 192 L540 192",
  "ba-tracks": "M680 192 L704 192",
  "tracks-ba": "M774 234 C774 262 610 262 610 234",
  "ba-tri": "M692 272 L692 290 Q692 302 680 302 L450 302 Q438 302 438 290 L438 234",
  "ba-out": "M860 192 L904 192",
};
const STATIC_EDGES = ["images-init", "images-matches", "init-tri", "matches-tri", "tri-ba", "ba-tracks", "tracks-ba"];
const METHODS = [["Pi3X", "var(--ff)"], ["VGGT-Ω", "var(--ff)"], ["DVLT", "var(--ff)"], ["COLMAP", "var(--sfm)"], ["GLOMAP", "var(--sfm)"],
  ["GLUEMAP", "var(--hybrid)"], ["GGPT", "var(--hybrid)"], ["Solv3R", "var(--ff)"]];

function buildEvents(steps, ffLabel) {
  const events = [
    { node: "images", step: 0, title: "Input", text: "A set of images." },
    { node: "init", edge: "images-init", step: 0, title: "Initialization", text: `Initial cameras from any method (here ${ffLabel}), used as a black box.` },
    { node: "matches", edge: "images-matches", step: 0, title: "Matches", text: "Local feature matches between image pairs, verified geometrically." },
  ];
  let previous = "init";
  steps.forEach((step, index) => {
    if (step.stage === "triangulate") {
      events.push({ node: "tri", edge: previous === "init" ? "init-tri" : "ba-tri", step: index, round: step.round, iteration: 0,
        title: `Round ${step.round}`, text: "All tracks are triangulated at the current cameras. Observations are accepted by an angular test (2°), which tolerates imprecise cameras." });
      previous = "tri";
    } else if (step.stage === "inner") {
      events.push({ node: "ba", edge: previous === "tri" ? "tri-ba" : "tracks-ba", step: index - 1, round: step.round, iteration: step.iteration,
        title: `Round ${step.round}, iteration ${step.iteration}`, text: "Bundle adjustment over all cameras and points with a robust loss." });
      events.push({ node: "tracks", edge: "ba-tracks", step: index, round: step.round, iteration: step.iteration,
        title: `Round ${step.round}, iteration ${step.iteration}`, text: "Track completion and merging (4 px), then outlier filtering (4 px, 1.5° triangulation angle)." });
      previous = "tracks";
    } else if (step.stage === "round_end") {
      events.push({ node: "ba", edge: "tracks-ba", step: index, round: step.round, iteration: 0,
        title: `Round ${step.round}, end`, text: "The inner loop stops when fewer than 0.1% of the observations change; a final bundle adjustment ends the round." });
      previous = "ba";
    }
  });
  const first = steps[0], last = steps[steps.length - 1];
  events.push({ node: "out", edge: "ba-out", step: steps.length - 1, round: last.round, iteration: 0, title: "Output",
    text: `Refined cameras and a sparse point cloud.${first.auc && last.auc ? ` AUC@3° on this scene: ${first.auc[1].toFixed(1)} → ${last.auc[1].toFixed(1)}.` : ""}` });
  return events;
}

export async function mountPipeline(root, sceneId) {
  const data = await loadScene(sceneId), { meta } = data;
  const steps = meta.steps.map((index) => meta.sets[index]);
  const events = buildEvents(steps, meta.ffLabel);
  const rounds = steps[steps.length - 1].round;

  const node = svg("svg", { viewBox: "0 0 1040 400", role: "img", "aria-label": "Diagram of the Keystone pipeline" });
  node.append(svg("defs", {},
    svg("marker", { id: "pl-arrow", viewBox: "0 0 10 10", refX: 8.5, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" },
      svg("path", { d: "M0 1 L9 5 L0 9 z", fill: "#9a9fa8" }))));
  // Loop frames.
  node.append(
    svg("rect", { x: 356, y: 56, width: 520, height: 272, rx: 14, fill: "#f6f7f9", stroke: "var(--line-strong)" }),
    svg("text", { x: 374, y: 80, "font-size": 12.5, "font-weight": 600, fill: "var(--ink)", text: "Keystone refinement (outer rounds)" }),
    svg("rect", { x: 524, y: 112, width: 336, height: 160, rx: 12, fill: "#ffffff", stroke: "var(--line-strong)", "stroke-dasharray": "4 4" }),
    svg("text", { x: 540, y: 134, "font-size": 12, "font-weight": 600, fill: "var(--ink)", text: "Inner loop" }),
    svg("text", { x: 692, y: 267, "text-anchor": "middle", "font-size": 9.5, fill: "var(--faint)", text: "until < 0.1% of observations change" }),
    svg("text", { x: 544, y: 318, "text-anchor": "middle", "font-size": 9.5, fill: "var(--faint)", text: "next round" }));
  const roundText = svg("text", { x: 860, y: 80, "text-anchor": "end", "font-size": 11, "font-family": "var(--mono)", fill: "var(--ink)" });
  const innerText = svg("text", { x: 846, y: 134, "text-anchor": "end", "font-size": 10.5, "font-family": "var(--mono)", fill: "var(--muted)" });
  node.append(roundText, innerText);

  const paths = {};
  for (const [key, d] of Object.entries(EDGES)) {
    const dashed = key === "ba-tri";
    paths[key] = svg("path", { d, fill: "none", stroke: "#b4b8c0", "stroke-width": 1.4, "marker-end": "url(#pl-arrow)", ...(dashed ? { "stroke-dasharray": "5 4" } : {}) });
    node.append(paths[key]);
  }

  // Nodes.
  const boxes = {};
  for (const [key, n] of Object.entries(NODES)) {
    if (key === "images") continue;
    const ring = svg("rect", { class: "pulse-ring", x: n.x, y: n.y, width: n.w, height: n.h, rx: 11, fill: "none", stroke: "var(--key)", "stroke-opacity": 0 });
    const rect = svg("rect", { x: n.x, y: n.y, width: n.w, height: n.h, rx: 11, fill: "#ffffff", stroke: "var(--line-strong)", "stroke-width": 1.2 });
    const title = svg("text", { x: n.x + n.w / 2, y: n.y + 38, "text-anchor": "middle", "font-size": 13.5, "font-weight": 600, fill: "var(--ink)", text: n.title });
    const sub = svg("text", { x: n.x + n.w / 2, y: n.y + 57, "text-anchor": "middle", "font-size": 9.8, fill: "var(--muted)", text: n.sub });
    node.append(ring, rect, title, sub);
    boxes[key] = { ring, rect, sub };
  }
  // Input images: three cards from the scene's thumbnail atlas.
  const [tw, th] = meta.thumbs.tile, atlasW = meta.thumbs.columns * tw, atlasH = Math.ceil(meta.nViews / meta.thumbs.columns) * th;
  const imagesGroup = svg("g", {});
  const picks = [0, Math.floor(meta.nViews / 3), Math.floor((2 * meta.nViews) / 3)];
  picks.forEach((view, i) => {
    const cx = 72 + (i - 1) * 16, cy = 190 + (i - 1) * 6, angle = (i - 1) * 9;
    const tile = svg("svg", { x: -39, y: -26, width: 78, height: 52, viewBox: `${(view % meta.thumbs.columns) * tw} ${Math.floor(view / meta.thumbs.columns) * th} ${tw} ${th}`, preserveAspectRatio: "xMidYMid slice" },
      svg("image", { href: data.base + meta.thumbs.file, width: atlasW, height: atlasH }));
    imagesGroup.append(svg("g", { transform: `translate(${cx} ${cy}) rotate(${angle})` },
      svg("rect", { x: -42, y: -29, width: 84, height: 58, rx: 3, fill: "#fff", stroke: "var(--line-strong)" }), tile));
  });
  const imagesRing = svg("rect", { class: "pulse-ring", x: 20, y: 148, width: 104, height: 84, rx: 11, fill: "none", stroke: "var(--key)", "stroke-opacity": 0 });
  node.append(imagesRing, imagesGroup,
    svg("text", { x: 72, y: 256, "text-anchor": "middle", "font-size": 9.8, fill: "var(--muted)", text: `${meta.nViews} images` }));
  boxes.images = { ring: imagesRing, rect: null };

  // Cameras' pose errors.
  const shown = Math.min(meta.nViews, 46), chipStep = meta.nViews / shown;
  const chipViews = Array.from({ length: shown }, (_, i) => Math.floor(i * chipStep)).filter((view) => meta.views[view].gt);
  node.append(svg("text", { x: 16, y: 352, "font-size": 12, fill: "var(--muted)", text: "Pose error of each camera" }));
  const chips = chipViews.map((view, i) => {
    const chip = svg("rect", { x: 16 + i * 17, y: 362, width: 13, height: 20, rx: 3 });
    node.append(chip);
    return chip;
  });
  const readout = svg("text", { x: 1024, y: 377, "text-anchor": "end", "font-size": 12, "font-family": "var(--mono)", fill: "var(--ink)" });
  node.append(readout);
  const dot = svg("circle", { r: 5.5, fill: "var(--key)", stroke: "#fff", "stroke-width": 2, opacity: 0 });
  node.append(dot);

  const captionTitle = el("strong"), captionText = el("span");
  const play = el("button", { type: "button", class: "primary", "aria-label": "Pause" });
  const prev = el("button", { type: "button", "aria-label": "Previous step", text: "‹" });
  const next = el("button", { type: "button", "aria-label": "Next step", text: "›" });
  root.append(el("div", { class: "diagram-scroll" }, node),
    el("div", { class: "diagram-footer" }, el("div", { class: "step-buttons" }, prev, play, next),
      el("div", { class: "diagram-caption", "aria-live": "off" }, captionTitle, captionText)));

  let index = 0, phase = 1, playing = !reducedMotion, hold = 0, methodClock = 0, visible = false, frame = 0, last = 0;

  const paintChips = (stepIndex) => {
    const set = steps[stepIndex];
    chips.forEach((chip, i) => chip.setAttribute("fill", `rgb(${errorColor(set.err[chipViews[i]]).map(Math.round).join(",")})`));
    const parts = [];
    if (set.auc) parts.push(`AUC@3° ${set.auc[1].toFixed(1)}`);
    if (set.medianErr !== null) parts.push(`median ${set.medianErr < 1 ? set.medianErr.toFixed(2) : set.medianErr.toFixed(1)}°`);
    readout.textContent = parts.join(",  ");
  };

  const show = (animatePulse) => {
    const event = events[index];
    for (const [key, box] of Object.entries(boxes)) {
      if (!box.rect) continue;
      const active = key === event.node;
      box.rect.setAttribute("stroke", active ? "var(--key)" : "var(--line-strong)");
      box.rect.setAttribute("fill", active ? "var(--key-soft)" : "#ffffff");
      box.rect.setAttribute("stroke-width", active ? 1.8 : 1.2);
    }
    for (const [key, path] of Object.entries(paths)) {
      const active = key === event.edge;
      path.setAttribute("stroke", active ? "var(--key)" : "#b4b8c0");
      path.setAttribute("stroke-width", active ? 2 : 1.4);
    }
    roundText.textContent = event.round ? `round ${event.round} / ${rounds}` : "";
    innerText.textContent = event.iteration ? `iteration ${event.iteration}` : "";
    captionTitle.textContent = event.title;
    captionText.textContent = event.text;
    paintChips(event.step);
    if (animatePulse) pulse(boxes[event.node].ring);
    play.textContent = playing ? "❚❚" : "▶";
    play.setAttribute("aria-label", playing ? "Pause" : "Play");
  };

  const placeDot = () => {
    const event = events[index], path = event.edge ? paths[event.edge] : null;
    if (!path || phase >= 1) { dot.setAttribute("opacity", 0); return; }
    const point = path.getPointAtLength(path.getTotalLength() * smooth(phase));
    dot.setAttribute("cx", point.x);
    dot.setAttribute("cy", point.y);
    dot.setAttribute("opacity", 1);
  };

  const go = (target, animated) => {
    index = clamp(target, 0, events.length - 1);
    phase = animated && events[index].edge ? 0 : 1;
    hold = 0;
    // Edges are highlighted while the dot travels; the node lights up when it arrives.
    show(phase >= 1);
    if (phase < 1) boxes[events[index].node].rect?.setAttribute("fill", "#ffffff");
    placeDot();
  };

  const tick = (now) => {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    methodClock += dt;
    const method = `e.g. ${METHODS[Math.floor(methodClock / 1.3) % METHODS.length][0]}`;
    if (boxes.init.sub.textContent !== method) boxes.init.sub.textContent = method;
    const event = events[index], fast = (event.round ?? 0) > 2 ? 0.62 : 1;
    if (phase < 1) {
      phase = Math.min(1, phase + dt / (0.5 * fast));
      placeDot();
      if (phase >= 1) show(true);
    } else if (playing) {
      hold += dt;
      const dwell = index < 3 ? 2.1 : index === events.length - 1 ? 4.5 : event.node === "tri" ? 1.5 * fast : 0.75 * fast;
      if (hold >= dwell) go(index === events.length - 1 ? 0 : index + 1, true);
    }
    if (visible) frame = requestAnimationFrame(tick);
  };

  play.addEventListener("click", () => { playing = !playing; show(false); });
  prev.addEventListener("click", () => { playing = false; go(index - 1, false); });
  next.addEventListener("click", () => { playing = false; go(index + 1, !reducedMotion); });
  if (reducedMotion) index = events.length - 1;
  go(index, false);
  onVisible(root, (state) => {
    visible = state;
    cancelAnimationFrame(frame);
    last = 0;
    if (state) frame = requestAnimationFrame(tick);
  }, 0.3);
}
