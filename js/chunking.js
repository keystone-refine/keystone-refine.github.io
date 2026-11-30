// Large scenes: two interleaved partitions, a similarity per chunk, one common frame. The steps replay a real
// chunked run: the chunk memberships and the alignment are those the pipeline computed for this scene.

import * as THREE from "three";
import { SceneView, loadScene, webglAvailable } from "./scene.js?v=76";
import { clamp, el, hexToRgb, onVisible, reducedMotion, smooth, svg } from "./anim.js?v=76";

const PALETTE = ["#2a78d6", "#eb6834", "#eda100", "#8a5fd6", "#e34948", "#1f9bb5", "#e87ba4", "#8a5a3c", "#5d6b82", "#c2478f", "#3f5f8f", "#b88a00"];
const colorOf = (index) => PALETTE[index % PALETTE.length];

export async function mountChunking(root, sceneId) {
  if (!sceneId) { root.closest("section").hidden = true; return; }
  const stage = el("div", { class: "point-viewer" });
  const message = el("div", { class: "viewer-message", text: "Loading scene…" });
  const status = el("div", { class: "step-caption", hidden: true }, el("strong"), el("span"));
  stage.append(message, status, el("div", { class: "viewer-hint", text: "Drag to rotate, click and scroll to zoom" }));
  const strip = el("div", { class: "strip-card" });
  const list = el("ol", { class: "chunk-steps" });
  const play = el("button", { type: "button", class: "primary", "aria-label": "Pause", text: "❚❚" });
  const prev = el("button", { type: "button", "aria-label": "Previous step", text: "‹" });
  const next = el("button", { type: "button", "aria-label": "Next step", text: "›" });
  const counter = el("span", { class: "step-counter" });
  const side = el("div", { class: "chunk-side" }, list, el("div", { class: "step-buttons" }, prev, play, next, counter));
  const label = el("span", { class: "viewer-top-label" });
  const title = el("div", { class: "scene-tabs" }, el("span", { class: "scene-name" }));
  root.append(el("div", { class: "viewer-shell" },
    el("div", { class: "viewer-topbar" }, title, label), strip, el("div", { class: "chunk-grid" }, stage, side)));
  if (!webglAvailable()) { message.textContent = "This view needs WebGL 2."; return; }

  const data = await loadScene(sceneId), { meta } = data, info = meta.chunking;
  const view = new SceneView(stage);
  view.setScene(data);
  message.hidden = true;
  title.firstChild.textContent = `SMERF ${meta.title}, ${meta.nViews} images`;
  label.textContent = `${meta.ffLabel}, at most ${info.maxSize} images per forward pass`;

  const partitions = info.viewChunk.length;
  const chunksOf = (p) => info.chunks.map((chunk, index) => ({ ...chunk, index })).filter((chunk) => chunk.partition === p);
  // Colour chunks by their position within their partition so neighbours differ.
  const localIndex = new Map();
  for (let p = 0; p < partitions; p++) chunksOf(p).forEach((chunk, i) => localIndex.set(chunk.index, i + (p ? 3 : 0)));
  const chunkColor = (index) => colorOf(localIndex.get(index));
  const tints = info.viewChunk.map((row) => row.map((chunk) => (chunk < 0 ? null : hexToRgb(chunkColor(chunk)))));

  // The strip: every image once per partition, coloured by its chunk.
  const order = info.order, count = order.length, x0 = 118, x1 = 1000, cell = (x1 - x0) / count;
  const stripSvg = svg("svg", { viewBox: "0 0 1000 78", role: "img", "aria-label": "Chunk membership of every image in the two partitions" });
  const rows = [];
  for (let p = 0; p < Math.min(partitions, 2); p++) {
    const y = 6 + p * 34, group = svg("g", {});
    group.append(svg("text", { x: 0, y: y + 16, "font-size": 12, "font-weight": 600, fill: "var(--ink)", text: `Partition ${"AB"[p]}` }));
    // Runs of equal chunk become one rounded bar.
    let start = 0;
    for (let i = 1; i <= count; i++) {
      if (i < count && info.viewChunk[p][order[i]] === info.viewChunk[p][order[start]]) continue;
      const chunk = info.viewChunk[p][order[start]];
      if (chunk >= 0) {
        group.append(svg("rect", { x: x0 + start * cell + 0.6, y, width: Math.max(1, (i - start) * cell - 1.2), height: 24, rx: 3.5, fill: chunkColor(chunk) }));
      }
      start = i;
    }
    stripSvg.append(group);
    rows.push(group);
  }
  stripSvg.append(svg("text", { x: x0, y: 76, "font-size": 9.5, fill: "var(--faint)",
    text: info.sequence ? "frames in time order →" : "images, grouped by their chunk in partition A →" }));
  strip.append(stripSvg);

  // Links between chunks of different partitions that share images, drawn between chunk centres.
  const members = info.chunks.map(() => []);
  info.viewChunk.forEach((row) => row.forEach((chunk, v) => { if (chunk >= 0) members[chunk].push(v); }));
  const linkPositions = new Float32Array(info.links.length * 6);
  const linkGeometry = new THREE.BufferGeometry();
  linkGeometry.setAttribute("position", new THREE.BufferAttribute(linkPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const linkLines = new THREE.LineSegments(linkGeometry, new THREE.LineBasicMaterial({ color: 0x1a1f2b, transparent: true, opacity: 0, depthTest: false }));
  linkLines.frustumCulled = false;
  linkLines.renderOrder = 5;
  const nodePositions = new Float32Array(info.chunks.length * 3), nodeColors = new Float32Array(info.chunks.length * 3);
  info.chunks.forEach((chunk, index) => nodeColors.set(hexToRgb(chunkColor(index)).map((value) => value / 255), index * 3));
  const nodeGeometry = new THREE.BufferGeometry();
  nodeGeometry.setAttribute("position", new THREE.BufferAttribute(nodePositions, 3).setUsage(THREE.DynamicDrawUsage));
  nodeGeometry.setAttribute("color", new THREE.BufferAttribute(nodeColors, 3));
  const nodes = new THREE.Points(nodeGeometry, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthTest: false }));
  nodes.frustumCulled = false;
  nodes.renderOrder = 6;
  view.scene.add(linkLines, nodes);
  const matrix = new Float64Array(12);
  const updateLinks = () => {
    info.chunks.forEach((chunk, index) => {
      let x = 0, y = 0, z = 0, n = 0;
      for (const v of members[index]) {
        if (!view.matrixOf(v, matrix)) continue;
        x += matrix[3]; y += matrix[7]; z += matrix[11]; n++;
      }
      nodePositions.set(n ? [x / n, y / n, z / n] : [0, 0, 0], index * 3);
    });
    info.links.forEach(([a, b], i) => {
      linkPositions.set(nodePositions.subarray(a * 3, a * 3 + 3), i * 6);
      linkPositions.set(nodePositions.subarray(b * 3, b * 3 + 3), i * 6 + 3);
    });
    linkGeometry.attributes.position.needsUpdate = true;
    nodeGeometry.attributes.position.needsUpdate = true;
  };

  const S = data.setIndex;
  const stepSets = meta.steps;
  const sizes = chunksOf(0).map((c) => c.size);
  const STEPS = [
    { title: "Input", text: `${meta.nViews} images; the network processes at most ${info.maxSize} per forward pass.`,
      from: S.ff, to: S.ff, tint: -1, rows: [0.25, 0.25], links: 0 },
    { title: "Partition A", text: info.sequence
      ? `The sequence is cut every ${info.maxSize} frames into ${sizes.length} disjoint chunks.`
      : `Spectral clustering of the image retrieval graph gives ${sizes.length} disjoint chunks.`,
      from: S.ff, to: S.ff, tint: 0, rows: [1, 0.25], links: 0 },
    { title: "Partition B", text: info.sequence
      ? "The cuts are shifted by half a chunk, so every border of A lies inside a chunk of B."
      : "The same graph is clustered again with the edges inside chunks of A down-weighted, so the chunks of B straddle the borders of A.",
      from: S.ff, to: S.ff, tint: 1, rows: [0.25, 1], links: 0 },
    { title: "Per-chunk prediction", text: "Each chunk is predicted separately, in its own frame and scale (chunks are drawn apart for clarity). Every image is predicted twice.",
      from: S.ff, to: S.local, tint: 0, rows: [1, 0.25], links: 0 },
    { title: "Chunk similarities", text: `For each chunk of A and chunk of B that share images, a similarity is estimated with RANSAC (${info.links.length} pairs in this scene).`,
      from: S.local, to: S.local, tint: 0, rows: [1, 1], links: 1 },
    { title: "Similarity averaging", text: "One similarity per chunk is estimated jointly and robustly from all pairs, which places the chunks in a common frame.",
      from: S.local, to: S.ff, tint: 0, rows: [1, 1], links: 1 },
    { title: "Refinement", text: "The whole scene is refined as described above.",
      from: S.ff, to: S.keystone, tint: -1, rows: [0.25, 0.25], links: 0, refine: true },
  ];
  const buttons = STEPS.map((step, index) => {
    const button = el("button", { type: "button", onclick: () => { playing = false; go(index); } }, el("b", { text: step.title }), el("span", { text: step.text }));
    list.append(el("li", {}, button));
    return button;
  });

  let current = 0, progress = 1, hold = 0, playing = !reducedMotion, tintAmount = 0, linkAmount = 0, started = false;
  const paint = () => {
    const step = STEPS[current], t = smooth(progress);
    if (step.refine && stepSets.length > 1) {
      const position = t * (stepSets.length - 1), i = Math.min(Math.floor(position), stepSets.length - 1);
      view.setBlend(stepSets[i], stepSets[Math.min(i + 1, stepSets.length - 1)], position - i);
      // Which round the replay is in, and the accuracy at that step.
      const now = meta.sets[stepSets[Math.round(position)]], rounds = meta.sets[stepSets[stepSets.length - 1]].round;
      status.firstChild.textContent = position >= stepSets.length - 1 ? `Refined after ${rounds} rounds` : `Refinement, round ${Math.max(1, now.round)}/${rounds}`;
      status.lastChild.textContent = now.auc ? `AUC@3° ${now.auc[1].toFixed(1)}, median pose error ${now.medianErr < 1 ? now.medianErr.toFixed(2) : now.medianErr.toFixed(1)}°` : "";
    } else {
      view.setBlend(step.from, step.to, t);
    }
    status.hidden = !step.refine;
    // No cameras on the first step, so the scene itself is visible before it is split.
    view.set({ tint: tintAmount, colorByError: step.refine, cones: current > 0 });
    counter.textContent = `Step ${current + 1} of ${STEPS.length}`;
    prev.disabled = current === 0;
    next.disabled = current === STEPS.length - 1;
    linkLines.material.opacity = 0.55 * linkAmount;
    nodes.material.opacity = linkAmount;
    updateLinks();
    rows.forEach((row, p) => row.setAttribute("opacity", step.rows[p]));
    buttons.forEach((button, index) => button.setAttribute("aria-current", String(index === current)));
    play.textContent = playing ? "❚❚" : "▶";
    play.setAttribute("aria-label", playing ? "Pause" : "Play");
  };
  const go = (index) => {
    current = clamp(index, 0, STEPS.length - 1);
    const step = STEPS[current];
    progress = step.from === step.to && !step.refine ? 1 : reducedMotion ? 1 : 0;
    hold = 0;
    if (step.tint >= 0) view.setTints(tints[Math.min(step.tint, tints.length - 1)]);
    paint();
  };
  view.onFrame((dt) => {
    const step = STEPS[current];
    const tintTarget = step.tint >= 0 ? 1 : 0, linkTarget = step.links;
    const before = tintAmount + linkAmount + progress;
    tintAmount += clamp(tintTarget - tintAmount, -dt / 0.35, dt / 0.35);
    linkAmount += clamp(linkTarget - linkAmount, -dt / 0.35, dt / 0.35);
    if (progress < 1) progress = Math.min(1, progress + dt / (step.refine ? 4 : 1.4));
    else if (playing && started) {
      hold += dt;
      if (hold > (current === STEPS.length - 1 ? 3.5 : 1.8)) go((current + 1) % STEPS.length);
    }
    if (before !== tintAmount + linkAmount + progress) paint();
  });
  play.addEventListener("click", () => { playing = !playing; paint(); });
  prev.addEventListener("click", () => { playing = false; go(current - 1); });
  next.addEventListener("click", () => { playing = false; go(current + 1); });
  onVisible(stage, (visible) => { if (visible) started = true; }, 0.4);
  if (reducedMotion) { tintAmount = 0; go(STEPS.length - 1); } else go(0);
}
