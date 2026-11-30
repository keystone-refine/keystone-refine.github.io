// The refinement, step by step: a scrubbable player over the real snapshots of a run (start, every round's
// triangulation, every inner iteration, every round end), and the short hero version of the same data.

import { SceneView, loadScene, webglAvailable } from "./scene.js?v=76";
import { clamp, el, errorColor, hexToRgb, lerp, onVisible, reducedMotion, smooth, svg } from "./anim.js?v=76";

const STEP_SECONDS = 0.62;
const fmt = new Intl.NumberFormat("en-US");
const CHUNK_COLORS = ["#2a78d6", "#eb6834", "#eda100", "#8a5fd6", "#e34948", "#1f9bb5", "#e87ba4", "#8a5a3c", "#5d6b82", "#c2478f", "#3f5f8f", "#b88a00"];

function stageText(step, ffLabel, chunking) {
  if (step.stage === "chunks") {
    return ["Per-chunk prediction", `${chunking.count} chunks of at most ${chunking.maxSize} images, each predicted by ${ffLabel} in a frame of its own (drawn apart).`];
  }
  if (step.stage === "init" && chunking) {
    return ["Similarity averaging", "One similarity per chunk places all chunks in a common frame; no 3D points yet."];
  }
  if (step.stage === "init") return ["Initialization", `Cameras predicted by ${ffLabel}; no 3D points yet.`];
  if (step.stage === "triangulate") {
    return [`Round ${step.round}: triangulation`, "All tracks are triangulated at the current cameras (2° angular threshold)."];
  }
  if (step.stage === "inner") {
    return [`Round ${step.round}, inner iteration ${step.iteration}`,
      "Bundle adjustment, followed by track completion, merging and filtering."];
  }
  return ["Refined cameras", `Result after ${step.round} rounds.`];
}

class Sparkline {
  constructor(values, { log = false, color = "var(--key)" } = {}) {
    this.values = values;
    const finite = values.filter((v) => v !== null && Number.isFinite(v));
    const map = (v) => (log ? Math.log(Math.max(v, 1e-3)) : v);
    const lo = Math.min(...finite.map(map)), hi = Math.max(...finite.map(map));
    this.x = (i) => 2 + (i / Math.max(1, values.length - 1)) * 116;
    this.y = (v) => 30 - ((map(v) - lo) / (hi - lo || 1)) * 26;
    let path = "";
    values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) return;
      path += `${path ? "L" : "M"}${this.x(i).toFixed(1)} ${this.y(v).toFixed(1)}`;
    });
    this.clip = svg("rect", { x: 0, y: 0, width: 0, height: 34 });
    const id = `clip-${Math.random().toString(36).slice(2)}`;
    this.dot = svg("circle", { r: 2.6, fill: color });
    this.node = svg("svg", { viewBox: "0 0 120 34", class: "sparkline", "aria-hidden": "true" },
      svg("defs", {}, svg("clipPath", { id }, this.clip)),
      svg("path", { d: path, fill: "none", stroke: "var(--line-strong)", "stroke-width": 1 }),
      svg("path", { d: path, fill: "none", stroke: color, "stroke-width": 1.6, "clip-path": `url(#${id})`, "stroke-linejoin": "round" }),
      this.dot);
  }

  update(position) {
    const i = clamp(Math.floor(position), 0, this.values.length - 1), j = Math.min(i + 1, this.values.length - 1);
    const a = this.values[i] ?? this.values[j], b = this.values[j] ?? a;
    if (a === null || a === undefined) { this.dot.setAttribute("opacity", 0); return; }
    const t = position - i;
    this.dot.setAttribute("opacity", 1);
    this.dot.setAttribute("cx", this.x(position));
    this.dot.setAttribute("cy", lerp(this.y(a), this.y(b), t));
    this.clip.setAttribute("width", this.x(position));
  }
}

/** Play button, scrubber with one tick per step and a band per round. */
class Timeline {
  constructor(steps, onSeek) {
    this.steps = steps;
    this.onSeek = onSeek;
    this.button = el("button", { class: "tl-play", type: "button", "aria-label": "Play" });
    this.track = el("div", {
      class: "tl-track", role: "slider", tabindex: "0", "aria-label": "Refinement step",
      "aria-valuemin": 0, "aria-valuemax": steps.length - 1,
    });
    const last = steps.length - 1;
    const rounds = [...new Set(steps.map((s) => s.round))].filter((r) => r > 0);
    for (const round of rounds) {
      const members = steps.map((s, i) => [s, i]).filter(([s]) => s.round === round).map(([, i]) => i);
      const from = (members[0] - 0.5) / last, to = (members[members.length - 1] + 0.5) / last;
      this.track.append(el("div", {
        class: `tl-band${round % 2 ? "" : " alt"}`, style: `left:${clamp(from) * 100}%;width:${(clamp(to) - clamp(from)) * 100}%`,
      }, el("span", { "data-n": round, text: rounds.length > 8 && round > 1 ? String(round) : `Round ${round}` })));
    }
    steps.forEach((step, i) => {
      this.track.append(el("i", { class: `tl-tick ${step.stage}`, style: `left:${(i / last) * 100}%` }));
    });
    this.fill = el("div", { class: "tl-fill" });
    this.head = el("div", { class: "tl-head" });
    this.track.append(this.fill, this.head);
    this.node = el("div", { class: "timeline" }, this.button, this.track);

    const seek = (event) => {
      const rect = this.track.getBoundingClientRect();
      this.onSeek(clamp((event.clientX - rect.left) / rect.width) * last, true);
    };
    this.track.addEventListener("pointerdown", (event) => {
      this.track.setPointerCapture(event.pointerId);
      seek(event);
      const move = (e) => seek(e);
      const up = () => {
        this.track.removeEventListener("pointermove", move);
        this.track.removeEventListener("pointerup", up);
      };
      this.track.addEventListener("pointermove", move);
      this.track.addEventListener("pointerup", up);
    });
    this.track.addEventListener("keydown", (event) => {
      const delta = { ArrowRight: 1, ArrowLeft: -1, Home: -1e9, End: 1e9 }[event.key];
      if (delta === undefined) return;
      event.preventDefault();
      this.onSeek(clamp(Math.round(this.position) + delta, 0, last), true);
    });
  }

  update(position, playing) {
    this.position = position;
    const u = position / (this.steps.length - 1);
    this.fill.style.width = `${u * 100}%`;
    this.head.style.left = `${u * 100}%`;
    this.track.setAttribute("aria-valuenow", Math.round(position));
    this.button.dataset.state = playing ? "pause" : position >= this.steps.length - 1 ? "replay" : "play";
    this.button.setAttribute("aria-label", playing ? "Pause" : "Play");
  }
}

export class RoundPlayer {
  /** `groups` ([{ label, scenes }]) labels sets of tabs; `chunked` prepends the per-chunk predictions of chunked runs. */
  constructor(root, sceneIds, titles, { groups = null, chunked = false } = {}) {
    this.root = root;
    root.player = this; // for tests
    this.chunked = chunked;
    if (groups) sceneIds = groups.flatMap((group) => group.scenes);
    this.sceneIds = sceneIds;
    this.position = 0;
    this.playing = false;
    this.userTouched = false;
    this.tabs = el("div", { class: "scene-tabs", role: "group", "aria-label": "Scene" });
    const tab = (id) => el("button", { type: "button", "aria-pressed": "false", "data-scene": id, text: titles[id] ?? id, onclick: () => this.load(id) });
    if (groups) {
      // One labelled row per group.
      this.tabs.classList.add("grouped");
      groups.forEach((group) => this.tabs.append(el("div", { class: "tab-row", role: "group", "aria-label": group.label },
        el("span", { class: "tab-group", text: group.label }), ...group.scenes.map(tab))));
    } else {
      this.tabs.append(el("span", { class: "tab-group", text: "Scene" }), ...sceneIds.map(tab));
    }
    this.stage = el("div", { class: "point-viewer" });
    this.message = el("div", { class: "viewer-message", text: "Loading scene…" });
    this.caption = el("div", { class: "step-caption" }, el("strong"), el("span"));
    this.stage.append(this.message, this.caption,
      el("div", { class: "viewer-hint", text: "Drag to rotate, click and scroll to zoom" }));
    this.side = el("div", { class: "player-side" });
    this.timelineSlot = el("div", { class: "timeline-slot" });
    const toggle = (label, key, initial) => {
      const input = el("input", { type: "checkbox" });
      input.checked = initial;
      input.addEventListener("change", () => { this.toggles[key] = input.checked; this.applyToggles(); });
      return el("label", { class: "camera-toggle" }, input, label);
    };
    this.toggles = { error: true, sparse: false, cones: true };
    const toolbar = el("div", { class: "viewer-toolbar" },
      el("div", { class: "toolbar-group" },
        toggle("Triangulated points", "sparse", false), toggle("Cameras", "cones", true)),
      el("div", { class: "toolbar-group" },
        el("span", { class: "tick-legend" }, el("i", { class: "tri" }), "triangulation", el("i", { class: "inner" }), "inner iteration"),
        this.legend(),
        el("button", { type: "button", text: "Reset view", onclick: () => this.view?.resetCamera() })));
    this.modelLabel = el("span", { class: "viewer-top-label" });
    // Chunked runs: the three stages of a run as a strip of their own; a click jumps to the stage and plays on.
    this.phases = chunked ? ["Per-chunk prediction", "Similarity averaging", "Joint refinement"].map((text, index) => el("button", {
      type: "button", class: "phase", onclick: () => { this.userTouched = true; this.position = index; this.playing = true; this.render(); },
    }, el("i", { text: String(index + 1) }), el("span", { text }), (index === 2 ? (this.phaseRound = el("em")) : ""))) : null;
    root.append(el("div", { class: "viewer-shell" },
      el("div", { class: "viewer-topbar" }, this.tabs, chunked ? "" : this.modelLabel),
      chunked ? el("div", { class: "phase-strip" }, el("div", { class: "phases", role: "group", "aria-label": "Stage" }, ...this.phases), this.modelLabel) : "",
      el("div", { class: "player-grid" }, this.stage, this.side), this.timelineSlot, toolbar));
    if (!webglAvailable()) {
      this.message.textContent = "This view needs WebGL 2.";
      return;
    }
    this.view = new SceneView(this.stage);
    this.view.onFrame((dt) => this.tick(dt));
    onVisible(this.stage, (visible) => {
      if (visible && !this.started && this.data) this.start();
      this.onScreen = visible;
    }, 0.4);
    this.load(sceneIds[0]);
  }

  legend() {
    return el("div", { class: "error-legend", "aria-label": "Pose error colour scale" },
      el("span", { class: "legend-label", text: "pose error" }), el("span", { text: "0.3°" }), el("i", { class: "ramp" }), el("span", { text: "20°" }));
  }

  async load(id) {
    this.tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scene === id)));
    this.message.hidden = false;
    this.message.textContent = "Loading scene…";
    this.playing = false;
    try {
      const data = await loadScene(id);
      this.data = data;
      // The bundle adjustment that closes each round is not shown as a step of its own; the last one is the result.
      this.stepSets = data.meta.steps.filter((index, i, all) => data.meta.sets[index].stage !== "round_end" || i === all.length - 1);
      this.steps = this.stepSets.map((index) => data.meta.sets[index]);
      this.view.setScene(data);
      this.modelLabel.textContent = `Initialization: ${data.meta.ffLabel}, ${fmt.format(data.meta.nViews)} images`;
      const info = this.chunked && data.meta.chunking && "local" in data.setIndex ? data.meta.chunking : null;
      this.chunking = null;
      if (info) {
        // Chunked runs start one step earlier, at the separate chunk predictions; cameras and points carry the
        // colour of their chunk until the refinement starts.
        const first = info.chunks.map((chunk, index) => ({ ...chunk, index })).filter((chunk) => chunk.partition === 0);
        this.chunking = { count: first.length, maxSize: info.maxSize };
        const slot = new Map(first.map((chunk, i) => [chunk.index, i]));
        this.view.setTints(info.viewChunk[0].map((chunk) => (chunk < 0 ? null : hexToRgb(CHUNK_COLORS[slot.get(chunk) % CHUNK_COLORS.length]))));
        this.stepSets = [data.setIndex.local, ...this.stepSets];
        this.steps = [{ ...data.meta.sets[data.setIndex.ff], stage: "chunks", round: 0 }, ...this.steps];
        this.modelLabel.textContent = `${data.meta.dataset} · ${data.meta.ffLabel} · ${fmt.format(data.meta.nViews)} images · chunks of at most ${info.maxSize}`;
      }
      this.buildSide();
      this.timeline = new Timeline(this.steps, (position, user) => this.seek(position, user));
      this.timeline.button.addEventListener("click", () => this.togglePlay());
      this.timelineSlot.replaceChildren(this.timeline.node);
      this.message.hidden = true;
      this.position = 0;
      this.started = false;
      this.applyToggles();
      this.render();
      if (this.onScreen) this.start();
    } catch (error) {
      this.message.textContent = `Could not load this scene (${error.message}).`;
    }
  }

  start() {
    this.started = true;
    if (reducedMotion) { this.position = this.steps.length - 1; this.render(); return; }
    this.position = 0;
    this.playing = true;
  }

  buildSide() {
    const series = (key) => this.steps.map((s) => s[key] ?? null);
    const auc = this.steps.map((s) => (s.auc ? s.auc[1] : null));
    this.tiles = [
      { label: "Median pose error", key: "medianErr", values: series("medianErr"), format: (v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)}°`, log: true, color: "var(--ff)" },
      { label: this.data.meta.aucLabel ?? "AUC@3°", key: "auc", values: auc, format: (v) => v.toFixed(1), color: "var(--key)" },
      { label: "3D points", key: "points", values: series("points").map((v) => v || null), format: (v) => fmt.format(Math.round(v)), color: "var(--key)" },
      { label: "Reprojection error", key: "reproj", values: series("reproj"), format: (v) => `${v.toFixed(2)} px`, log: true, color: "var(--ff)" },
    ];
    this.side.replaceChildren(...this.tiles.map((tile) => {
      tile.spark = new Sparkline(tile.values, tile);
      tile.value = el("b", { text: "–" });
      const first = tile.values.find((v) => v !== null && v !== undefined);
      const initial = el("small", { text: first === undefined ? "" : `start: ${tile.format(first)}` });
      return el("div", { class: "stat-tile" }, el("span", { text: tile.label }), tile.value, initial, tile.spark.node);
    }));
  }

  applyToggles() {
    if (!this.view?.data) return;
    // With the triangulated points on, the dense depth points are thinned out so the sparse ones stand out.
    this.view.set({ cones: this.toggles.cones, fade: this.toggles.sparse ? 0.18 : 1 });
    this.shownSparse = null;
    this.render();
  }

  togglePlay() {
    this.userTouched = true;
    if (!this.playing && this.position >= this.steps.length - 1) this.position = 0;
    this.playing = !this.playing;
    this.render();
  }

  seek(position, user) {
    if (user) { this.userTouched = true; this.playing = false; }
    this.position = clamp(position, 0, this.steps.length - 1);
    this.render();
  }

  tick(dt) {
    if (!this.playing || !this.steps) return;
    const last = this.steps.length - 1;
    if (this.position >= last) {
      this.hold = (this.hold ?? 0) + dt;
      if (this.userTouched || this.hold < 3.5) { if (this.userTouched) { this.playing = false; this.render(); } return; }
      this.position = 0;
    }
    this.hold = 0;
    // The first steps move the cameras most; give them a little more time.
    const index = Math.floor(this.position);
    // The chunk predictions and their alignment are two steps of their own; they play slowly.
    const slow = this.chunking && index < 2 ? 3.4 : index < 3 ? 1.9 : 1;
    // Long runs (many rounds) play faster, so a full pass stays around 25 s.
    const seconds = Math.min(STEP_SECONDS, 25 / this.steps.length);
    this.position = Math.min(last, this.position + dt / (seconds * slow));
    this.render();
  }

  render() {
    if (!this.steps || !this.view?.data) return;
    const last = this.steps.length - 1, position = clamp(this.position, 0, last);
    const i = Math.min(Math.floor(position), last), j = Math.min(i + 1, last), t = position - i;
    const sets = this.stepSets;
    this.view.setBlend(sets[i], sets[j], smooth(t));
    const nearest = Math.round(position), step = this.steps[nearest];
    const [title, text] = stageText(step, this.data.meta.ffLabel, this.chunking);
    // Chunk colours on the two chunk steps, fading into the pose-error colours as the refinement starts.
    const tint = this.chunking ? 1 - smooth(position - 1) : 0;
    this.view.set({ tint, colorByError: this.toggles.error && tint < 0.5 });
    if (this.phases && this.chunking) {
      const phase = Math.min(nearest, 2);
      this.phases.forEach((node, index) => { node.dataset.state = index === phase ? "active" : index < phase ? "done" : ""; });
      const rounds = this.steps[last].round;
      this.phaseRound.textContent = phase === 2 && step.round ? `round ${step.round} of ${rounds}` : "";
    }
    this.caption.firstChild.textContent = title;
    this.caption.lastChild.textContent = text;
    for (const tile of this.tiles) {
      const a = tile.values[i] ?? tile.values[j], b = tile.values[j] ?? a;
      tile.value.textContent = a === null || a === undefined ? "–" : tile.format(tile.log ? Math.exp(lerp(Math.log(a), Math.log(b), t)) : lerp(a, b, t));
      tile.spark.update(position);
    }
    const sparse = this.toggles.sparse ? sets[nearest] : -1;
    if (sparse !== this.shownSparse) { this.shownSparse = sparse; this.view.setSparse(sparse); }
    this.timeline?.update(position, this.playing);
  }
}

/**
 * Teaser: the whole flow on one scene. Input images, an initialization (first the scene's own network, whose run is
 * replayed step by step from the snapshots), the Keystone loop and the refined cameras; then the same for other
 * initializations of the scene, shown as start and result.
 */
const HERO_OTHERS = [["vggtomega", "vggtomega_k"], ["dvlt", "dvlt_k"], ["dgsfm", "dgsfm_k"], ["gluemap", "gluemap_k"]];
const KIND_DOT = { ff: "var(--ff)", sfm: "var(--sfm)", hybrid: "var(--hybrid)", video: "var(--video)" };

export async function mountHero(root, sceneId, rounds = 5, otherSets = HERO_OTHERS) {
  const stage = root.querySelector(".hero-stage"), label = root.querySelector(".hero-step");
  const bar = root.querySelector(".hero-progress i"), replay = root.querySelector(".hero-replay"), pause = root.querySelector(".hero-pause");
  const flow = root.querySelector(".flow"), thumbs = root.querySelector(".hero-thumbs"), results = root.querySelector(".flow-results");
  if (!webglAvailable()) { root.classList.add("no-webgl"); return; }
  const data = await loadScene(sceneId), { meta } = data;
  const view = new SceneView(stage, { interactive: true, autoRotate: reducedMotion ? 0 : 0.45 });
  view.setScene(data);
  view.resetCamera(1.12);
  view.set({ colorByError: true, pointSize: 2.3, coneSize: 1.5, fade: 0, cones: false });
  root.classList.add("ready");

  // Steps of the first `rounds` rounds (a run with more rounds takes the same steps up to there).
  const sets = meta.steps.filter((index) => meta.sets[index].round <= rounds);
  const steps = sets.map((index) => meta.sets[index]), last = steps.length - 1;
  const roundCount = steps[last].round;
  const auc = (set) => (set.auc ? `AUC@3° ${set.auc[1].toFixed(1)}` : "");
  // Other initializations of this scene that were exported with their refined cameras.
  const others = otherSets.filter(([a, b]) => a in data.setIndex && b in data.setIndex)
    .map(([a, b]) => ({ from: data.setIndex[a], to: data.setIndex[b], start: meta.sets[data.setIndex[a]], end: meta.sets[data.setIndex[b]] }));

  // Input images.
  const shown = Math.min(meta.nViews, window.innerWidth < 700 ? 24 : 40);
  const { tile, columns } = meta.thumbs, atlasRows = Math.ceil(meta.nViews / columns);
  const atlas = `background-image:url(${data.base}${meta.thumbs.file});background-size:${columns * 100}% ${atlasRows * 100}%;`;
  const photo = (v, extra = "") => el("i", { style: `${atlas}background-position:${columns > 1 ? ((v % columns) / (columns - 1)) * 100 : 0}% ${atlasRows > 1 ? (Math.floor(v / columns) / (atlasRows - 1)) * 100 : 0}%;${extra}` });
  const tiles = Array.from({ length: shown }, (_, i) => photo(Math.floor((i * meta.nViews) / shown), `aspect-ratio:${tile[0]}/${tile[1]}`));
  thumbs.replaceChildren(...tiles);

  // Flow blocks: input images, initialization (any method), the Keystone loop, the refined cameras.
  const withGt = meta.views.map((v, i) => (v.gt ? i : -1)).filter((i) => i >= 0);
  const errorGrid = () => {
    const cells = withGt.map(() => el("i"));
    return { node: el("div", { class: "flow-grid", "aria-hidden": "true" }, ...cells), cells };
  };
  const paintGrid = (grid, set) => grid.cells.forEach((cell, k) => {
    cell.style.background = set ? `rgb(${errorColor(set.err[withGt[k]]).map(Math.round).join(",")})` : "";
  });
  const initGrid = errorGrid(), finalGrid = errorGrid();
  const cycle = ["VGGT-Ω", "DVLT", "COLMAP", "DGSfM", "GLUEMAP", "GGPT", "Solv3R"].filter((name) => name !== meta.ffLabel);
  const methodTag = el("b", { text: meta.ffLabel });
  const roundBar = el("i"), roundText = el("em", { text: `${roundCount} rounds` });
  const triangulate = el("b", { text: "Triangulate" });
  const inner = el("span", { class: "flow-inner" }, el("b", { text: "Bundle adjust" }), el("u", { text: "⇄" }), el("b", { text: "Update tracks" }));
  const initValue = el("span", { class: "flow-value" }), finalValue = el("span", { class: "flow-value" });
  const nodes = [
    el("li", { class: "flow-images" }, el("strong", { text: "Input images" }),
      el("div", { class: "flow-photos", "aria-hidden": "true" }, photo(0), photo(Math.floor(meta.nViews / 3)), photo(Math.floor((2 * meta.nViews) / 3))),
      el("span", { text: `${meta.nViews} images` })),
    el("li", {}, el("strong", { text: "Initialization" }), el("span", { class: "flow-method" }, "any method, e.g. ", methodTag), initGrid.node, initValue),
    el("li", { class: "flow-keystone" }, el("strong", { text: "Keystone refinement" }),
      el("div", { class: "flow-loop" }, triangulate, el("u", { text: "→" }), inner),
      el("span", { class: "flow-rounds" }, el("span", { class: "flow-bar" }, roundBar), roundText)),
    el("li", {}, el("strong", { text: "Refined cameras" }), el("span", { class: "flow-method", text: "and sparse points" }), finalGrid.node, finalValue),
  ];
  flow.replaceChildren(...nodes);
  // One line per initialization, filled in when its refinement has been shown.
  const runs = [{ start: steps[0], end: steps[last], label: meta.ffLabel, kind: "ff" },
    ...others.map((other) => ({ start: other.start, end: other.end, label: other.start.label, kind: other.start.kind }))];
  const chips = runs.map((run) => {
    const from = run.start.auc[1], to = run.end.auc[1];
    return el("div", { class: "res-row", style: `--s:${from}%;--e:${to}%` },
      el("b", {}, el("i", { style: `background:${KIND_DOT[run.kind] ?? "var(--sfm)"}` }), run.label),
      el("span", { class: "res-track", "aria-hidden": "true" }, el("i", { class: "res-line" }), el("i", { class: "res-start" }), el("i", { class: "res-end" })),
      el("em", {}, `${from.toFixed(1)} → `, el("strong", { text: to.toFixed(1) })));
  });
  results.replaceChildren(el("div", { class: "res-title" }, "AUC@3°", el("span", { text: "initialization → + Keystone" })), ...chips);

  // Timeline in seconds. Main run: images, initialization, refinement steps, hold. Then each other initialization:
  // move to its cameras, hold, refine (start to result), hold.
  const T_IMAGES = 2.4, T_NETWORK = 1.8, T_INITIAL = 2.6, T_INIT = T_NETWORK + T_INITIAL, T_REFINE = roundCount > 8 ? 15 : 10, T_HOLD = 2.2;
  const T_MAIN = T_IMAGES + T_INIT + T_REFINE, X_IN = 0.9, X_HOLD = 1.1, X_REFINE = 1.6, X_OUT = 1.3, T_X = X_IN + X_HOLD + X_REFINE + X_OUT;
  const T_TOTAL = T_MAIN + (others.length ? T_HOLD + others.length * T_X : 0);
  // The first steps move the cameras most: give early steps more of the refinement time.
  const weights = steps.map((step, i) => (i === 0 ? 0 : step.round <= 1 ? 2.2 : step.round <= 6 ? 1.3 : roundCount > 8 ? 0.4 : 0.7));
  const total = weights.reduce((a, b) => a + b, 0);
  const cumulative = weights.reduce((list, w) => [...list, list[list.length - 1] + w / total], [0]).slice(1);
  let time = reducedMotion ? T_TOTAL : 0, playing = !reducedMotion, started = false, methodClock = 0;

  const draw = () => {
    const extra = time >= T_MAIN + T_HOLD && others.length ? Math.min(others.length - 1, Math.floor((time - T_MAIN - T_HOLD) / T_X)) : -1;
    let stageIndex, done = 0, glowTri = false, glowInner = false, method = meta.ffLabel, cycling = false;
    let startSet = steps[0], nowSet, text, fade = 1, showStart = true;
    if (extra < 0) {
      stageIndex = time < T_IMAGES ? 0 : time < T_IMAGES + T_INIT ? 1 : time < T_MAIN ? 2 : 3;
      fade = clamp((time - T_IMAGES - T_NETWORK * 0.55) / (T_NETWORK * 0.6));
      const u = clamp((time - T_IMAGES - T_INIT) / T_REFINE);
      let position = 0;
      if (u >= 1) position = last;
      else if (u > 0) {
        const i = cumulative.findIndex((c) => c >= u), before = i > 0 ? cumulative[i - 1] : 0;
        position = Math.max(0, i - 1) + (u - before) / (cumulative[i] - before || 1);
      }
      const i = Math.min(Math.floor(position), last), j = Math.min(i + 1, last);
      view.setBlend(sets[i], sets[j], smooth(position - i));
      const step = steps[Math.round(position)], next = steps[j];
      cycling = stageIndex === 0 || (stageIndex === 1 && time < T_IMAGES + T_NETWORK * 0.8);
      showStart = fade > 0.5;
      nowSet = stageIndex >= 2 ? (stageIndex === 3 ? steps[last] : step) : null;
      if (stageIndex === 2) {
        // Slow rounds light the part of the loop that is running; fast ones keep both lit.
        const fast = roundCount > 8 && next.round > 6;
        glowTri = fast || next.stage === "triangulate";
        glowInner = fast || next.stage !== "triangulate";
        if (step.round > 0) {
          const inRound = steps.filter((other) => other.round === step.round), first = steps.indexOf(inRound[0]);
          done = (step.round - 1 + clamp((position - first + 1) / inRound.length)) / roundCount;
        }
        roundText.textContent = `round ${Math.max(1, step.round)}/${roundCount}`;
        text = `Round ${Math.max(1, step.round)}/${roundCount}: ${step.stage === "triangulate" || step.stage === "init" ? "triangulation" : step.stage === "inner" ? `bundle adjustment, iteration ${step.iteration}` : "bundle adjustment"}, ${auc(step)}`;
      } else {
        done = stageIndex === 3 ? 1 : 0;
        roundText.textContent = `${roundCount} rounds`;
        text = stageIndex === 0 ? "Input images"
          : stageIndex === 1 ? (cycling ? "Initialization: cameras from any method" : fade < 1 ? `Initialization with ${meta.ffLabel}` : `${meta.ffLabel} cameras, ${auc(steps[0])}`)
          : `${meta.ffLabel} + Keystone, ${auc(steps[last])}`;
      }
    } else {
      // Another initialization of the same scene: its cameras, then its refined cameras.
      const other = others[extra], local = time - T_MAIN - T_HOLD - extra * T_X;
      const previous = extra === 0 ? sets[last] : others[extra - 1].to;
      method = other.start.label;
      startSet = other.start;
      if (local < X_IN) { view.setBlend(previous, other.from, smooth(local / X_IN)); stageIndex = 1; }
      else if (local < X_IN + X_HOLD) { view.setBlend(other.from, other.from, 0); stageIndex = 1; }
      else if (local < X_IN + X_HOLD + X_REFINE) {
        const t = (local - X_IN - X_HOLD) / X_REFINE;
        view.setBlend(other.from, other.to, smooth(t));
        stageIndex = 2; done = t; glowTri = glowInner = true;
      } else { view.setBlend(other.to, other.to, 0); stageIndex = 3; done = 1; }
      nowSet = stageIndex === 3 ? other.end : stageIndex === 2 ? (done > 0.5 ? other.end : other.start) : null;
      roundText.textContent = "5 rounds";
      text = stageIndex === 1 ? `Initialization with ${method}, ${auc(other.start)}`
        : stageIndex === 2 ? `Keystone from ${method}` : `${method} + Keystone, ${auc(other.end)}`;
    }
    nodes.forEach((node, i) => { node.dataset.state = i < stageIndex ? "done" : i === stageIndex ? "active" : ""; });
    // Images appear one after the other, then collapse as the initialization comes in.
    const collapse = clamp((time - T_IMAGES) / (T_NETWORK * 0.7));
    tiles.forEach((node, i) => {
      const appear = clamp((time - 0.15 - (i / shown) * 1.3) / 0.35);
      node.style.opacity = appear * (1 - collapse);
      node.style.transform = `scale(${0.85 + 0.15 * appear - 0.5 * smooth(collapse)})`;
    });
    thumbs.style.visibility = collapse >= 1 ? "hidden" : "visible";
    view.set({ fade, cones: fade >= 1 });
    methodTag.textContent = cycling ? cycle[Math.floor(methodClock / 0.45) % cycle.length] : method;
    methodTag.dataset.chosen = String(!cycling);
    paintGrid(initGrid, showStart ? startSet : null);
    initValue.textContent = showStart ? auc(startSet) : "";
    triangulate.dataset.state = glowTri ? "active" : "";
    inner.dataset.state = glowInner ? "active" : "";
    roundBar.style.width = `${done * 100}%`;
    paintGrid(finalGrid, nowSet);
    finalValue.textContent = nowSet ? auc(nowSet) : "";
    label.textContent = text;
    // A result line appears once its refinement has been shown.
    chips.forEach((chip, k) => {
      const at = k === 0 ? T_MAIN : T_MAIN + T_HOLD + (k - 1) * T_X + X_IN + X_HOLD + X_REFINE;
      chip.dataset.shown = String(time >= at);
    });
    results.dataset.visible = String(time >= T_MAIN);
    pause.textContent = playing ? "Pause" : "Play";
    bar.style.width = `${(time / T_TOTAL) * 100}%`;
  };
  // Plays while on screen, holds on the last result, then starts again.
  const T_END_HOLD = 7;
  let rest = 0;
  draw();
  view.onFrame((dt) => {
    if (!playing || !started) return;
    methodClock += dt;
    if (time >= T_TOTAL) {
      rest += dt;
      if (rest < T_END_HOLD) return;
      time = 0;
      rest = 0;
    }
    time = Math.min(T_TOTAL, time + dt);
    draw();
  });
  onVisible(stage, (visible) => { if (visible) started = true; }, 0.5);
  replay.addEventListener("click", () => { time = 0; rest = 0; playing = true; started = true; draw(); });
  pause.addEventListener("click", () => { playing = !playing; started = true; draw(); });
  if (reducedMotion) { playing = false; draw(); }
}
