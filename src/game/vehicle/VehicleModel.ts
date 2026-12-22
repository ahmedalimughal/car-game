import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BodyType, Customization, VehicleSpec } from './catalog';
import { plateTexture, truckArtTexture } from './textures';
import { buildCarBody } from './carBody';
import { getCarModel, type Piece, type PreparedModel } from './carModels';

/**
 * Procedural vehicle geometry. Cars are built from an extruded side profile (with real wheel-arch
 * cut-outs), a glass greenhouse, a painted roof, bumpers, lamps, mirrors and number plates.
 * Local frame: +Z forward, +Y up, -X = right-hand side (driver side for RHD Pakistan cars).
 */

export type PartCat = 'paint' | 'trim' | 'chrome' | 'glass' | 'head' | 'tail' | 'amber' | 'amberL' | 'amberR' | 'plate' | 'interior' | 'art' | 'rider';

export interface VehicleParts {
  parts: Map<PartCat, THREE.BufferGeometry[]>;
  wheels: { x: number; y: number; z: number; radius: number; width: number; front: boolean }[];
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  driverSeat: THREE.Vector3; // eye position for cockpit cam
  headlightZ: number;
  headlightX: number;
  headlightY: number;
}

export type ModelKind = BodyType | 'rickshaw' | 'qingqi' | 'bus' | 'truck' | 'bike' | 'van';

interface Dim {
  L: number;
  W: number;
  H: number;
  wb: number;
  wr: number;
  clear: number;
}

class Builder {
  parts = new Map<PartCat, THREE.BufferGeometry[]>();
  add(cat: PartCat, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    if (!this.parts.has(cat)) this.parts.set(cat, []);
    this.parts.get(cat)!.push(g);
  }
  box(cat: PartCat, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    this.add(cat, new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
  }
  /** Extrude a side profile (points in (z, y)) across the width, centred on x = 0. */
  profile(cat: PartCat, pts: [number, number][], width: number, bevel = 0.05, holes: THREE.Path[] = []) {
    const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
    shape.holes.push(...holes);
    const depth = Math.max(0.05, width - bevel * 2);
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 10 });
    // shape (x,y) -> (z,y); extrusion along +Z -> along -X ; then centre
    g.rotateY(-Math.PI / 2);
    g.translate(depth / 2, 0, 0);
    if (!this.parts.has(cat)) this.parts.set(cat, []);
    this.parts.get(cat)!.push(g);
  }
}

/** Lower-body outline (front bottom → over the top → rear bottom) with arch notches along the bottom. */
function lowerBody(d: Dim, top: [number, number][]): [number, number][] {
  const { L, wb, wr, clear } = d;
  const R = wr + 0.07;
  const out: [number, number][] = [];
  const arch = (zc: number) => {
    // traverse from front side of arch (zc + R) over the top to rear side (zc - R), at bottom height `clear`
    const yc = wr;
    const a0 = Math.asin(Math.max(-1, Math.min(1, (clear - yc) / R)));
    const pts: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const a = a0 + ((Math.PI - 2 * a0) * i) / 12;
      pts.push([zc + Math.cos(a) * R, yc + Math.sin(a) * R]);
    }
    return pts;
  };
  // bottom edge from rear to front (so the polygon is closed going rear->front along bottom, then top front->rear)
  out.push([-L / 2 + 0.06, clear + 0.04]);
  for (const p of arch(-wb / 2).reverse()) out.push(p);
  for (const p of arch(wb / 2).reverse()) out.push(p);
  out.push([L / 2 - 0.06, clear + 0.04]);
  for (const p of top) out.push(p);
  return out;
}

function dims(kind: ModelKind, spec?: VehicleSpec): Dim {
  if (spec) return { L: spec.length, W: spec.width, H: spec.height, wb: spec.wheelbase, wr: spec.wheelRadius, clear: kind === 'sports' ? 0.14 : kind === 'suv' || kind === 'pickup' ? 0.3 : 0.2 };
  switch (kind) {
    case 'bus': return { L: 11, W: 2.5, H: 3.3, wb: 6.0, wr: 0.5, clear: 0.4 };
    case 'truck': return { L: 8.5, W: 2.45, H: 3.4, wb: 4.8, wr: 0.5, clear: 0.45 };
    case 'van': return { L: 3.8, W: 1.45, H: 1.85, wb: 2.2, wr: 0.28, clear: 0.2 };
    case 'rickshaw': return { L: 2.65, W: 1.3, H: 1.75, wb: 1.95, wr: 0.22, clear: 0.2 };
    case 'qingqi': return { L: 3.1, W: 1.25, H: 1.8, wb: 2.2, wr: 0.28, clear: 0.25 };
    case 'bike': return { L: 1.95, W: 0.75, H: 1.5, wb: 1.25, wr: 0.3, clear: 0.25 };
    default: return { L: 4.4, W: 1.75, H: 1.47, wb: 2.6, wr: 0.31, clear: 0.2 };
  }
}

export function buildVehicleParts(kind: ModelKind, spec?: VehicleSpec, seed = 0, opts: { lod: number; player: boolean } = { lod: 1, player: false }): VehicleParts {
  const d = dims(kind, spec);
  const b = new Builder();
  let driverSeat = new THREE.Vector3(-d.W * 0.22, d.H * 0.78, -0.1);
  let wheels: VehicleParts['wheels'] = [];
  const stdWheels = (wWidth = 0.2, inset = 0.02) => {
    const x = d.W / 2 - wWidth / 2 - inset;
    wheels = [
      { x: x, y: d.wr, z: d.wb / 2, radius: d.wr, width: wWidth, front: true },
      { x: -x, y: d.wr, z: d.wb / 2, radius: d.wr, width: wWidth, front: true },
      { x: x, y: d.wr, z: -d.wb / 2, radius: d.wr, width: wWidth, front: false },
      { x: -x, y: d.wr, z: -d.wb / 2, radius: d.wr, width: wWidth, front: false },
    ];
  };
  let head = { x: d.W * 0.33, y: 0.65, z: d.L / 2 };

  if (kind === 'kei' || kind === 'hatch' || kind === 'sedan' || kind === 'suv' || kind === 'pickup' || kind === 'sports' || kind === 'van') {
    // lofted body shell with greenhouse, details and interior (see carBody.ts)
    const r = buildCarBody(kind, d, (cat, g) => {
      if (!b.parts.has(cat)) b.parts.set(cat, []);
      b.parts.get(cat)!.push(g);
    }, { lod: opts.lod, steeringWheel: !opts.player, seed });
    head = r.head;
    driverSeat = r.driverSeat;
    stdWheels(kind === 'sports' ? 0.26 : kind === 'suv' || kind === 'pickup' ? 0.25 : kind === 'van' ? 0.16 : kind === 'kei' ? 0.15 : 0.19, kind === 'kei' || kind === 'van' ? 0.05 : 0.025);
  } else if (kind === 'bus' || kind === 'truck') {
    const { L, W, H } = d;
    if (kind === 'bus') {
      const top: [number, number][] = [[L / 2, 0.5], [L / 2, 2.9], [L / 2 - 0.3, H], [-L / 2 + 0.2, H], [-L / 2, H - 0.2], [-L / 2, 0.5]];
      b.profile('art', lowerBody(d, top), W, 0.05);
      for (const sx of [-1, 1]) b.box('glass', 0.03, 0.75, L * 0.82, sx * (W / 2 + 0.03), 2.25, -0.2);
      b.box('glass', W * 0.9, 1.0, 0.04, 0, 2.3, L / 2 + 0.03);
      // decorative roof crown and chrome
      b.box('chrome', W * 0.95, 0.35, 0.1, 0, H + 0.15, L / 2 - 0.3);
      b.box('paint', W, 0.12, L * 0.9, 0, H + 0.04, 0);
      b.box('trim', W, 0.25, 0.15, 0, 0.55, L / 2 + 0.02);
    } else {
      // Bedford-style truck: decorated cab + tall cargo body with crown
      const cabL = 2.4;
      const cab: [number, number][] = [[L / 2, 0.55], [L / 2, 1.9], [L / 2 - 0.25, 2.6], [L / 2 - cabL, 2.6], [L / 2 - cabL, 0.55]];
      b.profile('art', cab, W * 0.95, 0.05);
      b.box('glass', W * 0.85, 0.6, 0.04, 0, 2.2, L / 2 - 0.12, -0.35, 0, 0);
      b.box('art', W * 0.9, 0.9, 0.2, 0, 3.0, L / 2 - 0.35, -0.15, 0, 0); // the famous crown ("taj")
      b.box('art', W, 1.9, L - cabL - 0.2, 0, 1.95, -cabL / 2 - 0.1);
      b.box('trim', W, 0.2, L - cabL, 0, 0.85, -cabL / 2);
      b.box('chrome', W, 0.18, 0.15, 0, 0.65, L / 2 + 0.03);
      for (let i = 0; i < 6; i++) b.box('amber', 0.12, 0.08, 0.04, -W * 0.4 + (i * W * 0.8) / 5, 2.68, L / 2 - 0.2);
    }
    for (const sx of [-1, 1]) {
      b.box('head', 0.3, 0.2, 0.05, sx * W * 0.35, 1.0, L / 2 + 0.02);
      b.box('tail', 0.25, 0.15, 0.05, sx * W * 0.38, 0.9, -L / 2 - 0.02);
    }
    b.add('plate', new THREE.PlaneGeometry(0.5, 0.13), 0, 0.75, L / 2 + 0.11);
    head = { x: W * 0.35, y: 1.0, z: L / 2 };
    stdWheels(0.32, 0.05);
    driverSeat = new THREE.Vector3(-W * 0.28, 2.1, L / 2 - 1.2);
  } else if (kind === 'rickshaw') {
    const { L, W } = d;
    // tub body
    const tub: [number, number][] = [[L / 2, 0.3], [L / 2, 0.95], [L / 2 - 0.35, 1.05], [-L / 2 + 0.1, 1.0], [-L / 2, 0.85], [-L / 2, 0.3]];
    b.profile('paint', tub, W * 0.95, 0.06);
    // canopy (black/yellow), pillars
    b.box('art', W, 0.08, L * 0.95, 0, 1.72, -0.05);
    b.add('art', new THREE.CylinderGeometry(W / 2, W / 2, L * 0.9, 12, 1, true, 0, Math.PI), 0, 1.72, -0.05, Math.PI / 2, 0, 0);
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.box('trim', 0.04, 0.72, 0.04, sx * W * 0.46, 1.36, sz * L * 0.38 - 0.05);
    b.box('glass', W * 0.8, 0.5, 0.03, 0, 1.3, L / 2 - 0.25, -0.2, 0, 0);
    b.box('interior', W * 0.8, 0.12, 0.5, 0, 0.75, -0.6);
    b.box('chrome', 0.8, 0.04, 0.04, 0, 1.05, L / 2 - 0.4);
    b.box('head', 0.18, 0.14, 0.05, 0, 0.85, L / 2 + 0.03);
    for (const sx of [-1, 1]) b.box('tail', 0.12, 0.08, 0.04, sx * W * 0.38, 0.7, -L / 2 - 0.02);
    b.add('plate', new THREE.PlaneGeometry(0.3, 0.09), 0, 0.55, -L / 2 - 0.02, 0, Math.PI, 0);
    head = { x: 0, y: 0.85, z: L / 2 };
    wheels = [
      { x: 0, y: d.wr, z: d.wb / 2, radius: d.wr, width: 0.12, front: true },
      { x: W * 0.43, y: d.wr, z: -d.wb / 2, radius: d.wr, width: 0.12, front: false },
      { x: -W * 0.43, y: d.wr, z: -d.wb / 2, radius: d.wr, width: 0.12, front: false },
    ];
    driverSeat = new THREE.Vector3(0, 1.35, 0.25);
    b.add('rider', riderGeom(), 0, 0.55, 0.25);
  } else if (kind === 'qingqi') {
    const { L, W } = d;
    // motorcycle front + open passenger carriage at the rear
    b.box('paint', 0.3, 0.35, 1.0, 0, 0.75, L / 2 - 0.6);
    b.box('trim', 0.5, 0.06, 0.06, 0, 1.15, L / 2 - 0.25);
    b.box('head', 0.15, 0.12, 0.05, 0, 0.95, L / 2 - 0.15);
    b.box('paint', W, 0.12, 1.5, 0, 0.55, -L / 2 + 0.75);
    for (const sx of [-1, 1]) b.box('interior', 0.35, 0.4, 1.3, sx * W * 0.3, 0.8, -L / 2 + 0.75);
    b.box('art', W, 0.06, 1.6, 0, 1.78, -L / 2 + 0.75);
    for (const [sx, sz] of [[1, 0.05], [-1, 0.05], [1, 1.45], [-1, 1.45]]) b.box('chrome', 0.03, 1.2, 0.03, sx * W * 0.47, 1.18, -L / 2 + sz);
    b.box('tail', 0.15, 0.06, 0.03, 0, 0.62, -L / 2 - 0.01);
    head = { x: 0, y: 0.95, z: L / 2 - 0.1 };
    wheels = [
      { x: 0, y: d.wr, z: L / 2 - 0.3, radius: d.wr, width: 0.1, front: true },
      { x: W * 0.47, y: d.wr, z: -L / 2 + 0.75, radius: d.wr, width: 0.12, front: false },
      { x: -W * 0.47, y: d.wr, z: -L / 2 + 0.75, radius: d.wr, width: 0.12, front: false },
    ];
    b.add('rider', riderGeom(), 0, 0.75, L / 2 - 0.85);
  } else if (kind === 'bike') {
    const { L } = d;
    b.box('paint', 0.22, 0.25, 0.7, 0, 0.7, 0.05);
    b.box('trim', 0.25, 0.1, 0.6, 0, 0.88, -0.3);
    b.box('chrome', 0.04, 0.6, 0.04, 0, 0.75, L / 2 - 0.35, 0.35, 0, 0);
    b.box('trim', 0.62, 0.04, 0.04, 0, 1.05, L / 2 - 0.45);
    b.box('head', 0.12, 0.1, 0.05, 0, 0.95, L / 2 - 0.3);
    b.box('tail', 0.08, 0.05, 0.03, 0, 0.78, -L / 2 + 0.05);
    b.box('chrome', 0.06, 0.06, 0.5, 0.15, 0.35, -0.3);
    head = { x: 0, y: 0.95, z: L / 2 - 0.3 };
    wheels = [
      { x: 0, y: d.wr, z: d.wb / 2, radius: d.wr, width: 0.09, front: true },
      { x: 0, y: d.wr, z: -d.wb / 2, radius: d.wr, width: 0.1, front: false },
    ];
    b.add('rider', riderGeom(), 0, 0.85, -0.2);
    if (seed % 3 === 0) b.add('rider', riderGeom(0.9), 0, 0.9, -0.62); // pillion passenger
  }

  return {
    parts: b.parts,
    wheels,
    length: d.L,
    width: d.W,
    height: d.H,
    wheelbase: d.wb,
    driverSeat,
    headlightX: head.x,
    headlightY: head.y,
    headlightZ: head.z,
  };
}

function riderGeom(scale = 1) {
  const parts: THREE.BufferGeometry[] = [];
  const torso = new THREE.CapsuleGeometry(0.17 * scale, 0.45 * scale, 4, 8);
  torso.translate(0, 0.45 * scale, 0);
  parts.push(torso);
  const head = new THREE.SphereGeometry(0.12 * scale, 10, 8);
  head.translate(0, 0.98 * scale, 0.02);
  parts.push(head);
  for (const sx of [-1, 1]) {
    const leg = new THREE.CapsuleGeometry(0.07 * scale, 0.4 * scale, 3, 6);
    leg.rotateX(-1.2);
    leg.translate(sx * 0.12, 0.05, 0.25);
    parts.push(leg);
    const arm = new THREE.CapsuleGeometry(0.05 * scale, 0.42 * scale, 3, 6);
    arm.rotateX(-1.0);
    arm.translate(sx * 0.2, 0.55 * scale, 0.25);
    parts.push(arm);
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

// ---------------- wheels ----------------
export function buildWheelGeoms(radius: number, width: number, style: number, lod = 0) {
  const seg = lod ? 14 : 28;
  const w2 = width / 2;
  const rimR = radius * 0.64;
  // tyre: lathe profile with rounded shoulders and a bulged sidewall (axis = X)
  const prof: [number, number][] = [
    [rimR * 0.99, -w2 * 0.84], [rimR * 1.06, -w2 * 0.96], [radius * 0.84, -w2], [radius * 0.94, -w2 * 0.95], [radius * 0.985, -w2 * 0.82],
    [radius, -w2 * 0.6], [radius, w2 * 0.6], [radius * 0.985, w2 * 0.82], [radius * 0.94, w2 * 0.95], [radius * 0.84, w2], [rimR * 1.06, w2 * 0.96], [rimR * 0.99, w2 * 0.84],
  ];
  const tire = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  tire.rotateZ(Math.PI / 2);
  const dark: THREE.BufferGeometry[] = [tire.toNonIndexed()];
  // brake disc and the dark inner barrel seen through the spokes
  const disc = new THREE.CylinderGeometry(rimR * 0.78, rimR * 0.78, width * 0.5, lod ? 10 : 18).rotateZ(Math.PI / 2);
  dark.push(disc.toNonIndexed());
  const rimParts: THREE.BufferGeometry[] = [];
  const barrel = new THREE.CylinderGeometry(rimR * 0.99, rimR * 0.99, width * 1.68, seg, 1, true).rotateZ(Math.PI / 2);
  const bi = barrel.toNonIndexed();
  // barrel faces inward (seen from outside through the spokes)
  const bp = bi.getAttribute('position');
  for (let i = 0; i < bp.count; i += 3) { const x = bp.getX(i + 1), y = bp.getY(i + 1), z = bp.getZ(i + 1); bp.setXYZ(i + 1, bp.getX(i + 2), bp.getY(i + 2), bp.getZ(i + 2)); bp.setXYZ(i + 2, x, y, z); }
  bi.computeVertexNormals();
  bi.scale(1, 1, 1);
  const barrelG = bi.clone(); barrelG.scale(0.5952, 1, 1); // width*1.68*0.5952 = width
  rimParts.push(barrelG);
  for (const side of [-1, 1]) {
    const face = side * w2 * 0.62;
    // rim lip
    const lip = new THREE.TorusGeometry(rimR * 0.985, 0.012, 5, seg).rotateY(Math.PI / 2);
    lip.translate(side * w2 * 0.86, 0, 0);
    rimParts.push(lip.toNonIndexed());
    if (style === 0) {
      // pressed steel wheel with a domed hubcap and vent holes suggested by a darker ring
      const dish = new THREE.CircleGeometry(rimR * 0.97, seg).rotateY(side * Math.PI / 2);
      dish.translate(face * 0.7, 0, 0);
      rimParts.push(dish.toNonIndexed());
      const cap = new THREE.SphereGeometry(rimR * 0.78, lod ? 10 : 20, 6, 0, Math.PI * 2, 0, 0.55).rotateZ(-side * Math.PI / 2);
      cap.translate(face * 0.7 - side * rimR * 0.78 * Math.cos(0.55), 0, 0);
      rimParts.push(cap.toNonIndexed());
    } else {
      const spokes = style === 1 ? 5 : style === 2 ? 10 : 6;
      const thin = style === 2 ? 0.55 : 1;
      for (let i = 0; i < spokes; i++) {
        const sp = new THREE.BoxGeometry(0.035, rimR * 0.82, (style === 3 ? 0.07 : 0.055) * thin);
        // taper: wider at the rim than at the hub
        const p = sp.getAttribute('position');
        for (let k = 0; k < p.count; k++) if (p.getY(k) < 0) p.setZ(k, p.getZ(k) * 0.55);
        sp.translate(0, rimR * 0.5, 0);
        sp.rotateX((i / spokes) * Math.PI * 2);
        sp.translate(face, 0, 0);
        rimParts.push(sp.toNonIndexed());
      }
      const hub = new THREE.CylinderGeometry(rimR * 0.24, rimR * 0.28, 0.05, 12).rotateZ(Math.PI / 2);
      hub.translate(face + side * 0.01, 0, 0);
      rimParts.push(hub.toNonIndexed());
    }
  }
  const strip = (g: THREE.BufferGeometry) => {
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    return g;
  };
  return { tire: mergeGeometries(dark.map(strip))!, rim: mergeGeometries(rimParts.map(strip))! };
}

// ---------------- materials ----------------
export interface VehicleMaterials {
  paint: THREE.MeshPhysicalMaterial;
  trim: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  amber: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  interior: THREE.MeshStandardMaterial;
  art: THREE.MeshStandardMaterial;
  rider: THREE.MeshStandardMaterial;
  tire: THREE.MeshStandardMaterial;
  rim: THREE.MeshStandardMaterial;
}

export function createVehicleMaterials(c: Customization | null, opts: { paint?: string; seed?: number; plate?: string } = {}): VehicleMaterials {
  const paint = c?.paint ?? opts.paint ?? '#cccccc';
  const headColor = c?.headlight === 'ice' ? '#cfe6ff' : c?.headlight === 'white' ? '#f4f8ff' : '#fff1d0';
  return {
    paint: new THREE.MeshPhysicalMaterial({ color: paint, metalness: 0.15, roughness: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.12, envMapIntensity: 1.0 }),
    trim: new THREE.MeshStandardMaterial({ color: '#16171a', roughness: 0.62, metalness: 0.05 }),
    chrome: new THREE.MeshStandardMaterial({ color: '#d9dce0', roughness: 0.16, metalness: 1, envMapIntensity: 1.3 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#1c262d', roughness: 0.05, metalness: 0.0, transparent: true, depthWrite: false, specularIntensity: 1, ior: 1.52,
      opacity: 0.55 + (c?.tint ?? 0.3) * 0.4, envMapIntensity: 1.6,
    }),
    head: new THREE.MeshPhysicalMaterial({ color: '#c4ccd4', emissive: headColor, emissiveIntensity: 0.0, roughness: 0.1, metalness: 0.92, clearcoat: 1, envMapIntensity: 1.2 }),
    tail: new THREE.MeshPhysicalMaterial({ color: '#6a0606', emissive: '#ff1a10', emissiveIntensity: 0.08, roughness: 0.12, clearcoat: 1 }),
    amber: new THREE.MeshStandardMaterial({ color: '#c46a00', emissive: '#ff9a10', emissiveIntensity: 0.0, roughness: 0.2 }),
    plate: new THREE.MeshStandardMaterial({ map: plateTexture(c?.plate ?? opts.plate ?? 'KHI-786'), roughness: 0.5 }),
    interior: new THREE.MeshStandardMaterial({ color: c?.interior ?? '#2a2724', roughness: 0.9, side: THREE.DoubleSide }),
    art: new THREE.MeshStandardMaterial({ map: truckArtTexture(opts.seed ?? 0), roughness: 0.5, metalness: 0.1 }),
    rider: new THREE.MeshStandardMaterial({ color: ['#e9e4d8', '#4a5d7a', '#6b3f2a', '#2f4f3f', '#9aa0a8'][(opts.seed ?? 0) % 5], roughness: 0.9 }),
    tire: new THREE.MeshStandardMaterial({ color: '#19191a', roughness: 0.86 }),
    rim: new THREE.MeshStandardMaterial({ color: c?.wheelColor ?? '#b8bcc2', roughness: 0.25, metalness: 0.9 }),
  };
}

export interface VehicleMesh {
  root: THREE.Group; // positioned at ground under centre
  body: THREE.Group; // sprung part (pitch / roll / heave)
  wheelPivots: THREE.Group[]; // steer about Y
  wheelSpinners: THREE.Group[]; // spin about X
  parts: VehicleParts;
  materials: VehicleMaterials;
  dispose(): void;
}

/**
 * Build a renderable vehicle: parts merged per material (few draw calls), wheels separate.
 * A catalogue car whose 3D model has been loaded (see carModels.ts) is built from that model.
 */
export function buildVehicleMesh(kind: ModelKind, spec: VehicleSpec | undefined, mats: VehicleMaterials, seed = 0, wheelStyle = 0, castShadow = true, opts: { lod: number; player: boolean; procedural?: boolean } = { lod: 1, player: false }): VehicleMesh {
  // procedural: always the built-in body, even when the car has a 3D model (the light far copy of traffic)
  if (spec && !opts.procedural) {
    const model = getCarModel(spec.id, opts.lod === 0 ? 'full' : 'traffic');
    if (model) return buildModelMesh(model, mats, castShadow, opts.player);
  }
  const parts = buildVehicleParts(kind, spec, seed, opts);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const geoms: THREE.BufferGeometry[] = [];
  for (const [cat, list] of parts.parts) {
    const merged = mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
      // normalise attributes for merging
      if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.getAttribute('position').count) * 2), 2));
      return g;
    }));
    if (!merged) continue;
    if (cat === 'art') fixPlanarUV(merged);
    geoms.push(merged);
    const mesh = new THREE.Mesh(merged, cat === 'amberL' || cat === 'amberR' ? mats.amber : mats[cat]);
    mesh.castShadow = castShadow && cat !== 'glass';
    mesh.receiveShadow = cat === 'paint';
    mesh.name = cat;
    body.add(mesh);
  }
  addContactShadow(root, parts.wheels);
  const wg = buildWheelGeoms(parts.wheels[0].radius, parts.wheels[0].width, wheelStyle, opts.lod);
  geoms.push(wg.tire, wg.rim);
  const wheelPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Group[] = [];
  for (const w of parts.wheels) {
    const pivot = new THREE.Group();
    pivot.position.set(w.x, w.y, w.z);
    const spin = new THREE.Group();
    const tire = new THREE.Mesh(wg.tire, mats.tire);
    const rim = new THREE.Mesh(wg.rim, mats.rim);
    tire.castShadow = castShadow;
    spin.add(tire, rim);
    pivot.add(spin);
    root.add(pivot);
    wheelPivots.push(pivot);
    wheelSpinners.push(spin);
  }
  return {
    root,
    body,
    wheelPivots,
    wheelSpinners,
    parts,
    materials: mats,
    dispose() {
      geoms.forEach((g) => g.dispose());
    },
  };
}

/** Soft contact shadow: grounds the car even where the shadow map is coarse. */
function addContactShadow(root: THREE.Group, wheels: VehicleParts['wheels']) {
  const xs = wheels.map((w) => Math.abs(w.x)), zs = wheels.map((w) => w.z);
  const sw = Math.max(...xs) * 2 + 0.9, sl = Math.max(...zs) - Math.min(...zs) + wheels[0].radius * 2 + 1.0;
  const sh = new THREE.Mesh(contactShadowGeom, contactShadowMaterial());
  sh.scale.set(sw, 1, sl);
  sh.position.set(0, 0.035, (Math.max(...zs) + Math.min(...zs)) / 2);
  sh.renderOrder = 1;
  sh.name = 'contactShadow';
  root.add(sh);
}

/**
 * A car from a loaded 3D model. It keeps the same contract as the procedural car: a mesh named "paint"
 * (repainted with mats.paint, dented on impact), "amberL"/"amberR" (indicator glow, toggled by visibility),
 * head and tail lamps that follow mats.head / mats.tail, and wheel pivots that steer and spin.
 */
function buildModelMesh(model: PreparedModel, mats: VehicleMaterials, castShadow: boolean, player: boolean): VehicleMesh {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const owned: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  // the indicator glow sits on the model's own lens
  mats.amber.polygonOffset = true;
  mats.amber.polygonOffsetFactor = -2;
  mats.amber.polygonOffsetUnits = -2;
  const amberGroups: Partial<Record<'amberL' | 'amberR', THREE.Group>> = {};
  // The player's full model can be 200-350k triangles; drawing it a second time into the shadow map costs a
  // lot on integrated GPUs. Its lighter traffic copy casts the shadow instead, from a layer only the shadow
  // camera sees (the shadow looks the same).
  const proxy = player && castShadow ? getCarModel(model.id, 'traffic') : null;
  const shadowProxy = proxy && proxy !== model && proxy.tris < model.tris ? proxy : null;
  const castOwn = castShadow && !shadowProxy;

  const lamp = (mesh: THREE.Mesh, src: THREE.Material, ctrl: THREE.MeshStandardMaterial) => {
    if (!(src as THREE.MeshStandardMaterial).isMeshStandardMaterial) return src;
    const m = (src as THREE.MeshStandardMaterial).clone();
    m.emissiveMap = null;
    m.emissive.copy(ctrl.emissive);
    m.emissiveIntensity = 0;
    if (m.transparent) m.opacity = Math.max(m.opacity, 0.55);
    ownedMats.push(m);
    // the game drives mats.head / mats.tail (lights on, braking, reversing); copy that onto the model's lens
    mesh.onBeforeRender = () => {
      m.emissive.copy(ctrl.emissive);
      m.emissiveIntensity = ctrl.emissiveIntensity * 0.8;
    };
    return m;
  };

  const add = (parent: THREE.Object3D, p: Piece) => {
    let geom = p.geom;
    const mesh = new THREE.Mesh();
    let material: THREE.Material;
    if (p.role === 'paint') {
      material = mats.paint;
      if (player) owned.push((geom = geom.clone())); // dents edit the player's own copy
      mesh.name = 'paint';
    } else if (p.role === 'plate') material = mats.plate;
    else if (p.role === 'head' || p.role === 'tail') material = lamp(mesh, p.material!, p.role === 'head' ? mats.head : mats.tail);
    else material = p.material!;
    mesh.geometry = geom;
    mesh.material = material;
    mesh.castShadow = castOwn && p.role !== 'glass';
    mesh.receiveShadow = p.role === 'paint' || p.role === 'body';
    if (p.role === 'glass') mesh.renderOrder = 2;
    parent.add(mesh);
    if (p.role === 'amberL' || p.role === 'amberR') {
      let g = amberGroups[p.role];
      if (!g) {
        g = amberGroups[p.role] = new THREE.Group();
        g.name = p.role;
        g.visible = false;
        body.add(g);
      }
      const glow = new THREE.Mesh(p.geom, mats.amber);
      glow.renderOrder = 3;
      g.add(glow);
    }
  };
  for (const p of model.pieces) add(body, p);
  if (!player) for (const p of model.steering) add(body, p); // the player's cockpit has its own animated wheel

  const wheels: VehicleParts['wheels'] = model.wheels.map(({ x, y, z, radius, width, front }) => ({ x, y, z, radius, width, front }));
  addContactShadow(root, wheels);
  const wheelPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Group[] = [];
  for (const w of model.wheels) {
    const pivot = new THREE.Group();
    pivot.position.set(w.x, w.y, w.z);
    const spin = new THREE.Group();
    for (const p of w.spin) add(spin, p);
    pivot.add(spin);
    for (const p of w.fixed) add(pivot, p);
    root.add(pivot);
    wheelPivots.push(pivot);
    wheelSpinners.push(spin);
  }
  if (shadowProxy) {
    const caster = (parent: THREE.Object3D, p: Piece) => {
      if (p.role === 'glass') return;
      const m = new THREE.Mesh(p.geom, shadowProxyMaterial);
      m.castShadow = true;
      m.layers.set(SHADOW_ONLY_LAYER);
      m.name = 'shadowProxy';
      parent.add(m);
    };
    for (const p of shadowProxy.pieces) caster(body, p);
    // wheels: the shadow of a round wheel doesn't change as it spins, so the proxy's wheels just sit in place
    for (const w of shadowProxy.wheels) {
      const g = new THREE.Group();
      g.position.set(w.x, w.y, w.z);
      for (const p of [...w.spin, ...w.fixed]) caster(g, p);
      root.add(g);
    }
  }
  const parts: VehicleParts = {
    parts: new Map(),
    wheels,
    length: model.length,
    width: model.width,
    height: model.height,
    wheelbase: model.wheelbase,
    driverSeat: model.driverSeat.clone(),
    headlightX: model.head.x,
    headlightY: model.head.y,
    headlightZ: model.head.z,
  };
  return {
    root,
    body,
    wheelPivots,
    wheelSpinners,
    parts,
    materials: mats,
    dispose() {
      // the model's geometry and materials are shared by every car of this type; only free this car's copies
      owned.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
    },
  };
}

/** Objects on this layer are drawn only into the sun's shadow map (see Environment), never on screen. */
export const SHADOW_ONLY_LAYER = 1;
const shadowProxyMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

const contactShadowGeom = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
let _contactMat: THREE.MeshBasicMaterial | null = null;
function contactShadowMaterial() {
  if (_contactMat) return _contactMat;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const img = g.createImageData(64, 64);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      // rounded-rectangle falloff
      const dx = Math.max(0, Math.abs(x - 31.5) / 32 - 0.45) / 0.55, dy = Math.max(0, Math.abs(y - 31.5) / 32 - 0.55) / 0.45;
      const a = Math.max(0, 1 - Math.hypot(dx, dy));
      img.data[(y * 64 + x) * 4 + 3] = Math.round(a * a * 255);
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  _contactMat = new THREE.MeshBasicMaterial({ color: '#000000', map: t, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  return _contactMat;
}

/** Plates/art panels: project UVs from the dominant plane so textures map cleanly. */
function fixPlanarUV(g: THREE.BufferGeometry) {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const size = new THREE.Vector3();
  bb.getSize(size);
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u = 0, v = 0;
    if (nx >= ny && nx >= nz) {
      u = (pos.getZ(i) - bb.min.z) / (size.z || 1);
      v = (pos.getY(i) - bb.min.y) / (size.y || 1);
      if (nor.getX(i) < 0) u = 1 - u;
    } else if (nz >= ny) {
      u = (pos.getX(i) - bb.min.x) / (size.x || 1);
      v = (pos.getY(i) - bb.min.y) / (size.y || 1);
    } else {
      u = (pos.getX(i) - bb.min.x) / (size.x || 1);
      v = (pos.getZ(i) - bb.min.z) / (size.z || 1);
    }
    uv.setXY(i, u * 2, v);
  }
  uv.needsUpdate = true;
}
