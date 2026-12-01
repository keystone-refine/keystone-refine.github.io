// Scene data and the shared 3D view.
//
// A scene stores the feed-forward depth points once, in each view's camera frame, and many "camera sets": per
// view a 3x4 matrix that places that view's points in the world (see scripts/export_scene.py). The view blends
// between two sets in the vertex shader, so morphing from the initial cameras to any refinement step or to the
// cameras of another method only changes two integers and a blend weight.

import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { clamp, errorColor, onVisible } from "./anim.js?v=77";

const cache = new Map();

export function loadScene(id) {
  if (!cache.has(id)) cache.set(id, fetchScene(id));
  return cache.get(id);
}

async function fetchScene(id) {
  const base = `assets/scenes/${id}/`;
  const get = async (name, type) => {
    const response = await fetch(base + name, { cache: "no-cache" }); // revalidate: scenes are re-exported in place
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return type === "json" ? response.json() : response.arrayBuffer();
  };
  const [meta, dense, poses] = await Promise.all([get("scene.json", "json"), get("dense.bin"), get("poses.bin")]);
  const n = meta.nPoints;
  return {
    id, base, meta,
    positions: new Int16Array(dense, 0, n * 3),
    colors: new Uint8Array(dense, n * 6, n * 3),
    viewIds: new Uint16Array(dense.slice(n * 9, n * 11)),
    poses: new Float32Array(poses),
    // The triangulated points of all camera sets are only fetched when a view first shows them.
    sparse: null,
    loadSparse() {
      this.sparsePromise ??= get("sparse.bin").then((buffer) => { this.sparse = buffer; });
      return this.sparsePromise;
    },
    setIndex: Object.fromEntries(meta.sets.map((set, index) => [set.id, index])),
  };
}

const POINT_VERTEX = /* glsl */ `
  precision highp float;
  precision highp sampler2D;
  attribute float aView;
  attribute vec3 aColor;
  uniform sampler2D uPoses;
  uniform sampler2D uTint;
  uniform int uA;
  uniform int uB;
  uniform int uStride;
  uniform float uMix;
  uniform float uSize;
  uniform float uTintAmount;
  uniform float uFade;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    int view = int(aView + 0.5);
    // Views fold into columns of 4096 rows, so thousands of views fit any texture size limit.
    ivec2 base = ivec2((view / 4096) * uStride, view % 4096);
    vec4 kA = texelFetch(uPoses, base + ivec2(uA * 5 + 4, 0), 0);
    vec4 kB = texelFetch(uPoses, base + ivec2(uB * 5 + 4, 0), 0);
    float validA = kA.z, validB = kB.z;
    float t = validA < 0.5 ? 1.0 : (validB < 0.5 ? 0.0 : uMix);
    vec4 r0 = mix(texelFetch(uPoses, base + ivec2(uA * 5, 0), 0), texelFetch(uPoses, base + ivec2(uB * 5, 0), 0), t);
    vec4 r1 = mix(texelFetch(uPoses, base + ivec2(uA * 5 + 1, 0), 0), texelFetch(uPoses, base + ivec2(uB * 5 + 1, 0), 0), t);
    vec4 r2 = mix(texelFetch(uPoses, base + ivec2(uA * 5 + 2, 0), 0), texelFetch(uPoses, base + ivec2(uB * 5 + 2, 0), 0), t);
    // This camera's intrinsics in place of the network's: rays, then radial distortion undone.
    vec4 ab = mix(texelFetch(uPoses, base + ivec2(uA * 5 + 3, 0), 0), texelFetch(uPoses, base + ivec2(uB * 5 + 3, 0), 0), t);
    vec2 k = mix(kA.xy, kB.xy, t);
    vec2 xd = vec2(ab.x * position.x / position.z + ab.y, ab.z * position.y / position.z + ab.w);
    vec2 xu = xd;
    if (k.x != 0.0 || k.y != 0.0) {
      for (int i = 0; i < 12; i++) {
        float r2d = dot(xu, xu);
        xu = xd / (1.0 + k.x * r2d + k.y * r2d * r2d);
      }
    }
    vec4 local = vec4(xu * position.z, position.z, 1.0);
    vec3 world = vec3(dot(r0, local), dot(r1, local), dot(r2, local));
    vec4 tint = texelFetch(uTint, ivec2(view / 4096, view % 4096), 0);
    vColor = mix(aColor, mix(aColor, tint.rgb, 0.78), uTintAmount * tint.a);
    vAlpha = mix(validA, validB, uMix) * uFade;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    gl_PointSize = uSize;
  }`;

const POINT_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  varying float vAlpha;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    if (dot(d, d) > 0.25) discard;
    if (vAlpha < 0.999 && hash(gl_FragCoord.xy) > vAlpha) discard;
    gl_FragColor = vec4(vColor, 1.0);
  }`;

const SPARSE_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  uniform float uSize;
  uniform float uRange;
  uniform vec3 uFlat;
  uniform float uUseFlat;
  varying vec3 vColor;
  void main() {
    vColor = mix(aColor, uFlat, uUseFlat);
    gl_Position = projectionMatrix * viewMatrix * vec4(position * uRange, 1.0);
    gl_PointSize = uSize;
  }`;

const SPARSE_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  uniform float uFade;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    if (dot(d, d) > 0.25) discard;
    if (uFade < 0.999 && hash(gl_FragCoord.xy) > uFade) discard;
    gl_FragColor = vec4(vColor, 1.0);
  }`;

export function webglAvailable() {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

export class SceneView {
  /**
   * @param {HTMLElement} container positioned element that receives the canvas
   * @param {{interactive?: boolean, autoRotate?: number}} options
   */
  constructor(container, options = {}) {
    this.container = container;
    this.options = { interactive: true, autoRotate: 0, ...options };
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;
    container.prepend(this.canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = this.options.interactive;
    this.controls.enableRotate = this.options.interactive;
    this.controls.enableZoom = false; // Wheel zoom only after a click, so the page keeps scrolling.
    this.controls.addEventListener("change", () => this.invalidate());
    if (this.options.interactive) {
      this.canvas.addEventListener("pointerdown", () => { this.controls.enableZoom = true; this.autoRotate = 0; });
      this.canvas.addEventListener("pointerleave", () => { this.controls.enableZoom = false; });
    } else {
      this.canvas.style.pointerEvents = "none";
    }
    this.autoRotate = this.options.autoRotate;
    this.state = { a: 0, b: 0, mix: 0 };
    this.settings = { pointSize: 2.2, cones: true, coneSize: 1, colorByError: false, dense: true, tint: 0, fade: 1 };
    this.dirty = true;
    this.visible = false;
    this.listeners = new Set();
    new ResizeObserver(() => this.resize()).observe(container);
    onVisible(container, (visible) => {
      this.visible = visible;
      if (visible) this.loop();
    }, 0.02);
    this.resize();
    (window.__keystoneViews ??= []).push(this); // For tests and debugging.
  }

  invalidate() { this.dirty = true; }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  loop() {
    if (this.running) return;
    this.running = true;
    let last = 0;
    const step = (now) => {
      if (!this.visible) { this.running = false; return; }
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      for (const listener of this.listeners) listener(dt);
      if (this.autoRotate && this.data) {
        this.controls.autoRotate = true;
        this.controls.autoRotateSpeed = this.autoRotate;
      } else {
        this.controls.autoRotate = false;
      }
      this.controls.update();
      if (this.dirty && this.data) {
        this.dirty = false;
        this.renderer.render(this.scene, this.camera);
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Per-frame callback while the view is on screen; returns a function that removes it. */
  onFrame(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose() {
    for (const object of [this.points, this.cones, this.sparsePoints]) {
      if (!object) continue;
      this.scene.remove(object);
      object.geometry.dispose();
      object.material.dispose();
    }
    this.posesTexture?.dispose();
    this.tintTexture?.dispose();
    this.points = this.cones = this.sparsePoints = null;
  }

  setScene(data) {
    this.dispose();
    this.data = data;
    const { meta } = data;
    const views = meta.nViews, sets = meta.sets.length;

    // Camera sets as a float texture, 5 texels per set and view: three matrix rows, the intrinsics change
    // (ax, bx, ay, by) and (k1, k2, valid, 0).
    const STRIDE = 18, ROWS = 4096, columns = Math.ceil(views / ROWS), height = Math.min(views, ROWS);
    const width = sets * 5 * columns, texels = new Float32Array(width * height * 4);
    this.tintColumns = columns;
    this.matrices = new Float32Array(sets * views * 12);
    this.valid = new Uint8Array(sets * views);
    for (let s = 0; s < sets; s++) {
      for (let v = 0; v < views; v++) {
        const source = (s * views + v) * STRIDE, target = (s * views + v) * 12;
        const ok = Number.isFinite(data.poses[source]);
        this.valid[s * views + v] = ok ? 1 : 0;
        const scale = meta.views[v].scale; // positions are normalised int16 in [-1, 1]
        const texel = ((v % ROWS) * width + Math.floor(v / ROWS) * sets * 5 + s * 5) * 4;
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 4; c++) {
            const value = ok ? data.poses[source + r * 4 + c] : 0;
            texels[texel + r * 4 + c] = c < 3 ? value * scale : value;
            this.matrices[target + r * 4 + c] = value;
          }
        }
        for (let c = 0; c < 4; c++) texels[texel + 12 + c] = ok ? data.poses[source + 12 + c] : [1, 0, 1, 0][c];
        texels[texel + 16] = ok ? data.poses[source + 16] : 0;
        texels[texel + 17] = ok ? data.poses[source + 17] : 0;
        texels[texel + 18] = ok ? 1 : 0;
      }
    }
    this.posesTexture = new THREE.DataTexture(texels, width, height, THREE.RGBAFormat, THREE.FloatType);
    this.posesTexture.needsUpdate = true;
    this.tintData = new Uint8Array(columns * height * 4);
    this.tintTexture = new THREE.DataTexture(this.tintData, columns, height, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.tintTexture.needsUpdate = true;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(data.positions, 3, true));
    geometry.setAttribute("aColor", new THREE.BufferAttribute(data.colors, 3, true));
    geometry.setAttribute("aView", new THREE.BufferAttribute(data.viewIds, 1, false));
    const material = new THREE.ShaderMaterial({
      vertexShader: POINT_VERTEX, fragmentShader: POINT_FRAGMENT,
      uniforms: {
        uPoses: { value: this.posesTexture }, uTint: { value: this.tintTexture }, uStride: { value: sets * 5 },
        uA: { value: 0 }, uB: { value: 0 }, uMix: { value: 0 }, uSize: { value: 2 },
        uTintAmount: { value: 0 }, uFade: { value: 1 },
      },
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.scene.add(this.points);

    // Camera frusta: 8 segments per view, rebuilt on the CPU when the blend changes.
    const coneGeometry = new THREE.BufferGeometry();
    this.conePositions = new Float32Array(views * 16 * 3);
    this.coneColors = new Float32Array(views * 16 * 3);
    coneGeometry.setAttribute("position", new THREE.BufferAttribute(this.conePositions, 3).setUsage(THREE.DynamicDrawUsage));
    coneGeometry.setAttribute("color", new THREE.BufferAttribute(this.coneColors, 3).setUsage(THREE.DynamicDrawUsage));
    this.cones = new THREE.LineSegments(coneGeometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true }));
    this.cones.frustumCulled = false;
    this.scene.add(this.cones);

    this.sparseSet = -1;
    this.state = { a: 0, b: 0, mix: 0 };
    this.resetCamera();
    this.apply();
  }

  /** Default viewpoint of the scene; `zoom` > 1 steps further back. */
  resetCamera(zoom = this.zoom ?? 1) {
    this.zoom = zoom;
    const preset = this.data?.meta.camera ?? { azimuth: 30, elevation: 25, distance: 2.6 };
    const azimuth = THREE.MathUtils.degToRad(preset.azimuth), elevation = THREE.MathUtils.degToRad(preset.elevation);
    const narrow = this.camera.aspect < 1 ? 1 / Math.max(this.camera.aspect, 0.5) : 1;
    const distance = preset.distance * narrow * zoom;
    this.controls.target.set(...(preset.target ?? [0, 0, 0]));
    this.camera.position.set(
      this.controls.target.x + distance * Math.cos(elevation) * Math.sin(azimuth),
      this.controls.target.y + distance * Math.sin(elevation),
      this.controls.target.z + distance * Math.cos(elevation) * Math.cos(azimuth));
    this.camera.up.set(0, 1, 0);
    this.controls.update();
    this.invalidate();
  }

  /** Blend between two camera sets (indices into meta.sets). */
  setBlend(a, b, mix) {
    this.state = { a, b, mix: clamp(mix) };
    this.apply();
  }

  set(settings) {
    Object.assign(this.settings, settings);
    this.apply();
  }

  /** Per-view tint colours ([r, g, b] 0-255 or null) used when settings.tint > 0. */
  setTints(colors) {
    colors.forEach((color, view) => {
      this.tintData.set(color ? [...color, 255] : [0, 0, 0, 0], ((view % 4096) * this.tintColumns + Math.floor(view / 4096)) * 4);
    });
    this.tintTexture.needsUpdate = true;
    this.viewColors = colors;
    this.apply();
  }

  /** Show the triangulated points of one camera set (or none with -1). */
  setSparse(setIndex, fade = 1) {
    if (setIndex >= 0 && !this.data.sparse) {
      const data = this.data;
      this.wantedSparse = setIndex;
      data.loadSparse().then(() => { if (this.data === data && this.wantedSparse >= 0) this.setSparse(this.wantedSparse, fade); });
      return;
    }
    this.wantedSparse = setIndex;
    if (setIndex !== this.sparseSet) {
      if (this.sparsePoints) {
        this.scene.remove(this.sparsePoints);
        this.sparsePoints.geometry.dispose();
        this.sparsePoints.material.dispose();
        this.sparsePoints = null;
      }
      this.sparseSet = setIndex;
      const info = setIndex >= 0 ? this.data.meta.sets[setIndex].sparse : null;
      if (info && info.count) {
        const geometry = new THREE.BufferGeometry();
        const positions = new Int16Array(this.data.sparse.slice(info.offset, info.offset + info.count * 6));
        const colors = new Uint8Array(this.data.sparse, info.offset + info.count * 6, info.count * 3);
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3, true));
        geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3, true));
        this.sparsePoints = new THREE.Points(geometry, new THREE.ShaderMaterial({
          vertexShader: SPARSE_VERTEX, fragmentShader: SPARSE_FRAGMENT,
          uniforms: {
            uSize: { value: 2 }, uRange: { value: this.data.meta.sparseRange }, uFade: { value: 1 },
            uFlat: { value: new THREE.Color(0x26303f) }, uUseFlat: { value: info.colourless ? 1 : 0 },
          },
        }));
        this.sparsePoints.frustumCulled = false;
        this.scene.add(this.sparsePoints);
      }
    }
    if (this.sparsePoints) this.sparsePoints.material.uniforms.uFade.value = fade;
    this.apply();
  }

  apply() {
    if (!this.data || !this.points) return;
    const { a, b, mix } = this.state, s = this.settings, ratio = this.renderer.getPixelRatio();
    const uniforms = this.points.material.uniforms;
    uniforms.uA.value = a;
    uniforms.uB.value = b;
    uniforms.uMix.value = mix;
    uniforms.uSize.value = s.pointSize * ratio;
    uniforms.uTintAmount.value = s.tint;
    uniforms.uFade.value = s.fade;
    this.points.visible = s.dense && s.fade > 0.004;
    if (this.sparsePoints) this.sparsePoints.material.uniforms.uSize.value = Math.max(2, s.pointSize * 1.15) * ratio;
    this.cones.visible = s.cones;
    if (s.cones) this.updateCones();
    this.invalidate();
  }

  /** The blended 3x4 matrix of a view, or null when neither set has that camera. */
  matrixOf(view, out) {
    const { a, b, mix } = this.state, views = this.data.meta.nViews;
    const validA = this.valid[a * views + view], validB = this.valid[b * views + view];
    if (!validA && !validB) return null;
    const t = !validA ? 1 : !validB ? 0 : mix;
    const offsetA = (a * views + view) * 12, offsetB = (b * views + view) * 12;
    for (let i = 0; i < 12; i++) out[i] = this.matrices[offsetA + i] * (1 - t) + this.matrices[offsetB + i] * t;
    return out;
  }

  updateCones() {
    const { meta } = this.data, { a, b, mix } = this.state, views = meta.nViews;
    const size = meta.coneSize * this.settings.coneSize;
    const m = new Float64Array(12), corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]], corner = new Float64Array(12);
    const setA = meta.sets[a], setB = meta.sets[b];
    const flat = (set) => (set.kind === "ff" || set.kind === "layout" ? [217, 100, 58] : set.kind === "gt" ? [70, 76, 88] : set.kind === "ours" || set.kind === "step" ? [47, 85, 151] : [120, 96, 150]);
    const flatA = flat(setA), flatB = flat(setB);
    this.conePositions.fill(0);
    for (let v = 0; v < views; v++) {
      if (!this.matrixOf(v, m)) continue;
      const cx = m[3], cy = m[7], cz = m[11];
      const [tx, ty] = meta.views[v].tan;
      // Length of the optical axis after the matrix, to give every cone the same size.
      const depth = Math.hypot(m[2], m[6], m[10]) || 1;
      for (let k = 0; k < 4; k++) {
        const x = corners[k][0] * tx, y = corners[k][1] * ty;
        corner[k * 3] = cx + (m[0] * x + m[1] * y + m[2]) / depth * size;
        corner[k * 3 + 1] = cy + (m[4] * x + m[5] * y + m[6]) / depth * size;
        corner[k * 3 + 2] = cz + (m[8] * x + m[9] * y + m[10]) / depth * size;
      }
      let color;
      if (this.settings.tint > 0.5 && this.viewColors?.[v]) {
        color = this.viewColors[v];
      } else if (this.settings.colorByError) {
        const errA = setA.err[v], errB = setB.err[v];
        const err = errA < 0 || errB < 0 ? -1 : Math.exp(Math.log(Math.max(errA, 0.01)) * (1 - mix) + Math.log(Math.max(errB, 0.01)) * mix);
        color = errorColor(err);
      } else {
        color = flatA.map((value, i) => value * (1 - mix) + flatB[i] * mix);
      }
      const base = v * 48;
      // Line colours are linear; the ramp is given in sRGB. Once per view (large scenes have thousands of cameras).
      const red = (color[0] / 255) ** 2.2, green = (color[1] / 255) ** 2.2, blue = (color[2] / 255) ** 2.2;
      const put = (index, x, y, z) => {
        this.conePositions[base + index * 3] = x;
        this.conePositions[base + index * 3 + 1] = y;
        this.conePositions[base + index * 3 + 2] = z;
        this.coneColors[base + index * 3] = red;
        this.coneColors[base + index * 3 + 1] = green;
        this.coneColors[base + index * 3 + 2] = blue;
      };
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) % 4;
        put(k * 4, cx, cy, cz);
        put(k * 4 + 1, corner[k * 3], corner[k * 3 + 1], corner[k * 3 + 2]);
        put(k * 4 + 2, corner[k * 3], corner[k * 3 + 1], corner[k * 3 + 2]);
        put(k * 4 + 3, corner[next * 3], corner[next * 3 + 1], corner[next * 3 + 2]);
      }
    }
    this.cones.geometry.attributes.position.needsUpdate = true;
    this.cones.geometry.attributes.color.needsUpdate = true;
  }
}
