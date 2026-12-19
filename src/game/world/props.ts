import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Small procedural prop library. Geometries carry vertex colours so most props share one material. */

const tmpColor = new THREE.Color();

export function colored(g: THREE.BufferGeometry, color: string | number, jitter = 0): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const n = ng.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  tmpColor.set(color);
  if (jitter) tmpColor.offsetHSL(0, 0, (Math.random() - 0.5) * jitter);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = tmpColor.r;
    arr[i * 3 + 1] = tmpColor.g;
    arr[i * 3 + 2] = tmpColor.b;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (!ng.getAttribute('uv')) ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return ng;
}

export function place(g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, s = 1): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(s, s, s),
  );
  return g.clone().applyMatrix4(m);
}

const box = (w: number, h: number, d: number, c: string, x = 0, y = 0, z = 0, ry = 0) => place(colored(new THREE.BoxGeometry(w, h, d), c), x, y + h / 2, z, ry);
const cyl = (rt: number, rb: number, h: number, c: string, x = 0, y = 0, z = 0, seg = 10) => place(colored(new THREE.CylinderGeometry(rt, rb, h, seg), c), x, y + h / 2, z);

function merge(list: THREE.BufferGeometry[]) {
  return mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

// ----- repeated props (instanced) -----
let _streetlight: { pole: THREE.BufferGeometry; lamp: THREE.BufferGeometry } | null = null;
export function streetlightGeom() {
  if (_streetlight) return _streetlight;
  const pole = merge([
    cyl(0.07, 0.11, 9, '#8d9399'),
    place(colored(new THREE.BoxGeometry(0.08, 0.08, 2.2), '#8d9399'), 0, 8.9, 1.0),
    cyl(0.2, 0.2, 0.4, '#6f7479'),
  ]);
  const lamp = place(colored(new THREE.BoxGeometry(0.35, 0.12, 0.7), '#fff1c4'), 0, 8.8, 2.0);
  _streetlight = { pole, lamp };
  return _streetlight;
}

// ----- vegetation -----
function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/** Irregular foliage blob with soft "volume" normals (lit like a canopy, not like facets). */
function foliageBlob(cx: number, cy: number, cz: number, r: number, crownC: THREE.Vector3, base: THREE.Color, opts: { flowers?: THREE.Color; flowerAmt?: number; squashY?: number; seed: number }) {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const v = new THREE.Vector3(), d = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 0.78 + hash3(Math.round(v.x * 50), Math.round(v.y * 50), Math.round(v.z * 50) + opts.seed) * 0.42;
    v.multiplyScalar(k);
    v.y *= opts.squashY ?? 0.85;
    v.x += cx;
    v.y += cy;
    v.z += cz;
    pos.setXYZ(i, v.x, v.y, v.z);
    d.copy(v).sub(crownC).normalize();
    d.y = d.y * 0.8 + 0.25;
    d.normalize();
    nor.set([d.x, d.y, d.z], i * 3);
    // darker underneath and inside, sun-bleached on top
    const up = THREE.MathUtils.clamp((v.y - crownC.y) / (r * 1.6) * 0.5 + 0.5, 0, 1);
    c.copy(base).multiplyScalar(0.5 + 0.65 * up);
    const hv = hash3(i, opts.seed, 3.1);
    c.offsetHSL((hv - 0.5) * 0.03, 0, (hv - 0.5) * 0.06);
    if (opts.flowers && hash3(Math.round(v.x * 3), Math.round(v.y * 3), Math.round(v.z * 3)) < (opts.flowerAmt ?? 0.4) * (0.4 + up)) c.copy(opts.flowers).multiplyScalar(0.7 + 0.4 * up);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function branch(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r0: number, r1: number, color: string) {
  const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
  const g = colored(new THREE.CylinderGeometry(r1, r0, len, 7), color);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0).normalize());
  g.applyQuaternion(q);
  g.translate(x0, y0, z0);
  return g;
}

function broadTree(seed: number, leaf: string, flowers?: string) {
  const parts: THREE.BufferGeometry[] = [];
  const bark = '#5e4d3b';
  const trunkH = 2.4 + hash3(seed, 1, 1) * 0.6;
  parts.push(branch(0, 0, 0, 0.1, trunkH, 0.05, 0.17, 0.11, bark));
  const crownC = new THREE.Vector3(0, trunkH + 1.25, 0);
  const base = new THREE.Color(leaf), fl = flowers ? new THREE.Color(flowers) : undefined;
  for (let b = 0; b < 3; b++) {
    const a = (b / 3) * Math.PI * 2 + seed;
    parts.push(branch(0.1, trunkH - 0.3, 0.05, Math.cos(a) * 0.9, trunkH + 0.7, Math.sin(a) * 0.9, 0.08, 0.04, bark));
  }
  const blobs = 5;
  for (let i = 0; i < blobs; i++) {
    const a = (i / blobs) * Math.PI * 2 + hash3(seed, i, 2) * 0.8;
    const rr = i === 0 ? 0 : 1.2 + hash3(seed, i, 3) * 0.6;
    const y = crownC.y + (i === 0 ? 0.45 : (hash3(seed, i, 4) - 0.55) * 0.9);
    const r = i === 0 ? 1.8 : 1.15 + hash3(seed, i, 5) * 0.45;
    parts.push(foliageBlob(Math.cos(a) * rr, y, Math.sin(a) * rr, r, crownC, base, { flowers: fl, flowerAmt: 0.45, seed: seed * 10 + i }));
  }
  return merge(parts);
}

function columnarTree(seed: number) {
  // conocarpus — the dense, upright hedge-tree planted all over Karachi
  const parts: THREE.BufferGeometry[] = [branch(0, 0, 0, 0, 1.2, 0, 0.13, 0.1, '#5a4a3a')];
  const crownC = new THREE.Vector3(0, 3.4, 0);
  const base = new THREE.Color('#3f5a2c');
  for (let i = 0; i < 4; i++) {
    const y = 1.7 + i * 1.05;
    const r = 1.05 - Math.abs(i - 1.5) * 0.14;
    parts.push(foliageBlob(Math.cos(i * 2.3) * 0.2, y, Math.sin(i * 2.3) * 0.2, r, crownC, base, { squashY: 1.0, seed: seed * 10 + i }));
  }
  return merge(parts);
}

let _trees: THREE.BufferGeometry[] | null = null;
/** Street tree variants: neem, gulmohar (flame tree, in bloom), conocarpus. */
export function treeGeoms() {
  if (!_trees) _trees = [broadTree(1, '#4d6b2f'), broadTree(2, '#557a2c', '#d2401b'), columnarTree(3), broadTree(4, '#5b7436')];
  return _trees;
}
export function treeGeom() {
  return treeGeoms()[0];
}

/** One drooping, V-folded palm frond (double sided via mirrored faces). */
function frond(len: number, width: number, droop: number, yaw: number, lift: number, baseY: number, x0: number) {
  const segs = 6;
  const pos: number[] = [];
  const col: number[] = [];
  const pts: { x: number; y: number; z: number; w: number }[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = lift - droop * t * t;
    const s = t * len;
    pts.push({ x: Math.cos(ang) * s, y: Math.sin(ang) * s * 0.9, z: 0, w: width * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.08)) });
  }
  // integrate the curve so length is preserved
  let cx = 0, cy = 0;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const ang = lift - droop * t * t;
    cx += Math.cos(ang) * (len / segs);
    cy += Math.sin(ang) * (len / segs);
    pts[i].x = cx;
    pts[i].y = cy;
  }
  pts[0].x = pts[0].y = 0;
  const dark = new THREE.Color('#2f4f22'), light = new THREE.Color('#6b8a3a');
  const c = new THREE.Color();
  const push = (x: number, y: number, z: number, t: number, edge: number) => {
    pos.push(x, y, z);
    c.copy(dark).lerp(light, 0.3 + t * 0.5 + edge * 0.2);
    col.push(c.r, c.g, c.b);
  };
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[i + 1];
    const ta = i / segs, tb = (i + 1) / segs;
    const fold = 0.35; // leaflets droop below the midrib
    for (const side of [-1, 1]) {
      const ea = { x: a.x, y: a.y - a.w * fold, z: side * a.w }, eb = { x: b.x, y: b.y - b.w * fold, z: side * b.w };
      // top face
      const tri = (p: typeof ea, q: typeof ea, r: typeof ea, tp: number, tq: number, tr: number, ep: number, eq: number, er: number) => {
        push(p.x, p.y, p.z, tp, ep); push(q.x, q.y, q.z, tq, eq); push(r.x, r.y, r.z, tr, er);
        push(p.x, p.y, p.z, tp, ep); push(r.x, r.y, r.z, tr, er); push(q.x, q.y, q.z, tq, eq);
      };
      tri(a, b, eb, ta, tb, tb, 0, 0, 1);
      tri(a, eb, ea, ta, tb, ta, 0, 1, 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  g.rotateY(yaw);
  g.translate(x0, baseY, 0);
  return g;
}

let _palm: THREE.BufferGeometry | null = null;
/** Coconut / date palm: curved, ringed trunk and a crown of drooping folded fronds. */
export function palmGeom() {
  if (_palm) return _palm;
  const parts: THREE.BufferGeometry[] = [];
  const segs = 10;
  for (let i = 0; i < segs; i++) {
    const r0 = 0.2 - i * 0.008, r1 = 0.2 - (i + 1) * 0.008;
    const seg = colored(new THREE.CylinderGeometry(r1, r0, 0.86, 9), i % 2 ? '#7a6a52' : '#8b7a5e');
    parts.push(place(seg, (i * i) * 0.008, 0.43 + i * 0.84, 0, 0, 0, -0.012 * i));
  }
  const topX = segs * segs * 0.008, topY = segs * 0.84;
  for (let f = 0; f < 11; f++) {
    const yaw = (f / 11) * Math.PI * 2 + (f % 2) * 0.2;
    const lift = 0.55 + (f % 3) * 0.25;
    parts.push(frond(3.4 + (f % 4) * 0.25, 0.42, 1.9 + (f % 3) * 0.3, yaw, lift, topY, topX));
  }
  parts.push(place(colored(new THREE.SphereGeometry(0.32, 8, 6), '#5d4c33'), topX, topY - 0.1, 0));
  for (let k = 0; k < 5; k++) parts.push(place(colored(new THREE.SphereGeometry(0.12, 6, 5), '#6e5a2a'), topX + Math.cos(k * 1.3) * 0.28, topY - 0.35, Math.sin(k * 1.3) * 0.28));
  _palm = merge(parts);
  return _palm;
}

let _tank: THREE.BufferGeometry | null = null;
/** Black plastic rooftop water tank — a Karachi skyline staple. */
export function waterTankGeom() {
  if (_tank) return _tank;
  _tank = merge([cyl(0.55, 0.55, 1.1, '#1c1d20', 0, 0, 0, 12), cyl(0.2, 0.2, 0.12, '#2a2b2f', 0, 1.1, 0, 8)]);
  return _tank;
}

let _bump: THREE.BufferGeometry | null = null;
export function speedBumpGeom() {
  if (_bump) return _bump;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 10; i++) {
    const g = colored(new THREE.CylinderGeometry(0.45, 0.45, 0.5, 12, 1, false, 0, Math.PI), i % 2 ? '#e6c020' : '#1a1a1a');
    g.rotateZ(Math.PI / 2);
    g.rotateX(-Math.PI / 2);
    g.scale(1, 0.22, 1);
    parts.push(place(g, -2.25 + i * 0.5, 0, 0));
  }
  _bump = merge(parts); // 5 m wide, scaled per road
  return _bump;
}

export function signalPoleGeom() {
  return merge([
    cyl(0.08, 0.1, 4.2, '#3c3f44'),
    box(0.35, 1.05, 0.3, '#16181b', 0, 3.4, 0),
    box(0.5, 0.06, 0.4, '#16181b', 0, 4.45, 0),
  ]);
}

// ----- unique props (merged per chunk) -----
export function petrolStation(rng: () => number): THREE.BufferGeometry {
  const brand = ['#0b6b3a', '#c62828', '#f9a825', '#1565c0'][Math.floor(rng() * 4)];
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(14, 0.6, 9, '#f2f2f2', 0, 5.2, 0));
  parts.push(box(14.2, 0.35, 9.2, brand, 0, 5.05, 0));
  for (const [x, z] of [[-5, -3], [5, -3], [-5, 3], [5, 3]]) parts.push(box(0.4, 5.1, 0.4, '#d8d8d8', x, 0, z));
  for (const x of [-3.5, 0, 3.5]) {
    parts.push(box(0.6, 0.25, 3, '#cfcfcf', x, 0, 0));
    parts.push(box(0.5, 1.7, 0.8, brand, x, 0.25, -0.6));
    parts.push(box(0.5, 1.7, 0.8, brand, x, 0.25, 0.6));
  }
  parts.push(box(6, 3.4, 4, '#e9e4da', 0, 0, -8));
  parts.push(box(0.3, 7, 0.3, '#9e9e9e', 8.5, 0, 4));
  parts.push(box(1.6, 2.2, 0.3, brand, 8.5, 6, 4));
  return merge(parts);
}

export function mosque(rng: () => number): THREE.BufferGeometry {
  const domeCol = rng() < 0.5 ? '#2e7d4f' : '#f4f1ea';
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(12, 6, 12, '#efe9dc', 0, 0, 0));
  const dome = colored(new THREE.SphereGeometry(3.6, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), domeCol);
  parts.push(place(dome, 0, 6, 0));
  parts.push(cyl(0.08, 0.08, 1.4, '#d4af37', 0, 9.5, 0, 6));
  for (const [x, z] of [[6.5, 6.5], [-6.5, 6.5]]) {
    parts.push(cyl(0.65, 0.75, 16, '#efe9dc', x, 0, z, 10));
    parts.push(cyl(1.0, 1.0, 0.4, '#d9d2c2', x, 11, z, 10));
    parts.push(place(colored(new THREE.ConeGeometry(0.75, 2.4, 10), domeCol), x, 17.2, z));
  }
  return merge(parts);
}

/** Roadside chai dhaba: tarp canopy, counter with kettles, charpais and plastic chairs. */
export function chaiDhaba(rng: () => number): THREE.BufferGeometry {
  const tarp = ['#1565c0', '#c62828', '#2e7d32', '#f9a825'][Math.floor(rng() * 4)];
  const parts: THREE.BufferGeometry[] = [];
  const roof = colored(new THREE.BoxGeometry(6, 0.08, 4.5), tarp);
  parts.push(place(roof, 0, 2.7, 0, 0, 0.08));
  for (const [x, z] of [[-2.9, -2.1], [2.9, -2.1], [-2.9, 2.1], [2.9, 2.1]]) parts.push(box(0.08, 2.7, 0.08, '#8d8d8d', x, 0, z));
  parts.push(box(2.6, 1.0, 0.8, '#7b5b3a', 0, 0, -1.6));
  parts.push(cyl(0.25, 0.3, 0.45, '#b0b4b8', -0.7, 1.0, -1.6));
  parts.push(cyl(0.2, 0.25, 0.4, '#b0b4b8', 0.5, 1.0, -1.6));
  // charpai: wooden frame + woven top
  const charpai = (x: number, z: number, r: number) => {
    parts.push(place(colored(new THREE.BoxGeometry(1.0, 0.08, 1.9), '#c9a76a'), x, 0.45, z, r));
    for (const [dx, dz] of [[-0.45, -0.9], [0.45, -0.9], [-0.45, 0.9], [0.45, 0.9]]) {
      const c = Math.cos(r), s = Math.sin(r);
      parts.push(box(0.08, 0.45, 0.08, '#6d4c2f', x + dx * c + dz * s, 0, z - dx * s + dz * c));
    }
  };
  charpai(-1.6, 1.0, 0.2);
  charpai(1.5, 0.8, -0.3);
  for (let i = 0; i < 3; i++) {
    const col = ['#c62828', '#1565c0', '#2e7d32'][i];
    const x = -0.3 + i * 0.6;
    parts.push(box(0.45, 0.45, 0.45, col, x, 0, 2.2));
    parts.push(box(0.45, 0.4, 0.06, col, x, 0.45, 2.42));
  }
  return merge(parts);
}

/** Generic food / fruit stall (thela) with umbrella. */
export function foodStall(rng: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const top = ['#e53935', '#fb8c00', '#43a047', '#fdd835'];
  parts.push(box(1.8, 0.9, 1.0, '#8d6e63', 0, 0.3, 0));
  for (const x of [-0.7, 0.7]) parts.push(cyl(0.25, 0.25, 0.08, '#333', x, 0, 0.5, 10));
  for (let i = 0; i < 8; i++) parts.push(place(colored(new THREE.SphereGeometry(0.12, 6, 5), top[i % 4]), -0.7 + (i % 4) * 0.45, 1.3, -0.2 + Math.floor(i / 4) * 0.4));
  parts.push(cyl(0.03, 0.03, 2.4, '#ddd', 0, 0, 0, 6));
  parts.push(place(colored(new THREE.ConeGeometry(1.4, 0.6, 8), top[Math.floor(rng() * 4)]), 0, 2.6, 0));
  return merge(parts);
}

export function beachUmbrella(rng: () => number): THREE.BufferGeometry {
  return merge([
    cyl(0.03, 0.03, 2.3, '#eee', 0, 0, 0, 6),
    place(colored(new THREE.ConeGeometry(1.3, 0.5, 8), ['#e53935', '#1e88e5', '#fdd835', '#43a047'][Math.floor(rng() * 4)]), 0, 2.35, 0),
  ]);
}

/** Decorated beach camel (Sea View classic). */
export function camelGeom(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tan = '#b08a5a';
  const body = colored(new THREE.CapsuleGeometry(0.45, 1.1, 4, 8), tan);
  body.rotateZ(Math.PI / 2);
  parts.push(place(body, 0, 1.7, 0));
  parts.push(place(colored(new THREE.SphereGeometry(0.45, 8, 6), tan), 0, 2.15, 0));
  parts.push(place(colored(new THREE.BoxGeometry(1.0, 0.25, 1.0), '#c62828'), 0, 2.45, 0));
  const neck = colored(new THREE.CapsuleGeometry(0.16, 0.9, 3, 6), tan);
  neck.rotateZ(-0.7);
  parts.push(place(neck, 1.0, 2.2, 0));
  parts.push(place(colored(new THREE.CapsuleGeometry(0.15, 0.4, 3, 6), tan).rotateZ(Math.PI / 2), 1.45, 2.65, 0));
  for (const [x, z] of [[-0.6, -0.25], [-0.6, 0.25], [0.6, -0.25], [0.6, 0.25]]) parts.push(cyl(0.08, 0.1, 1.35, tan, x, 0, z, 6));
  return merge(parts);
}

/** Monument with N giant swords on a pedestal (Teen Talwar = 3, Do Talwar = 2). */
export function swordsMonument(n: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(cyl(9, 10, 1.2, '#cfc8b8', 0, 0, 0, 24));
  parts.push(cyl(5, 6, 2.2, '#e9e4d8', 0, 1.2, 0, 16));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const sword: THREE.BufferGeometry[] = [];
    const blade = colored(new THREE.ConeGeometry(0.9, 22, 4), '#f4f4f0');
    blade.scale(1, 1, 0.25);
    sword.push(place(blade, 0, 11 + 4.5, 0));
    sword.push(box(3.8, 0.6, 0.6, '#efe8d8', 0, 4.2, 0));
    sword.push(box(0.6, 3.8, 0.6, '#efe8d8', 0, 0, 0));
    const merged = merge(sword);
    parts.push(place(merged, Math.cos(a) * 2.2, 3.4, Math.sin(a) * 2.2, -a, 0, 0.12 * (n > 2 ? 1 : 0.6)));
  }
  return merge(parts);
}

export function pedestrianGeom(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const torso = new THREE.CapsuleGeometry(0.2, 0.55, 4, 8);
  torso.translate(0, 1.15, 0);
  parts.push(colored(torso, '#ffffff'));
  const head = new THREE.SphereGeometry(0.13, 10, 8);
  head.translate(0, 1.68, 0);
  parts.push(colored(head, '#8d6748'));
  for (const sx of [-1, 1]) {
    const leg = new THREE.CapsuleGeometry(0.085, 0.65, 3, 6);
    leg.translate(sx * 0.1, 0.45, 0);
    parts.push(colored(leg, '#ffffff'));
  }
  return merge(parts);
}

export function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
