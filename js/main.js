import { project } from "./config.js?v=81";
import { el, whenNear } from "./anim.js?v=81";

const $ = (id) => document.getElementById(id);

// Text content.
$("venue").textContent = project.venue;
$("authors").replaceChildren(...project.authors.map((author) => {
  const node = author.url ? el("a", { href: author.url, target: "_blank", rel: "noopener", text: author.name }) : el("span", { text: author.name });
  node.append(el("sup", { text: author.affiliation }));
  return node;
}));
$("affiliations").textContent = project.affiliations;
$("abstract").replaceChildren(...project.abstract.map((text) => el("p", { text })));
$("bibtex").textContent = project.bibtex;
const links = $("resource-links");
const link = (label, url, soon) => (url
  ? el("a", { class: "button", href: url, target: "_blank", rel: "noopener" }, label)
  : el("span", { class: "button disabled", title: soon }, label));
links.prepend(link("Paper", project.paperUrl || project.pdfUrl, "The paper link will be added here"));
links.append(link("Code", project.codeUrl, "Code will be made publicly available"));
$("copy-citation").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(project.bibtex);
    $("copy-status").textContent = "Copied.";
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("bibtex"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    $("copy-status").textContent = "Selected. Press Ctrl+C to copy.";
  }
});

// Each section loads its code and data when it comes near the viewport.
const mount = (id, load) => {
  const root = $(id);
  if (!root) return;
  // The reserved height only prevents jumps while loading; release it once the part is in place.
  whenNear(root, () => load(root).then(() => { root.style.minHeight = "0"; }).catch((error) => {
    console.error(id, error);
    root.append(el("p", { class: "figure-note", text: "This part of the page could not be loaded." }));
  }));
};
const titles = project.sceneTitles;
mount("hero", async (root) => (await import("./rounds.js?v=81")).mountHero(root, project.heroScene, project.heroRounds, project.heroOthers));
mount("round-player", async (root) => new (await import("./rounds.js?v=81")).RoundPlayer(root, project.roundScenes, titles));
mount("pipeline", async (root) => (await import("./pipeline.js?v=81")).mountPipeline(root, "rotunda"));
mount("chunk-demo", async (root) => (await import("./chunking.js?v=81")).mountChunking(root, project.chunkScene));
mount("sequence-player", async (root) => new (await import("./rounds.js?v=81")).RoundPlayer(root, null, titles, { groups: project.chunkedScenes, chunked: true }));
mount("explorer", async (root) => new (await import("./explorer.js?v=81")).Explorer(root, project.explorerScenes, titles));
mount("gain", async (root) => (await import("./gain.js?v=81")).mountGain(root));
mount("gallery-grid", async (root) => (await import("./gallery.js?v=81")).mountGallery(root));

// In-page links: sections above the target finish loading while the smooth scroll runs and change height, so the
// scroll can stop short of (or past) the target. Once scrolling has been idle for a moment, align again; a few tries.
document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="#"]');
  const target = link && link.hash.length > 1 && document.querySelector(link.hash);
  if (!target) return;
  const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  let tries = 0, idle = 0;
  const stop = () => { removeEventListener("scroll", onScroll); clearTimeout(idle); };
  const check = () => {
    if (Math.abs(target.getBoundingClientRect().top - padding) <= 4 || ++tries > 4) { stop(); return; }
    target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    idle = setTimeout(check, 400); // in case the browser does not scroll (already in place)
  };
  const onScroll = () => { clearTimeout(idle); idle = setTimeout(check, 180); };
  addEventListener("scroll", onScroll, { passive: true });
  idle = setTimeout(check, 400);
  setTimeout(stop, 8000);
});
