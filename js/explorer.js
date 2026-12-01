// Explore in 3D: one scene, the same feed-forward depth maps, and the cameras of every method. Switching method
// moves the cameras (and with them the points) from one solution to the other.

import { SceneView, loadScene, webglAvailable } from "./scene.js?v=81";
import { el, reducedMotion, smooth } from "./anim.js?v=81";

const KIND_LABEL = { ff: "Feed-forward", ours: "With Keystone", sfm: "Classical SfM", hybrid: "Hybrid", video: "Video", gt: "Reference" };

export class Explorer {
  constructor(root, sceneIds, titles) {
    this.root = root;
    this.tabs = el("div", { class: "scene-tabs", role: "group", "aria-label": "Scene" });
    sceneIds.forEach((id) => this.tabs.append(el("button", {
      type: "button", "aria-pressed": "false", "data-scene": id, text: titles[id] ?? id, onclick: () => this.load(id),
    })));
    this.stage = el("div", { class: "point-viewer tall" });
    this.message = el("div", { class: "viewer-message", text: "Loading scene…" });
    this.overlay = el("div", { class: "scene-overlay" }, el("h3"), el("div", { class: "small-badge" }), el("p"));
    this.readout = el("div", { class: "method-readout" });
    this.stage.append(this.message, this.overlay, this.readout,
      el("div", { class: "viewer-hint", text: "Drag to rotate, click and scroll to zoom, right-drag to pan" }));
    this.methods = el("div", { class: "method-bar", role: "group", "aria-label": "Cameras from" });
    this.settings = { error: true, sparse: false, dense: true, cones: true, rotate: false };
    const toggle = (label, key) => {
      const input = el("input", { type: "checkbox" });
      input.checked = this.settings[key];
      input.addEventListener("change", () => { this.settings[key] = input.checked; this.apply(); });
      return el("label", { class: "camera-toggle" }, input, label);
    };
    this.size = el("input", { type: "range", min: "1", max: "5", step: "0.2", value: "2.2", "aria-label": "Point size" });
    this.size.addEventListener("input", () => this.apply());
    const toolbar = el("div", { class: "viewer-toolbar" },
      el("div", { class: "toolbar-group" },
        toggle("Colour cameras by error", "error"), toggle("Dense depth points", "dense"),
        toggle("Triangulated points", "sparse"), toggle("Cameras", "cones"), toggle("Auto-rotate", "rotate")),
      el("div", { class: "toolbar-group" },
        el("label", { class: "point-size-label" }, "Point size", this.size),
        el("button", { type: "button", text: "Reset view", onclick: () => this.view?.resetCamera() }),
        el("button", { type: "button", class: "fullscreen", "aria-label": "Fullscreen", text: "⛶", onclick: () => this.fullscreen() })));
    this.shell = el("div", { class: "viewer-shell" },
      el("div", { class: "viewer-topbar" }, this.tabs, el("span", { class: "viewer-top-label" })),
      this.methods, this.stage, toolbar);
    root.append(this.shell);
    if (!webglAvailable()) { this.message.textContent = "This view needs WebGL 2."; return; }
    this.view = new SceneView(this.stage);
    this.view.onFrame((dt) => this.tick(dt));
    this.load(sceneIds[0]);
  }

  fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else this.shell.requestFullscreen?.();
  }

  async load(id) {
    this.tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scene === id)));
    this.message.hidden = false;
    this.message.textContent = "Loading scene…";
    try {
      const data = await loadScene(id);
      this.data = data;
      const { meta } = data;
      this.view.setScene(data);
      this.overlay.children[1].textContent = meta.subtitle;
      this.overlay.children[0].textContent = meta.title;
      this.overlay.children[2].textContent = `${meta.nViews} images, ${new Intl.NumberFormat("en-US").format(meta.nPoints)} depth points`;
      this.methods.replaceChildren(el("span", { class: "method-bar-label", text: "Cameras from" }));
      meta.sets.forEach((set, index) => {
        if (set.kind === "step" || set.kind === "layout") return;
        this.methods.append(el("button", {
          type: "button", class: `method-chip kind-${set.kind}`, "aria-pressed": "false", "data-set": index,
          onclick: () => this.select(index),
        }, el("i"), set.label));
      });
      this.current = this.previous = data.setIndex.ff;
      this.progress = 1;
      this.message.hidden = true;
      this.apply();
      this.select(data.setIndex.ff, true);
      // Show what the page is about: move to the refined cameras shortly after the scene appears.
      clearTimeout(this.intro);
      this.intro = setTimeout(() => { if (this.current === data.setIndex.ff && this.data === data) this.select(data.setIndex.keystone); }, 1600);
    } catch (error) {
      this.message.textContent = `Could not load this scene (${error.message}).`;
    }
  }

  select(index, instant = false) {
    this.previous = this.progress >= 1 ? this.current : this.previous;
    if (this.progress < 1) this.previous = this.current;
    this.current = index;
    this.progress = instant || reducedMotion ? 1 : 0;
    this.methods.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.set) === index)));
    const set = this.data.meta.sets[index], known = set.err.filter((e) => e >= 0);
    const rows = [];
    if (set.auc && set.kind !== "gt") {
      rows.push(["AUC@1/3/5°", set.auc.map((v) => v.toFixed(1)).join(" / ")]);
      rows.push(["Median error", `${set.medianErr < 1 ? set.medianErr.toFixed(2) : set.medianErr.toFixed(1)}°`]);
    }
    rows.push(["Cameras", `${set.registered} of ${this.data.meta.nViews}`]);
    if (set.sparse) rows.push(["Triangulated points", new Intl.NumberFormat("en-US").format(set.sparse.total)]);
    this.readout.replaceChildren(
      el("div", { class: "readout-kind", text: KIND_LABEL[set.kind] ?? set.kind }), el("strong", { text: set.label }),
      el("dl", {}, ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])),
      known.length ? el("p", { text: "Errors are this scene's relative pose errors against the ground truth." }) : "");
    this.render();
  }

  apply() {
    if (!this.view?.data) return;
    this.view.set({
      colorByError: this.settings.error, cones: this.settings.cones, dense: this.settings.dense,
      pointSize: Number(this.size.value),
    });
    this.view.autoRotate = this.settings.rotate ? 0.7 : 0;
    this.render();
  }

  tick(dt) {
    if (this.progress >= 1 || !this.data) return;
    this.progress = Math.min(1, this.progress + dt / 1.1);
    this.render();
  }

  render() {
    if (!this.view?.data) return;
    this.view.setBlend(this.previous, this.current, smooth(this.progress));
    this.view.setSparse(this.settings.sparse && this.progress >= 1 ? this.current : -1);
  }
}
