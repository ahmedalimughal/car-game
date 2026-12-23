import * as THREE from 'three';
import { loadChunk, type ChunkData, type MapIndex, type Poi } from './MapData';
import { RoadNetwork } from './RoadNetwork';
import { CollisionWorld } from './Collision';
import { buildChunk, terrainHeightFromSd, type BuiltChunk, type Bump, type RoadGeo, type WorldMaterials } from './ChunkBuilder';
import { facadeSet, groundDetailTexture, type FacadeKind } from '../render/facades';
import { dirtMod, facadeMod, groundMod, kerbPaintMod, roadMod, type FacadeUniforms, type RoadUniforms } from '../render/shaderMods';
import { WALK_TOP, footpathGaps, footpathWidth, hasFootpath, junctionAt, pointInFlatPoly } from './streets';

// tints over the photo textures
const ROAD_COLOR = '#bdb3a6'; // warm, dusty grey
const SIDEWALK_COLOR = '#c3c6c8'; // takes the red out of the pavers

const SHOP_NAMES = [
  'Bismillah General Store', 'Madina Hotel & Tikka', 'Al-Noor Mobile Centre', 'Zam Zam Bakers', 'Pak Medical Store',
  'Karachi Biryani House', 'Lucky Fabrics', 'Sindh Tyre & Battery', 'Shan-e-Clifton Chai', 'New Kashmir Sweets',
  'Al-Habibi Opticians', 'Quetta Chai Hotel',
];

export interface FuelStation {
  x: number;
  z: number;
  name: string;
}

export class World {
  readonly scene: THREE.Scene;
  readonly index: MapIndex;
  readonly network: RoadNetwork;
  readonly collision = new CollisionWorld();
  readonly regionId: string;
  readonly mats: WorldMaterials;
  private readonly roadUniforms: RoadUniforms = { uKdWet: { value: 0 } };
  private readonly facadeUniforms: FacadeUniforms = { uKdNight: { value: 0 } };
  readonly roadGeo: RoadGeo[];
  readonly bumps: Bump[] = [];
  readonly fuelStations: FuelStation[] = [];
  private segsByChunk = new Map<string, number[]>();
  private poisByChunk = new Map<string, Poi[]>();
  private bumpsByChunk = new Map<string, Bump[]>();
  private bumpHash = new Map<string, Bump[]>();
  private loaded = new Map<string, BuiltChunk>();
  private loading = new Set<string>();
  private pending: { key: string; data: ChunkData }[] = [];
  private known: Set<string>;
  private lastStreamPos = new THREE.Vector2(1e9, 1e9);
  readonly water: THREE.Mesh;
  private globalAreasGroup = new THREE.Group();
  /** trees of the always-resident big areas, in tiles (see buildGlobalAreas) */
  private globalVegetation: { mesh: THREE.InstancedMesh; x: number; z: number }[] = [];
  viewRadius = 900;
  quality = 2;
  wetness = 0;
  /** chunk-centre distance beyond which trees are not drawn */
  vegetationRadius = 650;
  nightFactor = 0;
  onChunkLoaded?: (key: string) => void;

  constructor(scene: THREE.Scene, index: MapIndex, quality: number) {
    this.scene = scene;
    this.index = index;
    this.regionId = index.region;
    this.quality = quality;
    this.viewRadius = [550, 800, 1050, 1400][quality];
    this.known = new Set(index.chunks);
    this.network = new RoadNetwork(index);
    this.roadGeo = this.computeRoadGeo();
    this.indexSegments();
    this.computeBumps();
    for (const p of index.pois) {
      const k = this.chunkKey(p.x, p.z);
      if (!this.poisByChunk.has(k)) this.poisByChunk.set(k, []);
      this.poisByChunk.get(k)!.push(p);
      if (p.k === 'fuel') this.fuelStations.push({ x: p.x, z: p.z, name: p.n || 'Petrol Pump' });
    }
    this.mats = this.createMaterials();
    this.water = this.createWater();
    scene.add(this.water);
    this.buildGlobalAreas();
    scene.add(this.globalAreasGroup);
  }

  get chunkSize() {
    return this.index.chunkSize;
  }

  chunkKey(x: number, z: number) {
    return `${Math.floor(x / this.index.chunkSize)}_${Math.floor(z / this.index.chunkSize)}`;
  }

  private computeRoadGeo(): RoadGeo[] {
    const net = this.network;
    return net.roads.map((r) => {
      const n = r.p.length;
      const g: RoadGeo = { lx: new Float32Array(n), lz: new Float32Array(n), rx: new Float32Array(n), rz: new Float32Array(n), cum: new Float32Array(n) };
      const hw = r.w / 2;
      for (let i = 0; i < n; i++) {
        const p = r.p[i];
        const x = net.nodeX[p], z = net.nodeZ[p];
        // averaged direction with miter
        let dx = 0, dz = 0;
        let d1x = 0, d1z = 0, d2x = 0, d2z = 0;
        if (i > 0) {
          const q = r.p[i - 1];
          const L = Math.hypot(x - net.nodeX[q], z - net.nodeZ[q]) || 1;
          d1x = (x - net.nodeX[q]) / L;
          d1z = (z - net.nodeZ[q]) / L;
          g.cum[i] = g.cum[i - 1] + L;
        }
        if (i < n - 1) {
          const q = r.p[i + 1];
          const L = Math.hypot(net.nodeX[q] - x, net.nodeZ[q] - z) || 1;
          d2x = (net.nodeX[q] - x) / L;
          d2z = (net.nodeZ[q] - z) / L;
        }
        dx = d1x + d2x;
        dz = d1z + d2z;
        const L = Math.hypot(dx, dz) || 1;
        dx /= L;
        dz /= L;
        // miter scale
        const ref = i > 0 ? [d1x, d1z] : [d2x, d2z];
        const cos = Math.max(0.35, dx * ref[0] + dz * ref[1]);
        const m = hw / cos;
        // left normal of direction (dx, dz) is (dz, -dx)
        g.lx[i] = x + dz * m;
        g.lz[i] = z - dx * m;
        g.rx[i] = x - dz * m;
        g.rz[i] = z + dx * m;
      }
      return g;
    });
  }

  private indexSegments() {
    const net = this.network;
    net.roads.forEach((r, ri) => {
      for (let s = 0; s < r.p.length - 1; s++) {
        const a = r.p[s], b = r.p[s + 1];
        const k = this.chunkKey((net.nodeX[a] + net.nodeX[b]) / 2, (net.nodeZ[a] + net.nodeZ[b]) / 2);
        if (!this.segsByChunk.has(k)) this.segsByChunk.set(k, []);
        this.segsByChunk.get(k)!.push(ri * 4096 + s);
      }
    });
  }

  /** Speed breakers: real OSM traffic_calming nodes + typical Karachi residential-street bumps near junctions. */
  private computeBumps() {
    const net = this.network;
    const add = (x: number, z: number, ri: number, seg: number) => {
      const r = net.roads[ri];
      const a = r.p[seg], b = r.p[seg + 1];
      const dx = net.nodeX[b] - net.nodeX[a], dz = net.nodeZ[b] - net.nodeZ[a];
      const L = Math.hypot(dx, dz) || 1;
      const bump: Bump = { x, z, dx: dx / L, dz: dz / L, hw: r.w / 2, y: 0 };
      this.bumps.push(bump);
      const k = this.chunkKey(x, z);
      if (!this.bumpsByChunk.has(k)) this.bumpsByChunk.set(k, []);
      this.bumpsByChunk.get(k)!.push(bump);
      const hk = `${Math.floor(x / 20)}_${Math.floor(z / 20)}`;
      if (!this.bumpHash.has(hk)) this.bumpHash.set(hk, []);
      this.bumpHash.get(hk)!.push(bump);
    };
    for (const [x, z] of this.index.bumps) {
      const h = net.nearest(x, z, 15);
      if (h && net.nodeY[net.roads[h.road].p[h.seg]] < 0.3) add(x, z, h.road, h.seg);
    }
    let counter = 0;
    net.roads.forEach((r, ri) => {
      if (r.t !== 6 || r.o) return; // two-way residential streets only
      for (let s = 0; s < r.p.length - 1; s++) {
        const a = r.p[s], b = r.p[s + 1];
        if (net.degree[a] < 3) continue;
        const dx = net.nodeX[b] - net.nodeX[a], dz = net.nodeZ[b] - net.nodeZ[a];
        const L = Math.hypot(dx, dz);
        if (L < 45) continue;
        if (++counter % 3 !== 0) continue; // not every junction
        const t = 16 / L;
        add(net.nodeX[a] + dx * t, net.nodeZ[a] + dz * t, ri, s);
      }
    });
  }

  /** Extra height from speed breakers at (x, z). */
  bumpHeight(x: number, z: number): number {
    const list = this.bumpHash.get(`${Math.floor(x / 20)}_${Math.floor(z / 20)}`);
    if (!list) return 0;
    let h = 0;
    for (const b of list) {
      const rx = x - b.x, rz = z - b.z;
      const along = rx * b.dx + rz * b.dz;
      if (Math.abs(along) > 0.45) continue;
      const lateral = Math.abs(rx * -b.dz + rz * b.dx);
      if (lateral > b.hw) continue;
      const c = Math.cos((along / 0.45) * (Math.PI / 2));
      h = Math.max(h, 0.1 * c * c);
    }
    return h;
  }

  private createMaterials(): WorldMaterials {
    // CC0 photo textures (public/textures, see manifest.json); they stream in after the first frames
    const loader = new THREE.TextureLoader();
    const tex = (file: string, srgb = false) => {
      const t = loader.load(import.meta.env.BASE_URL + 'textures/' + file);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = this.quality >= 2 ? 8 : 4;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const asphalt = { map: tex('asphalt_02_diff.jpg', true), normalMap: tex('asphalt_02_nor.jpg'), roughnessMap: tex('asphalt_02_rough.jpg') };
    const mkRoad = (f: number, u: number) => {
      const m = new THREE.MeshStandardMaterial({
        ...asphalt, normalScale: new THREE.Vector2(0.9, 0.9), color: ROAD_COLOR, roughness: 1, metalness: 0.0, envMapIntensity: 0.4,
        polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: u,
      });
      roadMod(m, this.roadUniforms);
      return m;
    };
    const road = mkRoad(-1, -2);
    const junction = mkRoad(-1.5, -3);
    // two facade styles per building type: house, apartment, commercial
    const facade = (k: FacadeKind, v: number) => {
      const set = facadeSet(k, v);
      const m = new THREE.MeshStandardMaterial({
        map: set.map, vertexColors: true, roughnessMap: set.orm, metalnessMap: set.orm, roughness: 1, metalness: 1,
        normalMap: set.normal, normalScale: new THREE.Vector2(1, 1),
        emissiveMap: set.emissive, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0,
      });
      facadeMod(m, k + v, this.facadeUniforms, { shops: k !== 'house', bays: k === 'commercial' ? 3 : 2, cols: set.cols });
      return m;
    };
    // shop sign atlas
    const rows = SHOP_NAMES.length;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 64 * rows;
    const g = canvas.getContext('2d')!;
    const cols = ['#c81d25', '#0d47a1', '#1b5e20', '#f9a825', '#6a1b9a', '#e65100'];
    SHOP_NAMES.forEach((name, i) => {
      g.fillStyle = cols[i % cols.length];
      g.fillRect(0, i * 64, 512, 64);
      g.fillStyle = '#fff';
      g.font = 'bold 34px Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(name, 256, i * 64 + 33, 490);
    });
    const signTex = new THREE.CanvasTexture(canvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const ground = groundDetailTexture();
    const terrain = new THREE.MeshStandardMaterial({ map: ground, vertexColors: true, roughness: 0.97 });
    groundMod(terrain, 'terrain', 1);
    const area = new THREE.MeshStandardMaterial({ map: ground, vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -0.3, polygonOffsetUnits: -0.5 });
    groundMod(area, 'area', 0.8);
    const sidewalk = new THREE.MeshStandardMaterial({
      map: tex('concrete_pavers_02_diff.jpg', true), normalMap: tex('concrete_pavers_02_nor.jpg'), roughnessMap: tex('concrete_pavers_02_rough.jpg'),
      color: SIDEWALK_COLOR, roughness: 1,
    });
    dirtMod(sidewalk, 'sidewalk', 0.08, 0.22);
    const concrete = tex('rough_concrete_diff.jpg', true);
    const curb = new THREE.MeshStandardMaterial({ map: concrete, color: '#c9c4bb', roughness: 0.9 });
    dirtMod(curb, 'curb', 0.1, 0.25);
    const curbPainted = new THREE.MeshStandardMaterial({ map: concrete, color: '#ffffff', roughness: 0.75 });
    kerbPaintMod(curbPainted);
    const roof = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
    dirtMod(roof, 'roof', 0.15, 0.3);
    return {
      terrain,
      road,
      junction,
      sidewalk,
      curb,
      curbPainted,
      marking: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 }),
      bridge: new THREE.MeshStandardMaterial({ color: '#b5b0a5', roughness: 0.9, side: THREE.DoubleSide }),
      area,
      // order matches ChunkBuilder: kind * 3 + variant (commercial 0 = glass, for towers only)
      buildings: (['house', 'apartment', 'commercial'] as const).flatMap((k) => [facade(k, 0), facade(k, 1), facade(k, 2)]),
      roof,
      props: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
      lamp: new THREE.MeshStandardMaterial({ color: '#fff4d6', emissive: '#ffd98a', emissiveIntensity: 0 }),
      shopSigns: new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.5, side: THREE.DoubleSide }),
    };
  }

  get shopSignRows() {
    return SHOP_NAMES.length;
  }

  private createWater() {
    // procedural normal map for small waves
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const img = g.createImageData(size, size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const a = (x / size) * Math.PI * 2, b = (y / size) * Math.PI * 2;
        const nx = Math.cos(a * 3 + Math.sin(b * 2)) * 0.5 + Math.cos(a * 7 + b * 5) * 0.2;
        const ny = Math.cos(b * 4 + Math.sin(a * 3)) * 0.5 + Math.sin(b * 9 - a * 4) * 0.2;
        const i = (y * size + x) * 4;
        img.data[i] = 128 + nx * 90;
        img.data[i + 1] = 128 + ny * 90;
        img.data[i + 2] = 255;
        img.data[i + 3] = 255;
      }
    g.putImageData(img, 0, 0);
    const normal = new THREE.CanvasTexture(c);
    normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
    normal.repeat.set(220, 220);
    const mat = new THREE.MeshStandardMaterial({
      color: '#2a6577', roughness: 0.12, metalness: 0.35, normalMap: normal, normalScale: new THREE.Vector2(0.35, 0.35),
      transparent: true, opacity: 0.92,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -0.38;
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildGlobalAreas() {
    // very large polygons (golf course, big parks, creeks) are always resident
    const fake: ChunkData = { cx: 99999, cz: 99999, b: [], a: this.index.globalAreas, t: 0 };
    const built = buildChunk(fake, 'global', {
      network: this.network, roadGeo: this.roadGeo, segs: [], bumps: [], pois: [], landmarks: [], chunkSize: this.chunkSize,
      grid: this.index.grid, mats: this.mats, quality: this.quality, shopSignRows: this.shopSignRows, terrainSd: () => 500,
    });
    // drop the dummy terrain mesh of the fake chunk (first child)
    const terrain = built.group.children[0];
    built.group.remove(terrain);
    // their trees span the whole city as a handful of instanced meshes, which would never be culled and would
    // all be drawn (and shadowed) every frame: cut them into tiles that follow the same distance LOD as chunks
    for (const im of built.vegetation) {
      built.group.remove(im);
      for (const t of splitInstances(im, this.chunkSize)) {
        built.group.add(t.mesh);
        this.globalVegetation.push(t);
      }
      im.dispose();
    }
    this.globalAreasGroup.add(built.group);
    built.colliders.forEach((c) => this.collision.add('global', c));
  }

  /** Road segments (roadIndex * 4096 + segment) whose midpoint lies in a chunk — used by the map tile renderer. */
  segmentsIn(key: string): readonly number[] {
    return this.segsByChunk.get(key) ?? [];
  }

  /** Signed coast distance from a loaded chunk's terrain grid (+ land, - sea). */
  terrainSd(x: number, z: number): number {
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs), cz = Math.floor(z / cs);
    const c = this.loaded.get(`${cx}_${cz}`);
    if (!c) return this.cachedSd.get(`${cx}_${cz}`) !== undefined ? this.sdFromGrid(this.cachedSd.get(`${cx}_${cz}`)!, x, z, cx, cz) : 500;
    if (!c.sd) return 500;
    return this.sdFromGrid(c.sd, x, z, cx, cz);
  }
  private cachedSd = new Map<string, Float32Array | null>();

  private sdFromGrid(sd: Float32Array | null, x: number, z: number, cx: number, cz: number) {
    if (!sd) return 500;
    const cells = this.chunkSize / this.index.grid;
    const fx = (x - cx * this.chunkSize) / this.index.grid, fz = (z - cz * this.chunkSize) / this.index.grid;
    const i = Math.max(0, Math.min(cells - 1, Math.floor(fx))), j = Math.max(0, Math.min(cells - 1, Math.floor(fz)));
    const tx = fx - i, tz = fz - j;
    const n = cells + 1;
    const a = sd[j * n + i], b = sd[j * n + i + 1], c = sd[(j + 1) * n + i], d = sd[(j + 1) * n + i + 1];
    return a * (1 - tx) * (1 - tz) + b * tx * (1 - tz) + c * (1 - tx) * tz + d * tx * tz;
  }

  terrainHeight(x: number, z: number) {
    return terrainHeightFromSd(this.terrainSd(x, z));
  }

  /** Drivable ground height, including flyover decks and speed breakers. */
  groundHeight(x: number, z: number, refY: number): number {
    const deck = this.network.surfaceAt(x, z, refY);
    if (deck) return deck.y + 0.04;
    const t = this.terrainHeight(x, z);
    const onRoad = t > -0.05;
    if (onRoad) {
      const walk = this.footpathAt(x, z);
      if (walk !== null) return walk;
    }
    return Math.max(t, onRoad ? 0.04 : t) + this.bumpHeight(x, z);
  }

  /**
   * Height of the footpath top at (x, z), or null when the point is not on one: beside a road that has
   * a footpath, off every carriageway and junction, and not where the footpath stops for a junction.
   * Matches what ChunkBuilder draws along straight stretches (corner kerbs are left flat).
   */
  footpathAt(x: number, z: number): number | null {
    const net = this.network;
    const hits = net.segmentsAt(x, z, 3.3);
    if (!hits.length) return null;
    let top: number | null = null;
    for (const h of hits) {
      const r = net.roads[h.road];
      if (h.dist <= r.w / 2) return null; // on a carriageway
      if (top !== null || !hasFootpath(r) || h.y > 0.6 || h.dist > r.w / 2 + footpathWidth(r)) continue;
      // beyond the segment's ends the projection clamps; the next segment answers for those points
      if (h.t <= 0 || h.t >= 1) continue;
      const cum = this.roadGeo[h.road].cum;
      const along = cum[h.seg] + h.t * (cum[h.seg + 1] - cum[h.seg]);
      if (footpathGaps(net, h.road, cum, along, along).some(([g0, g1]) => along >= g0 && along <= g1)) continue;
      top = h.y + WALK_TOP;
    }
    if (top === null) return null;
    // junction asphalt reaching past a road's edge (rounded corners)
    for (const h of hits) {
      const r = net.roads[h.road];
      for (const node of [r.p[h.seg], r.p[h.seg + 1]]) {
        const J = net.degree[node] >= 3 ? junctionAt(net, node) : null;
        if (J && pointInFlatPoly(x, z, J.outline)) return null;
      }
    }
    return top;
  }

  /** Grip multiplier: asphalt vs sand / dirt, reduced when wet. */
  gripAt(x: number, z: number): number {
    const hits = this.network.segmentsAt(x, z, 0.5);
    const wetMul = 1 - this.wetness * 0.28;
    if (hits.length) return wetMul;
    const sd = this.terrainSd(x, z);
    if (sd < 0) return 0.45;
    if (sd < 80) return 0.68 * (1 - this.wetness * 0.15);
    return 0.82 * wetMul;
  }

  isInWater(x: number, z: number, y: number) {
    return y < -0.5 && this.terrainSd(x, z) < -6;
  }

  nearestPlaceName(x: number, z: number): string {
    let best = '', bd = Infinity;
    for (const p of this.index.places) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) (bd = d), (best = p.n);
    }
    return best;
  }

  /** Stream chunks around the focus point; builds at most one chunk per frame to avoid hitches. */
  update(px: number, pz: number, forceSync = false) {
    // vegetation LOD: hide distant trees, only nearby ones cast shadows
    for (const c of this.loaded.values()) {
      const d = Math.hypot(c.center.x - px, c.center.z - pz);
      for (const m of c.vegetation) {
        m.visible = d < this.vegetationRadius;
        m.castShadow = d < 330;
      }
    }
    for (const t of this.globalVegetation) {
      const d = Math.hypot(t.x - px, t.z - pz);
      t.mesh.visible = d < this.vegetationRadius;
      t.mesh.castShadow = d < 330;
    }
    this.water.position.x = Math.round(px / 50) * 50;
    this.water.position.z = Math.round(pz / 50) * 50;
    const nm = (this.water.material as THREE.MeshStandardMaterial).normalMap!;
    nm.offset.x = (performance.now() * 0.000004) % 1;
    nm.offset.y = (performance.now() * 0.0000025) % 1;

    if (this.lastStreamPos.distanceTo(new THREE.Vector2(px, pz)) > 40 || forceSync) {
      this.lastStreamPos.set(px, pz);
      const cs = this.chunkSize;
      const r = this.viewRadius;
      const want = new Set<string>();
      for (let cx = Math.floor((px - r) / cs); cx <= Math.floor((px + r) / cs); cx++)
        for (let cz = Math.floor((pz - r) / cs); cz <= Math.floor((pz + r) / cs); cz++) {
          const ccx = (cx + 0.5) * cs, ccz = (cz + 0.5) * cs;
          if (Math.hypot(ccx - px, ccz - pz) > r + cs * 0.7) continue;
          const k = `${cx}_${cz}`;
          if (this.known.has(k)) want.add(k);
        }
      for (const k of want) {
        if (this.loaded.has(k) || this.loading.has(k)) continue;
        this.loading.add(k);
        loadChunk(this.regionId, k)
          .then((data) => this.pending.push({ key: k, data }))
          .catch((e) => {
            console.warn(e);
            this.loading.delete(k);
          });
      }
      for (const [k, c] of this.loaded) {
        if (want.has(k)) continue;
        const [cx, cz] = k.split('_').map(Number);
        const ccx = (cx + 0.5) * cs, ccz = (cz + 0.5) * cs;
        if (Math.hypot(ccx - px, ccz - pz) < r + cs * 1.4) continue; // hysteresis
        this.scene.remove(c.group);
        c.dispose();
        this.collision.removeOwner(k);
        this.cachedSd.set(k, c.sd);
        this.loaded.delete(k);
      }
    }
    // nearest pending chunk first
    if (this.pending.length) {
      this.pending.sort((a, b) => this.distToChunk(a.key, px, pz) - this.distToChunk(b.key, px, pz));
      const n = forceSync ? this.pending.length : 1;
      for (let i = 0; i < n && this.pending.length; i++) {
        const { key, data } = this.pending.shift()!;
        this.build(key, data);
      }
    }
  }

  private distToChunk(key: string, px: number, pz: number) {
    const [cx, cz] = key.split('_').map(Number);
    return Math.hypot((cx + 0.5) * this.chunkSize - px, (cz + 0.5) * this.chunkSize - pz);
  }

  private build(key: string, data: ChunkData) {
    this.loading.delete(key);
    if (this.loaded.has(key)) return;
    const sdCache = data.t ? Float32Array.from(data.t) : null;
    this.cachedSd.set(key, sdCache);
    const built = buildChunk(data, key, {
      network: this.network,
      roadGeo: this.roadGeo,
      segs: this.segsByChunk.get(key) ?? [],
      bumps: this.bumpsByChunk.get(key) ?? [],
      pois: this.poisByChunk.get(key) ?? [],
      landmarks: this.index.landmarks,
      chunkSize: this.chunkSize,
      grid: this.index.grid,
      mats: this.mats,
      quality: this.quality,
      shopSignRows: this.shopSignRows,
      terrainSd: (x, z) => this.terrainSd(x, z),
    });
    this.scene.add(built.group);
    built.colliders.forEach((c) => this.collision.add(key, c));
    this.loaded.set(key, built);
    this.onChunkLoaded?.(key);
  }

  /** Wait until the chunks around a point are built (used at spawn). */
  async preload(px: number, pz: number, radius = 450, onProgress?: (done: number, total: number) => void) {
    const save = this.viewRadius;
    this.viewRadius = radius;
    this.update(px, pz, true);
    const start = performance.now();
    const before = this.loaded.size;
    const report = () => {
      const done = this.loaded.size - before;
      onProgress?.(done, done + this.loading.size + this.pending.length);
    };
    report();
    while ((this.loading.size > 0 || this.pending.length > 0) && performance.now() - start < 20000) {
      await new Promise((r) => setTimeout(r, 30));
      this.update(px, pz, true);
      report();
    }
    this.viewRadius = save;
    this.lastStreamPos.set(1e9, 1e9);
  }

  get loadedCount() {
    return this.loaded.size;
  }

  /** Nearby streetlight positions (for pooled real lights at night). */
  nearbyLamps(px: number, pz: number, max: number): THREE.Vector3[] {
    const out: { v: THREE.Vector3; d: number }[] = [];
    const k = this.chunkKey(px, pz);
    const [cx, cz] = k.split('_').map(Number);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const c = this.loaded.get(`${cx + i}_${cz + j}`);
        if (!c) continue;
        for (const v of c.lamps) {
          const d = (v.x - px) ** 2 + (v.z - pz) ** 2;
          if (d < 160 * 160) out.push({ v, d });
        }
      }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, max).map((o) => o.v);
  }

  setNight(f: number) {
    this.nightFactor = f;
    this.mats.lamp.emissiveIntensity = f * 3.0;
    this.mats.buildings.forEach((m) => (m.emissiveIntensity = f * 0.9));
    this.facadeUniforms.uKdNight.value = f;
    this.mats.shopSigns.emissiveIntensity = f * 0.6;
    // night readability: the near-black asphalt texture gets lifted so lamps, headlights and the city glow
    // actually show on the road (a real night photo is exposed far brighter than a physical render)
    for (const m of [this.mats.road, this.mats.junction]) m.color.set(ROAD_COLOR).multiplyScalar(1 + f * 1.3);
  }

  setWetness(w: number) {
    this.wetness = w;
    this.roadUniforms.uKdWet.value = w;
    // dry asphalt barely mirrors the sky; wet asphalt does
    for (const m of [this.mats.road, this.mats.junction]) m.envMapIntensity = 0.4 + w * 1.1;
    this.mats.sidewalk.color.set(SIDEWALK_COLOR).multiplyScalar(1 - w * 0.3);
    this.mats.sidewalk.roughness = 0.92 - w * 0.5;
    this.mats.terrain.color.setScalar(1 - w * 0.25);
  }
}

/** Cut an instanced mesh into one mesh per `tile` x `tile` square of its instances, each with tight bounds. */
function splitInstances(im: THREE.InstancedMesh, tile: number) {
  const m = new THREE.Matrix4();
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < im.count; i++) {
    im.getMatrixAt(i, m);
    const k = `${Math.floor(m.elements[12] / tile)}_${Math.floor(m.elements[14] / tile)}`;
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(i);
  }
  const out: { mesh: THREE.InstancedMesh; x: number; z: number }[] = [];
  for (const list of buckets.values()) {
    const t = new THREE.InstancedMesh(im.geometry, im.material, list.length);
    let x = 0, z = 0;
    list.forEach((src, i) => {
      im.getMatrixAt(src, m);
      t.setMatrixAt(i, m);
      x += m.elements[12];
      z += m.elements[14];
    });
    t.name = im.name;
    t.castShadow = im.castShadow;
    t.receiveShadow = im.receiveShadow;
    t.customDepthMaterial = im.customDepthMaterial;
    t.computeBoundingSphere();
    out.push({ mesh: t, x: x / list.length, z: z / list.length });
  }
  return out;
}
