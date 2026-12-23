import { loadChunk, type ChunkData, type MapIndex, type AreaKind } from '../../game/world/MapData';
import type { World } from '../../game/world/World';

/**
 * Cached raster tiles of the real OSM map (coastline, land use, building footprints, roads),
 * one per 400 m world chunk, at two resolutions. Shared by the minimap and the full-screen map,
 * so neither redraws thousands of road polylines every frame: they blit a handful of cached
 * canvases and draw only the live overlays (route, markers, player) on top.
 */

export const TILE_LODS = [0.6, 1.6]; // pixels per metre
const MAX_TILES = [80, 28];

export const MAP_STYLE = {
  sea: '#0e1a20',
  land: '#16181b',
  area: {
    water: '#0e1a20', sand: '#24221d', scrub: '#1a1d19', mangrove: '#17201b', park: '#19241d', pitch: '#1a241d', cemetery: '#1b1f1b', parking: '#1d1f22',
  } as Record<AreaKind, string>,
  building: '#25282d',
  buildingEdge: '#30343a',
  // by road class (motorway … service)
  road: ['#9c9a94', '#9c9a94', '#8a8a87', '#76777a', '#6a6b6e', '#57595c', '#4d4f53', '#45474b', '#3b3d41'],
  roadMinPx: [2.6, 2.6, 2.3, 2, 1.7, 1.3, 1.2, 1, 0.8],
};

type Entry = { c: HTMLCanvasElement; used: number };

export class MapTiles {
  private tiles = [new Map<string, Entry>(), new Map<string, Entry>()];
  private data = new Map<string, ChunkData | 'loading' | 'none'>();
  private queue: { lod: number; cx: number; cz: number }[] = [];
  private queued = new Set<string>();
  private known: Set<string>;
  private overviewCanvas: HTMLCanvasElement | null = null;
  readonly cs: number;
  /** bumped whenever a new tile is ready (consumers redraw on change) */
  version = 0;

  constructor(private regionId: string, readonly index: MapIndex, readonly world: World) {
    this.known = new Set(index.chunks);
    this.cs = index.chunkSize;
  }

  /** Returns the cached tile or null (and schedules it). */
  get(cx: number, cz: number, lod: number): HTMLCanvasElement | null {
    const k = `${cx}_${cz}`;
    const e = this.tiles[lod].get(k);
    if (e) {
      e.used = performance.now();
      return e.c;
    }
    const qk = `${lod}:${k}`;
    if (!this.queued.has(qk)) {
      this.queued.add(qk);
      this.queue.push({ lod, cx, cz });
      this.requestData(k);
    }
    return null;
  }

  private requestData(k: string) {
    if (this.data.has(k)) return;
    if (!this.known.has(k)) {
      this.data.set(k, 'none');
      return;
    }
    this.data.set(k, 'loading');
    loadChunk(this.regionId, k)
      .then((d) => this.data.set(k, d))
      .catch(() => this.data.set(k, 'none'));
  }

  /** Build up to `budget` queued tiles whose data has arrived. Call once per frame from a consumer. */
  pump(budget = 1) {
    let built = 0;
    for (let i = 0; i < this.queue.length && built < budget; ) {
      const q = this.queue[i];
      const k = `${q.cx}_${q.cz}`;
      const d = this.data.get(k);
      if (d === 'loading') {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.queued.delete(`${q.lod}:${k}`);
      if (this.tiles[q.lod].has(k)) continue;
      this.tiles[q.lod].set(k, { c: this.draw(q.cx, q.cz, TILE_LODS[q.lod], d === 'none' || !d ? null : d), used: performance.now() });
      built++;
      this.evict(q.lod);
    }
    if (built) this.version++;
    return built;
  }

  /** Drop queued tiles that are no longer wanted (e.g. the map was panned away). */
  trimQueue(keep: (cx: number, cz: number, lod: number) => boolean) {
    this.queue = this.queue.filter((q) => {
      const ok = keep(q.cx, q.cz, q.lod);
      if (!ok) this.queued.delete(`${q.lod}:${q.cx}_${q.cz}`);
      return ok;
    });
  }

  get pending() {
    return this.queue.length;
  }

  private evict(lod: number) {
    const m = this.tiles[lod];
    if (m.size <= MAX_TILES[lod]) return;
    let oldK = '', oldT = Infinity;
    for (const [k, e] of m) if (e.used < oldT) (oldT = e.used), (oldK = k);
    m.delete(oldK);
  }

  private landAt(x: number, z: number) {
    const lm = this.index.landMask;
    if (!lm) return true;
    const i = Math.floor((x - lm.x0) / lm.cell), j = Math.floor((z - lm.z0) / lm.cell);
    if (i < 0 || j < 0 || i >= lm.w || j >= lm.h) return false;
    return lm.data.charCodeAt(j * lm.w + i) === 49;
  }

  private draw(cx: number, cz: number, res: number, d: ChunkData | null) {
    const cs = this.cs;
    const px = Math.round(cs * res);
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d')!;
    const x0 = cx * cs, z0 = cz * cs;
    // coastline
    if (d && d.t === 0) {
      g.fillStyle = MAP_STYLE.land;
      g.fillRect(0, 0, px, px);
    } else if (d && d.t) {
      const sd = d.t;
      const grid = this.index.grid;
      const cells = cs / grid, n = cells + 1;
      const img = g.createImageData(px, px);
      const land = hex(MAP_STYLE.land), sea = hex(MAP_STYLE.sea);
      for (let y = 0; y < px; y++) {
        const fz = y / res / grid;
        const j = Math.min(cells - 1, Math.floor(fz)), tz = fz - j;
        for (let x = 0; x < px; x++) {
          const fx = x / res / grid;
          const i = Math.min(cells - 1, Math.floor(fx)), tx = fx - i;
          const v = sd[j * n + i] * (1 - tx) * (1 - tz) + sd[j * n + i + 1] * tx * (1 - tz) + sd[(j + 1) * n + i] * (1 - tx) * tz + sd[(j + 1) * n + i + 1] * tx * tz;
          // 1.5 m soft edge
          const a = Math.max(0, Math.min(1, v / 1.5 + 0.5));
          const o = (y * px + x) * 4;
          img.data[o] = sea[0] + (land[0] - sea[0]) * a;
          img.data[o + 1] = sea[1] + (land[1] - sea[1]) * a;
          img.data[o + 2] = sea[2] + (land[2] - sea[2]) * a;
          img.data[o + 3] = 255;
        }
      }
      g.putImageData(img, 0, 0);
    } else {
      g.fillStyle = this.landAt(x0 + cs / 2, z0 + cs / 2) ? MAP_STYLE.land : MAP_STYLE.sea;
      g.fillRect(0, 0, px, px);
    }
    g.setTransform(res, 0, 0, res, -x0 * res, -z0 * res);
    if (d) {
      for (const a of d.a) {
        g.fillStyle = MAP_STYLE.area[a.k] ?? MAP_STYLE.land;
        poly(g, a.p, 0, 0);
        g.fill();
      }
      g.fillStyle = MAP_STYLE.building;
      g.strokeStyle = MAP_STYLE.buildingEdge;
      g.lineWidth = 1 / res;
      g.beginPath();
      for (const b of d.b) {
        const p = b.p;
        g.moveTo(b.x + p[0], b.z + p[1]);
        for (let i = 2; i < p.length; i += 2) g.lineTo(b.x + p[i], b.z + p[i + 1]);
        g.closePath();
      }
      g.fill();
      if (res > 1) g.stroke();
    }
    this.drawRoads(g, cx, cz, res);
    return c;
  }

  private drawRoads(g: CanvasRenderingContext2D, cx: number, cz: number, res: number) {
    const net = this.world.network;
    const byClass: number[][] = Array.from({ length: 9 }, () => []);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) for (const s of this.world.segmentsIn(`${cx + i}_${cz + j}`)) byClass[net.roads[s >> 12].t].push(s);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let t = 8; t >= 0; t--) {
      const list = byClass[t];
      if (!list.length) continue;
      // group by width so one stroke covers many segments
      const byW = new Map<number, number[]>();
      for (const s of list) {
        const r = net.roads[s >> 12];
        const w = Math.max(r.w, MAP_STYLE.roadMinPx[t] / res);
        const key = Math.round(w * 2) / 2;
        if (!byW.has(key)) byW.set(key, []);
        byW.get(key)!.push(s);
      }
      g.strokeStyle = MAP_STYLE.road[t];
      for (const [w, segs] of byW) {
        g.lineWidth = w;
        g.beginPath();
        for (const s of segs) {
          const r = net.roads[s >> 12], k = s & 4095;
          const a = r.p[k], b = r.p[k + 1];
          g.moveTo(net.nodeX[a], net.nodeZ[a]);
          g.lineTo(net.nodeX[b], net.nodeZ[b]);
        }
        g.stroke();
      }
    }
  }

  /** Whole-region raster for zoomed-out views (built once, ~0.18 px/m; coarser for a big map so the canvas
   *  stays under ~8 megapixels, well inside every browser's canvas limit). */
  overview(): { canvas: HTMLCanvasElement; x0: number; z0: number; res: number } {
    const b = this.index.bounds;
    const pad = 400;
    const res = Math.min(0.18, Math.sqrt(8e6 / ((b.maxX - b.minX + pad * 2) * (b.maxZ - b.minZ + pad * 2))));
    const x0 = b.minX - pad, z0 = b.minZ - pad;
    if (!this.overviewCanvas) {
      const c = document.createElement('canvas');
      c.width = Math.ceil((b.maxX - b.minX + pad * 2) * res);
      c.height = Math.ceil((b.maxZ - b.minZ + pad * 2) * res);
      const g = c.getContext('2d')!;
      g.fillStyle = MAP_STYLE.sea;
      g.fillRect(0, 0, c.width, c.height);
      g.setTransform(res, 0, 0, res, -x0 * res, -z0 * res);
      const lm = this.index.landMask;
      g.fillStyle = MAP_STYLE.land;
      if (lm) {
        g.beginPath();
        for (let j = 0; j < lm.h; j++)
          for (let i = 0; i < lm.w; i++) if (lm.data.charCodeAt(j * lm.w + i) === 49) g.rect(lm.x0 + i * lm.cell - 0.5, lm.z0 + j * lm.cell - 0.5, lm.cell + 1, lm.cell + 1);
        g.fill();
      } else g.fillRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
      for (const a of this.index.globalAreas) {
        g.fillStyle = MAP_STYLE.area[a.k] ?? MAP_STYLE.land;
        poly(g, a.p, 0, 0);
        g.fill();
      }
      const net = this.world.network;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (let t = 8; t >= 0; t--) {
        g.strokeStyle = MAP_STYLE.road[t];
        g.lineWidth = Math.max(t <= 2 ? 14 : t <= 4 ? 9 : 6, 0);
        g.beginPath();
        for (const r of net.roads) {
          if (r.t !== t) continue;
          r.p.forEach((n, i) => (i ? g.lineTo(net.nodeX[n], net.nodeZ[n]) : g.moveTo(net.nodeX[n], net.nodeZ[n])));
        }
        g.stroke();
      }
      this.overviewCanvas = c;
    }
    return { canvas: this.overviewCanvas, x0, z0, res };
  }
}

function poly(g: CanvasRenderingContext2D, p: number[], ox: number, oz: number) {
  g.beginPath();
  for (let i = 0; i < p.length; i += 2) (i ? g.lineTo(ox + p[i], oz + p[i + 1]) : g.moveTo(ox + p[i], oz + p[i + 1]));
  g.closePath();
}

function hex(h: string) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const cache = new WeakMap<World, MapTiles>();
/** One tile cache per loaded world, shared by every map view. */
export function mapTilesFor(regionId: string, index: MapIndex, world: World) {
  let t = cache.get(world);
  if (!t) cache.set(world, (t = new MapTiles(regionId, index, world)));
  return t;
}
