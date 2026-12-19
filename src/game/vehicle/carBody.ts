import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * Lofted car bodies. Instead of an extruded side slab, the body is a smooth shell swept along the car:
 * every station along Z gets a real cross-section (tucked-under sill, bulging door, rounded shoulder,
 * crowned hood/roof), the plan view has rounded corners, wheel arches are cut into the sides, and a
 * separate greenhouse loft forms windscreen, side glass, roof, A/B/C pillars and rear glass with
 * tumblehome. Panel seams, lamps, bumpers, mirrors, handles, wipers, exhaust, plates and a seated
 * interior are added on top. Local frame: +Z forward, +Y up, -X = right-hand (driver) side.
 */

export type Cat = 'paint' | 'trim' | 'chrome' | 'glass' | 'head' | 'tail' | 'amber' | 'amberL' | 'amberR' | 'plate' | 'interior';
export type Sink = (cat: Cat, g: THREE.BufferGeometry) => void;

export interface CarDim {
  L: number;
  W: number;
  H: number;
  wb: number;
  wr: number;
  clear: number;
}

/** Shape key points. z values are fractions of the length (+0.5 = front), y values fractions of the height. */
export interface CarShape {
  hood: [number, number][]; // lower-body top from the nose back to the windscreen base
  belt: number;
  ws: number; // windscreen base
  rf: number; // roof front
  rr: number; // roof rear
  rb: number; // rear glass base
  tail: [number, number][]; // lower-body top from the rear glass base to the tail
  roofW: number; // roof half-width relative to the body half-width (tumblehome)
  planF: number; // plan-view corner radius at the front (m)
  planR: number;
  cPillar: number; // side glass ends here (z fraction); behind it is a painted C-pillar
  doors: number[]; // door seam stations (z fractions)
  bumper: 'trim' | 'paint' | 'chrome';
  cladding?: boolean; // black lower cladding (SUVs)
  lamp: { w: number; h: number; drop: number; inset: number };
  tailLamp: { w: number; h: number; drop: number; vertical?: boolean };
  grille: 'slats' | 'mesh' | 'chromeBar';
  crown: number; // roof / hood crown (m)
  bed?: boolean; // pickup: lower body ends at the cab, an open load bed follows
}

export const SHAPES: Record<string, CarShape> = {
  // 800 cc kei saloon in the spirit of the Mehran: short flat bonnet, upright glass, small boot.
  kei: {
    hood: [[0.5, 0.5], [0.48, 0.555], [0.4, 0.585], [0.27, 0.615]], belt: 0.635,
    ws: 0.26, rf: 0.06, rr: -0.3, rb: -0.4, tail: [[-0.4, 0.645], [-0.46, 0.64], [-0.5, 0.6]],
    roofW: 0.86, planF: 0.16, planR: 0.14, cPillar: -0.27, doors: [0.24, -0.02, -0.28],
    bumper: 'chrome', lamp: { w: 0.27, h: 0.14, drop: 0.09, inset: 0.12 }, tailLamp: { w: 0.14, h: 0.2, drop: 0.07, vertical: true },
    grille: 'slats', crown: 0.012,
  },
  // modern hatchback (Alto / Cultus / Swift class): rounded nose, steep tailgate
  hatch: {
    hood: [[0.5, 0.43], [0.485, 0.5], [0.42, 0.555], [0.25, 0.615]], belt: 0.64,
    ws: 0.24, rf: 0.02, rr: -0.38, rb: -0.47, tail: [[-0.47, 0.64], [-0.5, 0.6]],
    roofW: 0.8, planF: 0.3, planR: 0.24, cPillar: -0.34, doors: [0.22, -0.04, -0.32],
    bumper: 'paint', lamp: { w: 0.3, h: 0.12, drop: 0.07, inset: 0.06 }, tailLamp: { w: 0.12, h: 0.24, drop: 0.04, vertical: true },
    grille: 'mesh', crown: 0.02,
  },
  // three-box saloon (City / Corolla / Civic class)
  sedan: {
    hood: [[0.5, 0.41], [0.48, 0.49], [0.38, 0.55], [0.2, 0.615]], belt: 0.64,
    ws: 0.2, rf: -0.02, rr: -0.22, rb: -0.35, tail: [[-0.35, 0.645], [-0.44, 0.655], [-0.5, 0.6]],
    roofW: 0.79, planF: 0.32, planR: 0.28, cPillar: -0.2, doors: [0.18, -0.06, -0.28],
    bumper: 'paint', lamp: { w: 0.36, h: 0.11, drop: 0.06, inset: 0.05 }, tailLamp: { w: 0.32, h: 0.11, drop: 0.06 },
    grille: 'chromeBar', crown: 0.022,
  },
  suv: {
    hood: [[0.5, 0.5], [0.48, 0.565], [0.4, 0.6], [0.26, 0.625]], belt: 0.64,
    ws: 0.25, rf: 0.08, rr: -0.44, rb: -0.49, tail: [[-0.49, 0.64], [-0.5, 0.61]],
    roofW: 0.86, planF: 0.26, planR: 0.18, cPillar: -0.43, doors: [0.24, 0.0, -0.3],
    bumper: 'paint', cladding: true, lamp: { w: 0.34, h: 0.13, drop: 0.07, inset: 0.06 }, tailLamp: { w: 0.12, h: 0.3, drop: 0.04, vertical: true },
    grille: 'chromeBar', crown: 0.02,
  },
  pickup: {
    hood: [[0.5, 0.5], [0.48, 0.56], [0.4, 0.59], [0.24, 0.61]], belt: 0.62,
    ws: 0.23, rf: 0.09, rr: -0.08, rb: -0.1, tail: [[-0.1, 0.62], [-0.5, 0.62]],
    roofW: 0.86, planF: 0.24, planR: 0.06, cPillar: -0.09, doors: [0.22, 0.04, -0.09],
    bumper: 'chrome', cladding: true, lamp: { w: 0.32, h: 0.14, drop: 0.08, inset: 0.06 }, tailLamp: { w: 0.11, h: 0.3, drop: 0.05, vertical: true },
    grille: 'chromeBar', crown: 0.015, bed: true,
  },
  sports: {
    hood: [[0.5, 0.33], [0.48, 0.4], [0.33, 0.47], [0.12, 0.56]], belt: 0.6,
    ws: 0.11, rf: -0.1, rr: -0.2, rb: -0.42, tail: [[-0.42, 0.6], [-0.48, 0.6], [-0.5, 0.55]],
    roofW: 0.72, planF: 0.42, planR: 0.32, cPillar: -0.16, doors: [0.1, -0.17],
    bumper: 'paint', lamp: { w: 0.38, h: 0.08, drop: 0.05, inset: 0.03 }, tailLamp: { w: 0.4, h: 0.07, drop: 0.07 },
    grille: 'mesh', crown: 0.02,
  },
  // one-box micro van (Bolan / Every class)
  van: {
    hood: [[0.5, 0.42], [0.485, 0.48], [0.46, 0.52]], belt: 0.54,
    ws: 0.455, rf: 0.36, rr: -0.48, rb: -0.5, tail: [],
    roofW: 0.9, planF: 0.12, planR: 0.08, cPillar: -0.06, doors: [0.42, 0.05, -0.15],
    bumper: 'trim', lamp: { w: 0.2, h: 0.13, drop: 0.13, inset: 0.1 }, tailLamp: { w: 0.11, h: 0.24, drop: 0.12, vertical: true },
    grille: 'slats', crown: 0.015,
  },
};

// ---------------- curve helpers ----------------
type P2 = [number, number];
function chaikin(pts: P2[], iters: number): P2[] {
  let p = pts;
  for (let it = 0; it < iters; it++) {
    const out: P2[] = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1];
      out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    out.push(p[p.length - 1]);
    p = out;
  }
  return p;
}
/** Piecewise-linear y(z) over points sorted by z ascending. */
function sampler(pts: P2[]) {
  const s = [...pts].sort((a, b) => a[0] - b[0]);
  return (z: number) => {
    if (z <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) {
      if (z <= s[i][0]) {
        const [z0, y0] = s[i - 1], [z1, y1] = s[i];
        return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0 || 1);
      }
    }
    return s[s.length - 1][1];
  };
}

class Buf {
  pos: number[] = [];
  nor: number[] = [];
  tri(a: THREE.Vector3, na: THREE.Vector3, b: THREE.Vector3, nb: THREE.Vector3, c: THREE.Vector3, nc: THREE.Vector3) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.nor.push(na.x, na.y, na.z, nb.x, nb.y, nb.z, nc.x, nc.y, nc.z);
  }
  geom() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((this.pos.length / 3) * 2), 2));
    return g;
  }
}

/** Smooth vertex normals for a (rows x cols) grid with consistent outward winding. */
function gridNormals(grid: THREE.Vector3[][]) {
  const rows = grid.length, cols = grid[0].length;
  const pos = new Float32Array(rows * cols * 3);
  grid.forEach((row, i) => row.forEach((v, j) => v.toArray(pos, (i * cols + j) * 3)));
  const idx: number[] = [];
  for (let i = 0; i < rows - 1; i++)
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j, b = a + cols, c = a + 1, d = b + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  const out = grid.map((row, i) => row.map((_, j) => new THREE.Vector3(n.getX(i * cols + j), n.getY(i * cols + j), n.getZ(i * cols + j))));
  g.dispose();
  return out;
}

const rbox = (w: number, h: number, d: number, r: number, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
function put(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)));
  return g;
}
function flip(g: THREE.BufferGeometry) {
  const ng = g.index ? g.toNonIndexed() : g;
  const p = ng.getAttribute('position');
  for (let i = 0; i < p.count; i += 3) {
    const x = p.getX(i + 1), y = p.getY(i + 1), z = p.getZ(i + 1);
    p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
    p.setXYZ(i + 2, x, y, z);
  }
  ng.computeVertexNormals();
  return ng;
}

export interface CarResult {
  driverSeat: THREE.Vector3;
  head: { x: number; y: number; z: number };
}

/**
 * Build a car body into `sink`. `lod` 0 = player quality, 1 = traffic (fewer stations / columns).
 * `steeringWheel` adds a static wheel (the player's cockpit has its own animated one).
 */
export function buildCarBody(kind: string, d: CarDim, sink: Sink, opts: { lod: number; steeringWheel: boolean; seed: number }): CarResult {
  const S = SHAPES[kind] ?? SHAPES.sedan;
  const { L, W, H, wb, wr } = d;
  const lod = opts.lod;
  const zf = (f: number) => f * L;
  const yf = (f: number) => f * H;
  const sill = d.clear + 0.05;
  const belt = yf(S.belt);
  const zWs = zf(S.ws), zRb = zf(S.rb);
  const archR = wr + 0.065;
  const wheelZ = [wb / 2, -wb / 2];

  // ---- profiles ----
  const topPts: P2[] = [...S.hood.map(([z, y]) => [zf(z), yf(y)] as P2), [zWs, belt], [zRb, belt], ...S.tail.map(([z, y]) => [zf(z), yf(y)] as P2)];
  if (S.bed) topPts.push([-L / 2, belt]);
  if (!S.tail.length && !S.bed) topPts.push([-L / 2, belt]);
  const topY = sampler(chaikin([...topPts].sort((a, b) => b[0] - a[0]), 2));
  const ghPts: P2[] = [
    [zWs, belt],
    [zWs + (zf(S.rf) - zWs) * 0.5, belt + (H - belt) * 0.56],
    [zf(S.rf), H],
    [zf(S.rr), H],
    [zf(S.rr) + (zRb - zf(S.rr)) * 0.5, belt + (H - belt) * 0.55],
    [zRb, belt],
  ];
  const ghY = sampler(chaikin(ghPts, 3));
  const zEnd = S.bed ? zf(S.rb) - 0.02 : -L / 2; // lower body rear end (pickups: the cab back)
  const halfW = (z: number) => {
    let hw = W / 2;
    const f = z - (L / 2 - S.planF);
    if (f > 0) hw = W / 2 - S.planF + Math.sqrt(Math.max(0, S.planF * S.planF - f * f));
    const r = -L / 2 + S.planR - z;
    if (r > 0) hw = W / 2 - S.planR + Math.sqrt(Math.max(0, S.planR * S.planR - r * r));
    return hw;
  };
  const bottomY = (z: number) => {
    let y = sill + (Math.abs(z) > wb / 2 + archR ? 0.04 : 0);
    for (const wz of wheelZ) {
      const dz = z - wz;
      if (Math.abs(dz) < archR) y = Math.max(y, wr + Math.sqrt(archR * archR - dz * dz) * 0.98);
    }
    return y;
  };

  // ---- stations ----
  const stations = (z0: number, z1: number, step: number, extra: number[]) => {
    const s = new Set<number>();
    for (let z = z0; z < z1; z += step) s.add(+z.toFixed(4));
    s.add(z1);
    for (const e of extra) if (e > z0 && e < z1) s.add(+e.toFixed(4));
    for (const wz of wheelZ)
      for (let k = -1; k <= 1; k += lod ? 0.25 : 0.125) {
        const z = wz + k * archR;
        if (z > z0 && z < z1) s.add(+z.toFixed(4));
      }
    return [...s].sort((a, b) => a - b);
  };

  const bufs = new Map<Cat, Buf>();
  const B = (c: Cat) => {
    if (!bufs.has(c)) bufs.set(c, new Buf());
    return bufs.get(c)!;
  };

  // ================= lower body =================
  const NS = lod ? 6 : 9; // side levels
  const NR = lod ? 3 : 5; // shoulder rounding
  const NT = lod ? 3 : 5; // across the top (per side)
  const shR = 0.075;
  const lowZ = stations(zEnd, L / 2, lod ? 0.1 : 0.055, [zWs, zRb, ...S.doors.map(zf)]);
  type Col = { zone: 'side' | 'sh' | 'top' };
  const lowCols: Col[] = [];
  const section = (z: number, out: THREE.Vector3[]) => {
    const hw = halfW(z), yb = bottomY(z), yt = topY(z);
    const half: THREE.Vector3[] = [];
    const sideTop = yt - shR;
    for (let k = 0; k <= NS; k++) {
      const f = k / NS;
      const y = Math.max(yb, sill + f * (sideTop - sill));
      const bulge = 0.958 + 0.042 * Math.sin(Math.PI * (0.12 + 0.76 * f)) - 0.035 * Math.max(0, (0.18 - f) / 0.18);
      half.push(new THREE.Vector3(hw * bulge, y, z));
    }
    const xs = hw * 0.965;
    for (let k = 1; k <= NR; k++) {
      const a = (k / NR) * (Math.PI / 2);
      half.push(new THREE.Vector3(xs - shR + Math.cos(a) * shR, sideTop + Math.sin(a) * shR, z));
    }
    const x0 = xs - shR;
    for (let k = 1; k <= NT; k++) {
      const x = x0 * (1 - k / NT);
      half.push(new THREE.Vector3(x, yt + S.crown * (1 - (x / x0) ** 2), z));
    }
    // left (+x) half from bottom to centre, then mirrored right half from centre to bottom
    for (const v of half) out.push(v);
    for (let k = half.length - 2; k >= 0; k--) out.push(new THREE.Vector3(-half[k].x, half[k].y, z));
  };
  {
    const sideCount = NS + 1, shCount = NR, topCount = NT;
    const zones: Col['zone'][] = [];
    for (let k = 0; k < sideCount; k++) zones.push('side');
    for (let k = 0; k < shCount; k++) zones.push('sh');
    for (let k = 0; k < topCount; k++) zones.push('top');
    const mirrored = [...zones, ...zones.slice(0, -1).reverse()];
    mirrored.forEach((zone) => lowCols.push({ zone }));
    const grid = lowZ.map((z) => {
      const row: THREE.Vector3[] = [];
      section(z, row);
      return row;
    });
    const nrm = gridNormals(grid);
    const cols = grid[0].length;
    for (let i = 0; i < grid.length - 1; i++) {
      const zc = (lowZ[i] + lowZ[i + 1]) / 2;
      const inCabin = zc > zRb + 0.01 && zc < zWs - 0.01;
      for (let j = 0; j < cols - 1; j++) {
        const za = lowCols[j].zone, zb = lowCols[j + 1].zone;
        if (inCabin && za === 'top' && zb === 'top') continue; // open cabin: the interior shows through the glass
        if (inCabin && ((za === 'sh' && zb === 'top') || (za === 'top' && zb === 'sh'))) continue;
        const a = grid[i][j], b = grid[i + 1][j], c = grid[i][j + 1], dd = grid[i + 1][j + 1];
        if (a.distanceToSquared(c) < 1e-8 && b.distanceToSquared(dd) < 1e-8) continue;
        let cat: Cat = 'paint';
        if (S.cladding && za === 'side' && zb === 'side' && (a.y + c.y) / 2 < sill + 0.16) cat = 'trim';
        const bf = B(cat);
        bf.tri(a, nrm[i][j], c, nrm[i][j + 1], b, nrm[i + 1][j]);
        bf.tri(b, nrm[i + 1][j], c, nrm[i][j + 1], dd, nrm[i + 1][j + 1]);
      }
    }
    // front and rear caps
    const cap = (row: THREE.Vector3[], dir: 1 | -1) => {
      const contour = row.map((v) => new THREE.Vector2(v.x, v.y));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const n = new THREE.Vector3(0, 0, dir);
      const bf = B('paint');
      for (const [i0, i1, i2] of tris) {
        const p0 = row[i0], p1 = row[i1], p2 = row[i2];
        const cross = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0));
        if (cross.z * dir >= 0) bf.tri(p0, n, p1, n, p2, n);
        else bf.tri(p0, n, p2, n, p1, n);
      }
    };
    cap(grid[grid.length - 1], 1);
    cap(grid[0], -1);

    // cabin: inner door trims, floor, and a shelf behind the rear seat
    const inner = B('interior');
    const iz0 = zRb + 0.02, iz1 = zWs - 0.02;
    for (const sx of [1, -1]) {
      const hw0 = halfW((iz0 + iz1) / 2) - 0.06;
      const panel = new THREE.PlaneGeometry(iz1 - iz0, belt - sill - 0.05);
      panel.rotateY(sx > 0 ? -Math.PI / 2 : Math.PI / 2);
      put(panel, sx * hw0, (belt + sill + 0.05) / 2, (iz0 + iz1) / 2);
      sink('interior', panel);
      // door top rail (the shoulder seen from inside)
      sink('interior', put(rbox(0.07, 0.04, iz1 - iz0, 0.015), sx * (hw0 + 0.01), belt - 0.01, (iz0 + iz1) / 2));
    }
    void inner;
    sink('interior', put(new THREE.PlaneGeometry(W - 0.14, iz1 - iz0).rotateX(-Math.PI / 2), 0, sill + 0.1, (iz0 + iz1) / 2));
    if (!S.bed && S.rb > -0.47) sink('interior', put(new THREE.PlaneGeometry(W - 0.16, Math.max(0.1, zf(S.rr) - zRb + 0.05)).rotateX(-Math.PI / 2), 0, belt - 0.02, (zf(S.rr) + zRb) / 2));
  }

  // ================= greenhouse =================
  const NGS = lod ? 3 : 5, NGR = lod ? 2 : 4, NGT = lod ? 3 : 5;
  const ghZ = stations(zRb, zWs, lod ? 0.07 : 0.035, [zf(S.cPillar), zf(S.rf), zf(S.rr)]);
  const zB = (zf(S.rf) + zf(S.rr)) / 2 + (S.doors.length > 2 ? zf(S.doors[1]) - (zf(S.rf) + zf(S.rr)) / 2 : 0);
  {
    const zones: ('side' | 'cr' | 'top')[] = [];
    const grid = ghZ.map((z) => {
      const hwb = halfW(z) * 0.93;
      const gy = Math.max(belt + 0.002, ghY(z));
      const hRoof = W / 2 * S.roofW;
      const h = gy - belt;
      const rc = Math.min(0.11, h * 0.45);
      const half: THREE.Vector3[] = [];
      const topX = hRoof;
      zones.length = 0;
      for (let k = 0; k <= NGS; k++) {
        const f = k === 0 ? 0 : 0.035 + ((k - 1) / (NGS - 1)) * 0.965;
        const y = belt + f * (h - rc);
        const x = hwb + (topX - hwb) * f + 0.03 * Math.sin(Math.PI * f) * (h / (H - belt));
        half.push(new THREE.Vector3(x, y, z));
        zones.push('side');
      }
      for (let k = 1; k <= NGR; k++) {
        const a = (k / NGR) * (Math.PI / 2);
        half.push(new THREE.Vector3(topX - rc + Math.cos(a) * rc, gy - rc + Math.sin(a) * rc, z));
        zones.push('cr');
      }
      const x0 = topX - rc;
      for (let k = 1; k <= NGT; k++) {
        const x = x0 * (1 - k / NGT);
        half.push(new THREE.Vector3(x, gy + S.crown * (h / (H - belt)) * (1 - (x / x0) ** 2), z));
        zones.push('top');
      }
      const row = [...half];
      for (let k = half.length - 2; k >= 0; k--) row.push(new THREE.Vector3(-half[k].x, half[k].y, z));
      return row;
    });
    const zoneOf = [...zones, ...zones.slice(0, -1).reverse()];
    const nrm = gridNormals(grid);
    const cols = grid[0].length;
    const head = B('interior');
    const nTmp = new THREE.Vector3();
    for (let i = 0; i < grid.length - 1; i++) {
      const zc = (ghZ[i] + ghZ[i + 1]) / 2;
      for (let j = 0; j < cols - 1; j++) {
        const za = zoneOf[j], zb = zoneOf[j + 1];
        const a = grid[i][j], b = grid[i + 1][j], c = grid[i][j + 1], dd = grid[i + 1][j + 1];
        if (a.distanceToSquared(b) < 1e-9 && c.distanceToSquared(dd) < 1e-9) continue;
        nTmp.copy(nrm[i][j]).add(nrm[i + 1][j + 1]).normalize();
        let cat: Cat;
        if (za === 'top' && zb === 'top') cat = nTmp.y > 0.8 ? 'paint' : 'glass';
        else if (za === 'side' && zb === 'side') {
          cat = 'glass';
          const lowest = j === 0 || j === cols - 2;
          if (lowest) cat = 'trim';
          else if (Math.abs(zc - zB) < 0.045) cat = 'trim';
          else if (zc < zf(S.cPillar)) cat = 'paint';
        } else cat = 'paint';
        const bf = B(cat);
        bf.tri(a, nrm[i][j], c, nrm[i][j + 1], b, nrm[i + 1][j]);
        bf.tri(b, nrm[i + 1][j], c, nrm[i][j + 1], dd, nrm[i + 1][j + 1]);
        // headliner / pillar trim seen from inside the cabin
        if (cat === 'paint' || cat === 'trim') {
          const off = (v: THREE.Vector3, n: THREE.Vector3) => v.clone().addScaledVector(n, -0.018);
          const ni = (n: THREE.Vector3) => n.clone().negate();
          head.tri(off(a, nrm[i][j]), ni(nrm[i][j]), off(b, nrm[i + 1][j]), ni(nrm[i + 1][j]), off(c, nrm[i][j + 1]), ni(nrm[i][j + 1]));
          head.tri(off(b, nrm[i + 1][j]), ni(nrm[i + 1][j]), off(dd, nrm[i + 1][j + 1]), ni(nrm[i + 1][j + 1]), off(c, nrm[i][j + 1]), ni(nrm[i][j + 1]));
        }
      }
    }
  }

  // ================= panel seams =================
  if (!lod) {
    const seam = B('trim');
    const seamAt = (z: number, yMax: number) => {
      const row: THREE.Vector3[] = [];
      section(z, row);
      const nrow: THREE.Vector3[] = [];
      for (let k = 0; k < row.length; k++) {
        const p = row[Math.max(0, k - 1)], q = row[Math.min(row.length - 1, k + 1)];
        const t = new THREE.Vector3().subVectors(q, p);
        nrow.push(new THREE.Vector3(t.y, -t.x, 0).normalize());
      }
      // two ribbons (left and right side), each from the sill up to yMax
      const half = Math.floor(row.length / 2);
      for (const range of [[0, half], [row.length - 1, row.length - 1 - half]] as const) {
        const step = range[1] > range[0] ? 1 : -1;
        for (let k = range[0]; k !== range[1]; k += step) {
          const p = row[k], q = row[k + step];
          if (p.y > yMax || q.y > yMax || p.distanceToSquared(q) < 1e-8) continue;
          const np = nrow[k].clone().multiplyScalar(step > 0 ? 1 : -1), nq = nrow[k + step].clone().multiplyScalar(step > 0 ? 1 : -1);
          if (np.x * p.x < 0) np.negate();
          if (nq.x * q.x < 0) nq.negate();
          const o = 0.0025, hw = 0.0035;
          const a = p.clone().addScaledVector(np, o).setZ(z - hw), b = p.clone().addScaledVector(np, o).setZ(z + hw);
          const c = q.clone().addScaledVector(nq, o).setZ(z - hw), dd = q.clone().addScaledVector(nq, o).setZ(z + hw);
          seam.tri(a, np, c, nq, b, np);
          seam.tri(b, np, c, nq, dd, nq);
          seam.tri(a, np, b, np, c, nq);
          seam.tri(b, np, dd, nq, c, nq);
        }
      }
    };
    for (const dz of S.doors) seamAt(zf(dz), belt - 0.01);
    // bonnet shut line just behind the headlamps
    const hz = L / 2 - 0.1;
    const hy = topY(hz);
    const hwz = halfW(hz) * 0.9;
    const n = new THREE.Vector3(0, 1, 0);
    // follows the crowned bonnet across the car
    const line = (z: number, yt: number, hw: number) => {
      const x0 = hw / 0.9 * 0.965 - shR;
      const yAt = (x: number) => yt + S.crown * (1 - Math.min(1, (x / x0) ** 2)) + 0.004;
      for (let k = 0; k < 10; k++) {
        const xa = -hw + (2 * hw * k) / 10, xb = -hw + (2 * hw * (k + 1)) / 10;
        const a = new THREE.Vector3(xa, yAt(xa), z - 0.004), b = new THREE.Vector3(xb, yAt(xb), z - 0.004);
        const c = new THREE.Vector3(xa, yAt(xa), z + 0.004), dd = new THREE.Vector3(xb, yAt(xb), z + 0.004);
        seam.tri(a, n, c, n, b, n);
        seam.tri(b, n, c, n, dd, n);
      }
    };
    line(hz, hy, hwz);
    line(zWs + 0.06, topY(zWs + 0.06), halfW(zWs) * 0.9);
  }

  for (const [cat, bf] of bufs) if (bf.pos.length) sink(cat, bf.geom());

  // ================= details =================
  const front = L / 2, rear = zEnd;
  const noseTop = topY(front - 0.02);
  const tailTop = topY(-L / 2 + 0.02);
  const hwF = halfW(front - 0.03), hwR = halfW(-L / 2 + 0.03);
  const seg = lod ? 1 : 2;
  // bumpers
  const bumperY = sill + 0.08;
  const bw = halfW(front - 0.1) * 2 + 0.03;
  sink(S.bumper, put(rbox(bw, 0.17, 0.2, 0.06, seg), 0, bumperY, front - 0.05));
  if (!S.bed) sink(S.bumper, put(rbox(halfW(-L / 2 + 0.1) * 2 + 0.03, 0.17, 0.2, 0.06, seg), 0, bumperY, -L / 2 + 0.05));
  if (S.bumper !== 'trim') sink('trim', put(rbox(bw * 0.5, 0.05, 0.04, 0.015, 1), 0, bumperY - 0.03, front + 0.045)); // lower intake
  // headlamps + indicators
  const lampY = noseTop - S.lamp.drop;
  const lampX = hwF - S.lamp.inset - S.lamp.w / 2;
  const head = { x: lampX, y: lampY, z: front };
  for (const sx of [-1, 1]) {
    sink('trim', put(rbox(S.lamp.w + 0.03, S.lamp.h + 0.03, 0.05, 0.02, seg), sx * lampX, lampY, front - 0.01));
    sink('head', put(rbox(S.lamp.w, S.lamp.h, 0.05, 0.018, seg), sx * lampX, lampY, front + 0.002));
    sink(sx > 0 ? 'amberL' : 'amberR', put(rbox(0.09, 0.045, 0.04, 0.012, 1), sx * (hwF - 0.07), bumperY + 0.13, front - 0.005));
    // side repeater on the front wing
    sink(sx > 0 ? 'amberL' : 'amberR', put(rbox(0.012, 0.025, 0.06, 0.005, 1), sx * (halfW(wb / 2 + archR + 0.12) + 0.004), bottomY(wb / 2 + archR + 0.12) + 0.32, wb / 2 + archR + 0.12));
  }
  // grille between the lamps
  const gW = Math.max(0.2, lampX * 2 - S.lamp.w - 0.06), gH = Math.min(S.lamp.h + 0.02, noseTop - bumperY - 0.12);
  const gY = Math.max(bumperY + 0.16, lampY - 0.01);
  sink('trim', put(rbox(gW, gH, 0.05, 0.015, 1), 0, gY, front - 0.005));
  if (S.grille === 'slats') for (let k = -1; k <= 1; k++) sink('chrome', put(rbox(gW * 0.96, 0.012, 0.02, 0.005, 1), 0, gY + (k * gH) / 3.4, front + 0.024));
  else if (S.grille === 'chromeBar') sink('chrome', put(rbox(gW * 1.02, 0.025, 0.03, 0.01, 1), 0, gY + gH * 0.22, front + 0.022));
  else for (let k = -2; k <= 2; k++) sink('chrome', put(rbox(0.008, gH * 0.8, 0.015, 0.003, 1), (k * gW) / 5.5, gY, front + 0.022));
  // tail lamps
  const tlY = tailTop - S.tailLamp.drop - S.tailLamp.h / 2;
  const tlX = hwR - S.tailLamp.w / 2 - 0.03;
  if (!S.bed)
    for (const sx of [-1, 1]) {
      sink('trim', put(rbox(S.tailLamp.w + 0.025, S.tailLamp.h + 0.025, 0.05, 0.015, 1), sx * tlX, tlY, -L / 2 + 0.0));
      sink('tail', put(rbox(S.tailLamp.w, S.tailLamp.h, 0.05, 0.015, seg), sx * tlX, tlY, -L / 2 - 0.006));
      const amberH = S.tailLamp.vertical ? S.tailLamp.h * 0.3 : S.tailLamp.h * 0.8;
      const amberW = S.tailLamp.vertical ? S.tailLamp.w * 0.86 : S.tailLamp.w * 0.28;
      sink(sx > 0 ? 'amberL' : 'amberR', put(rbox(amberW, amberH, 0.05, 0.01, 1), sx * (S.tailLamp.vertical ? tlX : tlX - S.tailLamp.w * 0.32), S.tailLamp.vertical ? tlY - S.tailLamp.h * 0.33 : tlY, -L / 2 + 0.008));
    }
  // number plates
  const plateG = () => new THREE.PlaneGeometry(0.44, 0.11);
  sink('plate', put(plateG(), 0, bumperY + 0.005, front + 0.102));
  if (!S.bed) sink('plate', put(plateG(), 0, Math.min(tlY, bumperY + 0.2), -L / 2 - 0.004 - (Math.min(tlY, bumperY + 0.2) < bumperY + 0.1 ? 0.1 : 0), 0, Math.PI, 0));
  // mirrors (stalk + housing + glass)
  const mz = zWs - 0.12, my = belt + 0.07;
  for (const sx of [-1, 1]) {
    const hx = halfW(mz);
    sink('trim', put(rbox(0.09, 0.03, 0.06, 0.01, 1), sx * (hx + 0.03), my - 0.02, mz));
    sink('paint', put(rbox(0.09, 0.1, 0.13, 0.035, seg), sx * (hx + 0.11), my, mz - 0.02, 0, sx * 0.12, 0));
    sink('chrome', put(new THREE.PlaneGeometry(0.075, 0.08), sx * (hx + 0.115), my, mz - 0.087, 0, Math.PI, 0));
  }
  // door handles
  for (const dz of S.doors.slice(1)) {
    const z = zf(dz) + 0.16;
    if (z > zWs) continue;
    for (const sx of [-1, 1]) sink('chrome', put(rbox(0.018, 0.024, 0.13, 0.008, 1), sx * (halfW(z) * 0.995 + 0.006), belt - 0.11, z));
  }
  // wipers
  for (const sx of [-0.25, 0.22]) {
    const wy = topY(zWs + 0.04) + 0.03;
    sink('trim', put(rbox(0.5, 0.012, 0.02, 0.005, 1), sx * W, wy, zWs + 0.02, 0, 0.08, 0.06));
  }
  // exhaust tail pipe (left side, rear)
  if (!S.bed) {
    const ex = new THREE.CylinderGeometry(0.028, 0.028, 0.14, 10).rotateX(Math.PI / 2);
    sink('chrome', put(ex, W * 0.28, sill - 0.02, -L / 2 + 0.03));
  }
  // underbody and wheel-well liners
  sink('trim', put(new THREE.PlaneGeometry(W * 0.88, rear === -L / 2 ? L * 0.92 : front - rear).rotateX(Math.PI / 2), 0, sill + 0.01, (front + rear) / 2));
  for (const wz of wheelZ) {
    if (S.bed && wz < 0) continue;
    for (const sx of [-1, 1]) {
      const liner = new THREE.CylinderGeometry(archR - 0.01, archR - 0.01, 0.34, lod ? 10 : 16, 1, true, 0, Math.PI);
      liner.rotateZ(Math.PI / 2);
      sink('trim', put(flip(liner), sx * (W / 2 - 0.19), wr, wz));
    }
  }

  // ================= pickup bed =================
  if (S.bed) {
    const bz0 = zEnd - 0.02, bz1 = -L / 2;
    const len = bz0 - bz1;
    const bh = belt - sill;
    const sideShape = new THREE.Shape();
    sideShape.moveTo(bz1, sill);
    const sA = Math.asin(Math.max(-1, Math.min(1, (sill - wr) / archR)));
    sideShape.absarc(-wb / 2, wr, archR, Math.PI - sA, sA, true);
    sideShape.lineTo(bz0, sill);
    sideShape.lineTo(bz0, belt);
    sideShape.lineTo(bz1, belt);
    sideShape.closePath();
    for (const sx of [-1, 1]) {
      const g = new THREE.ExtrudeGeometry(sideShape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2, curveSegments: 12 });
      g.rotateY(-Math.PI / 2);
      g.translate(sx * (W / 2 - 0.04) + 0.025, 0, 0);
      sink('paint', g);
      sink('chrome', put(rbox(0.06, 0.03, len, 0.012, 1), sx * (W / 2 - 0.05), belt + 0.02, (bz0 + bz1) / 2));
      const wl = new THREE.CylinderGeometry(archR - 0.01, archR - 0.01, 0.3, 14, 1, true, 0, Math.PI).rotateZ(Math.PI / 2);
      sink('trim', put(flip(wl), sx * (W / 2 - 0.19), wr, -wb / 2));
    }
    sink('trim', put(rbox(W - 0.1, 0.03, len, 0.01, 1), 0, sill + 0.18, (bz0 + bz1) / 2)); // bed floor
    sink('paint', put(rbox(W - 0.08, bh, 0.05, 0.02, seg), 0, sill + bh / 2, bz1 + 0.025)); // tailgate
    sink('paint', put(rbox(W - 0.08, bh, 0.04, 0.015, 1), 0, sill + bh / 2, bz0 - 0.01)); // bulkhead
    sink('chrome', put(rbox(W * 0.98, 0.15, 0.16, 0.05, seg), 0, bumperY - 0.02, -L / 2 - 0.02));
    sink('plate', put(new THREE.PlaneGeometry(0.44, 0.11), 0, bumperY - 0.02, -L / 2 - 0.105, 0, Math.PI, 0));
    for (const sx of [-1, 1]) {
      sink('tail', put(rbox(0.1, 0.26, 0.05, 0.015, seg), sx * (W / 2 - 0.09), belt - 0.2, -L / 2 + 0.005));
      sink(sx > 0 ? 'amberL' : 'amberR', put(rbox(0.1, 0.07, 0.05, 0.01, 1), sx * (W / 2 - 0.09), belt - 0.36, -L / 2 + 0.008));
    }
    // roll bar behind the cab
    for (const sx of [-1, 1]) sink('chrome', put(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 8), sx * (W / 2 - 0.15), belt + 0.25, bz0 - 0.12));
    sink('chrome', put(new THREE.CylinderGeometry(0.025, 0.025, W - 0.3, 8).rotateZ(Math.PI / 2), 0, belt + 0.5, bz0 - 0.12));
  }

  // ================= interior =================
  const seatZ = zf(S.rf) - 0.25;
  const floorY = sill + 0.1;
  const cushionY = floorY + 0.24;
  for (const sx of [-1, 1]) {
    const x = sx * W * 0.21;
    sink('interior', put(rbox(0.46, 0.1, 0.5, 0.04, seg), x, cushionY, seatZ));
    sink('interior', put(rbox(0.46, 0.55, 0.1, 0.045, seg), x, cushionY + 0.3, seatZ - 0.26, -0.2, 0, 0));
    sink('interior', put(rbox(0.24, 0.16, 0.08, 0.035, seg), x, cushionY + 0.64, seatZ - 0.33, -0.2, 0, 0));
    sink('interior', put(rbox(0.36, 0.24, 0.42, 0.03, 1), x, floorY + 0.12, seatZ));
  }
  const rearSeatZ = seatZ - 0.82;
  if (rearSeatZ > zRb + 0.15 && !S.bed) {
    sink('interior', put(rbox(W * 0.82, 0.12, 0.46, 0.05, seg), 0, cushionY - 0.02, rearSeatZ));
    sink('interior', put(rbox(W * 0.82, 0.52, 0.1, 0.05, seg), 0, cushionY + 0.27, rearSeatZ - 0.24, -0.22, 0, 0));
  }
  // dashboard, centre console, instrument hood
  const dashZ = zWs - 0.22;
  sink('interior', put(rbox(W * 0.86, 0.2, 0.42, 0.06, seg), 0, belt - 0.07, dashZ));
  sink('interior', put(rbox(0.2, 0.32, 0.5, 0.04, 1), 0, floorY + 0.18, dashZ - 0.3));
  sink('trim', put(rbox(0.36, 0.08, 0.16, 0.03, 1), -W * 0.21, belt + 0.04, dashZ - 0.08));
  const driverSeat = new THREE.Vector3(-W * 0.21, Math.min(H - 0.12, cushionY + 0.66), seatZ - 0.05);
  if (opts.steeringWheel) {
    const wheel = new THREE.TorusGeometry(0.17, 0.018, 6, 20);
    sink('trim', put(wheel, -W * 0.21, belt - 0.02, dashZ - 0.28, -0.5, 0, 0));
    sink('trim', put(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 6), -W * 0.21, belt - 0.07, dashZ - 0.16, Math.PI / 2 - 0.5, 0, 0));
  }
  // roof antenna (older cars) / shark fin
  if (kind === 'kei' || kind === 'van') sink('trim', put(new THREE.CylinderGeometry(0.004, 0.006, 0.7, 4), W * 0.42, topY(zWs + 0.2) + 0.33, zWs + 0.2, -0.35, 0, 0));
  else if (kind !== 'pickup') sink('trim', put(rbox(0.05, 0.05, 0.15, 0.022, 1), 0, H + 0.035, zf(S.rr) + 0.08));

  return { driverSeat, head };
}
