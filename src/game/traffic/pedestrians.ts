import type { RoadNetwork } from '../world/RoadNetwork';
import type { RoadGeo } from '../world/ChunkBuilder';
import { WALK_TOP, footpathGaps, footpathWidth, hasFootpath, junctionAt, subtractGaps, type Junction } from '../world/streets';

/**
 * Pedestrians walk the footpaths exactly as ChunkBuilder draws them:
 *  - along a road, at a fixed distance from the kerb, on one side, following the road's mitred edges;
 *  - where the footpath stops for a junction they either walk round the corner footpath onto the next
 *    road, cross the next road at the junction mouth (stepping down off the kerb and up again), or turn back;
 *  - where one road simply continues into another they carry on; at dead ends they turn back.
 * They only stand still on a footpath.
 */
export class Pedestrian {
  active = false;
  road = 0;
  /** 0 = the road's left edge, 1 = its right edge (as RoadGeo lx/rx) */
  side = 0;
  /** distance along the road from its first node */
  d = 0;
  dir = 1;
  /** distance from the kerb into the footpath */
  w = 1;
  speed = 1.2;
  idle = 0;
  /** while going round a corner or across a road: points x, y, z, onRoad (0/1) */
  route: number[] | null = null;
  ri = 0;
  next: { road: number; side: number; d: number; dir: number; w: number } | null = null;
  x = 0;
  y = 0;
  z = 0;
  heading = 0;
  /** stepping out onto a carriageway (traffic stops for them) */
  crossing = false;
  dodge = 0;
  /** picks the character model and size */
  look = 0;
  /** walk cycle phase (radians) and amount (0 standing .. 1 walking) */
  phase = 0;
  amp = 0;
}

const ROUTE_STRIDE = 4;

export class FootpathNav {
  private walkable = new Map<number, [number, number][]>();
  private ok = new Map<number, boolean>();
  private tmp = { x: 0, y: 0, z: 0 };

  constructor(
    private net: RoadNetwork,
    private geo: RoadGeo[],
    private rng: () => number,
  ) {}

  /** Road with a footpath on the ground (flyovers and ramps have none). */
  canWalk(road: number) {
    let v = this.ok.get(road);
    if (v === undefined) {
      const r = this.net.roads[road];
      v = hasFootpath(r) && r.p.every((n) => this.net.nodeY[n] <= 0.6);
      this.ok.set(road, v);
    }
    return v;
  }

  /** Stretches of the road (distances along it) that have footpath. */
  intervals(road: number) {
    let iv = this.walkable.get(road);
    if (!iv) {
      const cum = this.geo[road].cum;
      const total = cum[cum.length - 1];
      iv = subtractGaps(0, total, footpathGaps(this.net, road, cum, 0, total)).filter(([a, b]) => b - a > 1.5);
      this.walkable.set(road, iv);
    }
    return iv;
  }

  /** Put a pedestrian on the footpath nearest (x, z). False if there is none close by. */
  spawn(p: Pedestrian, x: number, z: number): boolean {
    const h = this.net.nearest(x, z, 50, (r) => r.t >= 3 && hasFootpath(r));
    if (!h || !this.canWalk(h.road)) return false;
    const cum = this.geo[h.road].cum;
    const d = cum[h.seg] + h.t * (cum[h.seg + 1] - cum[h.seg]);
    const iv = this.nearestInterval(h.road, d);
    if (!iv || iv[1] - iv[0] < 4) return false;
    const r = this.net.roads[h.road];
    p.road = h.road;
    p.side = this.rng() < 0.5 ? 0 : 1;
    p.dir = this.rng() < 0.5 ? 1 : -1;
    p.d = Math.min(iv[1] - 1, Math.max(iv[0] + 1, d));
    p.w = footpathWidth(r) * (0.25 + this.rng() * 0.5);
    p.speed = 1.05 + this.rng() * 0.45;
    p.idle = this.rng() < 0.2 ? 3 + this.rng() * 12 : 0;
    p.route = null;
    p.next = null;
    p.dodge = 0;
    p.crossing = false;
    p.active = true;
    this.pos(p.road, p.side, p.d, p.w, this.tmp);
    p.x = this.tmp.x;
    p.y = this.tmp.y;
    p.z = this.tmp.z;
    // face along the footpath
    this.pos(p.road, p.side, p.d + p.dir * 0.5, p.w, this.tmp);
    p.heading = Math.atan2(this.tmp.x - p.x, this.tmp.z - p.z);
    return true;
  }

  /** Point on a road's footpath: `w` metres out from the kerb on the given side, `d` along the road. */
  pos(road: number, side: number, d: number, w: number, out: { x: number; y: number; z: number }) {
    const net = this.net, r = net.roads[road], g = this.geo[road], cum = g.cum;
    const n = r.p.length;
    d = Math.min(cum[n - 1], Math.max(0, d));
    let s = 0;
    while (s < n - 2 && cum[s + 1] < d) s++;
    const t = (d - cum[s]) / (cum[s + 1] - cum[s] || 1);
    const a = r.p[s], b = r.p[s + 1];
    const k = 1 + w / (r.w / 2);
    const ex = side ? g.rx : g.lx, ez = side ? g.rz : g.lz;
    const ax = net.nodeX[a], az = net.nodeZ[a], bx = net.nodeX[b], bz = net.nodeZ[b];
    const pax = ax + (ex[s] - ax) * k, paz = az + (ez[s] - az) * k;
    const pbx = bx + (ex[s + 1] - bx) * k, pbz = bz + (ez[s + 1] - bz) * k;
    out.x = pax + (pbx - pax) * t;
    out.z = paz + (pbz - paz) * t;
    out.y = net.nodeY[a] + (net.nodeY[b] - net.nodeY[a]) * t + WALK_TOP;
    return out;
  }

  /** Advance one pedestrian by dt. `dodge` 0..1 = a car bearing down on them. */
  step(p: Pedestrian, dt: number) {
    const px = p.x, pz = p.z;
    if (p.route) this.followRoute(p, dt);
    else this.walkRoad(p, dt);
    // turn smoothly towards the way they're moving
    const mx = p.x - px, mz = p.z - pz;
    if (mx * mx + mz * mz > 1e-8) {
      const target = Math.atan2(mx, mz);
      let diff = target - p.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      p.heading += diff * Math.min(1, dt * 8);
    }
  }

  private walkRoad(p: Pedestrian, dt: number) {
    p.crossing = false;
    const iv = this.nearestInterval(p.road, p.d);
    if (!iv) {
      p.active = false;
      return;
    }
    if (p.idle > 0) p.idle -= dt;
    else {
      // now and then, stop for a bit (on the footpath only)
      if (this.rng() < dt * 0.015) p.idle = 2 + this.rng() * 8;
      p.d += p.dir * p.speed * dt * (1 - p.dodge * 0.5);
    }
    if ((p.dir > 0 && p.d >= iv[1]) || (p.dir < 0 && p.d <= iv[0])) {
      p.d = p.dir > 0 ? iv[1] : iv[0];
      this.atEnd(p);
      if (p.route) return;
    } else if (p.d < iv[0] || p.d > iv[1]) p.d = Math.min(iv[1], Math.max(iv[0], p.d));
    // a car coming at them: step back from the kerb
    const fw = footpathWidth(this.net.roads[p.road]);
    const w = p.w + (fw - 0.3 - p.w) * p.dodge;
    this.pos(p.road, p.side, p.d, w, this.tmp);
    p.x = this.tmp.x;
    p.y = this.tmp.y;
    p.z = this.tmp.z;
  }

  private followRoute(p: Pedestrian, dt: number) {
    const R = p.route!;
    let move = p.speed * dt * (1 + p.dodge); // hurry across when a car is coming
    while (move > 0) {
      const o = p.ri * ROUTE_STRIDE;
      if (o >= R.length) {
        this.finishRoute(p);
        return;
      }
      const tx = R[o], ty = R[o + 1], tz = R[o + 2];
      const dist = Math.hypot(tx - p.x, tz - p.z);
      p.crossing = R[o + 3] === 1;
      if (dist <= move) {
        p.x = tx;
        p.y = ty;
        p.z = tz;
        move -= dist;
        p.ri++;
      } else {
        const f = move / dist;
        p.x += (tx - p.x) * f;
        p.y += (ty - p.y) * f;
        p.z += (tz - p.z) * f;
        move = 0;
      }
    }
  }

  private finishRoute(p: Pedestrian) {
    const n = p.next!;
    p.route = null;
    p.next = null;
    p.crossing = false;
    p.road = n.road;
    p.side = n.side;
    p.d = n.d;
    p.dir = n.dir;
    p.w = n.w;
  }

  private nearestInterval(road: number, d: number): [number, number] | null {
    let best: [number, number] | null = null, bd = Infinity;
    for (const iv of this.intervals(road)) {
      const dd = d < iv[0] ? iv[0] - d : d > iv[1] ? d - iv[1] : 0;
      if (dd < bd) {
        bd = dd;
        best = iv;
      }
    }
    return best && bd < 15 ? best : null;
  }

  /** The footpath ran out: round the corner, across the road, on into the next road, or back. */
  private atEnd(p: Pedestrian) {
    const net = this.net, r = net.roads[p.road], cum = this.geo[p.road].cum;
    const last = r.p.length - 1;
    // the node the pedestrian is walking towards
    let k = p.dir > 0 ? last : 0;
    if (p.dir > 0) {
      for (let i = 0; i <= last; i++)
        if (cum[i] >= p.d - 0.01) {
          k = i;
          break;
        }
    } else {
      for (let i = last; i >= 0; i--)
        if (cum[i] <= p.d + 0.01) {
          k = i;
          break;
        }
    }
    const node = r.p[k];
    if (net.degree[node] >= 3) {
      const J = junctionAt(net, node);
      if (J && this.junction(p, J, k)) return;
    } else if (net.degree[node] === 2 && (k === 0 || k === last) && this.carryOn(p, node)) return;
    p.dir *= -1;
    if (this.rng() < 0.4) p.idle = 1 + this.rng() * 3;
  }

  /** Where one road ends and the next one begins (no junction): keep walking on the same side. */
  private carryOn(p: Pedestrian, node: number) {
    const net = this.net;
    const link = net.incident[node].find((e) => e.road !== p.road);
    if (!link || !this.canWalk(link.road)) return false;
    return this.enter(p, link.road, node, 0.05, p.x, p.z, p.w, false);
  }

  /**
   * Set up walking on `road` away from `node`, starting `from` metres along it, on whichever side
   * (x, z) lies. With `viaRoute` the pedestrian is mid-route and this only records where it ends.
   */
  private enter(p: Pedestrian, road: number, node: number, from: number, x: number, z: number, w: number, viaRoute: boolean) {
    const net = this.net, r = net.roads[road], g = this.geo[road];
    const last = r.p.length - 1;
    const kb = r.p[0] === node ? 0 : r.p[last] === node ? last : -1;
    if (kb < 0) return false;
    const total = g.cum[last];
    const dir = kb === 0 ? 1 : -1;
    let d = kb === 0 ? from : total - from;
    const iv = this.nearestInterval(road, d);
    if (!iv || iv[1] - iv[0] < 2) return false;
    d = Math.min(iv[1] - 0.05, Math.max(iv[0] + 0.05, d));
    const nx = net.nodeX[node], nz = net.nodeZ[node];
    const side = (x - nx) * (g.lx[kb] - nx) + (z - nz) * (g.lz[kb] - nz) > 0 ? 0 : 1;
    const fw = footpathWidth(r);
    const nw = Math.min(fw - 0.3, Math.max(0.3, w));
    if (viaRoute) {
      p.next = { road, side, d, dir, w: nw };
    } else {
      p.road = road;
      p.side = side;
      p.d = d;
      p.dir = dir;
      p.w = nw;
    }
    return true;
  }

  /** Corner kerb points of junction corner `ci`, pushed `w` out onto its footpath, in walking order. */
  private corner(J: Junction, ci: number, forward: boolean, w: number) {
    const c = J.corners[ci];
    const m = c.pts.length / 2;
    const out: number[] = [];
    for (let k = 0; k < m; k++) {
      const a = Math.max(0, k - 1), b = Math.min(m - 1, k + 1);
      let tx = c.pts[b * 2] - c.pts[a * 2], tz = c.pts[b * 2 + 1] - c.pts[a * 2 + 1];
      const L = Math.hypot(tx, tz) || 1;
      tx /= L;
      tz /= L;
      // the corner runs anticlockwise round the node; its footpath is on the outer side (as ChunkBuilder)
      out.push(c.pts[k * 2] + tz * w, c.pts[k * 2 + 1] - tx * w, c.pts[k * 2], c.pts[k * 2 + 1]);
    }
    if (!forward) {
      const rev: number[] = [];
      for (let k = m - 1; k >= 0; k--) rev.push(out[k * 4], out[k * 4 + 1], out[k * 4 + 2], out[k * 4 + 3]);
      return rev;
    }
    return out; // per point: footpath x, z, kerb x, z
  }

  private junction(p: Pedestrian, J: Junction, k: number) {
    const r = this.net.roads[p.road];
    const cameFrom = p.dir > 0 ? r.p[k - 1] : r.p[k + 1];
    const E = J.edges, n = E.length;
    const ia = E.findIndex((e) => e.road === p.road && e.other === cameFrom);
    if (ia < 0) return false;
    const a = E[ia];
    // which side of road a: corner i lies between edges i (its +p side, p = (-uz, ux)) and i + 1
    const plus = (p.x - J.x) * -a.uz + (p.z - J.z) * a.ux > 0;
    const c1 = plus ? ia : (ia - 1 + n) % n;
    const ib = plus ? (ia + 1) % n : c1;
    const c2 = plus ? ib : (ib - 1 + n) % n;
    const ic = plus ? (ib + 1) % n : c2;
    const turnOk = J.corners[c1].walk > 0 && this.canWalk(E[ib].road);
    const crossOk = J.corners[c1].walk > 0 && J.corners[c2].walk > 0 && ic !== ia && this.canWalk(E[ic].road);
    const roll = this.rng();
    let cross: boolean;
    if (crossOk && (roll < 0.45 || !turnOk)) cross = true;
    else if (turnOk && roll < 0.85) cross = false;
    else return false;

    const yTop = J.y + WALK_TOP, yRoad = J.y + 0.06;
    const w1 = Math.min(p.w, J.corners[c1].walk - 0.3);
    const R: number[] = [];
    const first = this.corner(J, c1, plus, Math.max(0.3, w1));
    for (let i = 0; i < first.length; i += 4) R.push(first[i], yTop, first[i + 1], 0);
    let exitEdge = E[ib];
    let w = w1;
    if (cross) {
      const second = this.corner(J, c2, plus, Math.max(0.3, Math.min(w1, J.corners[c2].walk - 0.3)));
      // step down at the kerb, walk straight across the road's mouth, step up the far kerb
      const k1x = first[first.length - 2], k1z = first[first.length - 1];
      const k2x = second[2], k2z = second[3];
      const L = Math.hypot(k2x - k1x, k2z - k1z) || 1;
      const ux = (k2x - k1x) / L, uz = (k2z - k1z) / L;
      R.push(k1x, yTop, k1z, 0);
      R.push(k1x + ux * 0.3, yRoad, k1z + uz * 0.3, 1);
      R.push(k2x - ux * 0.3, yRoad, k2z - uz * 0.3, 1);
      R.push(k2x, yTop, k2z, 0);
      for (let i = 0; i < second.length; i += 4) R.push(second[i], yTop, second[i + 1], 0);
      exitEdge = E[ic];
      w = Math.min(w1, J.corners[c2].walk - 0.3);
    }
    const ex = R[R.length - 4], ez = R[R.length - 2];
    if (!this.enter(p, exitEdge.road, J.node, exitEdge.d + 0.1, ex, ez, Math.max(0.3, w), true)) return false;
    // finish exactly where the footpath walk resumes, so there is no jump
    const nx = p.next!;
    this.pos(nx.road, nx.side, nx.d, nx.w, this.tmp);
    R.push(this.tmp.x, this.tmp.y, this.tmp.z, 0);
    p.route = R;
    p.ri = 0;
    return true;
  }
}
