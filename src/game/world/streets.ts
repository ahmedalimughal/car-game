import type { RoadRec } from './MapData';
import type { RoadNetwork } from './RoadNetwork';

/**
 * Street layout shared by the chunk builder (what is drawn) and the world (what the car drives on):
 *  - footpaths: a raised strip with a kerb along each side of ordinary roads,
 *  - junctions: an asphalt shape whose corners are rounded kerbs, instead of a disc,
 *  - where footpaths stop: each road's footpath ends where a junction's corner kerb takes over.
 */

/** Footpath top above the road's node height (the carriageway surface is at +0.04..0.07). */
export const WALK_TOP = 0.2;

/** Roads that get a footpath: ordinary street classes, not ramps, service lanes or flyovers. */
export function hasFootpath(r: RoadRec) {
  return r.t <= 7 && !r.k && !r.br;
}

/** Footpath width in metres: wider along the main roads. */
export function footpathWidth(r: RoadRec) {
  return r.t <= 2 ? 3.2 : r.t <= 4 ? 2.6 : 2.0;
}

export interface JunctionEdge {
  road: number;
  other: number; // the node this road reaches next, away from the junction
  ux: number; // direction away from the junction
  uz: number;
  hw: number; // half width
  /** distance from the junction node where the road's own edges (and its footpath) resume */
  d: number;
  walk: number; // footpath width on this road, 0 = none
  angle: number;
}

export interface Junction {
  node: number;
  x: number;
  z: number;
  y: number;
  /** roads around the junction, sorted by angle */
  edges: JunctionEdge[];
  /** asphalt outline (flat x, z), star-shaped around the node */
  outline: number[];
  /** kerb line between each pair of neighbouring roads (flat x, z) and the footpath width along it */
  corners: { pts: number[]; walk: number }[];
}

const cache = new WeakMap<RoadNetwork, Map<number, Junction | null>>();

/** The junction at a node (3+ roads meet), computed once per node; null elsewhere. */
export function junctionAt(net: RoadNetwork, node: number): Junction | null {
  let m = cache.get(net);
  if (!m) cache.set(net, (m = new Map()));
  let j = m.get(node);
  if (j === undefined) m.set(node, (j = net.degree[node] >= 3 ? computeJunction(net, node) : null));
  return j;
}

/** Trim distance of one road at a junction node (0 when the node is not a junction). */
export function junctionTrim(net: RoadNetwork, node: number, road: number, other: number): number {
  const j = junctionAt(net, node);
  if (!j) return 0;
  for (const e of j.edges) if (e.road === road && e.other === other) return e.d;
  return 0;
}

/**
 * Stretches of a road (as distances along it, from its first node) where its footpath is left out
 * because a junction is drawn there. `cum` is the road's cumulative length per node.
 */
export function footpathGaps(net: RoadNetwork, road: number, cum: ArrayLike<number>, from: number, to: number): [number, number][] {
  const r = net.roads[road];
  const out: [number, number][] = [];
  for (let k = 0; k < r.p.length; k++) {
    const node = r.p[k];
    if (net.degree[node] < 3) continue;
    if (cum[k] + 60 < from || cum[k] - 60 > to) continue;
    const back = k > 0 ? junctionTrim(net, node, road, r.p[k - 1]) : 0;
    const fwd = k < r.p.length - 1 ? junctionTrim(net, node, road, r.p[k + 1]) : 0;
    if (back || fwd) out.push([cum[k] - back, cum[k] + fwd]);
  }
  return out;
}

/** Parts of [a, b] not covered by any gap. */
export function subtractGaps(a: number, b: number, gaps: [number, number][]): [number, number][] {
  let parts: [number, number][] = [[a, b]];
  for (const [g0, g1] of gaps) {
    const next: [number, number][] = [];
    for (const [p0, p1] of parts) {
      if (g1 <= p0 || g0 >= p1) next.push([p0, p1]);
      else {
        if (g0 > p0) next.push([p0, g0]);
        if (g1 < p1) next.push([g1, p1]);
      }
    }
    parts = next;
  }
  return parts.filter(([p0, p1]) => p1 - p0 > 0.05);
}

export function pointInFlatPoly(x: number, z: number, p: number[]) {
  let inside = false;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

const CURVE_STEPS = 6;
const MAX_TRIM = 40;

function computeJunction(net: RoadNetwork, node: number): Junction | null {
  const x = net.nodeX[node], z = net.nodeZ[node], y = net.nodeY[node];
  const elevated = y > 0.6;
  const edges: JunctionEdge[] = [];
  for (const { road, other } of net.incident[node]) {
    const dx = net.nodeX[other] - x, dz = net.nodeZ[other] - z;
    const L = Math.hypot(dx, dz);
    if (L < 1e-3) continue;
    const r = net.roads[road];
    const ux = dx / L, uz = dz / L;
    edges.push({ road, other, ux, uz, hw: r.w / 2, d: 0, walk: !elevated && hasFootpath(r) ? footpathWidth(r) : 0, angle: Math.atan2(uz, ux) });
  }
  if (edges.length < 3) return null;
  edges.sort((a, b) => a.angle - b.angle);
  const n = edges.length;
  const maxHw = Math.max(...edges.map((e) => e.hw));
  for (const e of edges) e.d = maxHw + 1;

  // each pair of neighbouring roads: where their facing edges cross, plus room for the rounded corner
  type Gap = { theta: number; ix: number; iz: number; ok: boolean };
  const gaps: Gap[] = [];
  for (let i = 0; i < n; i++) {
    const a = edges[i], b = edges[(i + 1) % n];
    let theta = b.angle - a.angle;
    if (theta <= 0) theta += Math.PI * 2;
    const gap: Gap = { theta, ix: 0, iz: 0, ok: false };
    if (theta < Math.PI * 0.83) {
      // a's left edge (towards b): J + pa*hw_a + t*ua ; b's right edge: J - pb*hw_b + s*ub ; p = (-uz, ux)
      const pax = -a.uz, paz = a.ux, pbx = -b.uz, pbz = b.ux;
      const rhsX = -pbx * b.hw - pax * a.hw, rhsZ = -pbz * b.hw - paz * a.hw;
      const det = -(a.ux * b.uz - b.ux * a.uz);
      if (Math.abs(det) > 1e-4) {
        const t = (rhsX * -b.uz + b.ux * rhsZ) / det;
        const s = (a.ux * rhsZ - a.uz * rhsX) / det;
        if (t > 0 && s > 0) {
          const radius = Math.min(net.roads[a.road].t, net.roads[b.road].t) <= 3 ? 5 : 3;
          a.d = Math.max(a.d, t + radius);
          b.d = Math.max(b.d, s + radius);
          gap.ix = x + pax * a.hw + a.ux * t;
          gap.iz = z + paz * a.hw + a.uz * t;
          gap.ok = true;
        }
      }
    }
    gaps.push(gap);
  }
  for (const e of edges) e.d = Math.min(e.d, MAX_TRIM);

  const outline: number[] = [];
  const corners: Junction['corners'] = [];
  for (let i = 0; i < n; i++) {
    const a = edges[i], b = edges[(i + 1) % n], g = gaps[i];
    // a's corner points: towards the previous road (-p) and towards the next (+p)
    const aMinusX = x + a.ux * a.d + a.uz * a.hw, aMinusZ = z + a.uz * a.d - a.ux * a.hw;
    const aPlusX = x + a.ux * a.d - a.uz * a.hw, aPlusZ = z + a.uz * a.d + a.ux * a.hw;
    const bMinusX = x + b.ux * b.d + b.uz * b.hw, bMinusZ = z + b.uz * b.d - b.ux * b.hw;
    outline.push(aMinusX, aMinusZ, aPlusX, aPlusZ);
    const pts = [aPlusX, aPlusZ];
    if (g.ok) {
      // rounded corner: quadratic Bezier through the point where the two road edges would cross
      for (let k = 1; k < CURVE_STEPS; k++) {
        const t = k / CURVE_STEPS, u = 1 - t;
        pts.push(u * u * aPlusX + 2 * u * t * g.ix + t * t * bMinusX, u * u * aPlusZ + 2 * u * t * g.iz + t * t * bMinusZ);
      }
    } else {
      // wide gap (a road carrying straight on, or the back of a T): a straight kerb, bent out round the
      // node if the gap is wider than a half turn so the node stays inside the asphalt
      const mid = a.angle + g.theta / 2;
      const rr = Math.max(a.hw, b.hw);
      if (g.theta > Math.PI * 0.95) pts.push(x + Math.cos(mid) * rr, z + Math.sin(mid) * rr);
    }
    for (let k = 2; k < pts.length; k += 2) outline.push(pts[k], pts[k + 1]);
    pts.push(bMinusX, bMinusZ);
    corners.push({ pts, walk: a.walk && b.walk ? Math.min(a.walk, b.walk) : 0 });
  }
  return { node, x, z, y, edges, outline, corners };
}
