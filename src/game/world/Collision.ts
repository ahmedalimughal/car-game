/**
 * Static collision world: line segments (building walls, flyover parapets) and circles (poles, trees,
 * pillars), stored in a global spatial hash. Every collider is owned by a map chunk so streaming
 * can add/remove them. Each collider has a vertical range so cars under a flyover don't hit its parapet.
 */

export interface SegCollider {
  type: 0;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y0: number;
  y1: number;
  kind: number; // 0 building, 1 parapet, 2 parked car / prop
}
export interface CircleCollider {
  type: 1;
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
  kind: number; // 3 pole, 4 tree, 5 pillar
}
export type Collider = SegCollider | CircleCollider;

export interface Contact {
  nx: number; // normal pointing away from the obstacle
  nz: number;
  depth: number;
  px: number; // contact point
  pz: number;
  kind: number;
}

const CELL = 12;

export class CollisionWorld {
  private cells = new Map<number, Collider[]>();
  private owned = new Map<string, { cells: number[]; items: Set<Collider> }>();

  private key(cx: number, cz: number) {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  add(owner: string, c: Collider) {
    let o = this.owned.get(owner);
    if (!o) this.owned.set(owner, (o = { cells: [], items: new Set() }));
    o.items.add(c);
    let x0, x1, z0, z1;
    if (c.type === 0) {
      x0 = Math.min(c.ax, c.bx);
      x1 = Math.max(c.ax, c.bx);
      z0 = Math.min(c.az, c.bz);
      z1 = Math.max(c.az, c.bz);
    } else {
      x0 = c.x - c.r;
      x1 = c.x + c.r;
      z0 = c.z - c.r;
      z1 = c.z + c.r;
    }
    const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL);
    const cz0 = Math.floor(z0 / CELL), cz1 = Math.floor(z1 / CELL);
    for (let i = cx0; i <= cx1; i++)
      for (let j = cz0; j <= cz1; j++) {
        const k = this.key(i, j);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(c);
        o.cells.push(k);
      }
  }

  removeOwner(owner: string) {
    const o = this.owned.get(owner);
    if (!o) return;
    for (const k of new Set(o.cells)) {
      const list = this.cells.get(k);
      if (!list) continue;
      const kept = list.filter((c) => !o.items.has(c));
      if (kept.length) this.cells.set(k, kept);
      else this.cells.delete(k);
    }
    this.owned.delete(owner);
  }

  /** Circle (x, z, r) at height y against all colliders. Appends contacts. */
  queryCircle(x: number, z: number, r: number, y: number, out: Contact[]) {
    const cx0 = Math.floor((x - r) / CELL), cx1 = Math.floor((x + r) / CELL);
    const cz0 = Math.floor((z - r) / CELL), cz1 = Math.floor((z + r) / CELL);
    let seen: Set<Collider> | null = null;
    for (let i = cx0; i <= cx1; i++)
      for (let j = cz0; j <= cz1; j++) {
        const list = this.cells.get(this.key(i, j));
        if (!list) continue;
        for (const c of list) {
          if (y + 0.5 < c.y0 || y > c.y1) continue;
          if (cx0 !== cx1 || cz0 !== cz1) {
            if (!seen) seen = new Set();
            if (seen.has(c)) continue;
            seen.add(c);
          }
          if (c.type === 0) {
            const dx = c.bx - c.ax, dz = c.bz - c.az;
            const L2 = dx * dx + dz * dz || 1e-6;
            let t = ((x - c.ax) * dx + (z - c.az) * dz) / L2;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const px = c.ax + dx * t, pz = c.az + dz * t;
            const ex = x - px, ez = z - pz;
            const d = Math.hypot(ex, ez);
            if (d < r && d > 1e-5) out.push({ nx: ex / d, nz: ez / d, depth: r - d, px, pz, kind: c.kind });
          } else {
            const ex = x - c.x, ez = z - c.z;
            const d = Math.hypot(ex, ez);
            const rr = r + c.r;
            if (d < rr && d > 1e-5) out.push({ nx: ex / d, nz: ez / d, depth: rr - d, px: c.x + (ex / d) * c.r, pz: c.z + (ez / d) * c.r, kind: c.kind });
          }
        }
      }
  }

  /** 2D ray-march against wall segments (used by the camera to avoid clipping into buildings). */
  raycast(x0: number, z0: number, x1: number, z1: number, y: number): number {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return 1;
    let best = 1;
    const steps = Math.ceil(len / CELL) + 1;
    const visited = new Set<number>();
    for (let s = 0; s <= steps; s++) {
      const px = x0 + (dx * s) / steps, pz = z0 + (dz * s) / steps;
      for (let oi = -1; oi <= 1; oi++)
        for (let oj = -1; oj <= 1; oj++) {
          const k = this.key(Math.floor(px / CELL) + oi, Math.floor(pz / CELL) + oj);
          if (visited.has(k)) continue;
          visited.add(k);
          const list = this.cells.get(k);
          if (!list) continue;
          for (const c of list) {
            if (c.type !== 0 || y < c.y0 || y > c.y1) continue;
            const t = segIntersect(x0, z0, x1, z1, c.ax, c.az, c.bx, c.bz);
            if (t !== null && t < best) best = t;
          }
        }
    }
    return best;
  }
}

function segIntersect(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number | null {
  const rX = bx - ax, rZ = bz - az, sX = dx - cx, sZ = dz - cz;
  const den = rX * sZ - rZ * sX;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * sZ - (cz - az) * sX) / den;
  const u = ((cx - ax) * rZ - (cz - az) * rX) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
