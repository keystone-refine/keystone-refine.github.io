// Qualitative results, grouped by dataset. Each scene shows every method's cameras at initialization (upper row)
// and after Keystone (lower row), from the paper's individual figure panels (assets/media/gallery.json, written by
// scripts/export_gallery.py).
import { el } from "./anim.js?v=76";

const SHOWN = 3; // scenes shown before "Show all"

export async function mountGallery(root) {
  const response = await fetch("assets/media/gallery.json", { cache: "no-cache" });
  if (!response.ok) { root.closest("section").hidden = true; return; }
  const { groups } = await response.json();
  const tabs = el("div", { class: "gain-tabs", role: "group", "aria-label": "Dataset" });
  const body = el("div", { class: "qual-body" }), caption = el("p", { class: "qual-caption" });
  const more = el("button", { class: "qual-more", type: "button" });
  root.replaceChildren(tabs, el("div", { class: "gain-card" }, body, more), caption);
  let group = groups[0], expanded = false;

  const panel = (scene, file, alt, auc, strong) => el("div", { class: "qual-panel" },
    el("img", { src: `assets/media/qual/${scene.folder}/${file}`, alt, loading: "lazy", style: `aspect-ratio:${scene.aspect}` }),
    auc === null ? "" : el("span", { class: strong ? "qual-auc strong" : "qual-auc", text: `${scene.metric} ${auc.toFixed(1)}` }));

  const block = (scene) => {
    const columns = scene.methods.length + 1;
    const grid = el("div", { class: "qual-grid", style: `grid-template-columns: 22px repeat(${columns}, minmax(0, 1fr))` });
    grid.append(el("span"), el("b", { text: "Ground truth" }), ...scene.methods.map((m) => el("b", { text: m.label })));
    grid.append(el("span", { class: "qual-row", text: "Initialization" }),
      panel(scene, scene.gt, `${scene.name}: ground-truth cameras`, null),
      ...scene.methods.map((m) => panel(scene, m.init, `${scene.name}: ${m.label} cameras`, m.initAuc, false)));
    grid.append(el("span", { class: "qual-row strong", text: "+ Keystone" }),
      el("div", { class: "qual-context" }, el("img", { src: `assets/media/qual/${scene.folder}/${scene.context}`, alt: `${scene.name}`, loading: "lazy" }), el("strong", { text: scene.name })),
      ...scene.methods.map((m) => panel(scene, m.refined, `${scene.name}: ${m.label} cameras after Keystone`, m.refinedAuc, true)));
    return el("div", { class: "qual-scene" }, grid);
  };

  const build = () => {
    const scenes = expanded ? group.scenes : group.scenes.slice(0, SHOWN);
    body.replaceChildren(...scenes.map(block));
    more.hidden = group.scenes.length <= SHOWN;
    more.textContent = expanded ? "Show fewer scenes" : `Show all ${group.scenes.length} scenes`;
    caption.textContent = group.caption;
  };
  groups.forEach((entry) => tabs.append(el("button", {
    type: "button", "aria-pressed": String(entry === group), text: entry.label,
    onclick: (event) => {
      group = entry;
      expanded = false;
      tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === event.currentTarget)));
      build();
    },
  })));
  more.addEventListener("click", () => { expanded = !expanded; build(); });
  build();
}
