import Lenis from 'lenis';
import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LinearMipmapLinearFilter,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { MARK } from '../mark';

export interface FileFact {
  text: string;
  sensitive: boolean;
}

export interface FileTopic {
  label: string;
  facts: readonly FileFact[];
}

interface Pose {
  x: number;
  y: number;
  s: number;
  rx: number;
  ry: number;
  open: number;
  spread: number;
  depth: number;
  focus: number;
}

/** Frame-exact hooks for recording the page (`?rec`): the recorder sets the clock, scroll and pointer. */
type RecWindow = Window & {
  __frame?: (sec: number, scrollY: number, px: number, py: number) => void;
  __ready?: boolean;
};

// The mark is W wide in scene units: the 1632 x 1000 box of the path.
const W = 2.4;
const H = (W * 1000) / 1632.1;
const OPEN_END = 2.6;
const REVEAL_AT = 1.85;
const POSE_KEYS = ['x', 'y', 's', 'rx', 'ry', 'open', 'spread', 'depth', 'focus'] as const;

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const smooth = (t: number) => t * t * (3 - 2 * t);
const seeded = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const lerpPose = (a: Pose, b: Pose, t: number): Pose => {
  const out = { ...a };
  for (const key of POSE_KEYS) out[key] = mix(a[key], b[key], t);
  return out;
};

// The file prints its specifics (names, places, numbers) as bars, and a special-category fact as one solid bar.
function printed(fact: FileFact): string {
  if (fact.sensitive) return '█'.repeat(fact.text.length);
  return fact.text.replace(/\d+|(?<=\s)\p{Lu}[\p{L}'-]*/gu, (match) => '█'.repeat(match.length));
}

/**
 * One texture, three channels. R: the file's lines clipped to the mark. G: the same lines in full, with
 * repeats dimmed, so the open file shows how much each topic really holds. B: the mark itself.
 */
function drawFile(topics: readonly FileTopic[], rowTopic: readonly number[], width: number) {
  const rowCount = rowTopic.length;
  const height = Math.round((width * 1000) / 1632.1);
  const rowPx = height / rowCount;
  const fs = Math.round(rowPx * 0.64);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('No 2D canvas.');
  g.fillStyle = '#000';
  g.fillRect(0, 0, width, height);
  g.globalCompositeOperation = 'lighter';
  const k = width / 1632.1;
  const path = new Path2D(MARK);
  const toMark = () => g.setTransform(k, 0, 0, k, 0, -316 * k);

  g.save();
  toMark();
  g.fillStyle = '#00f';
  g.fill(path, 'evenodd');
  g.restore();

  const texts = topics.map((topic) => topic.facts.map(printed));
  const bold = `700 ${fs}px "Intel One Mono"`;
  const regular = `500 ${fs}px "Intel One Mono"`;
  g.font = bold;
  const labelW = Math.max(...topics.map((topic) => g.measureText(topic.label).width));

  const lines = (color: string, dimRepeats: boolean) => {
    g.fillStyle = color;
    g.textBaseline = 'middle';
    const next = topics.map(() => 0); // the fact each topic's next line starts with
    rowTopic.forEach((c, i) => {
      const facts = texts[c] ?? [];
      const y = (i + 0.5) * rowPx;
      let x = rowPx * 0.5;
      g.globalAlpha = 1;
      g.font = bold;
      g.fillText(topics[c]?.label ?? '', x, y);
      x += labelW + fs * 1.2;
      g.font = regular;
      const cw = g.measureText('0').width;
      let p = next[c] ?? 0;
      while (x < width && facts.length > 0) {
        const alpha = dimRepeats && p >= facts.length ? 0.55 : 1;
        for (const part of (facts[p % facts.length] ?? '').split(/(█+)/)) {
          if (!part) continue;
          if (part[0] === '█') {
            g.globalAlpha = alpha * 0.92;
            g.fillRect(x, y - fs * 0.36, part.length * cw, fs * 0.72);
            x += part.length * cw;
          } else {
            g.globalAlpha = alpha;
            g.fillText(part, x, y);
            x += g.measureText(part).width;
          }
        }
        if (x > width) break; // cut at the edge, so the next line starts with it whole
        p++;
        g.globalAlpha = 0.38 * alpha;
        g.fillText('  ·  ', x, y);
        x += g.measureText('  ·  ').width;
      }
      next[c] = p;
    });
    g.globalAlpha = 1;
  };
  lines('#0f0', true);
  g.save();
  toMark();
  g.clip(path, 'evenodd');
  g.setTransform(1, 0, 0, 1, 0, 0);
  lines('#f00', false);
  g.restore();
  return canvas;
}

// One strip per line of the file, each at its own depth and scaled so that, seen straight on, the strips
// line up into the mark again. Turn it and the lines come apart.
function fileGeometry(rowTopic: readonly number[]) {
  const rowCount = rowTopic.length;
  const rowH = H / rowCount;
  const pos: number[] = [];
  const uv: number[] = [];
  const aRow: number[] = [];
  const aRowY: number[] = [];
  const aDepth: number[] = [];
  const aSlide: number[] = [];
  const aCat: number[] = [];
  const index: number[] = [];
  rowTopic.forEach((c, i) => {
    const y1 = H / 2 - i * rowH;
    const y0 = y1 - rowH;
    const v1 = 1 - i / rowCount;
    const v0 = 1 - (i + 1) / rowCount;
    const depth = 0.62 * (seeded(i) * 2 - 1) + 0.38 * Math.sin(i * 0.57);
    const slide = seeded(i + 99) * 2 - 1;
    pos.push(-W / 2, y0, 0, W / 2, y0, 0, W / 2, y1, 0, -W / 2, y1, 0);
    uv.push(0, v0, 1, v0, 1, v1, 0, v1);
    for (let q = 0; q < 4; q++) {
      aRow.push(i);
      aRowY.push((y0 + y1) / 2);
      aDepth.push(depth);
      aSlide.push(slide);
      aCat.push(c);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geo.setAttribute('aRow', new Float32BufferAttribute(aRow, 1));
  geo.setAttribute('aRowY', new Float32BufferAttribute(aRowY, 1));
  geo.setAttribute('aDepth', new Float32BufferAttribute(aDepth, 1));
  geo.setAttribute('aSlide', new Float32BufferAttribute(aSlide, 1));
  geo.setAttribute('aCat', new Float32BufferAttribute(aCat, 1));
  geo.setIndex(index);
  return geo;
}

const VERTEX = /* glsl */ `
  attribute float aRow, aRowY, aDepth, aSlide, aCat;
  uniform vec3 uCam;
  uniform float uRows, uDepth, uFar, uSlideFar, uScan, uSpread, uTime, uActive, uFocus;
  varying vec2 vUv;
  varying float vCat, vZ;
  void main() {
    // a line locks into place once the scan has passed it
    float lock = clamp((uScan * (uRows + 3.0) - aRow) / 3.0, 0.0, 1.0);
    lock = lock * lock * (3.0 - 2.0 * lock);
    vec3 p = position;
    p.y = aRowY * uSpread + (position.y - aRowY);
    p.x += aSlide * uSlideFar * (1.0 - lock);
    float z = aDepth * mix(uFar, uDepth, lock) + sin(uTime * 0.7 + aRow * 0.45) * 0.015;
    float on = 1.0 - step(0.5, abs(aCat - uActive));
    z += on * uFocus * 0.42;
    p.x -= on * uFocus * 0.1;
    // scale each line about the eye, so from the front every depth projects onto the same mark
    p = uCam + ((uCam.z - z) / uCam.z) * (vec3(p.xy, 0.0) - uCam);
    vUv = uv;
    vCat = aCat;
    vZ = z;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uTex;
  uniform vec3 uInk, uMute, uHot;
  uniform float uScan, uOpen, uFill, uFocus, uActive, uAlpha, uRows;
  varying vec2 vUv;
  varying float vCat, vZ;
  void main() {
    vec4 s = texture2D(uTex, vUv);
    float ink = mix(s.r, s.g, uOpen);
    float scanV = 1.0 - uScan * (uRows + 3.0) / uRows;
    float printed = smoothstep(scanV - 0.004, scanV + 0.004, vUv.y);
    float a = (ink + s.b * uFill * (1.0 - uOpen)) * mix(0.1, 1.0, printed);
    a *= clamp(1.0 + vZ * 0.22, 0.55, 1.0) * uAlpha;
    float on = 1.0 - step(0.5, abs(vCat - uActive));
    vec3 col = mix(uInk, uMute, uFocus * (1.0 - on));
    a *= mix(1.0, 0.55, uFocus * (1.0 - on));
    float hot = exp(-abs(vUv.y - scanV) * 140.0) * step(uScan, 0.999);
    col = mix(col, uHot, hot);
    a = max(a, ink * hot);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }`;

const SCAN_FRAGMENT = /* glsl */ `
  uniform float uO;
  uniform vec3 uHot;
  varying vec2 vUv;
  void main() {
    float d = (vUv.y - 0.5) * 2.0;
    float x = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
    float a = (exp(-d * d * 900.0) + exp(-d * d * 14.0) * 0.18) * x * uO;
    gl_FragColor = vec4(uHot * a, a);
    #include <colorspace_fragment>
  }`;

function find<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`The home page has no ${selector}.`);
  return el;
}

/**
 * Draws the mark out of Sam's file behind the home page and runs its opening and scroll story.
 * Returns a stop function that removes everything it added.
 */
export function startScene(topics: readonly FileTopic[], main: HTMLElement): () => void {
  const body = document.body;
  const params = new URLSearchParams(location.search);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const holdParam = params.get('t'); // freezes the opening clock, for frame checks
  const hold = holdParam === null ? null : Number.parseFloat(holdParam);
  const rec = params.has('rec');

  // Without WebGL 2 (switched off, a blocklisted GPU, iOS Lockdown Mode) the page lays out flat, with a still mark.
  const flat = () => {
    body.classList.add('flat');
    body.classList.remove('opening');
    return () => body.classList.remove('flat');
  };
  // Asked on a throwaway canvas first, so a missing WebGL doesn't make three.js log errors.
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) return flat();
  probe.getExtension('WEBGL_lose_context')?.loseContext();

  const canvas = document.createElement('canvas');
  canvas.className = 'stage';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    return flat();
  }
  body.prepend(canvas);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = SRGBColorSpace;

  // At least two lines per topic, then one per fact, so the mark's share of each topic is the file's.
  const rowTopic = topics.flatMap((topic, c) =>
    Array.from({ length: Math.max(2, topic.facts.length) }, () => c),
  );
  const rowCount = rowTopic.length;
  const big = Math.min(window.screen.width, window.screen.height) > 700;
  const texture = new CanvasTexture(
    drawFile(topics, rowTopic, Math.min(big ? 4096 : 2048, renderer.capabilities.maxTextureSize)),
  );
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.minFilter = LinearMipmapLinearFilter;

  const U = {
    uTex: { value: texture },
    uInk: { value: new Color('#ffe600') },
    uMute: { value: new Color('#6b6d67') },
    uHot: { value: new Color('#fffbe6') },
    uRows: { value: rowCount },
    uCam: { value: new Vector3(0, 0, 7) },
    uDepth: { value: 0.3 },
    uFar: { value: 1.2 },
    uSlideFar: { value: 0.45 },
    uScan: { value: 1 },
    uSpread: { value: 1 },
    uOpen: { value: 0 },
    uFill: { value: 0.1 },
    uFocus: { value: 0 },
    uActive: { value: -1 },
    uAlpha: { value: 1 },
    uTime: { value: 0 },
  };
  const geo = fileGeometry(rowTopic);
  const mat = new ShaderMaterial({
    uniforms: U,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  const scanGeo = new PlaneGeometry(W * 1.08, 0.09);
  const scanMat = new ShaderMaterial({
    uniforms: { uO: { value: 0 }, uHot: U.uHot },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader:
      'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: SCAN_FRAGMENT,
  });
  const scanO = scanMat.uniforms.uO as { value: number };

  const scene = new Scene();
  const camera = new PerspectiveCamera(24, 1, 0.1, 60);
  camera.position.set(0, 0, 9);
  const root = new Group();
  scene.add(root);
  const file = new Mesh(geo, mat);
  file.frustumCulled = false;
  root.add(file);
  const scan = new Mesh(scanGeo, scanMat);
  root.add(scan);
  renderer.initTexture(texture);

  // page measurements: the hero spot comes from the layout, the rest are screen fractions
  const hero = find<HTMLElement>(main, '.hero');
  const side = find<HTMLElement>(main, '.side');
  const line2 = find<HTMLElement>(main, '.hero h1 .line + .line');
  const proof = find<HTMLElement>(main, '.proof');
  const fileEl = find<HTMLElement>(main, '.file');
  const fileCopy = find<HTMLElement>(main, '.file-copy');
  const keepEl = find<HTMLElement>(main, '.keep');
  const keepCopy = find<HTMLElement>(main, '.keep-copy');
  const rowsEl = [...main.querySelectorAll<HTMLElement>('.rows li')];
  const visH = 2 * camera.position.z * Math.tan(MathUtils.degToRad(camera.fov / 2));
  let fileTop = 0;
  let fileH = 1;
  let keepTop = 0;
  let keepH = 1;
  // when "Keep yours." fades in, as [start, length] in the keep section's progress
  let keepIn: [number, number] = [0.35, 0.45];
  // a screen too short to pin the file (a phone on its side) gets the flat page until it grows again
  let short = false;
  let poses: { rest: Pose; file: Pose; keep: Pose; present: Pose };

  // a box on screen (px) -> where the mark sits and how big, on the z = 0 plane
  const spot = (cx: number, cy: number, bw: number, bh: number, extra: Partial<Pose> = {}): Pose => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const visW = visH * (w / h);
    return {
      x: (cx / w - 0.5) * visW,
      y: -(cy / h - 0.5) * visH,
      s: Math.min((bw / w) * visW, (bh / h) * visH * (W / H)) / W,
      rx: 0,
      ry: 0,
      open: 0,
      spread: 1,
      depth: 0.3,
      focus: 0,
      ...extra,
    };
  };
  const docTop = (el: HTMLElement) => el.getBoundingClientRect().top + window.scrollY;
  function measure() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    short = h < 500;
    body.classList.toggle('flat', short);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fileTop = docTop(fileEl);
    fileH = fileEl.offsetHeight;
    keepTop = docTop(keepEl);
    keepH = keepEl.offsetHeight;
    const pad = Number.parseFloat(getComputedStyle(hero).paddingLeft); // the page edge
    const cw = w - pad * 2; // the content box between the edges
    const at = (f: number) => pad + cw * f;
    const wide = w > 860;
    // on a phone the copy scrolls in over the spot the mark settles on, so it waits until it is nearly in place
    keepIn = wide ? [0.35, 0.45] : [0.88, 0.12];
    side.style.top = wide ? `${docTop(line2) - docTop(hero) + 6}px` : '';
    const top = side.getBoundingClientRect().bottom + window.scrollY + (wide ? 40 : 28);
    const bottom = (wide ? docTop(hero) + hero.offsetHeight : docTop(proof)) - (wide ? 30 : 22);
    const bh = Math.max(80, bottom - top);
    // beside the proof list, never over it (860-1000 px wide windows)
    const free = w - pad - (proof.getBoundingClientRect().right + 32);
    const bw = wide ? Math.min(cw * 0.554, bh * (W / H), Math.max(1, free)) : cw;
    // the rest spot is where the mark sits with the page at the top; a short desktop window has no room for it under
    // the copy, so there it waits at a speck's size (not 0: the shader divides by it) and grows in as the page scrolls
    const rest = spot(
      wide ? w - pad - bw / 2 : w / 2,
      top + bh / 2,
      bw,
      bh,
      wide && bottom - top < 100 ? { s: 0.001 } : {},
    );
    poses = wide
      ? {
          rest,
          file: spot(at(0.724), h * 0.5, cw * 0.47, h * 0.62, {
            ry: -0.42,
            rx: 0.06,
            open: 1,
            spread: 1.28,
            depth: 0.22,
            focus: 1,
          }),
          keep: spot(at(0.734), h * 0.5, cw * 0.447, h * 0.5, { depth: 0 }),
          present: spot(w / 2, h * 0.5, cw * 0.53, h * 0.52),
        }
      : {
          rest,
          file: spot(w / 2, h * 0.885, w * 0.8, h * 0.14, {
            ry: -0.3,
            rx: 0.1,
            open: 1,
            spread: 1.2,
            depth: 0.2,
            focus: 1,
          }),
          keep: spot(w / 2, h * 0.76, w * 0.78, h * 0.26, { depth: 0 }),
          present: spot(w / 2, h * 0.46, w * 0.86, h * 0.3),
        };
  }
  measure();
  window.addEventListener('resize', measure);

  // smooth wheel, held still until the mark has been drawn
  const lenis = rec || reduce ? null : new Lenis({ lerp: 0.085, wheelMultiplier: 0.95 });
  lenis?.stop();

  // the opening clock: any input plays the rest at 5x, so nothing ever cuts
  let oc = reduce ? OPEN_END : 0;
  let speed = 1;
  let revealedAt = -1;
  const hurry = () => {
    speed = 5;
  };
  const INPUTS = ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const;
  for (const name of INPUTS) window.addEventListener(name, hurry, { passive: true });

  let mx = 0;
  let my = 0;
  let tx = 0;
  let ty = 0;
  const onPointer = (event: PointerEvent) => {
    mx = (event.clientX / window.innerWidth) * 2 - 1;
    my = (event.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener('pointermove', onPointer);

  let last = 0;
  let active = -1;
  let focusCat = -1;
  let cleared = false;
  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    lenis?.raf(now);
    const t = now / 1000;
    U.uTime.value = reduce ? 0 : t;

    if (hold !== null) oc = hold;
    else if (short) oc = OPEN_END;
    else if (oc < OPEN_END) oc = Math.min(OPEN_END, oc + dt * speed);
    if (revealedAt < 0 && oc >= REVEAL_AT) {
      revealedAt = t;
      body.classList.add('revealing');
      body.classList.remove('opening');
      lenis?.start();
    }
    // the reveal's transitions belong to the reveal only; after it, the nav keeps its own
    if (revealedAt >= 0 && t - revealedAt > 1.7) body.classList.remove('revealing');

    // scroll progress
    const vh = window.innerHeight;
    const y = window.scrollY;
    const pe = clamp((y - (fileTop - vh)) / vh); // the file coming up
    const p2 = clamp((y - fileTop) / Math.max(1, fileH - vh)); // reading the pinned file
    const p3 = clamp((y - (keepTop - vh)) / vh); // your copy
    const out = Math.max(0, y - (keepTop + keepH - vh)); // px the copy has scrolled away

    // reading the file: one topic at a time, on the page and in the mark
    const inFile = !short && pe > 0.98 && p3 < 0.02;
    const idx = inFile ? Math.min(topics.length - 1, Math.floor(p2 * topics.length)) : -1;
    if (idx !== active) {
      active = idx;
      rowsEl.forEach((row, i) => {
        row.classList.toggle('on', i === idx);
      });
    }
    if (idx >= 0) focusCat = idx;
    U.uActive.value = focusCat;
    fileCopy.style.opacity = String(clamp((pe - 0.55) / 0.35) * (1 - clamp(p3 / 0.5)));
    keepCopy.style.opacity = String(clamp((p3 - keepIn[0]) / keepIn[1]));

    // once the copy has gone, the mark has too: stop drawing
    if (short || out > vh * 1.2) {
      if (!cleared) {
        renderer.clear();
        cleared = true;
      }
      return;
    }
    cleared = false;

    let pose = lerpPose(poses.rest, poses.file, inOut(pe));
    pose = lerpPose(pose, poses.keep, inOut(p3));
    pose = lerpPose(poses.present, pose, inOut(clamp((oc - 1.45) / 0.8)));
    pose.y += out * (visH / vh); // leaves with the page, not on its own

    // the opening: the lines float apart, the scan passes, each line locks into the mark
    const turn = 1 - inOut(clamp((oc - 0.05) / 1.9));
    U.uScan.value = smooth(clamp((oc - 0.2) / 1.45));
    U.uAlpha.value = smooth(clamp(oc / 0.35));
    const sv = 1 - (U.uScan.value * (rowCount + 3)) / rowCount;
    scan.position.y = (sv - 0.5) * H;
    scanO.value = clamp(U.uScan.value / 0.04) * clamp((1 - U.uScan.value) / 0.12) * 0.9;
    scan.visible = scanO.value > 0.002;

    // pointer turn, eased, and a slow drift so it never sits dead still
    const k = reduce ? 0 : 1;
    tx += (mx * 0.12 * k - tx) * Math.min(1, dt * 2.6);
    ty += (my * 0.06 * k - ty) * Math.min(1, dt * 2.6);
    root.position.set(pose.x, pose.y, 0);
    root.rotation.set(0, 0, 0);
    root.rotateX(pose.rx + ty + turn * 0.2 + Math.sin(t * 0.43) * 0.02 * k);
    root.rotateY(pose.ry + tx + turn * 0.65 + Math.sin(t * 0.57) * 0.05 * k);
    root.scale.setScalar(pose.s);
    U.uCam.value.set(-pose.x / pose.s, -pose.y / pose.s, camera.position.z / pose.s);
    U.uDepth.value = pose.depth;
    U.uSpread.value = pose.spread;
    U.uOpen.value = pose.open;
    U.uFocus.value = pose.focus;
    renderer.render(scene, camera);
  };

  const hooks = window as RecWindow;
  if (rec) {
    const seen = new WeakMap<Animation, number>();
    hooks.__frame = (sec, scrollY, px, py) => {
      mx = px;
      my = py;
      window.scrollTo(0, scrollY);
      tick(sec * 1000);
      for (const animation of document.getAnimations()) {
        if (!seen.has(animation)) seen.set(animation, sec);
        animation.pause();
        animation.currentTime = (sec - (seen.get(animation) ?? sec)) * 1000;
      }
    };
    hooks.__ready = true;
  } else {
    last = performance.now();
    renderer.setAnimationLoop(tick);
  }

  return () => {
    renderer.setAnimationLoop(null);
    lenis?.destroy();
    window.removeEventListener('resize', measure);
    window.removeEventListener('pointermove', onPointer);
    for (const name of INPUTS) window.removeEventListener(name, hurry);
    delete hooks.__frame;
    delete hooks.__ready;
    geo.dispose();
    mat.dispose();
    scanGeo.dispose();
    scanMat.dispose();
    texture.dispose();
    renderer.dispose();
    canvas.remove();
    body.classList.remove('flat');
  };
}
