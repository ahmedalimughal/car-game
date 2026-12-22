import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AreaRec, BuildingRec, ChunkData, Poi } from './MapData';
import type { RoadNetwork } from './RoadNetwork';
import type { Collider } from './Collision';
import {
  beachUmbrella, camelGeom, chaiDhaba, colored, foodStall, mosque, mulberry32, palmGeom, petrolStation, place,
  speedBumpGeom, streetlightGeom, swordsMonument, treeGeoms, waterTankGeom,
} from './props';
import { signTexture } from '../vehicle/textures';
import { WALK_TOP, footpathGaps, footpathWidth, hasFootpath, junctionAt, subtractGaps } from './streets';

export interface RoadGeo {
  lx: Float32Array; // left edge x per point
  lz: Float32Array;
  rx: Float32Array;
  rz: Float32Array;
  cum: Float32Array; // cumulative length
}

export interface Bump {
  x: number;
  z: number;
  dx: number; // road direction
  dz: number;
  hw: number; // half width
  y: number;
}

export interface WorldMaterials {
  terrain: THREE.MeshStandardMaterial;
  road: THREE.MeshStandardMaterial;
  junction: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  /** kerb faces: plain concrete, and painted black/yellow along the main roads */
  curb: THREE.MeshStandardMaterial;
  curbPainted: THREE.MeshStandardMaterial;
  marking: THREE.MeshStandardMaterial;
  bridge: THREE.MeshStandardMaterial;
  area: THREE.MeshStandardMaterial;
  buildings: THREE.MeshStandardMaterial[]; // house A/B, apartment A/B, commercial A/B
  roof: THREE.MeshStandardMaterial;
  props: THREE.MeshStandardMaterial;
  lamp: THREE.MeshStandardMaterial;
  shopSigns: THREE.MeshStandardMaterial;
}

export interface BuildContext {
  network: RoadNetwork;
  roadGeo: RoadGeo[];
  segs: number[]; // packed road*4096+seg in this chunk
  bumps: Bump[];
  pois: Poi[];
  landmarks: { n: string; x: number; z: number }[];
  chunkSize: number;
  grid: number;
  mats: WorldMaterials;
  quality: number; // 0 low .. 3 ultra
  shopSignRows: number;
  terrainSd: (x: number, z: number) => number;
}

export interface BuiltChunk {
  group: THREE.Group;
  colliders: Collider[];
  lamps: THREE.Vector3[];
  sd: Float32Array | null;
  /** tree/palm instances, distance-culled by the world each frame */
  vegetation: THREE.InstancedMesh[];
  center: { x: number; z: number };
  dispose(): void;
}

// Karachi plaster tones: sand, cream, dusty pastels, weathered concrete
const BUILDING_COLORS = [
  '#d8c4a0', '#cdb08c', '#e2d6bf', '#c49f80', '#d6b9a4', '#b7bab2', '#d0b884', '#bdc8b0',
  '#dbc09a', '#bba48e', '#dfcaa8', '#c7a898', '#b5c9d0', '#d8b6b0', '#c6d4ae', '#e3c98f',
];
const COMMERCIAL_COLORS = ['#c4c6c6', '#b6bdbf', '#cfc8bb', '#a8b0b3', '#d6d0c4', '#bdb7aa', '#9fa9ad', '#cbbfae'];
const AREA_COLORS: Record<string, string> = {
  park: '#61733a', pitch: '#5a7d38', sand: '#d2bf97', scrub: '#8a8456', mangrove: '#3b5232',
  cemetery: '#9d9277', parking: '#59595b', water: '#2f6b7c',
};

export function terrainHeightFromSd(sd: number) {
  return sd >= 0 ? -0.02 : Math.max(-5, sd * 0.07) - 0.02;
}

function pointInPoly(x: number, z: number, p: number[], ox = 0, oz = 0) {
  let inside = false;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[i * 2] + ox, zi = p[i * 2 + 1] + oz, xj = p[j * 2] + ox, zj = p[j * 2 + 1] + oz;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export function buildChunk(data: ChunkData, key: string, ctx: BuildContext): BuiltChunk {
  const group = new THREE.Group();
  group.name = 'chunk_' + key;
  const colliders: Collider[] = [];
  const lamps: THREE.Vector3[] = [];
  const geoms: THREE.BufferGeometry[] = [];
  const instanced: THREE.InstancedMesh[] = [];
  const seed = (data.cx * 73856093) ^ (data.cz * 19349663);
  const rng = mulberry32(seed);
  const { network: net, mats } = ctx;
  const x0 = data.cx * ctx.chunkSize, z0 = data.cz * ctx.chunkSize;
  const addMesh = (g: THREE.BufferGeometry | null, mat: THREE.Material, shadow = false, receive = true) => {
    if (!g) return null;
    geoms.push(g);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = shadow;
    m.receiveShadow = receive;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    group.add(m);
    return m;
  };

  // ---------------- terrain ----------------
  const cells = ctx.chunkSize / ctx.grid;
  let sd: Float32Array | null = null;
  {
    const res = data.t ? cells : 4;
    const step = ctx.chunkSize / res;
    const pos: number[] = [], col: number[] = [], uv: number[] = [];
    const idx: number[] = [];
    if (data.t) sd = Float32Array.from(data.t);
    const c = new THREE.Color();
    const sand = new THREE.Color('#d6c294'), wet = new THREE.Color('#a8916a'), dust = new THREE.Color('#bba98a'), deep = new THREE.Color('#6f6450');
    for (let j = 0; j <= res; j++)
      for (let i = 0; i <= res; i++) {
        const x = x0 + i * step, z = z0 + j * step;
        const s = sd ? sd[j * (cells + 1) + i] : 500;
        const y = terrainHeightFromSd(s);
        pos.push(x, y, z);
        uv.push(x / 9, z / 9);
        if (s < 0) c.copy(wet).lerp(deep, Math.min(1, -s / 60));
        else if (s < 70) c.copy(wet).lerp(sand, Math.min(1, s / 12)).lerp(dust, Math.max(0, (s - 40) / 30));
        else c.copy(dust);
        const n = Math.sin(x * 0.013 + z * 0.021) * 0.04 + Math.sin(x * 0.05 - z * 0.037) * 0.025;
        col.push(c.r + n, c.g + n, c.b + n * 0.8);
      }
    for (let j = 0; j < res; j++)
      for (let i = 0; i < res; i++) {
        const a = j * (res + 1) + i, b = a + 1, cc = a + res + 1, d = cc + 1;
        idx.push(a, cc, b, b, cc, d);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    addMesh(g, mats.terrain);
  }

  // ---------------- areas ----------------
  {
    const pos: number[] = [], col: number[] = [], uv: number[] = [];
    const scatter: { x: number; z: number; palm: boolean }[] = [];
    const c = new THREE.Color();
    for (const a of data.a) addArea(a, pos, col, uv, c, scatter, rng, ctx.quality);
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.computeVertexNormals();
      addMesh(g, mats.area);
    }
    treesInstanced(scatter, group, instanced, mats, colliders);
  }

  // ---------------- roads ----------------
  const lampSpots: { x: number; z: number; y: number; ry: number }[] = [];
  const palmSpots: { x: number; z: number; palm: boolean }[] = [];
  const signSpots: { x: number; z: number; ry: number; name: string; urdu: string }[] = [];
  {
    const road: number[] = [], roadUv: number[] = [];
    const walk: number[] = [], walkUv: number[] = [];
    const curb: number[] = [], curbUv: number[] = [];
    const curbP: number[] = [], curbPUv: number[] = [];
    const mark: number[] = [], markCol: number[] = [];
    const bridge: number[] = [];
    const junctions = new Set<number>();
    const white = new THREE.Color('#ececec'), yellow = new THREE.Color('#e8b923');
    const quad = (arr: number[], ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number) => {
      // a-b on one side, c-d on the other: (a, b, c), (b, d, c) with upward normals for x/z layout
      arr.push(ax, ay, az, cx, cy, cz, bx, by, bz, bx, by, bz, cx, cy, cz, dx, dy, dz);
    };
    /**
     * Quad a-b / c-d (12 numbers: a, b, c, d as xyz) facing (nx, ny, nz); uvs: 8 numbers in the same order.
     * The winding is chosen from the facing, so callers need not care about point order.
     */
    const faceQuad = (pos: number[], uv: number[], P: number[], U: number[], nx: number, ny: number, nz: number) => {
      const e1x = P[3] - P[0], e1y = P[4] - P[1], e1z = P[5] - P[2];
      const e2x = P[6] - P[0], e2y = P[7] - P[1], e2z = P[8] - P[2];
      const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
      const order = cx * nx + cy * ny + cz * nz >= 0 ? [0, 1, 2, 1, 3, 2] : [0, 2, 1, 1, 2, 3];
      for (const k of order) {
        pos.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]);
        uv.push(U[k * 2], U[k * 2 + 1]);
      }
    };
    /**
     * A raised footpath along a line: kerb face towards the road, paved top, and a low outer face.
     * inner/outer: flat x,z polylines (same length); ys: base height per point.
     */
    const footpath = (inner: number[], outer: number[], ys: number[], painted: boolean) => {
      const cp = painted ? curbP : curb, cu = painted ? curbPUv : curbUv;
      let along = 0;
      for (let k = 0; k + 1 < ys.length; k++) {
        const ix0 = inner[k * 2], iz0 = inner[k * 2 + 1], ix1 = inner[k * 2 + 2], iz1 = inner[k * 2 + 3];
        const ox0 = outer[k * 2], oz0 = outer[k * 2 + 1], ox1 = outer[k * 2 + 2], oz1 = outer[k * 2 + 3];
        const y0 = ys[k], y1 = ys[k + 1];
        const t0 = y0 + WALK_TOP, t1 = y1 + WALK_TOP;
        const len = Math.hypot(ix1 - ix0, iz1 - iz0);
        // facing: from the footpath towards the road
        const fx = (ix0 + ix1 - ox0 - ox1) / 2, fz = (iz0 + iz1 - oz0 - oz1) / 2;
        // kerb
        faceQuad(cp, cu, [ix0, y0, iz0, ix1, y1, iz1, ix0, t0, iz0, ix1, t1, iz1], [along, 0, along + len, 0, along, WALK_TOP, along + len, WALK_TOP], fx, 0, fz);
        // paving
        faceQuad(walk, walkUv, [ix0, t0, iz0, ix1, t1, iz1, ox0, t0, oz0, ox1, t1, oz1], [ix0 / 2.4, iz0 / 2.4, ix1 / 2.4, iz1 / 2.4, ox0 / 2.4, oz0 / 2.4, ox1 / 2.4, oz1 / 2.4], 0, 1, 0);
        // outer edge down into the ground
        faceQuad(curb, curbUv, [ox0, y0 - 0.08, oz0, ox1, y1 - 0.08, oz1, ox0, t0, oz0, ox1, t1, oz1], [along, 0, along + len, 0, along, WALK_TOP, along + len, WALK_TOP], -fx, 0, -fz);
        along += len;
      }
    };
    const lineQuad = (ax: number, az: number, ay: number, bx: number, bz: number, by: number, w: number, color: THREE.Color) => {
      const dx = bx - ax, dz = bz - az;
      const L = Math.hypot(dx, dz) || 1;
      const nx = (dz / L) * w * 0.5, nz = (-dx / L) * w * 0.5; // left normal, so a/b is the left edge (faces up)
      quad(mark, ax + nx, ay, az + nz, bx + nx, by, bz + nz, ax - nx, ay, az - nz, bx - nx, by, bz - nz);
      for (let k = 0; k < 6; k++) markCol.push(color.r, color.g, color.b);
    };
    for (const packed of ctx.segs) {
      const ri = Math.floor(packed / 4096), s = packed % 4096;
      const r = net.roads[ri];
      const geo = ctx.roadGeo[ri];
      const a = r.p[s], b = r.p[s + 1];
      const ya = net.nodeY[a], yb = net.nodeY[b];
      const lift = 0.04 + (8 - r.t) * 0.004;
      const y1 = ya + lift, y2 = yb + lift;
      quad(road, geo.lx[s], y1, geo.lz[s], geo.lx[s + 1], y2, geo.lz[s + 1], geo.rx[s], y1, geo.rz[s], geo.rx[s + 1], y2, geo.rz[s + 1]);
      for (const [px, pz] of [[geo.lx[s], geo.lz[s]], [geo.rx[s], geo.rz[s]], [geo.lx[s + 1], geo.lz[s + 1]], [geo.lx[s + 1], geo.lz[s + 1]], [geo.rx[s], geo.rz[s]], [geo.rx[s + 1], geo.rz[s + 1]]]) roadUv.push(px / 4.5, pz / 4.5);
      if (net.degree[a] >= 3) junctions.add(a);
      if (net.degree[b] >= 3) junctions.add(b);
      const ax = net.nodeX[a], az = net.nodeZ[a], bx = net.nodeX[b], bz = net.nodeZ[b];
      const dx = bx - ax, dz = bz - az;
      const segLen = Math.hypot(dx, dz) || 1;
      const ux = dx / segLen, uz = dz / segLen;
      const rxN = -uz, rzN = ux; // right normal (+z south)
      const elevated = ya > 0.6 || yb > 0.6;

      // raised footpaths with kerbs on both sides, left out where a junction's corner takes over
      const fpGaps = !elevated && hasFootpath(r) ? footpathGaps(net, ri, geo.cum, geo.cum[s], geo.cum[s + 1]) : null;
      if (fpGaps) {
        const fw = footpathWidth(r);
        const hw = r.w / 2;
        const c0 = geo.cum[s], c1 = geo.cum[s + 1];
        const parts = subtractGaps(c0, c1, fpGaps);
        for (const [p0, p1] of parts) {
          const t0 = (p0 - c0) / (c1 - c0 || 1), t1 = (p1 - c0) / (c1 - c0 || 1);
          for (const side of [0, 1]) {
            const ex = side ? geo.rx : geo.lx, ez = side ? geo.rz : geo.lz;
            // edge points at both nodes (mitred at bends), and the outer edge pushed out along the same mitre
            const iax = ex[s], iaz = ez[s], ibx = ex[s + 1], ibz = ez[s + 1];
            const k = 1 + fw / hw;
            const oax = ax + (iax - ax) * k, oaz = az + (iaz - az) * k, obx = bx + (ibx - bx) * k, obz = bz + (ibz - bz) * k;
            const lerp = (p: number, q: number, t: number) => p + (q - p) * t;
            footpath(
              [lerp(iax, ibx, t0), lerp(iaz, ibz, t0), lerp(iax, ibx, t1), lerp(iaz, ibz, t1)],
              [lerp(oax, obx, t0), lerp(oaz, obz, t0), lerp(oax, obx, t1), lerp(oaz, obz, t1)],
              [lerp(ya, yb, t0), lerp(ya, yb, t1)],
              r.t <= 3,
            );
          }
        }
      }
      // flyover deck sides, parapets, pillars
      if (elevated) {
        for (const side of [-1, 1]) {
          const ex = side === -1 ? geo.lx : geo.rx, ez = side === -1 ? geo.lz : geo.rz;
          const pax = ex[s], paz = ez[s], pbx = ex[s + 1], pbz = ez[s + 1];
          quad(bridge, pax, y1 - 1.0, paz, pbx, y2 - 1.0, pbz, pax, y1 + 0.8, paz, pbx, y2 + 0.8, pbz);
          quad(bridge, pax, y1 + 0.8, paz, pbx, y2 + 0.8, pbz, pax, y1 - 1.0, paz, pbx, y2 - 1.0, pbz);
          colliders.push({ type: 0, ax: pax, az: paz, bx: pbx, bz: pbz, y0: Math.min(ya, yb) - 0.6, y1: Math.max(ya, yb) + 1.2, kind: 1 });
        }
        // underside
        quad(bridge, geo.rx[s], y1 - 1.0, geo.rz[s], geo.rx[s + 1], y2 - 1.0, geo.rz[s + 1], geo.lx[s], y1 - 1.0, geo.lz[s], geo.lx[s + 1], y2 - 1.0, geo.lz[s + 1]);
        const startD = geo.cum[s], endD = geo.cum[s + 1];
        for (let d = Math.ceil(startD / 28) * 28; d < endD; d += 28) {
          const t = (d - startD) / (endD - startD || 1);
          const py = ya + (yb - ya) * t;
          if (py < 3) continue;
          const px = ax + dx * t, pz = az + dz * t;
          const pillar = colored(new THREE.CylinderGeometry(0.7, 0.8, py - 1.0, 10), '#a8a49a');
          bridge.push(...Array.from(place(pillar, px, (py - 1.0) / 2, pz).getAttribute('position').array as Float32Array));
          colliders.push({ type: 1, x: px, z: pz, r: 0.8, y0: -1, y1: py - 1.2, kind: 5 });
        }
      }

      // lane markings, trimmed near junctions
      const trimA = net.degree[a] >= 3 ? r.w * 0.8 + 3 : 0;
      const trimB = net.degree[b] >= 3 ? r.w * 0.8 + 3 : 0;
      const usable = segLen - trimA - trimB;
      const my = lift + 0.035;
      if (usable > 2 && r.t <= 7) {
        const lanes = r.l;
        const dash = (offset: number, color: THREE.Color, w: number, dashed: boolean) => {
          const startD = geo.cum[s] + trimA;
          const endD = geo.cum[s] + segLen - trimB;
          if (!dashed) {
            const t0 = trimA / segLen, t1 = (segLen - trimB) / segLen;
            lineQuad(ax + dx * t0 + rxN * offset, az + dz * t0 + rzN * offset, ya + (yb - ya) * t0 + my, ax + dx * t1 + rxN * offset, az + dz * t1 + rzN * offset, ya + (yb - ya) * t1 + my, w, color);
            return;
          }
          for (let d = Math.ceil(startD / 9) * 9; d < endD; d += 9) {
            const e = Math.min(d + 3, endD);
            const t0 = (d - geo.cum[s]) / segLen, t1 = (e - geo.cum[s]) / segLen;
            lineQuad(ax + dx * t0 + rxN * offset, az + dz * t0 + rzN * offset, ya + (yb - ya) * t0 + my, ax + dx * t1 + rxN * offset, az + dz * t1 + rzN * offset, ya + (yb - ya) * t1 + my, w, color);
          }
        };
        if (r.o) {
          const lw = r.w / lanes;
          for (let i = 1; i < lanes; i++) dash(-r.w / 2 + lw * i, white, 0.13, true);
          if (r.t <= 3) {
            dash(-r.w / 2 + 0.35, white, 0.14, false);
            dash(r.w / 2 - 0.35, yellow, 0.14, false);
          }
        } else if (r.w >= 5.5) {
          const half = lanes / 2;
          const lw = r.w / lanes;
          dash(0, r.t <= 3 ? yellow : white, r.t <= 3 ? 0.2 : 0.13, r.t > 3);
          for (let i = 1; i < half; i++) {
            dash(-lw * i, white, 0.13, true);
            dash(lw * i, white, 0.13, true);
          }
          if (r.t <= 4) {
            dash(-r.w / 2 + 0.3, white, 0.13, false);
            dash(r.w / 2 - 0.3, white, 0.13, false);
          }
        }
      }

      // streetlights: every 40 m along main roads
      if (r.t <= 4 && !r.k) {
        const startD = geo.cum[s], endD = geo.cum[s + 1];
        for (let d = Math.ceil(startD / 40) * 40; d < endD; d += 40) {
          const t = (d - startD) / (endD - startD || 1);
          const alt = r.o ? 1 : Math.floor(d / 40) % 2 ? 1 : -1;
          const off = r.w / 2 + (elevated ? 0.2 : 1.0);
          const px = ax + dx * t + rxN * off * alt, pz = az + dz * t + rzN * off * alt;
          // arm (+z local) should point back toward the road centre
          const tx = -rxN * alt, tz = -rzN * alt;
          // standing on the footpath where there is one
          const onWalk = fpGaps && !fpGaps.some(([g0, g1]) => d >= g0 && d <= g1) ? WALK_TOP : 0;
          lampSpots.push({ x: px, z: pz, y: ya + (yb - ya) * t + onWalk, ry: Math.atan2(tx, tz) });
        }
      }
      // palms along the coast, street trees on residential roads
      if (!elevated && !r.k && r.t <= 7) {
        const coastal = ctx.terrainSd((ax + bx) / 2, (az + bz) / 2) < 450;
        const spacing = coastal ? 16 : 22;
        if (coastal || (r.t >= 5 && rng() < 0.7)) {
          const startD = geo.cum[s], endD = geo.cum[s + 1];
          for (let d = Math.ceil(startD / spacing) * spacing; d < endD; d += spacing) {
            if (d - startD < trimA || endD - d < trimB) continue;
            if (!coastal && rng() < 0.55) continue;
            const t = (d - startD) / (endD - startD || 1);
            const side = coastal ? (Math.floor(d / spacing) % 2 ? 1 : -1) : rng() < 0.5 ? 1 : -1;
            const off = r.w / 2 + 2.8;
            palmSpots.push({ x: ax + dx * t + rxN * off * side, z: az + dz * t + rzN * off * side, palm: coastal || r.t <= 3 });
          }
        }
      }
      // road name signs just after major junctions (on the left — Pakistan drives on the left)
      if (r.n && r.t <= 3 && !elevated && net.degree[a] >= 3 && segLen > 40 && signSpots.length < 5) {
        const off = r.w / 2 + 1.6;
        const sx = ax + ux * 14 - rxN * off, sz = az + uz * 14 - rzN * off;
        signSpots.push({ x: sx, z: sz, ry: Math.atan2(-ux, -uz), name: r.n, urdu: r.u });
      }
    }
    // junctions: asphalt shaped by the roads that meet, with rounded kerbed corners
    const jpos: number[] = [], juv: number[] = [];
    for (const jn of junctions) {
      // ownership: only the chunk that contains the node draws it
      const jx = net.nodeX[jn], jz = net.nodeZ[jn];
      if (Math.floor(jx / ctx.chunkSize) !== data.cx || Math.floor(jz / ctx.chunkSize) !== data.cz) continue;
      const J = junctionAt(net, jn);
      if (!J) continue;
      const y = J.y + 0.04 + 9 * 0.004;
      const o = J.outline, n = o.length / 2;
      for (let k = 0; k < n; k++) {
        const ax2 = o[k * 2], az2 = o[k * 2 + 1], bx2 = o[((k + 1) % n) * 2], bz2 = o[((k + 1) % n) * 2 + 1];
        // fan from the node; keep the triangle facing up
        const up = (ax2 - jx) * (bz2 - jz) - (az2 - jz) * (bx2 - jx) < 0;
        const [px, pz, qx, qz] = up ? [ax2, az2, bx2, bz2] : [bx2, bz2, ax2, az2];
        jpos.push(jx, y, jz, px, y, pz, qx, y, qz);
        juv.push(jx / 4.5, jz / 4.5, px / 4.5, pz / 4.5, qx / 4.5, qz / 4.5);
      }
      const painted = J.edges.some((e) => net.roads[e.road].t <= 3);
      for (const c of J.corners) {
        if (!c.walk) continue;
        // the corner runs anticlockwise round the node; the footpath lies on its outer side
        const m = c.pts.length / 2;
        const outer: number[] = [];
        for (let k = 0; k < m; k++) {
          const p = Math.max(0, k - 1), q = Math.min(m - 1, k + 1);
          let tx = c.pts[q * 2] - c.pts[p * 2], tz = c.pts[q * 2 + 1] - c.pts[p * 2 + 1];
          const L = Math.hypot(tx, tz) || 1;
          tx /= L;
          tz /= L;
          outer.push(c.pts[k * 2] + tz * c.walk, c.pts[k * 2 + 1] - tx * c.walk);
        }
        footpath(c.pts, outer, new Array(m).fill(J.y), painted);
      }
    }
    const mk = (pos: number[], uvs?: number[], cols?: number[]) => {
      if (!pos.length) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      if (cols) g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      g.computeVertexNormals();
      return g;
    };
    addMesh(mk(road, roadUv), mats.road);
    addMesh(mk(jpos, juv), mats.junction);
    addMesh(mk(walk, walkUv), mats.sidewalk);
    addMesh(mk(curb, curbUv), mats.curb);
    addMesh(mk(curbP, curbPUv), mats.curbPainted);
    addMesh(mk(mark, undefined, markCol), mats.marking);
    const bm = addMesh(mk(bridge), mats.bridge, true);
    if (bm) bm.castShadow = true;
  }

  // speed breakers
  {
    const list: THREE.BufferGeometry[] = [];
    const base = speedBumpGeom();
    for (const b of ctx.bumps) {
      const g = base.clone();
      g.scale((b.hw * 2) / 5, 1, 1);
      list.push(place(g, b.x, b.y + 0.04, b.z, Math.atan2(b.dx, b.dz) + Math.PI / 2));
    }
    if (list.length) addMesh(mergeGeometries(list), mats.props);
  }

  // ---------------- buildings ----------------
  const tankSpots: { x: number; z: number; y: number }[] = [];
  const signQuads: number[] = [], signUvs: number[] = [];
  {
    const per: { pos: number[]; uv: number[]; col: number[] }[] = Array.from({ length: 9 }, () => ({ pos: [], uv: [], col: [] }));
    const roof = { pos: [] as number[], col: [] as number[] };
    const c = new THREE.Color();
    for (const b of data.b) {
      const kind = b.k === 1 ? 1 : b.k === 2 || b.k === 4 ? 2 : 0;
      const pick = Math.floor(Math.abs(Math.sin(b.x * 0.1731 + b.z * 0.2917) * 9973.13));
      // glass curtain walls only on towers; other commercial blocks are plazas or concrete frames
      const variant = kind === 2 ? (b.h >= 40 ? 0 : 1 + (pick % 2)) : pick % 3;
      addBuilding(b, per[kind * 3 + variant], roof, c, kind, colliders);
      const area = polyAreaAbs(b.p);
      if ((b.k === 0 || b.k === 1) && area < 2500 && rng() < 0.85) {
        const count = b.k === 1 ? 3 : 1 + Math.floor(rng() * 2);
        for (let i = 0; i < count; i++) {
          const ox = (rng() - 0.5) * Math.sqrt(area) * 0.5, oz = (rng() - 0.5) * Math.sqrt(area) * 0.5;
          if (pointInPoly(ox, oz, b.p)) tankSpots.push({ x: b.x + ox, z: b.z + oz, y: b.h });
        }
      }
      // shop signboards on smaller commercial buildings facing the nearest road
      if (b.k === 2 && area < 1800 && rng() < 0.75) addShopSign(b, net, signQuads, signUvs, rng, ctx.shopSignRows);
    }
    const names = ['house', 'house', 'house', 'apartment', 'apartment', 'apartment', 'commercial', 'commercial', 'commercial'] as const;
    per.forEach((p, i) => {
      if (!p.pos.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(p.uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(p.col, 3));
      g.computeVertexNormals();
      const m = addMesh(g, mats.buildings[i], ctx.quality >= 1);
      if (m) m.name = names[i];
    });
    if (roof.pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(roof.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(roof.col, 3));
      g.computeVertexNormals();
      addMesh(g, mats.roof, false);
    }
    if (signQuads.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(signQuads, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(signUvs, 2));
      g.computeVertexNormals();
      addMesh(g, mats.shopSigns, false);
    }
  }

  // ---------------- POI props ----------------
  const unique: THREE.BufferGeometry[] = [];
  {
    let dhabas = 0;
    for (const p of ctx.pois) {
      const near = net.nearest(p.x, p.z, 60);
      const r = near ? net.roads[near.road] : null;
      const roadDir = () => {
        if (!near || !r) return { ux: 1, uz: 0, side: 1, w: 6 };
        const a = r.p[near.seg], b = r.p[near.seg + 1];
        const dx = net.nodeX[b] - net.nodeX[a], dz = net.nodeZ[b] - net.nodeZ[a];
        const L = Math.hypot(dx, dz) || 1;
        return { ux: dx / L, uz: dz / L, side: near.side, w: r.w };
      };
      if (p.k === 'fuel' && near && near.dist < 60) {
        const { ux, uz, side, w } = roadDir();
        const off = w / 2 + 9;
        const t = projectPoint(net, near);
        const px = t.x + -uz * off * side, pz = t.z + ux * off * side;
        unique.push(place(petrolStation(rng), px, 0, pz, Math.atan2(ux, uz) + Math.PI / 2));
        for (const [lx, lz] of [[-5, -3], [5, -3], [-5, 3], [5, 3]]) {
          const ry = Math.atan2(ux, uz) + Math.PI / 2;
          const c = Math.cos(ry), s = Math.sin(ry);
          colliders.push({ type: 1, x: px + lx * c + lz * s, z: pz - lx * s + lz * c, r: 0.35, y0: 0, y1: 5, kind: 3 });
        }
      } else if (p.k === 'mosque') {
        const host = data.b.find((b) => pointInPoly(p.x, p.z, b.p, b.x, b.z));
        if (host) {
          const rad = Math.min(5, Math.sqrt(polyAreaAbs(host.p)) / 4);
          unique.push(place(colored(new THREE.SphereGeometry(rad, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), rng() < 0.5 ? '#2e7d4f' : '#f2efe8'), p.x, host.h, p.z));
          unique.push(place(colored(new THREE.CylinderGeometry(0.6, 0.7, host.h + 9, 8), '#efe9dc'), p.x + rad + 1, (host.h + 9) / 2, p.z));
          unique.push(place(colored(new THREE.ConeGeometry(0.7, 2.2, 8), '#2e7d4f'), p.x + rad + 1, host.h + 10, p.z));
        } else if (!near || near.dist > 8) {
          const { ux, uz } = roadDir();
          unique.push(place(mosque(rng), p.x, 0, p.z, Math.atan2(ux, uz)));
          colliders.push({ type: 1, x: p.x, z: p.z, r: 7, y0: 0, y1: 12, kind: 2 });
        }
      } else if (p.k === 'food' && near && near.dist < 45 && dhabas < 5 && rng() < 0.6) {
        const { ux, uz, side, w } = roadDir();
        const off = w / 2 + 4.5;
        const t = projectPoint(net, near);
        const px = t.x + -uz * off * side, pz = t.z + ux * off * side;
        unique.push(place(rng() < 0.6 ? chaiDhaba(rng) : foodStall(rng), px, 0, pz, Math.atan2(ux, uz) + (side > 0 ? Math.PI / 2 : -Math.PI / 2)));
        colliders.push({ type: 1, x: px, z: pz, r: 2.2, y0: 0, y1: 3, kind: 2 });
        dhabas++;
      }
    }
    // landmarks with dedicated models
    for (const l of ctx.landmarks) {
      if (Math.floor(l.x / ctx.chunkSize) !== data.cx || Math.floor(l.z / ctx.chunkSize) !== data.cz) continue;
      if (/teen talwar/i.test(l.n)) {
        unique.push(place(swordsMonument(3), l.x, 0, l.z));
        colliders.push({ type: 1, x: l.x, z: l.z, r: 9.5, y0: 0, y1: 30, kind: 5 });
      } else if (/do talwar/i.test(l.n)) {
        unique.push(place(swordsMonument(2), l.x, 0, l.z));
        colliders.push({ type: 1, x: l.x, z: l.z, r: 9.5, y0: 0, y1: 30, kind: 5 });
      }
    }
    // beach life: umbrellas and camels on sand near the waterline
    if (sd) {
      for (let j = 0; j <= cells; j += 1)
        for (let i = 0; i <= cells; i += 1) {
          const v = sd[j * (cells + 1) + i];
          if (v < 8 || v > 45) continue;
          const x = x0 + i * ctx.grid + (rng() - 0.5) * ctx.grid, z = z0 + j * ctx.grid + (rng() - 0.5) * ctx.grid;
          if (net.nearest(x, z, 15)) continue;
          const roll = rng();
          if (roll < 0.06) unique.push(place(beachUmbrella(rng), x, -0.02, z));
          else if (roll < 0.075) {
            unique.push(place(camelGeom(), x, -0.02, z, rng() * Math.PI * 2));
            colliders.push({ type: 1, x, z, r: 1.2, y0: 0, y1: 3, kind: 2 });
          }
        }
    }
    if (unique.length) addMesh(mergeGeometries(unique.map((g) => (g.index ? g.toNonIndexed() : g))), mats.props, ctx.quality >= 2);
  }

  // road name signs (Urdu + English)
  for (const s of signSpots) {
    const tex = signTexture(s.name, s.urdu || 'شاہراہ', s.urdu ? '#0b6b3a' : '#0d3f8f');
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.0), mat);
    board.position.set(s.x, 3.4, s.z);
    board.rotation.y = s.ry;
    const back = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.0), mats.props);
    back.rotation.y = Math.PI;
    board.add(back);
    group.add(board);
    const pole = new THREE.Mesh(colored(new THREE.CylinderGeometry(0.06, 0.06, 3.4, 6), '#7a7f85'), mats.props);
    pole.position.set(s.x, 1.7, s.z);
    group.add(pole);
    geoms.push(board.geometry, back.geometry, pole.geometry);
    colliders.push({ type: 1, x: s.x, z: s.z, r: 0.12, y0: 0, y1: 4, kind: 3 });
    const prevDispose = mat.dispose.bind(mat);
    board.userData.dispose = prevDispose;
  }

  // ---------------- instanced street furniture ----------------
  {
    const sl = streetlightGeom();
    if (lampSpots.length) {
      const poles = new THREE.InstancedMesh(sl.pole, mats.props, lampSpots.length);
      const heads = new THREE.InstancedMesh(sl.lamp, mats.lamp, lampSpots.length);
      const m = new THREE.Matrix4();
      lampSpots.forEach((l, i) => {
        m.compose(new THREE.Vector3(l.x, l.y, l.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), l.ry), new THREE.Vector3(1, 1, 1));
        poles.setMatrixAt(i, m);
        heads.setMatrixAt(i, m);
        lamps.push(new THREE.Vector3(l.x + Math.sin(l.ry) * 2, l.y + 8.6, l.z + Math.cos(l.ry) * 2));
        colliders.push({ type: 1, x: l.x, z: l.z, r: 0.18, y0: l.y - 0.5, y1: l.y + 9, kind: 3 });
      });
      poles.castShadow = ctx.quality >= 2;
      group.add(poles, heads);
      instanced.push(poles, heads);
    }
    treesInstanced(palmSpots, group, instanced, mats, colliders);
    if (tankSpots.length) {
      const tanks = new THREE.InstancedMesh(waterTankGeom(), mats.props, tankSpots.length);
      const m = new THREE.Matrix4();
      tankSpots.forEach((t, i) => tanks.setMatrixAt(i, m.makeTranslation(t.x, t.y, t.z)));
      group.add(tanks);
      instanced.push(tanks);
    }
  }

  return {
    group,
    colliders,
    lamps,
    sd,
    vegetation: instanced.filter((m) => m.name === 'vegetation'),
    center: { x: x0 + ctx.chunkSize / 2, z: z0 + ctx.chunkSize / 2 },
    dispose() {
      geoms.forEach((g) => g.dispose());
      instanced.forEach((i) => i.dispose());
      group.traverse((o) => {
        if (o.userData.dispose) o.userData.dispose();
      });
    },
  };
}

function projectPoint(net: RoadNetwork, h: { road: number; seg: number; t: number }) {
  const r = net.roads[h.road];
  const a = r.p[h.seg], b = r.p[h.seg + 1];
  return { x: net.nodeX[a] + (net.nodeX[b] - net.nodeX[a]) * h.t, z: net.nodeZ[a] + (net.nodeZ[b] - net.nodeZ[a]) * h.t };
}

function treesInstanced(spots: { x: number; z: number; palm: boolean }[], group: THREE.Group, instanced: THREE.InstancedMesh[], mats: WorldMaterials, colliders: Collider[]) {
  const palms = spots.filter((s) => s.palm), trees = spots.filter((s) => !s.palm);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const mk = (list: typeof spots, geom: THREE.BufferGeometry) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geom, mats.props, list.length);
    list.forEach((s, i) => {
      const h = 0.85 + ((Math.abs(Math.sin(s.x * 12.9898 + s.z * 78.233)) * 43758.5453) % 1) * 0.4;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (s.x * 7.13 + s.z * 3.1) % (Math.PI * 2));
      m.compose(new THREE.Vector3(s.x, 0, s.z), q, sc.set(h, h, h));
      im.setMatrixAt(i, m);
      colliders.push({ type: 1, x: s.x, z: s.z, r: 0.25, y0: 0, y1: 6, kind: 4 });
    });
    im.castShadow = true;
    im.name = 'vegetation';
    im.computeBoundingSphere();
    group.add(im);
    instanced.push(im);
  };
  mk(palms, palmGeom());
  const variants = treeGeoms();
  const pick = (s: { x: number; z: number }) => Math.floor(Math.abs(Math.sin(s.x * 0.0713 + s.z * 0.1291) * 7919.7)) % variants.length;
  variants.forEach((g, vi) => mk(trees.filter((s) => pick(s) === vi), g));
}

function polyAreaAbs(p: number[]) {
  let a = 0;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += (p[j * 2] - p[i * 2]) * (p[j * 2 + 1] + p[i * 2 + 1]);
  return Math.abs(a / 2);
}

function addArea(a: AreaRec, pos: number[], col: number[], uv: number[], c: THREE.Color, scatter: { x: number; z: number; palm: boolean }[], rng: () => number, quality: number) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < a.p.length; i += 2) pts.push(new THREE.Vector2(a.p[i], a.p[i + 1]));
  if (pts.length < 3) return;
  let tris: number[][];
  try {
    tris = THREE.ShapeUtils.triangulateShape(pts, []);
  } catch {
    return;
  }
  const y = a.k === 'water' ? -0.15 : a.k === 'parking' ? 0.025 : 0.012;
  c.set(AREA_COLORS[a.k] ?? '#888');
  for (const t of tris)
    for (const k of [t[0], t[2], t[1]]) {
      const p = pts[k];
      pos.push(p.x, y, p.y);
      const n = Math.sin(p.x * 0.07) * 0.03 + Math.cos(p.y * 0.05) * 0.03;
      col.push(c.r + n, c.g + n, c.b + n);
      uv.push(p.x / 9, p.y / 9);
    }
  if ((a.k === 'park' || a.k === 'mangrove') && quality >= 1) {
    // scatter trees inside the polygon
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    const area = polyAreaAbs(a.p);
    const count = Math.min(a.k === 'mangrove' ? 80 : 45, Math.floor(area / 350));
    for (let i = 0, tries = 0; i < count && tries < count * 4; tries++) {
      const x = minX + rng() * (maxX - minX), z = minZ + rng() * (maxZ - minZ);
      if (!pointInPoly(x, z, a.p)) continue;
      scatter.push({ x, z, palm: rng() < 0.35 });
      i++;
    }
  }
}

function addBuilding(b: BuildingRec, out: { pos: number[]; uv: number[]; col: number[] }, roof: { pos: number[]; col: number[] }, c: THREE.Color, kind: number, colliders: Collider[]) {
  const n = b.p.length / 2;
  const palette = kind === 2 ? COMMERCIAL_COLORS : BUILDING_COLORS;
  c.set(palette[(b.c + Math.floor(Math.abs(b.x * 0.37 + b.z * 0.61))) % palette.length]);
  const tileW = kind === 2 ? 12 : 6.5;
  const parapet = kind === 2 ? 1.1 : 0.9;
  const floorH = 3.3;
  let perim = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = b.x + b.p[i * 2], az = b.z + b.p[i * 2 + 1];
    const bx = b.x + b.p[j * 2], bz = b.z + b.p[j * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const u0 = perim / tileW, u1 = (perim + len) / tileW;
    perim += len;
    const v1 = b.h / (floorH * 2);
    // footprint is CCW in (x, z) with +z south → outward normal on the right; wind for outward faces
    out.pos.push(ax, 0, az, ax, b.h, az, bx, 0, bz, bx, 0, bz, ax, b.h, az, bx, b.h, bz);
    out.uv.push(u0, 0, u0, v1, u1, 0, u1, 0, u0, v1, u1, v1);
    const shade = 0.92 + ((i * 7) % 5) * 0.02;
    for (let k = 0; k < 6; k++) out.col.push(c.r * shade, c.g * shade, c.b * shade);
    // roof parapet: outer and inner face, mapped to a plain-plaster band of the facade texture
    const y0 = b.h, y1 = b.h + parapet;
    out.pos.push(ax, y0, az, ax, y1, az, bx, y0, bz, bx, y0, bz, ax, y1, az, bx, y1, bz);
    out.uv.push(u0, 0.95, u0, 0.995, u1, 0.95, u1, 0.95, u0, 0.995, u1, 0.995);
    out.pos.push(ax, y0, az, bx, y0, bz, ax, y1, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
    out.uv.push(u0, 0.95, u1, 0.95, u0, 0.995, u1, 0.95, u1, 0.995, u0, 0.995);
    for (let k = 0; k < 12; k++) out.col.push(c.r * shade * 0.97, c.g * shade * 0.97, c.b * shade * 0.97);
    colliders.push({ type: 0, ax, az, bx, bz, y0: -1, y1: b.h, kind: 0 });
  }
  // roof
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) pts.push(new THREE.Vector2(b.p[i * 2], b.p[i * 2 + 1]));
  let tris: number[][];
  try {
    tris = THREE.ShapeUtils.triangulateShape(pts, []);
  } catch {
    return;
  }
  const rc = c.clone().multiplyScalar(kind === 2 ? 0.62 : 0.72);
  for (const t of tris)
    for (const k of [t[0], t[2], t[1]]) {
      roof.pos.push(b.x + pts[k].x, b.h, b.z + pts[k].y);
      roof.col.push(rc.r, rc.g, rc.b);
    }
  // rooftop stair room ("mumty") on houses and apartment blocks
  if (kind !== 2 && n >= 4 && pointInPoly(0, 0, b.p) && polyAreaAbs(b.p) > 70) {
    const w = 1.5, d = 1.5, h = 2.6;
    const sc = c.clone().multiplyScalar(0.9);
    const cx = b.x, cz = b.z;
    const corners = [[-w, -d], [w, -d], [w, d], [-w, d]];
    for (let e = 0; e < 4; e++) {
      const [ax, az] = corners[e], [bx, bz] = corners[(e + 1) % 4];
      // CCW in (x,z) with +z south: outward faces wind like the building walls
      roof.pos.push(cx + ax, b.h, cz + az, cx + ax, b.h + h, cz + az, cx + bx, b.h, cz + bz, cx + bx, b.h, cz + bz, cx + ax, b.h + h, cz + az, cx + bx, b.h + h, cz + bz);
      const f = 0.85 + (e % 2) * 0.1;
      for (let k = 0; k < 6; k++) roof.col.push(sc.r * f, sc.g * f, sc.b * f);
    }
    roof.pos.push(cx - w, b.h + h, cz - d, cx + w, b.h + h, cz + d, cx + w, b.h + h, cz - d, cx - w, b.h + h, cz - d, cx - w, b.h + h, cz + d, cx + w, b.h + h, cz + d);
    for (let k = 0; k < 6; k++) roof.col.push(rc.r, rc.g, rc.b);
  }
}

function addShopSign(b: BuildingRec, net: RoadNetwork, pos: number[], uv: number[], rng: () => number, rows: number) {
  const near = net.nearest(b.x, b.z, 50);
  if (!near) return;
  const pt = projectPoint(net, near);
  const n = b.p.length / 2;
  let best = -1, bestD = Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const mx = b.x + (b.p[i * 2] + b.p[j * 2]) / 2, mz = b.z + (b.p[i * 2 + 1] + b.p[j * 2 + 1]) / 2;
    const len = Math.hypot(b.p[j * 2] - b.p[i * 2], b.p[j * 2 + 1] - b.p[i * 2 + 1]);
    if (len < 5) continue;
    const d = Math.hypot(mx - pt.x, mz - pt.z);
    if (d < bestD) (bestD = d), (best = i);
  }
  if (best < 0) return;
  const j = (best + 1) % n;
  const ax = b.x + b.p[best * 2], az = b.z + b.p[best * 2 + 1];
  const bx = b.x + b.p[j * 2], bz = b.z + b.p[j * 2 + 1];
  const len = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / len, uz = (bz - az) / len;
  // outward normal for footprints stored with positive shoelace area (interior on the right of each edge)
  const nx = uz, nz = -ux;
  const w = Math.min(len * 0.85, 9), h = Math.min(1.4, w * 0.18);
  const cx = (ax + bx) / 2 + nx * 0.15, cz = (az + bz) / 2 + nz * 0.15;
  const y0 = Math.min(3.2, b.h - h - 0.3), y1 = y0 + h;
  const p1 = [cx - ux * w / 2, cz - uz * w / 2], p2 = [cx + ux * w / 2, cz + uz * w / 2];
  pos.push(p1[0], y0, p1[1], p2[0], y0, p2[1], p1[0], y1, p1[1], p2[0], y0, p2[1], p2[0], y1, p2[1], p1[0], y1, p1[1]);
  const row = Math.floor(rng() * rows);
  const v0 = 1 - (row + 1) / rows, v1 = 1 - row / rows;
  // seen from the street (outside), p2 is on the viewer's left: run the text from p2 to p1 so it reads correctly
  uv.push(1, v0, 0, v0, 1, v1, 0, v0, 0, v1, 1, v1);
}
