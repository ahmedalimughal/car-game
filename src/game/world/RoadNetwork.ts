import type { MapIndex, RoadRec } from './MapData';

export interface Edge {
  to: number;
  road: number;
  len: number;
}

export interface SegmentHit {
  road: number;
  seg: number; // segment index within road (between p[seg] and p[seg+1])
  t: number;
  dist: number; // lateral distance from centreline
  side: number; // +1 right of segment direction, -1 left
  y: number;
}

export interface RouteStep {
  node: number; // node where the manoeuvre happens
  dist: number; // distance along route from start to the manoeuvre
  type: 'left' | 'right' | 'slight-left' | 'slight-right' | 'straight' | 'uturn' | 'arrive';
  road: string;
}

export interface Route {
  nodes: number[];
  pts: { x: number; z: number; y: number }[];
  cum: number[]; // cumulative distance at each point
  length: number;
  steps: RouteStep[];
}

const CELL = 30;
// Cost multiplier per road class (prefer main roads like a local would).
const TYPE_COST = [0.8, 0.8, 0.85, 0.9, 1.0, 1.15, 1.25, 1.4, 2.2];

export class RoadNetwork {
  readonly nodeX: Float32Array;
  readonly nodeZ: Float32Array;
  readonly nodeY: Float32Array;
  readonly adj: Edge[][];
  /** every road leaving each node, both directions, one-way roads included (for junction shapes) */
  readonly incident: { road: number; other: number }[][];
  readonly degree: Uint8Array;
  readonly roads: RoadRec[];
  private hash = new Map<number, number[]>(); // cell -> packed (road << 12 | seg)
  private elevatedCount = 0;

  constructor(index: MapIndex) {
    this.roads = index.roads;
    const n = index.nodes.length / 3;
    this.nodeX = new Float32Array(n);
    this.nodeZ = new Float32Array(n);
    this.nodeY = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.nodeX[i] = index.nodes[i * 3];
      this.nodeZ[i] = index.nodes[i * 3 + 1];
      this.nodeY[i] = index.nodes[i * 3 + 2];
    }
    this.adj = Array.from({ length: n }, () => []);
    this.incident = Array.from({ length: n }, () => []);
    this.degree = new Uint8Array(n);
    const undirected: Set<number>[] = Array.from({ length: n }, () => new Set());
    this.roads.forEach((r, ri) => {
      for (let s = 0; s < r.p.length - 1; s++) {
        const a = r.p[s], b = r.p[s + 1];
        const len = Math.hypot(this.nodeX[a] - this.nodeX[b], this.nodeZ[a] - this.nodeZ[b]);
        this.adj[a].push({ to: b, road: ri, len });
        if (!r.o) this.adj[b].push({ to: a, road: ri, len });
        this.incident[a].push({ road: ri, other: b });
        this.incident[b].push({ road: ri, other: a });
        undirected[a].add(b);
        undirected[b].add(a);
        this.insertSeg(ri, s, r.w / 2 + 3.5); // reaches past the footpath (see streets.ts)
        if (this.nodeY[a] > 0 || this.nodeY[b] > 0) this.elevatedCount++;
      }
    });
    for (let i = 0; i < n; i++) this.degree[i] = Math.min(255, undirected[i].size);
  }

  get nodeCount() {
    return this.nodeX.length;
  }

  private key(cx: number, cz: number) {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  private insertSeg(ri: number, s: number, pad: number) {
    const r = this.roads[ri];
    const a = r.p[s], b = r.p[s + 1];
    const x0 = Math.floor((Math.min(this.nodeX[a], this.nodeX[b]) - pad) / CELL);
    const x1 = Math.floor((Math.max(this.nodeX[a], this.nodeX[b]) + pad) / CELL);
    const z0 = Math.floor((Math.min(this.nodeZ[a], this.nodeZ[b]) - pad) / CELL);
    const z1 = Math.floor((Math.max(this.nodeZ[a], this.nodeZ[b]) + pad) / CELL);
    const packed = ri * 4096 + s;
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const k = this.key(x, z);
        let list = this.hash.get(k);
        if (!list) this.hash.set(k, (list = []));
        list.push(packed);
      }
  }

  /** All road segments whose surface covers (x, z) (within half width + margin). */
  segmentsAt(x: number, z: number, margin = 0): SegmentHit[] {
    const list = this.hash.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL)));
    const out: SegmentHit[] = [];
    if (!list) return out;
    for (const packed of list) {
      const ri = Math.floor(packed / 4096), s = packed % 4096;
      const h = this.projectOnSeg(ri, s, x, z);
      if (h.dist <= this.roads[ri].w / 2 + margin) out.push(h);
    }
    return out;
  }

  projectOnSeg(ri: number, s: number, x: number, z: number): SegmentHit {
    const r = this.roads[ri];
    const a = r.p[s], b = r.p[s + 1];
    const ax = this.nodeX[a], az = this.nodeZ[a];
    const dx = this.nodeX[b] - ax, dz = this.nodeZ[b] - az;
    const L2 = dx * dx + dz * dz || 1e-6;
    let t = ((x - ax) * dx + (z - az) * dz) / L2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + dx * t, qz = az + dz * t;
    const cross = dx * (z - az) - dz * (x - ax);
    return {
      road: ri,
      seg: s,
      t,
      dist: Math.hypot(x - qx, z - qz),
      side: cross > 0 ? 1 : -1, // +z is south: positive cross = right of travel direction
      y: this.nodeY[a] + (this.nodeY[b] - this.nodeY[a]) * t,
    };
  }

  /** Nearest road segment to a point, searching outward up to maxDist metres. */
  nearest(x: number, z: number, maxDist = 120, filter?: (r: RoadRec) => boolean): SegmentHit | null {
    let best = null as SegmentHit | null;
    const rings = Math.ceil(maxDist / CELL);
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    const seen = new Set<number>();
    for (let ring = 0; ring <= rings; ring++) {
      for (let i = cx - ring; i <= cx + ring; i++)
        for (let j = cz - ring; j <= cz + ring; j++) {
          if (Math.max(Math.abs(i - cx), Math.abs(j - cz)) !== ring) continue;
          const list = this.hash.get(this.key(i, j));
          if (!list) continue;
          for (const packed of list) {
            if (seen.has(packed)) continue;
            seen.add(packed);
            const ri = Math.floor(packed / 4096);
            if (filter && !filter(this.roads[ri])) continue;
            const h = this.projectOnSeg(ri, packed % 4096, x, z);
            if (!best || h.dist < best.dist) best = h;
          }
        }
      if (best && best.dist < ring * CELL) break;
    }
    return best && best.dist <= maxDist ? best : null;
  }

  /**
   * Height of the drivable road surface under (x, z), choosing the deck closest below `refY + step`.
   * Returns null when not on an elevated road (terrain applies).
   */
  surfaceAt(x: number, z: number, refY: number, step = 1.4): { y: number; hit: SegmentHit } | null {
    if (this.elevatedCount === 0) return null;
    const hits = this.segmentsAt(x, z, 0.2);
    let best = null as { y: number; hit: SegmentHit } | null;
    for (const h of hits) {
      if (h.y < 0.05) continue;
      if (h.y <= refY + step && (!best || h.y > best.y)) best = { y: h.y, hit: h };
    }
    return best;
  }

  nearestNode(x: number, z: number, filter?: (r: RoadRec) => boolean): number {
    const h = this.nearest(x, z, 400, filter);
    if (!h) return -1;
    const r = this.roads[h.road];
    return h.t < 0.5 ? r.p[h.seg] : r.p[h.seg + 1];
  }

  /** A* route between two world positions. */
  route(fromX: number, fromZ: number, toX: number, toZ: number, fromHeading?: number): Route | null {
    const start = this.nearestNode(fromX, fromZ);
    const goal = this.nearestNode(toX, toZ);
    if (start < 0 || goal < 0) return null;
    const nodes = this.astar(start, goal, fromHeading);
    if (!nodes) return null;
    return this.buildRoute(nodes);
  }

  astar(start: number, goal: number, fromHeading?: number): number[] | null {
    const n = this.nodeCount;
    const g = new Float32Array(n).fill(Infinity);
    const came = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const heap = new MinHeap();
    const gx = this.nodeX[goal], gz = this.nodeZ[goal];
    g[start] = 0;
    heap.push(start, 0);
    let iter = 0;
    while (heap.size) {
      const cur = heap.pop();
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (++iter > 400000) return null;
      for (const e of this.adj[cur]) {
        let cost = e.len * TYPE_COST[this.roads[e.road].t];
        if (cur === start && fromHeading !== undefined) {
          // discourage immediate U-turns from the player's heading
          const hx = this.nodeX[e.to] - this.nodeX[cur], hz = this.nodeZ[e.to] - this.nodeZ[cur];
          const dot = (Math.sin(fromHeading) * hx + Math.cos(fromHeading) * hz) / (Math.hypot(hx, hz) || 1);
          if (dot < -0.3) cost += 150;
        }
        const ng = g[cur] + cost;
        if (ng < g[e.to]) {
          g[e.to] = ng;
          came[e.to] = cur;
          heap.push(e.to, ng + Math.hypot(this.nodeX[e.to] - gx, this.nodeZ[e.to] - gz) * 0.8);
        }
      }
    }
    if (start !== goal && came[goal] < 0) return null;
    const path: number[] = [goal];
    let c = goal;
    while (c !== start) {
      c = came[c];
      if (c < 0) return null;
      path.push(c);
    }
    return path.reverse();
  }

  edgeRoad(a: number, b: number): number {
    for (const e of this.adj[a]) if (e.to === b) return e.road;
    for (const e of this.adj[b]) if (e.to === a) return e.road;
    return -1;
  }

  buildRoute(nodes: number[]): Route {
    const pts = nodes.map((i) => ({ x: this.nodeX[i], z: this.nodeZ[i], y: this.nodeY[i] }));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    const steps: RouteStep[] = [];
    let lastRoadName = '';
    for (let i = 1; i < nodes.length - 1; i++) {
      const ri = this.edgeRoad(nodes[i], nodes[i + 1]);
      const name = ri >= 0 ? this.roads[ri].n : '';
      if (this.degree[nodes[i]] < 3) {
        lastRoadName = name || lastRoadName;
        continue;
      }
      // turn angle using points ~25 m before / after for robustness
      const a = this.pointBack(pts, cum, i, 25), b = this.pointFwd(pts, cum, i, 25);
      const d1x = pts[i].x - a.x, d1z = pts[i].z - a.z, d2x = b.x - pts[i].x, d2z = b.z - pts[i].z;
      const ang = Math.atan2(d1x * d2z - d1z * d2x, d1x * d2x + d1z * d2z); // + = right
      const deg = (ang * 180) / Math.PI;
      let type: RouteStep['type'] | null = null;
      if (Math.abs(deg) > 150) type = 'uturn';
      else if (deg > 50) type = 'right';
      else if (deg < -50) type = 'left';
      else if (deg > 22) type = 'slight-right';
      else if (deg < -22) type = 'slight-left';
      else if (name && lastRoadName && name !== lastRoadName) type = 'straight';
      if (type) steps.push({ node: nodes[i], dist: cum[i], type, road: name || 'unnamed road' });
      lastRoadName = name || lastRoadName;
    }
    steps.push({ node: nodes[nodes.length - 1], dist: cum[cum.length - 1], type: 'arrive', road: '' });
    return { nodes, pts, cum, length: cum[cum.length - 1], steps };
  }

  private pointBack(pts: Route['pts'], cum: number[], i: number, d: number) {
    let j = i;
    while (j > 0 && cum[i] - cum[j] < d) j--;
    return pts[j];
  }
  private pointFwd(pts: Route['pts'], cum: number[], i: number, d: number) {
    let j = i;
    while (j < pts.length - 1 && cum[j] - cum[i] < d) j++;
    return pts[j];
  }

  roadName(ri: number) {
    const r = this.roads[ri];
    return r?.n || '';
  }
}

class MinHeap {
  private items: number[] = [];
  private prios: number[] = [];
  get size() {
    return this.items.length;
  }
  push(item: number, prio: number) {
    const it = this.items, pr = this.prios;
    it.push(item);
    pr.push(prio);
    let i = it.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (pr[p] <= prio) break;
      it[i] = it[p];
      pr[i] = pr[p];
      i = p;
    }
    it[i] = item;
    pr[i] = prio;
  }
  pop(): number {
    const it = this.items, pr = this.prios;
    const top = it[0];
    const lastI = it.pop()!, lastP = pr.pop()!;
    if (it.length) {
      let i = 0;
      const n = it.length;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        let mp = lastP;
        if (l < n && pr[l] < mp) (m = l), (mp = pr[l]);
        if (r < n && pr[r] < mp) (m = r), (mp = pr[r]);
        if (m === i) break;
        it[i] = it[m];
        pr[i] = pr[m];
        i = m;
      }
      it[i] = lastI;
      pr[i] = lastP;
    }
    return top;
  }
}
