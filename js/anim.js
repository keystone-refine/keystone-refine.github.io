// Small shared helpers for the page's animations.

export const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
export const lerp = (a, b, t) => a + (b - a) * t;

/** Calls back with true/false as the element enters or leaves the viewport. */
export function onVisible(element, callback, threshold = 0.15, rootMargin = "0px") {
  const observer = new IntersectionObserver(
    (entries) => entries.forEach((entry) => callback(entry.isIntersecting)),
    { threshold, rootMargin },
  );
  observer.observe(element);
  return observer;
}

/** Calls back once, the first time the element comes near the viewport. */
export function whenNear(element, callback, margin = "500px") {
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      callback();
    }
  }, { rootMargin: margin });
  observer.observe(element);
}

/** A requestAnimationFrame loop that only runs while the element is on screen. */
export function visibleLoop(element, tick) {
  let frame = 0, last = 0, visible = false;
  const step = (now) => {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    tick(dt, now / 1000);
    if (visible) frame = requestAnimationFrame(step);
  };
  onVisible(element, (state) => {
    visible = state;
    cancelAnimationFrame(frame);
    last = 0;
    if (visible) frame = requestAnimationFrame(step);
  }, 0.05);
}

/** Restarts a CSS animation class on an element. */
export function pulse(element, name = "pulse") {
  element.classList.remove(name);
  void element.getBoundingClientRect();
  element.classList.add(name);
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a, b, t) {
  const x = hexToRgb(a), y = hexToRgb(b);
  return `rgb(${x.map((v, i) => Math.round(lerp(v, y[i], t))).join(",")})`;
}

// Pose error ramp (degrees, log scale): accurate cameras blue, a few degrees amber, far off red.
const RAMP = [[0.3, [63, 124, 200]], [3, [226, 166, 43]], [20, [205, 62, 44]]];
export function errorColor(err) {
  if (!(err >= 0)) return [150, 150, 150];
  const x = Math.log(clamp(err, RAMP[0][0], RAMP[2][0]));
  for (let i = 0; i < 2; i++) {
    const a = Math.log(RAMP[i][0]), b = Math.log(RAMP[i + 1][0]);
    if (x <= b) {
      const t = (x - a) / (b - a);
      return RAMP[i][1].map((v, k) => lerp(v, RAMP[i + 1][1][k], t));
    }
  }
  return RAMP[2][1];
}

export const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children);
  return node;
};

const SVG_NS = "http://www.w3.org/2000/svg";
export const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
};
