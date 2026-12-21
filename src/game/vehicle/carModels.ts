import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { vehicleById } from './catalog';

/**
 * Real 3D car models (glTF / GLB). A car whose id is listed in public/models/cars/models.json is drawn
 * from its model file instead of the procedural body; every other car keeps the procedural one.
 *
 * Loading a model "prepares" it once:
 *  - turns it so the nose points to +Z and scales it to the catalogue length,
 *  - finds the four wheels (by node name) so they can steer and spin,
 *  - sorts every part into a role (paint, glass, head/tail lamps, indicators, plate, steering wheel)
 *    by material and node names, so paint colour, lights, indicators and dents keep working,
 *  - bakes the parts and merges them per material, so a car is a handful of draw calls.
 * Instances share the prepared geometry.
 */

export interface CarModelEntry {
  /** Model for the player car and the garage, relative to /models/cars/. */
  file: string;
  /** Lighter model for traffic and parked cars. Without it, traffic uses `file` only if it is light enough. */
  lod?: string;
  /** Which axis of the file the car's nose points along. Detected from part names if left out. */
  forward?: '+z' | '-z' | '+x' | '-x';
  /** Mirror left/right, e.g. to turn a left-hand-drive model into right-hand drive. Mirrors badges too. */
  mirror?: boolean;
  /** Extra name patterns (material or node names, case-insensitive) when the automatic detection misses. */
  paint?: string[];
  glass?: string[];
  head?: string[];
  tail?: string[];
  indicator?: string[];
  wheel?: string[];
  /** Node names to remove (extra props, display stands). */
  hide?: string[];
  /** Triangle counts, written by the optimiser script. */
  tris?: number;
  lodTris?: number;
  credit?: string;
  licence?: string;
  source?: string;
}

export type Variant = 'full' | 'traffic';
export type Role = 'paint' | 'body' | 'glass' | 'head' | 'tail' | 'amberL' | 'amberR' | 'plate';

export interface Piece {
  geom: THREE.BufferGeometry;
  role: Role;
  /** null = use the game's material for the role (paint colour, number plate) */
  material: THREE.Material | null;
}

export interface PreparedWheel {
  x: number;
  y: number;
  z: number;
  radius: number;
  width: number;
  front: boolean;
  spin: Piece[]; // tyre, rim, disc: spin with the wheel
  fixed: Piece[]; // calipers: steer but don't spin
}

export interface PreparedModel {
  id: string;
  /** the axis the file's nose was found (or told) to point along */
  forward: string;
  pieces: Piece[];
  steering: Piece[];
  wheels: PreparedWheel[];
  wheelsFound: boolean;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  driverSeat: THREE.Vector3;
  head: { x: number; y: number; z: number };
  tris: number;
}

/** Traffic can have 50+ cars on screen; heavier models only drive as the player's car. */
const TRAFFIC_TRI_BUDGET = 60_000;

const BASE = import.meta.env.BASE_URL + 'models/cars/';

let manifestPromise: Promise<Record<string, CarModelEntry>> | null = null;
export function loadCarManifest() {
  manifestPromise ??= fetch(BASE + 'models.json', { cache: 'no-cache' })
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : {}))
    .catch(() => ({}));
  return manifestPromise;
}

let loader: GLTFLoader | null = null;
function gltfLoader() {
  if (loader) return loader;
  const draco = new DRACOLoader();
  loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

const ready = new Map<string, PreparedModel | null>();
const pending = new Map<string, Promise<PreparedModel | null>>();

/** A prepared model if it has finished loading, else null (the caller falls back to the procedural car). */
export function getCarModel(id: string, variant: Variant): PreparedModel | null {
  return ready.get(`${id}:${variant}`) ?? null;
}

/** Load (once) and prepare a car's model. Resolves null if the car has no model or it failed to load. */
export function loadCarModel(id: string, variant: Variant): Promise<PreparedModel | null> {
  const key = `${id}:${variant}`;
  if (ready.has(key)) return Promise.resolve(ready.get(key)!);
  let p = pending.get(key);
  if (p) return p;
  p = (async () => {
    const entry = (await loadCarManifest())[id];
    if (!entry?.file) return null;
    let file = entry.file;
    if (variant === 'traffic') {
      if (entry.lod) file = entry.lod;
      else if (entry.tris !== undefined && entry.tris > TRAFFIC_TRI_BUDGET) return null;
    }
    try {
      const gltf = await gltfLoader().loadAsync(BASE + file);
      const model = prepare(id, gltf.scene, entry);
      if (variant === 'traffic' && !entry.lod && model.tris > TRAFFIC_TRI_BUDGET) return null;
      return model;
    } catch (e) {
      console.warn(`[cars] could not load the model for "${id}" (${file}); using the built-in car.`, e);
      return null;
    }
  })().then((m) => {
    ready.set(key, m);
    pending.delete(key);
    return m;
  });
  pending.set(key, p);
  return p;
}

/** Load several models in parallel; `onProgress(done, total)` after each. */
export async function preloadCarModels(ids: string[], variant: Variant, onProgress?: (done: number, total: number) => void) {
  const manifest = await loadCarManifest();
  const list = [...new Set(ids)].filter((id) => manifest[id]?.file);
  let done = 0;
  onProgress?.(0, list.length);
  await Promise.all(
    list.map((id) =>
      loadCarModel(id, variant).then(() => {
        done++;
        onProgress?.(done, list.length);
      }),
    ),
  );
}

// ---------------------------------------------------------------- name patterns

const P = {
  indicator: /indicator|turn.?signal|turn.?(left|right)|blinker|signal.?(led|light|lamp)|repeater|winker|\bamber\b|orange|oraange|chengse/i,
  tail: /tail.?(light|lamp|glass|lens)|taillight|brake.?(light|lamp)|stop.?(light|lamp)|rear.?(light|lamp)|lights?_red|red.?(light|lens|glass)|light.?red|backlight|rücklicht/i,
  head: /head.?(light|lamp)|headlight|front.?(light|lamp)|projector|\bhl\b|drl|daytime|fog.?(light|lamp)|light.?cold|light.?white|scheinwerfer/i,
  headName: /^lights?[\d_.]*$/i, // a node called just "lights"
  // lamps whose name doesn't say front or rear: sorted by position (front half = head, rear half = tail)
  lamp: /light|lamp|lampu|lens|\bled\b|_led|led_|dadeng|faro|optic/i,
  notLamp: /light.?gr[ae]y|lightgr[ae]y|highlight|lightmap|daylight|interior|inside|\bint_|_int\b|cabin|dome|plastic|seat|dash/i,
  glass: /glass|window|windshield|windscreen|scheibe|vidro|cristal|kaca|boli/i,
  plate: /licen[sc]e|number.?plate|numberplate|reg.?plate|kennzeichen|^plate/i,
  paint: /car.?paint|carpaint|paint|body.?colou?r|bodycolou?r|^body$|^body[_ .\d]|exterior|bodywork|bodyshell|carroc|lack|cheqi/i,
  notPaint: /black|trim|interior|inside|chrome|glass|light|lamp|rubber|plastic|tyre|tire|rim|wheel|grill|grille|carbon|mirror.?glass|seat|dash|brake|caliper|calliper|floor|leather|fabric|carpet/i,
  wheel: /wheel|tire|tyre|\brim|rim[_ .\d]|^rim|rims|felge|reifen|\bhub|hubcap|brake.?disc|disc.?brake|rotor|tread/i,
  notWheel: /steer|spare|well|arch|house|liner|wheelbase|lenk|wo_?wheels|without.?wheels/i,
  fixedOnWheel: /caliper|calliper|sattel/i,
  steering: /steering|lenkrad|volante|fangxiangpan/i,
  // corner codes (fl, rf, rr, lb...) only count when not part of a longer word; "_" and digits separate
  front: /front|head.?l|headlight|grill|bonnet|hood|(?<![a-z])(fl|fr|lf|rf)(?![a-z])|bumper.?f|f.?bump|windshield|windscreen|lightcold/i,
  rear: /rear|back(?!ground)|tail|(?<![a-z])(rl|rr|lr|bl|br|lb|rb)(?![a-z])|exhaust|trunk|boot|bumper.?r|r.?bump|light.?red|red.?light/i,
  shadow: /shadow|occluded|\bao[_ .]?plane/i,
  backdrop: /floor|ground|backdrop|studio|wall|(?<![a-z])p?plane\d*(?![a-z])|scenc_|platform|turntable|podium/i,
};

const extra = (list: string[] | undefined) => (list?.length ? new RegExp(list.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i') : null);
// some exporters tag every material "WO_Wheels" (without wheels); that tag says nothing about the part itself
const notPaint = (name: string) => P.notPaint.test(name.replace(/wo_?wheels|without.?wheels/gi, ''));

function namesOf(o: THREE.Object3D, depth = 3) {
  const out: string[] = [];
  for (let n: THREE.Object3D | null = o, k = 0; n && k < depth; n = n.parent, k++) if (n.name) out.push(n.name);
  return out.join(' ');
}

// ---------------------------------------------------------------- geometry helpers

type Attr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

/** De-quantise / de-interleave into a plain Float32 attribute (quantised meshes can't take a baked transform). */
function floatAttr(a: Attr, size: number) {
  const n = a.count;
  const out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) {
    const o = i * size;
    out[o] = a.getX(i);
    if (size > 1) out[o + 1] = a.itemSize > 1 ? a.getY(i) : 0;
    if (size > 2) out[o + 2] = a.itemSize > 2 ? a.getZ(i) : 0;
    if (size > 3) out[o + 3] = a.itemSize > 3 ? a.getW(i) : 1;
  }
  return new THREE.BufferAttribute(out, size);
}

/** A standalone copy of (part of) a mesh's geometry with `matrix` baked in. Always indexed, position/normal/uv[/color]. */
function bake(src: THREE.BufferGeometry, matrix: THREE.Matrix4, range: { start: number; count: number } | null, keepColor: boolean) {
  const g = new THREE.BufferGeometry();
  const pos = src.getAttribute('position') as Attr;
  g.setAttribute('position', floatAttr(pos, 3));
  const nor = src.getAttribute('normal') as Attr | undefined;
  if (nor) g.setAttribute('normal', floatAttr(nor, 3));
  const uv = src.getAttribute('uv') as Attr | undefined;
  g.setAttribute('uv', uv ? floatAttr(uv, 2) : new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  if (keepColor) {
    const col = src.getAttribute('color') as Attr | undefined;
    g.setAttribute('color', col ? floatAttr(col, 4) : new THREE.BufferAttribute(new Float32Array(pos.count * 4).fill(1), 4));
  }
  const total = src.index ? src.index.count : pos.count;
  const start = range ? range.start : 0;
  const end = range ? Math.min(total, range.start + range.count) : total;
  const idx = new Uint32Array(Math.max(0, end - start));
  for (let i = start; i < end; i++) idx[i - start] = src.index ? src.index.getX(i) : i;
  if (matrix.determinant() < 0) for (let i = 0; i + 2 < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.applyMatrix4(matrix);
  if (nor) return g;
  // traffic copies ship without normals: rebuild them, split at sharp edges (and between back-to-back
  // faces such as both sides of a window), so creases stay crisp and thin parts don't shade black
  const creased = toCreasedNormals(g, 0.9);
  g.dispose();
  const n = creased.getAttribute('position').count;
  creased.setIndex(new THREE.BufferAttribute(Uint32Array.from({ length: n }, (_, i) => i), 1));
  return creased;
}

/**
 * Split a baked geometry by triangle: `keyOf(centroid)` names the part each triangle goes to.
 * Each part gets only the vertices it uses.
 */
function splitTris(g: THREE.BufferGeometry, keyOf: (x: number, y: number, z: number) => string): Map<string, THREE.BufferGeometry> {
  const pos = g.getAttribute('position');
  const idx = g.index!;
  const lists = new Map<string, number[]>();
  for (let i = 0; i + 2 < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    const k = keyOf((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3, (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3);
    const l = lists.get(k);
    if (l) l.push(a, b, c);
    else lists.set(k, [a, b, c]);
  }
  const out = new Map<string, THREE.BufferGeometry>();
  for (const [k, list] of lists) {
    const remap = new Map<number, number>();
    const order: number[] = [];
    const index = new Uint32Array(list.length);
    list.forEach((v, i) => {
      let n = remap.get(v);
      if (n === undefined) remap.set(v, (n = order.push(v) - 1));
      index[i] = n;
    });
    const part = new THREE.BufferGeometry();
    for (const name of Object.keys(g.attributes)) {
      const src = g.getAttribute(name) as THREE.BufferAttribute;
      const size = src.itemSize;
      const arr = new Float32Array(order.length * size);
      order.forEach((v, i) => {
        for (let s = 0; s < size; s++) arr[i * size + s] = src.array[v * size + s];
      });
      part.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    part.setIndex(new THREE.BufferAttribute(index, 1));
    out.set(k, part);
  }
  return out;
}

/** Append each triangle's centroid to [xs, ys, zs]. */
function addCentroids(g: THREE.BufferGeometry, out: [number[], number[], number[]]) {
  const pos = g.getAttribute('position');
  const idx = g.index!;
  for (let i = 0; i + 2 < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    out[0].push((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3);
    out[1].push((pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3);
    out[2].push((pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3);
  }
}

/** Total triangle area (m²). */
function area(g: THREE.BufferGeometry) {
  const pos = g.getAttribute('position');
  const idx = g.index!;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let sum = 0;
  for (let i = 0; i + 2 < idx.count; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i));
    b.fromBufferAttribute(pos, idx.getX(i + 1)).sub(a);
    c.fromBufferAttribute(pos, idx.getX(i + 2)).sub(a);
    sum += b.cross(c).length() / 2;
  }
  return sum;
}

const triCount = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

// ---------------------------------------------------------------- prepare

function prepare(id: string, scene: THREE.Object3D, entry: CarModelEntry): PreparedModel {
  const spec = vehicleById(id);
  const hide = extra(entry.hide);
  const x = {
    paint: extra(entry.paint), glass: extra(entry.glass), head: extra(entry.head), tail: extra(entry.tail),
    indicator: extra(entry.indicator), wheel: extra(entry.wheel),
  };

  // remove lights, cameras, and nodes (or meshes by material) listed in `hide`
  const drop: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera || (hide && o.name && hide.test(o.name))) drop.push(o);
    else if (hide && (o as THREE.Mesh).isMesh) {
      const m = (o as THREE.Mesh).material;
      if ((Array.isArray(m) ? m : [m]).every((mm) => mm.name && hide.test(mm.name))) drop.push(o);
    }
  });
  drop.forEach((o) => o.removeFromParent());

  // ---- orientation: nose to +Z ----
  const fit = new THREE.Group();
  fit.add(scene);
  fit.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(fit);
  const size = box.getSize(new THREE.Vector3());

  // display floors, walls and shadow planes shipped with the model
  const meshText = (o: THREE.Object3D) => {
    const m = (o as THREE.Mesh).material;
    return namesOf(o, 3) + ' ' + (Array.isArray(m) ? m : [m]).map((mm) => mm?.name ?? '').join(' ');
  };
  const maxDim = Math.max(size.x, size.y, size.z);
  const backdrop: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    const ext = [s.x, s.y, s.z].sort((a, b) => a - b);
    const big = ext[2] > maxDim * 0.8 && ext[0] < ext[2] * 0.15; // large and thin
    const text = meshText(o);
    if (P.shadow.test(text) || (big && P.backdrop.test(text)) || (s.y < maxDim * 0.012 && s.x > size.x * 0.9 && s.z > size.z * 0.9)) backdrop.push(o);
  });
  if (backdrop.length) {
    backdrop.forEach((o) => o.removeFromParent());
    fit.updateMatrixWorld(true);
    box.setFromObject(fit);
    box.getSize(size);
  }

  // which way is the nose? Clues: the steering wheel sits ahead of the middle; parts named front / rear;
  // red lamp lenses are at the back
  let forward = entry.forward;
  if (!forward) {
    const axis: 'x' | 'z' = size.x > size.z ? 'x' : 'z';
    const mid = (box.min[axis] + box.max[axis]) / 2;
    let f = 0, nf = 0, r = 0, nr = 0;
    const cv = new THREE.Vector3();
    const vote = (o: THREE.Object3D, front: boolean, w: number) => {
      const b = new THREE.Box3().setFromObject(o);
      if (b.isEmpty()) return;
      const v = b.getCenter(cv)[axis] - mid;
      if (front) (f += v * w), (nf += w);
      else (r += v * w), (nr += w);
    };
    const redLamp = (m: THREE.Material) => {
      const c = (m as THREE.MeshStandardMaterial).color;
      return !!c && c.r > 0.3 && c.g < 0.15 && c.b < 0.15 && (m.transparent || /light|lamp|lens|glass|tail|brake|red/i.test(m.name));
    };
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const text = meshText(mesh);
      if (P.steering.test(text)) return vote(mesh, true, 6);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const isF = P.front.test(text), isR = P.rear.test(text) || mats.some(redLamp);
      if (isF !== isR) vote(mesh, isF, 1);
    });
    const score = (nf ? f / nf : 0) - (nr ? r / nr : 0);
    forward = `${score >= 0 ? '+' : '-'}${axis}` as CarModelEntry['forward'];
  }
  scene.rotation.y = { '+z': 0, '-z': Math.PI, '+x': -Math.PI / 2, '-x': Math.PI / 2 }[forward!];
  // re-parent through a holder so `mirror` and the fit scale apply after the turn
  const turn = new THREE.Group();
  fit.add(turn);
  turn.add(scene);
  fit.updateMatrixWorld(true);
  box.setFromObject(fit);
  box.getSize(size);
  const s = spec.length / (size.z || 1);
  turn.scale.set(entry.mirror ? -s : s, s, s);
  fit.updateMatrixWorld(true);
  box.setFromObject(fit);
  turn.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  fit.updateMatrixWorld(true);
  box.setFromObject(fit);
  box.getSize(size);

  // ---- bake every part into car space and give it a role ----
  type ItemRole = Role | 'lamp' | 'steering' | 'wheel';
  type Item = { g: THREE.BufferGeometry; mat: THREE.Material; names: string; role: ItemRole };
  let items: Item[] = [];
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const geo = mesh.geometry;
    if (!geo?.getAttribute('position')) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const ranges = Array.isArray(mesh.material) && geo.groups.length ? geo.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
    const names = namesOf(mesh, 3);
    for (const r of ranges) {
      const mat = mats[r.materialIndex ?? 0];
      if (!mat) continue;
      const g = bake(geo, mesh.matrixWorld, r.count === Infinity ? null : r, !!(mat as THREE.MeshStandardMaterial).vertexColors);
      const both = names + ' ' + mat.name;
      let role: ItemRole;
      if (P.steering.test(names)) role = 'steering';
      else if ((P.wheel.test(both) || !!x.wheel?.test(both)) && !P.notWheel.test(both)) role = 'wheel';
      else role = classify(mat, names, x);
      items.push({ g, mat, names, role });
    }
  });

  // ---- wheels: wheel triangles sorted into the four corners (works whether the model has one node per
  // wheel, one mesh for all four, or only wheel-named materials) ----
  const wheelBoxes = new Map<string, THREE.Box3>();
  const wheelParts: { key: string; g: THREE.BufferGeometry; mat: THREE.Material; fixed: boolean }[] = [];
  const rest: Item[] = [];
  const cornerParts: { key: string; g: THREE.BufferGeometry; mat: THREE.Material; names: string; fixed: boolean }[] = [];
  const centroids = new Map<string, [number[], number[], number[]]>();
  for (const it of items) {
    if (it.role !== 'wheel') {
      rest.push(it);
      continue;
    }
    const fixed = P.fixedOnWheel.test(it.names + ' ' + it.mat.name);
    // above half height it isn't a road wheel (a spare on the tailgate, say)
    const parts = splitTris(it.g, (cx, cy, cz) => (cy > size.y * 0.55 ? 'up' : (cx >= 0 ? 'L' : 'R') + (cz >= 0 ? 'F' : 'B')));
    it.g.dispose();
    for (const [key, g] of parts) {
      if (key === 'up') {
        rest.push({ g, mat: it.mat, names: it.names, role: classify(it.mat, it.names, x) });
        continue;
      }
      cornerParts.push({ key, g, mat: it.mat, names: it.names, fixed });
      const c = centroids.get(key) ?? [[], [], []];
      addCentroids(g, c);
      centroids.set(key, c);
    }
  }
  // Each wheel is where most of its corner's wheel triangles are. A tyre material that is also used for
  // seals or trim brings stragglers from along the body: those go back to the body.
  const median = (a: number[]) => (a.length ? Float64Array.from(a).sort()[a.length >> 1] : 0);
  const centre = new Map([...centroids].map(([k, [xs, ys, zs]]) => [k, new THREE.Vector3(median(xs), median(ys), median(zs))]));
  // a wheel is narrow and round: within ±0.22 m sideways and 1.4 radii of its centre in side view
  const reach = spec.wheelRadius * 1.4;
  const kept = new Map<string, [number[], number[], number[]]>();
  for (const p of cornerParts) {
    const c = centre.get(p.key)!;
    for (const [k, g] of splitTris(p.g, (cx, cy, cz) => (Math.abs(cx - c.x) <= 0.22 && Math.hypot(cy - c.y, cz - c.z) <= reach ? 'in' : 'out'))) {
      if (k === 'out') {
        rest.push({ g, mat: p.mat, names: p.names, role: classify(p.mat, p.names, x) });
        continue;
      }
      const c2 = kept.get(p.key) ?? [[], [], []];
      addCentroids(g, c2);
      kept.set(p.key, c2);
      wheelParts.push({ key: p.key, g, mat: p.mat, fixed: p.fixed });
    }
    p.g.dispose();
  }
  const pct = (a: number[], q: number) => {
    const s = Float64Array.from(a).sort();
    return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
  };
  // second pass: trim each wheel to its own tyre radius, so bodywork next to the tyre (a bumper corner
  // in the same material) stays on the body instead of steering with the wheel
  {
    const tyreR = new Map<string, number>();
    for (const [k, [, ys, zs]] of kept) {
      const c = centre.get(k)!;
      tyreR.set(k, pct(ys.map((y, i) => Math.hypot(y - c.y, zs[i] - c.z)), 0.97) * 1.1 + 0.01);
    }
    kept.clear();
    const parts = wheelParts.splice(0);
    for (const p of parts) {
      const c = centre.get(p.key)!, r = tyreR.get(p.key)!;
      for (const [k, g] of splitTris(p.g, (_cx, cy, cz) => (Math.hypot(cy - c.y, cz - c.z) <= r ? 'in' : 'out'))) {
        if (k === 'out') rest.push({ g, mat: p.mat, names: '', role: classify(p.mat, '', x) });
        else {
          const c2 = kept.get(p.key) ?? [[], [], []];
          addCentroids(g, c2);
          kept.set(p.key, c2);
          wheelParts.push({ ...p, g });
        }
      }
      p.g.dispose();
    }
  }
  // wheel size from where most of its triangles are (a few long ones reaching in towards the axle don't count)
  for (const [k, [xs, ys, zs]] of kept)
    if (xs.length >= 8)
      wheelBoxes.set(k, new THREE.Box3(new THREE.Vector3(pct(xs, 0.02), pct(ys, 0.01), pct(zs, 0.01)), new THREE.Vector3(pct(xs, 0.98), pct(ys, 0.99), pct(zs, 0.99))));
  const sane = (b: THREE.Box3 | undefined) => {
    if (!b) return false;
    const s = b.getSize(new THREE.Vector3());
    return s.y > 0.3 && s.y < 1.5 && s.z > 0.3 && s.z < 1.5 && s.x < 0.6;
  };
  const wheelsFound = ['LF', 'RF', 'LB', 'RB'].every((k) => sane(wheelBoxes.get(k)));
  if (!wheelsFound) {
    const sizes = Object.fromEntries([...wheelBoxes].map(([k, b]) => [k, b.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(2))]));
    console.warn(`[cars] ${id}: the four wheels were not recognised, so they won't steer or spin. Wheel parts found per corner (x, y, z size in m):`, JSON.stringify(sizes));
  }
  const wheels: PreparedWheel[] = [];
  let shift = new THREE.Vector3();
  if (wheelsFound) {
    // same order as the procedural cars: left-front, right-front, left-rear, right-rear
    for (const key of ['LF', 'RF', 'LB', 'RB']) {
      const b = wheelBoxes.get(key)!;
      const wc = b.getCenter(new THREE.Vector3());
      const ws = b.getSize(new THREE.Vector3());
      wheels.push({ x: wc.x, y: wc.y, z: wc.z, radius: Math.max(ws.y, ws.z) / 2, width: ws.x, front: key.endsWith('F'), spin: [], fixed: [] });
    }
    // cars are symmetric: give both wheels of an axle the same centre and size (evens out stray parts)
    for (const [a, b] of [[0, 1], [2, 3]]) {
      const A = wheels[a], B = wheels[b];
      const xm = (Math.abs(A.x) + Math.abs(B.x)) / 2, y = (A.y + B.y) / 2, z = (A.z + B.z) / 2;
      const radius = Math.max(A.radius, B.radius), width = Math.max(A.width, B.width);
      Object.assign(A, { x: xm, y, z, radius, width });
      Object.assign(B, { x: -xm, y, z, radius, width });
    }
    // centre the car between the axles and put the tyres on the ground
    shift = new THREE.Vector3(0, -Math.min(...wheels.map((w) => w.y - w.radius)), -(wheels[0].z + wheels[2].z) / 2);
    for (const w of wheels) (w.y += shift.y), (w.z += shift.z);
  } else {
    // wheels not recognised: they stay part of the body (they won't turn)
    for (const p of wheelParts) rest.push({ g: p.g, mat: p.mat, names: '', role: classify(p.mat, '', x) });
    wheelParts.length = 0;
    const xw = spec.width / 2 - 0.12;
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]])
      wheels.push({ x: sx * xw, y: spec.wheelRadius, z: (sz * spec.wheelbase) / 2, radius: spec.wheelRadius, width: 0.2, front: sz > 0, spin: [], fixed: [] });
  }
  items = rest;
  if (shift.lengthSq()) for (const it of items) it.g.translate(shift.x, shift.y, shift.z);

  // ---- lamps named only "light" / "lamp": front half = headlamps, rear half = tail lamps ----
  const resolved: Item[] = [];
  for (const it of items) {
    if (it.role === 'lamp') {
      for (const [key, g] of splitTris(it.g, (_x, _y, cz) => (cz >= 0 ? 'head' : 'tail'))) resolved.push({ ...it, g, role: key as Role });
      it.g.dispose();
    } else if (it.role === 'amberL') {
      // one indicator part often holds both sides: split it so each side blinks on its own
      for (const [key, g] of splitTris(it.g, (cx) => (cx >= 0 ? 'amberL' : 'amberR'))) resolved.push({ ...it, g, role: key as Role });
      it.g.dispose();
    } else resolved.push(it);
  }
  items = resolved;

  // ---- paint found by name must cover the car; a small trim piece with "exterior" in its name is not the body paint ----
  {
    const pb = new THREE.Box3();
    for (const it of items) if (it.role === 'paint') pb.union(new THREE.Box3().setFromBufferAttribute(it.g.getAttribute('position') as THREE.BufferAttribute));
    if (!pb.isEmpty() && pb.max.z - pb.min.z < spec.length * 0.5) for (const it of items) if (it.role === 'paint') it.role = 'body';
  }
  // ---- paint not found by name: the biggest plain, light-ish material that wraps the whole car ----
  if (!items.some((it) => it.role === 'paint')) {
    const stats = new Map<THREE.Material, { area: number; box: THREE.Box3 }>();
    for (const it of items) {
      const m = it.mat as THREE.MeshStandardMaterial;
      if (it.role !== 'body' || m.map || m.transparent || (m.metalness ?? 0) > 0.8 || notPaint(m.name + ' ' + it.names)) continue;
      const c = m.color;
      if (!c || c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722 < 0.02) continue; // black plastics and rubber
      const s = stats.get(m) ?? { area: 0, box: new THREE.Box3() };
      s.area += area(it.g);
      s.box.union(new THREE.Box3().setFromBufferAttribute(it.g.getAttribute('position') as THREE.BufferAttribute));
      stats.set(m, s);
    }
    let best: THREE.Material | null = null, bestArea = 0;
    for (const [m, s] of stats) {
      const bs = s.box.getSize(new THREE.Vector3());
      if (bs.z > spec.length * 0.6 && s.box.max.y > size.y * 0.7 && s.area > bestArea) (best = m), (bestArea = s.area);
    }
    if (best) for (const it of items) if (it.mat === best) it.role = 'paint';
  }

  // ---- group by role and material ----
  const groups = new Map<string, { role: Role; material: THREE.Material | null; geoms: THREE.BufferGeometry[] }>();
  const steeringGroups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const wheelGroups = wheels.map(() => ({ spin: new Map<THREE.Material, THREE.BufferGeometry[]>(), fixed: new Map<THREE.Material, THREE.BufferGeometry[]>() }));
  const headBoxes = new THREE.Box3();
  let steerBox: THREE.Box3 | null = null;
  const tmp = new THREE.Box3();
  const push = <K>(m: Map<K, THREE.BufferGeometry[]>, k: K, g: THREE.BufferGeometry) => {
    const l = m.get(k);
    if (l) l.push(g);
    else m.set(k, [g]);
  };
  box.makeEmpty();
  for (const it of items) {
    const { g, mat } = it;
    box.union(tmp.setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute));
    if (it.role === 'steering') {
      push(steeringGroups, mat, g);
      steerBox = steerBox ? steerBox.union(tmp) : tmp.clone();
      continue;
    }
    let role = it.role as Role;
    let material: THREE.Material | null = mat;
    let key = role + ':' + mat.uuid;
    if (role === 'paint') {
      // a body texture (atlas / decals) can't be recoloured: keep the model's own paint
      if ((mat as THREE.MeshStandardMaterial).map) (role = 'body'), (key = 'body:' + mat.uuid);
      else (material = null), (key = 'paint');
    } else if (role === 'plate') {
      material = null;
      key = 'plate';
    } else if (role === 'head') headBoxes.union(tmp);
    const grp = groups.get(key) ?? { role, material, geoms: [] };
    grp.geoms.push(g);
    groups.set(key, grp);
  }
  for (const p of wheelParts) {
    const i = ['LF', 'RF', 'LB', 'RB'].indexOf(p.key);
    const w = wheels[i];
    p.g.translate(shift.x - w.x, shift.y - w.y, shift.z - w.z);
    box.union(tmp.setFromBufferAttribute(p.g.getAttribute('position') as THREE.BufferAttribute).translate(new THREE.Vector3(w.x, w.y, w.z)));
    push(p.fixed ? wheelGroups[i].fixed : wheelGroups[i].spin, p.mat, p.g);
  }

  let tris = 0;
  const merge = (list: THREE.BufferGeometry[]) => {
    const m = list.length === 1 ? list[0] : mergeGeometries(list, false);
    if (m !== list[0]) list.forEach((g) => g.dispose());
    if (m) {
      m.computeBoundingSphere();
      tris += triCount(m);
    }
    return m;
  };
  const pieces: Piece[] = [];
  for (const g of groups.values()) {
    const geom = merge(g.geoms);
    if (geom) pieces.push({ geom, role: g.role, material: g.material });
  }
  const steeringPieces: Piece[] = [];
  for (const [mat, list] of steeringGroups) {
    const geom = merge(list);
    if (geom) steeringPieces.push({ geom, role: 'body', material: mat });
  }
  wheelGroups.forEach((wg, i) => {
    for (const [mat, list] of wg.spin) {
      const geom = merge(list);
      if (geom) wheels[i].spin.push({ geom, role: 'body', material: mat });
    }
    for (const [mat, list] of wg.fixed) {
      const geom = merge(list);
      if (geom) wheels[i].fixed.push({ geom, role: 'body', material: mat });
    }
  });

  box.getSize(size);
  // Transmission ("real" glass) makes three.js render the whole scene a second time every frame, which an
  // integrated GPU can't afford for a city full of cars: use plain alpha-blended glass instead.
  for (const p of [...pieces, ...steeringPieces, ...wheels.flatMap((w) => [...w.spin, ...w.fixed])]) {
    const m = p.material as THREE.MeshPhysicalMaterial | null;
    if (!m?.isMeshPhysicalMaterial || !m.transmission) continue;
    m.transmission = 0;
    m.thickness = 0;
    m.transparent = true;
    m.opacity = Math.min(m.opacity, p.role === 'glass' ? 0.4 : 0.65);
  }
  // glass: draw after the body, don't hide what's behind it
  for (const p of pieces) {
    if (p.role !== 'glass' || !p.material) continue;
    const m = p.material as THREE.MeshStandardMaterial;
    if (m.opacity >= 0.99 && !m.transparent) {
      m.transparent = true;
      m.opacity = 0.45;
    }
    m.depthWrite = false;
  }

  // driver's eye: behind the model's steering wheel (the cockpit camera and wheel hang off this)
  let driverSeat: THREE.Vector3;
  const sb = steerBox as THREE.Box3 | null;
  if (sb) {
    const sc = sb.getCenter(new THREE.Vector3());
    driverSeat = new THREE.Vector3(sc.x, sc.y + 0.4, sc.z - 0.5);
  } else driverSeat = new THREE.Vector3(-size.x * 0.21, size.y * 0.78, -0.1);

  let head = { x: size.x * 0.33, y: Math.max(0.5, size.y * 0.45), z: box.max.z };
  if (!headBoxes.isEmpty()) {
    const hc = headBoxes.getCenter(new THREE.Vector3());
    const hs = headBoxes.getSize(new THREE.Vector3());
    head = { x: Math.max(0.2, hs.x / 2 - 0.12), y: hc.y, z: headBoxes.max.z };
  }

  // release the source scene's GPU-side copies (textures and materials stay: the pieces use them)
  scene.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose());

  return {
    id,
    forward: forward!,
    pieces,
    steering: steeringPieces,
    wheels,
    wheelsFound,
    length: size.z,
    width: size.x,
    height: size.y,
    wheelbase: wheelsFound ? wheels[0].z - wheels[2].z : spec.wheelbase,
    driverSeat,
    head,
    tris: tris + wheels.reduce((n, w) => n + [...w.spin, ...w.fixed].reduce((k, p) => k + triCount(p.geom), 0), 0),
  };
}

function classify(mat: THREE.Material, nodeNames: string, x: Record<string, RegExp | null>): Role | 'lamp' {
  // material names are the most reliable; node names second
  for (const pass of [mat.name, nodeNames]) {
    if (!pass) continue;
    // "orange" alone could be a paint colour; only a lens or lamp part counts as an indicator
    if (P.indicator.test(pass.replace(/orange|oraange|chengse/gi, (m) => (/glass|lens|light|lamp|led|plastic/i.test(pass) ? m : ''))) || x.indicator?.test(pass)) return 'amberL';
    if (P.tail.test(pass) || x.tail?.test(pass)) return 'tail';
    if (P.head.test(pass) || x.head?.test(pass)) return 'head';
    if (P.lamp.test(pass) && !P.notLamp.test(pass)) return 'lamp';
    if (P.glass.test(pass) || x.glass?.test(pass)) return 'glass';
    if (P.plate.test(pass)) return 'plate';
    if ((P.paint.test(pass) && !notPaint(pass)) || x.paint?.test(pass)) return 'paint';
  }
  if (nodeNames && P.headName.test(nodeNames.split(' ')[0])) return 'head';
  return 'body';
}
