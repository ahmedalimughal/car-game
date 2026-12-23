// Compiles raw OpenStreetMap data (from fetch-osm.mjs) into compact, streamable game map files.
// Data © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright
//
// Output (public/map/<region>/):
//   index.json        – region meta, road network (global, needed for GPS + AI), signals, landmarks, chunk list
//   c_<cx>_<cz>.json  – per-chunk buildings, area polygons and terrain (land/sea) grid
//
// Usage: node scripts/build-map.mjs [regionId]
// A region made of districts (see regions.mjs) is built from every district whose download has finished.

import fs from 'node:fs';
import path from 'node:path';
import { REGIONS, ORIGIN } from './regions.mjs';

const regionId = process.argv[2] ?? 'dha-clifton';
const region = REGIONS[regionId];
const rawDir = path.resolve('data/raw', regionId);
const outDir = path.resolve('public/map', regionId);
// the raw folders to read, and the rectangles (lat/lon) they cover
let rawDirs = [rawDir];
let areas = [{ id: regionId, name: region.name, bbox: region.bbox }];
if (region.districts) {
  areas = region.districts.filter((d) => fs.existsSync(path.join(rawDir, d.id, 'done.json')));
  // the game switches to this map as soon as it exists, so it must at least hold the first district
  if (!areas.includes(region.districts[0])) {
    console.error(`"${region.districts[0].id}" (the first district) hasn't finished downloading yet: node scripts/fetch-osm.mjs ${regionId}`);
    process.exit(1);
  }
  rawDirs = areas.map((d) => path.join(rawDir, d.id));
  console.log('districts: ' + areas.map((d) => d.id).join(', '));
}
fs.mkdirSync(outDir, { recursive: true });
// old chunks from a smaller build would linger: start clean
for (const f of fs.readdirSync(outDir)) if (/^c_.*\.json$/.test(f)) fs.unlinkSync(path.join(outDir, f));

const CHUNK = 400; // metres
const GRID = 20; // terrain grid spacing (m)

// ---------- projection ----------
const LAT0 = (ORIGIN.lat * Math.PI) / 180;
const M_PER_DEG_LAT = 111132.92 - 559.82 * Math.cos(2 * LAT0) + 1.175 * Math.cos(4 * LAT0);
const M_PER_DEG_LON = 111412.84 * Math.cos(LAT0) - 93.5 * Math.cos(3 * LAT0);
// Three.js frame: +x = east, +z = south.
const proj = (lat, lon) => [(lon - ORIGIN.lon) * M_PER_DEG_LON, -(lat - ORIGIN.lat) * M_PER_DEG_LAT];
const r1 = (v) => Math.round(v * 10) / 10;

/** Raw files (full paths) for a layer: `<name>.json` or its tiles `<name>_<i>_<j>.json`, in every raw folder. */
const layerFiles = (name) =>
  rawDirs.flatMap((dir) =>
    fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f === `${name}.json` || new RegExp(`^${name}_\\d+_\\d+\\.json$`).test(f)).sort().map((f) => path.join(dir, f)) : [],
  );
/** Every element of a layer, once (ways crossing a tile border come back in both tiles). */
const load = (name) => {
  const files = layerFiles(name);
  if (!files.length) {
    console.warn(`missing ${name} in ${rawDirs.join(', ')}`);
    return [];
  }
  if (files.length === 1) return JSON.parse(fs.readFileSync(files[0], 'utf8')).elements;
  const seen = new Set(), out = [];
  for (const f of files)
    for (const el of JSON.parse(fs.readFileSync(f, 'utf8')).elements) {
      const id = el.type + el.id;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(el);
    }
  return out;
};

// the built part: each finished rectangle in metres, and their bounding box
const rects = areas.map((a) => {
  const [x0, z1] = proj(a.bbox.south, a.bbox.west);
  const [x1, z0] = proj(a.bbox.north, a.bbox.east);
  return { id: a.id, n: a.name, minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
});
const bounds = {
  minX: Math.min(...rects.map((r) => r.minX)), maxX: Math.max(...rects.map((r) => r.maxX)),
  minZ: Math.min(...rects.map((r) => r.minZ)), maxZ: Math.max(...rects.map((r) => r.maxZ)),
};
const inBuilt = (x, z, pad = 0) => rects.some((r) => x >= r.minX - pad && x <= r.maxX + pad && z >= r.minZ - pad && z <= r.maxZ + pad);
console.log('bounds (m):', bounds);

const chunkKey = (x, z) => `${Math.floor(x / CHUNK)}_${Math.floor(z / CHUNK)}`;
const chunks = new Map();
const getChunk = (key) => {
  let c = chunks.get(key);
  if (!c) {
    c = { b: [], a: [] };
    chunks.set(key, c);
  }
  return c;
};

// ---------- roads ----------
const ROAD_TYPES = [
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service',
];
const LINK_BASE = { motorway_link: 'motorway', trunk_link: 'trunk', primary_link: 'primary', secondary_link: 'secondary', tertiary_link: 'tertiary' };
// default total lanes for two-way roads / per-direction for one-way roads
const DEF_LANES = { motorway: [6, 3], trunk: [6, 3], primary: [4, 2], secondary: [4, 2], tertiary: [2, 2], unclassified: [2, 1], residential: [2, 1], living_street: [2, 1], service: [2, 1] };
const LANE_W = { motorway: 3.6, trunk: 3.5, primary: 3.4, secondary: 3.3, tertiary: 3.2, unclassified: 3.0, residential: 3.0, living_street: 2.8, service: 2.6 };

const roadEls = load('roads');
const nodeIndex = new Map(); // osm node id -> idx
const nodes = []; // [x, z, y]
const roads = [];
for (const el of roadEls) {
  if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
  const t = el.tags || {};
  if (t.area === 'yes' || t.access === 'private' && t.highway === 'service') continue;
  if (t.service && /parking_aisle|drive-through/.test(t.service)) continue;
  const isLink = !!LINK_BASE[t.highway];
  const base = LINK_BASE[t.highway] ?? t.highway;
  const type = ROAD_TYPES.indexOf(base);
  if (type < 0) continue;
  let oneway = 0;
  if (t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || t.junction === 'circular' || base === 'motorway') oneway = 1;
  if (t.oneway === '-1') oneway = -1;
  if (t.oneway === 'no') oneway = 0;
  let lanes = parseInt(t.lanes, 10);
  if (!(lanes > 0 && lanes < 10)) lanes = oneway ? DEF_LANES[base][1] : DEF_LANES[base][0];
  if (isLink) lanes = Math.min(lanes, oneway ? 1 : 2);
  if (!oneway && lanes < 2) lanes = 2;
  let width = parseFloat(t.width);
  if (!(width > 2 && width < 40)) width = lanes * LANE_W[base];
  const idxs = [];
  let geom = el.geometry.map((g, i) => ({ g, id: el.nodes[i] }));
  if (oneway === -1) {
    geom = geom.reverse();
    oneway = 1;
  }
  for (const { g, id } of geom) {
    let ni = nodeIndex.get(id);
    if (ni === undefined) {
      const [x, z] = proj(g.lat, g.lon);
      ni = nodes.length;
      nodes.push([r1(x), r1(z), 0]);
      nodeIndex.set(id, ni);
    }
    if (idxs[idxs.length - 1] !== ni) idxs.push(ni);
  }
  if (idxs.length < 2) continue;
  const bridge = t.bridge && t.bridge !== 'no' ? 1 : 0;
  const layer = bridge ? Math.max(1, parseInt(t.layer, 10) || 1) : 0;
  roads.push({
    n: t.name || t['name:en'] || '',
    u: t['name:ur'] || '',
    t: type,
    k: isLink ? 1 : 0,
    w: r1(width),
    l: lanes,
    o: oneway,
    br: bridge,
    ly: layer,
    s: parseInt(t.maxspeed, 10) || 0,
    p: idxs,
  });
}
console.log(`roads: ${roads.length}, nodes: ${nodes.length}`);

// ---------- flyover elevation ----------
// Bridge nodes are lifted to layer*7m; approaches ramp down along connected roads at ~6% grade.
const BRIDGE_H = 7;
const elev = new Float64Array(nodes.length);
const adj = Array.from({ length: nodes.length }, () => []);
for (const r of roads) {
  for (let i = 0; i < r.p.length - 1; i++) {
    const a = r.p[i], b = r.p[i + 1];
    const d = Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1]);
    adj[a].push([b, d, r.br]);
    adj[b].push([a, d, r.br]);
  }
}
const nodeBridge = new Uint8Array(nodes.length);
const nodeGround = new Uint8Array(nodes.length); // touches a non-bridge road
for (const r of roads) for (const p of r.p) (r.br ? (nodeBridge[p] = 1) : (nodeGround[p] = 1));
for (const r of roads) {
  if (!r.br) continue;
  for (const p of r.p) elev[p] = Math.max(elev[p], r.ly * BRIDGE_H);
}
// Dijkstra-like relaxation outward from bridge nodes over ground roads.
{
  const GRADE = 0.065;
  const queue = [];
  for (let i = 0; i < nodes.length; i++) if (elev[i] > 0) queue.push(i);
  while (queue.length) {
    const a = queue.pop();
    for (const [b, d] of adj[a]) {
      if (nodeBridge[b] && !nodeGround[b]) continue;
      const h = elev[a] - d * GRADE;
      if (h > elev[b] + 0.05) {
        elev[b] = h;
        queue.push(b);
      }
    }
  }
}
// A ground node that is a real junction with several ground roads should stay low: dampen.
for (let i = 0; i < nodes.length; i++) nodes[i][2] = r1(Math.max(0, elev[i]));

// ---------- coastline: land / sea signed distance grid ----------
const coastEls = load('coast');
const coastSegs = []; // [ax, az, bx, bz] (land is on the LEFT of the direction, in north-up space)
for (const el of coastEls) {
  if (!el.geometry) continue;
  const pts = el.geometry.map((g) => proj(g.lat, g.lon));
  for (let i = 0; i < pts.length - 1; i++) coastSegs.push([pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]]);
}
console.log(`coast segments: ${coastSegs.length}`);
const CS = 100;
const coastHash = new Map();
for (let s = 0; s < coastSegs.length; s++) {
  const [ax, az, bx, bz] = coastSegs[s];
  const x0 = Math.floor(Math.min(ax, bx) / CS), x1 = Math.floor(Math.max(ax, bx) / CS);
  const z0 = Math.floor(Math.min(az, bz) / CS), z1 = Math.floor(Math.max(az, bz) / CS);
  for (let x = x0; x <= x1; x++)
    for (let z = z0; z <= z1; z++) {
      const k = x + ',' + z;
      if (!coastHash.has(k)) coastHash.set(k, []);
      coastHash.get(k).push(s);
    }
}
function coastSigned(px, pz, maxR) {
  const cx = Math.floor(px / CS), cz = Math.floor(pz / CS);
  const rings = Math.ceil(maxR / CS);
  let best = Infinity, bestSign = 0;
  for (let r = 0; r <= rings; r++) {
    for (let x = cx - r; x <= cx + r; x++)
      for (let z = cz - r; z <= cz + r; z++) {
        if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) !== r) continue;
        const list = coastHash.get(x + ',' + z);
        if (!list) continue;
        for (const s of list) {
          const [ax, az, bx, bz] = coastSegs[s];
          const dx = bx - ax, dz = bz - az;
          const L2 = dx * dx + dz * dz || 1e-9;
          let t = ((px - ax) * dx + (pz - az) * dz) / L2;
          t = Math.max(0, Math.min(1, t));
          const qx = ax + t * dx, qz = az + t * dz;
          const d = Math.hypot(px - qx, pz - qz);
          if (d < best - 1e-6) {
            best = d;
            // north-up frame: north = -z. cross(dir, p-a) with (e, n) coords
            const cross = dx * -(pz - az) - -dz * (px - ax);
            // For endpoints use the segment direction anyway; good enough at 20 m grid.
            bestSign = cross > 0 ? 1 : -1;
          }
        }
      }
    if (best < (r) * CS) break; // nothing closer can exist in further rings
  }
  return best === Infinity ? null : bestSign * best;
}
const gx0 = Math.floor(bounds.minX / CHUNK) * CHUNK, gz0 = Math.floor(bounds.minZ / CHUNK) * CHUNK;
const gx1 = Math.ceil(bounds.maxX / CHUNK) * CHUNK, gz1 = Math.ceil(bounds.maxZ / CHUNK) * CHUNK;
const GW = (gx1 - gx0) / GRID + 1, GH = (gz1 - gz0) / GRID + 1;
const sd = new Float32Array(GW * GH).fill(NaN);
const MAXR = 300;
for (let j = 0; j < GH; j++)
  for (let i = 0; i < GW; i++) {
    const v = coastSegs.length ? coastSigned(gx0 + i * GRID, gz0 + j * GRID, MAXR) : 500;
    if (v !== null && Math.abs(v) <= MAXR) sd[j * GW + i] = v;
  }
// flood-fill unknown cells with the sign of known neighbours (far from coast)
{
  let q = [];
  for (let k = 0; k < sd.length; k++) if (!Number.isNaN(sd[k])) q.push(k);
  if (q.length === 0) sd.fill(500);
  while (q.length) {
    const nq = [];
    for (const k of q) {
      const i = k % GW, j = (k / GW) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= GW || nj >= GH) continue;
        const nk = nj * GW + ni;
        if (Number.isNaN(sd[nk])) {
          sd[nk] = Math.sign(sd[k]) * (Math.abs(sd[k]) + GRID);
          nq.push(nk);
        }
      }
    }
    q = nq;
  }
}
let seaCount = 0;
for (const v of sd) if (v < 0) seaCount++;
console.log(`terrain grid ${GW}x${GH}, sea fraction ${(seaCount / sd.length).toFixed(2)}`);

// ---------- buildings ----------
const BCOL = 8;
function hash(n) {
  n = (n ^ 61) ^ (n >>> 16);
  n = n + (n << 3);
  n = n ^ (n >>> 4);
  n = Math.imul(n, 0x27d4eb2d);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967295;
}
function polyArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1]);
  return a / 2;
}
const sdAt = (x, z) => {
  const i = Math.round((x - gx0) / GRID), j = Math.round((z - gz0) / GRID);
  if (i < 0 || j < 0 || i >= GW || j >= GH) return 500;
  return sd[j * GW + i];
};
let bCount = 0;
const seenB = new Set();
// one tile file at a time (a whole city of raw buildings doesn't need to sit in memory at once)
for (const f of layerFiles('buildings'))
for (const el of JSON.parse(fs.readFileSync(f, 'utf8')).elements) {
  if (seenB.has(el.id)) continue; // ways crossing tile borders appear in two tiles
  seenB.add(el.id);
  if (el.type !== 'way' || !el.geometry || el.geometry.length < 4) continue;
  const t = el.tags || {};
  let pts = el.geometry.map((g) => proj(g.lat, g.lon));
  if (pts.length > 1 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 0.01) pts.pop();
  if (pts.length < 3) continue;
  let area = polyArea(pts);
  if (Math.abs(area) < 12) continue;
  if (area < 0) pts.reverse(); // normalise winding
  area = Math.abs(area);
  let cx = 0, cz = 0;
  for (const p of pts) (cx += p[0]), (cz += p[1]);
  cx /= pts.length;
  cz /= pts.length;
  if (sdAt(cx, cz) < -40) continue; // drop artefacts in sea
  const rnd = hash(el.id % 2147483647);
  let h = parseFloat(t.height);
  const lv = parseFloat(t['building:levels']);
  const bt = t.building;
  let kind = 0; // 0 house, 1 apartment, 2 commercial, 3 religious, 4 industrial/other
  if (/apartments|residential|dormitory|hotel/.test(bt)) kind = 1;
  else if (/commercial|retail|office|supermarket|mall|hospital|university|school|college/.test(bt) || t.shop || t.amenity) kind = 2;
  else if (/mosque|church|temple|religious|shrine/.test(bt) || t.amenity === 'place_of_worship') kind = 3;
  else if (/industrial|warehouse|garage|shed|hangar|roof|construction/.test(bt)) kind = 4;
  if (!(h > 2 && h < 400)) {
    if (lv > 0) h = lv * 3.3 + 1;
    else if (kind === 1) h = 12 + rnd * 22;
    else if (kind === 2) h = area > 4000 ? 16 + rnd * 18 : 8 + rnd * 18;
    else if (kind === 3) h = 7 + rnd * 4;
    else if (kind === 4) h = 5 + rnd * 4;
    else h = area > 900 ? 9 + rnd * 12 : 6.5 + rnd * 4; // DHA bungalows: ground + 1-2 floors
  }
  if (bt === 'roof') h = 4;
  const rec = { p: pts.flatMap((p) => [r1(p[0] - cx), r1(p[1] - cz)]), x: r1(cx), z: r1(cz), h: r1(h), k: kind, c: Math.floor(rnd * BCOL) };
  if (t.name && area > 1500) rec.n = t.name;
  getChunk(chunkKey(cx, cz)).b.push(rec);
  bCount++;
}
console.log(`buildings: ${bCount}`);

// ---------- areas (parks, beach, water, landuse) ----------
const globalAreas = [];
const AREA_KIND = (t) => {
  if (t.natural === 'water' || t.water) return 'water';
  if (/beach|sand/.test(t.natural)) return 'sand';
  if (/wood|scrub|wetland|grassland/.test(t.natural)) return t.natural === 'wetland' ? 'mangrove' : 'scrub';
  if (/park|garden|golf_course|playground/.test(t.leisure) || /grass|recreation_ground|meadow|forest/.test(t.landuse)) return 'park';
  if (t.leisure === 'pitch' || t.leisure === 'stadium') return 'pitch';
  if (t.landuse === 'cemetery') return 'cemetery';
  if (t.amenity === 'parking') return 'parking';
  if (/commercial|retail/.test(t.landuse)) return 'commercial';
  if (t.landuse === 'industrial') return 'industrial';
  return null;
};
let aCount = 0;
for (const el of load('areas')) {
  if (el.type !== 'way' || !el.geometry || el.geometry.length < 4) continue;
  const kind = AREA_KIND(el.tags || {});
  if (!kind || kind === 'commercial' || kind === 'industrial') continue;
  let pts = el.geometry.map((g) => proj(g.lat, g.lon));
  if (Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) > 0.5) continue; // not closed
  pts.pop();
  let area = polyArea(pts);
  if (Math.abs(area) < 30) continue;
  if (area < 0) pts.reverse();
  area = Math.abs(area);
  let cx = 0, cz = 0;
  for (const p of pts) (cx += p[0]), (cz += p[1]);
  cx /= pts.length;
  cz /= pts.length;
  const rec = { k: kind, p: pts.flatMap((p) => [r1(p[0]), r1(p[1])]) };
  if (el.tags?.name) rec.n = el.tags.name;
  if (area > 120000) globalAreas.push(rec);
  else getChunk(chunkKey(cx, cz)).a.push(rec);
  aCount++;
}
console.log(`areas: ${aCount} (${globalAreas.length} global)`);

// ---------- POIs, signals, landmarks ----------
const signals = [];
const pois = [];
const latlonOf = (el) => (el.type === 'node' ? [el.lat, el.lon] : el.center ? [el.center.lat, el.center.lon] : null);
for (const el of load('pois')) {
  const ll = latlonOf(el);
  if (!ll) continue;
  const [x, z] = proj(ll[0], ll[1]);
  const t = el.tags || {};
  if (t.highway === 'traffic_signals') {
    signals.push([r1(x), r1(z)]);
    continue;
  }
  if (t.highway) continue;
  let kind = null;
  if (t.amenity === 'fuel') kind = 'fuel';
  else if (t.amenity === 'place_of_worship') kind = t.religion === 'muslim' || !t.religion ? 'mosque' : 'worship';
  else if (/restaurant|cafe|fast_food/.test(t.amenity)) kind = 'food';
  else if (t.shop === 'mall') kind = 'mall';
  else if (t.amenity === 'hospital') kind = 'hospital';
  else if (/school|university/.test(t.amenity)) kind = 'school';
  else if (t.amenity === 'bank') kind = 'bank';
  else if (t.amenity === 'marketplace') kind = 'market';
  else if (t.tourism || t.historic) kind = 'sight';
  else if (t.leisure === 'park') kind = 'park';
  if (!kind) continue;
  pois.push({ k: kind, n: t.name || t['name:en'] || '', x: r1(x), z: r1(z) });
}
const bumps = [];
const places = [];
for (const el of load('extra')) {
  const ll = latlonOf(el);
  if (!ll) continue;
  const [x, z] = proj(ll[0], ll[1]);
  const t = el.tags || {};
  if (t.traffic_calming) bumps.push([r1(x), r1(z)]);
  else if (t.place && t.name) places.push({ n: t['name:en'] || t.name, x: r1(x), z: r1(z) });
}
console.log(`signals ${signals.length}, pois ${pois.length}, bumps ${bumps.length}, places ${places.length}`);

// Curated destinations. If a matching named OSM feature exists, its real position is used;
// otherwise the approximate coordinate (from public maps) is used and flagged approx.
const CURATED = [
  { n: 'Teen Talwar', q: /teen talwar|three swords/i, ll: [24.8336, 67.0336], k: 'landmark' },
  { n: 'Do Talwar', q: /do talwar|two swords/i, ll: [24.8156, 67.0457], k: 'landmark' },
  { n: 'Dolmen Mall Clifton', q: /^dolmen mall( clifton)?$/i, ll: [24.8021, 67.0294], k: 'mall' },
  { n: 'Sea View Beach', q: /clifton beach|^sea ?view( beach)?$/i, ll: [24.7963, 67.0411], k: 'beach', coast: true },
  { n: 'Do Darya', q: /do darya|dodarya/i, ll: [24.784, 67.064], k: 'food', coast: true },
  { n: 'Emaar Crescent Bay', q: /emaar|crescent bay|coral tower/i, ll: [24.8042, 67.0203], k: 'landmark' },
  { n: 'Bagh Ibn-e-Qasim', q: /bagh.?e?.?ibn.?e?.?qasim|ibn-e-qasim/i, ll: [24.8128, 67.0288], k: 'park' },
  { n: "Abdullah Shah Ghazi Shrine", q: /abdullah shah ghazi/i, ll: [24.8137, 67.0322], k: 'landmark' },
  { n: 'Ocean Mall', q: /ocean mall/i, ll: [24.8245, 67.0339], k: 'mall' },
  { n: 'Port Grand', q: /port grand/i, ll: [24.8428, 66.9946], k: 'food' },
  { n: 'Zamzama Commercial', q: /^zamzama( commercial| boulevard| park)?$/i, ll: [24.8158, 67.0378], k: 'market' },
  { n: 'Khadda Market', q: /khadda market/i, ll: [24.8133, 67.0472], k: 'market' },
  { n: 'Bukhari Commercial', q: /bukhari commercial/i, ll: [24.7983, 67.0597], k: 'market' },
  { n: 'Ittehad Commercial', q: /ittehad commercial/i, ll: [24.8004, 67.0569], k: 'market' },
  { n: 'Karachi Golf Club', q: /golf club|dha golf/i, ll: [24.7983, 67.0862], k: 'park' },
  { n: 'Sunset Boulevard', q: /^$/, ll: [24.8259, 67.0533], k: 'road' },
  { n: 'DHA Phase 8 – Zulfiqar Ave', q: /^$/, ll: [24.7899, 67.0624], k: 'road' },
  { n: 'Clifton Block 2', q: /^$/, ll: [24.8226, 67.0287], k: 'area' },
  // central and north (the karachi region)
  { n: 'Mazar-e-Quaid', q: /mazar.?e.?quaid|quaid.?e.?azam.*(mausoleum|tomb)|jinnah mausoleum/i, ll: [24.8753, 67.0400], k: 'landmark' },
  { n: 'Empress Market', q: /empress market/i, ll: [24.8607, 67.0300], k: 'market' },
  { n: 'Frere Hall', q: /frere hall/i, ll: [24.8476, 67.0326], k: 'landmark' },
  { n: 'Merewether Tower', q: /merewether/i, ll: [24.8519, 67.0009], k: 'landmark' },
  { n: 'I.I. Chundrigar Road', q: /^$/, ll: [24.8490, 67.0090], k: 'road' },
  { n: 'Keamari', q: /^keamari$|^kiamari$/i, ll: [24.8170, 66.9800], k: 'area' },
  { n: 'Saddar', q: /^saddar$/i, ll: [24.8580, 67.0290], k: 'area' },
  { n: 'Tariq Road', q: /^$/, ll: [24.8727, 67.0622], k: 'market' },
  { n: 'Bahadurabad Chowrangi', q: /bahadurabad chowrangi/i, ll: [24.8818, 67.0687], k: 'area' },
  { n: 'Hill Park', q: /^hill park$/i, ll: [24.8774, 67.0681], k: 'park' },
  { n: 'Shahrah-e-Faisal – Nursery', q: /^$/, ll: [24.8638, 67.0737], k: 'road' },
  { n: 'Karsaz', q: /karsaz/i, ll: [24.8768, 67.0925], k: 'area' },
  { n: 'National Stadium', q: /national stadium/i, ll: [24.8920, 67.0656], k: 'landmark' },
  { n: 'Millennium Mall', q: /millennium mall/i, ll: [24.9005, 67.1125], k: 'mall' },
  { n: 'Nipa Chowrangi', q: /nipa/i, ll: [24.9171, 67.0973], k: 'area' },
  { n: 'University of Karachi', q: /university of karachi|karachi university/i, ll: [24.9416, 67.1209], k: 'landmark' },
  { n: 'Lucky One Mall', q: /lucky one/i, ll: [24.9325, 67.0870], k: 'mall' },
  { n: 'Jinnah International Airport', q: /jinnah international airport/i, ll: [24.9008, 67.1681], k: 'landmark' },
];
const named = [...pois.filter((p) => p.n), ...places];
// a curated place only counts as found when it lies inside the map
const inside = (x, z) => inBuilt(x, z);
const landmarks = CURATED.filter((c) => inside(...proj(c.ll[0], c.ll[1]))).map((c) => {
  const [fx, fz] = proj(c.ll[0], c.ll[1]);
  let best = null, bd = 2500;
  for (const p of named) {
    if (!c.q.test(p.n)) continue;
    const d = Math.hypot(p.x - fx, p.z - fz);
    if (d < bd) (bd = d), (best = p);
  }
  if (best) return { n: c.n, k: c.k, x: best.x, z: best.z, osm: best.n };
  let [x, z] = [fx, fz];
  if (c.coast) {
    // snap to the nearest point 20-60 m inland from the real coastline
    let bd2 = Infinity;
    for (let j = 0; j < GH; j++)
      for (let i = 0; i < GW; i++) {
        const v = sd[j * GW + i];
        if (v < 20 || v > 60) continue;
        const px = gx0 + i * GRID, pz = gz0 + j * GRID;
        const d2 = (px - fx) ** 2 + (pz - fz) ** 2;
        if (d2 < bd2) (bd2 = d2), (x = px), (z = pz);
      }
  }
  return { n: c.n, k: c.k, x: r1(x), z: r1(z), approx: true };
});
for (const l of landmarks) console.log(`  landmark ${l.n}: ${l.approx ? 'approx' : 'OSM "' + l.osm + '"'} @ ${l.x},${l.z}`);

// ---------- terrain per chunk ----------
const CELLS = CHUNK / GRID;
const allChunkKeys = new Set(chunks.keys());
// terrain-only chunks over the built rectangles (not over districts still to come)
for (let cx = gx0 / CHUNK; cx < gx1 / CHUNK; cx++)
  for (let cz = gz0 / CHUNK; cz < gz1 / CHUNK; cz++)
    if (inBuilt((cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK, CHUNK * 0.5)) allChunkKeys.add(`${cx}_${cz}`);
const chunkList = [];
for (const key of allChunkKeys) {
  const [cx, cz] = key.split('_').map(Number);
  const c = getChunk(key);
  const t = [];
  let anyLand = false, anySea = false;
  for (let j = 0; j <= CELLS; j++)
    for (let i = 0; i <= CELLS; i++) {
      const v = Math.round(Math.max(-250, Math.min(250, sdAt(cx * CHUNK + i * GRID, cz * CHUNK + j * GRID))));
      if (v > 0) anyLand = true;
      else anySea = true;
      t.push(v);
    }
  c.t = anySea || !anyLand ? t : 0; // 0 = fully inland, all land
  c.cx = cx;
  c.cz = cz;
  fs.writeFileSync(path.join(outDir, `c_${key}.json`), JSON.stringify(c));
  chunkList.push(key);
}

// ---------- coarse land mask for the city map (80 m cells, row-major, '1' = land) ----------
const MS = 80;
const mW = Math.ceil((gx1 - gx0) / MS), mH = Math.ceil((gz1 - gz0) / MS);
let maskStr = '';
for (let j = 0; j < mH; j++) for (let i = 0; i < mW; i++) maskStr += sdAt(gx0 + (i + 0.5) * MS, gz0 + (j + 0.5) * MS) > 0 ? '1' : '0';
const landMask = { x0: gx0, z0: gz0, cell: MS, w: mW, h: mH, data: maskStr };

// ---------- index ----------
const index = {
  version: 1,
  region: regionId,
  name: region.name,
  attribution: '© OpenStreetMap contributors (ODbL)',
  generated: new Date().toISOString(),
  origin: ORIGIN,
  chunkSize: CHUNK,
  grid: GRID,
  bounds: { minX: r1(bounds.minX), maxX: r1(bounds.maxX), minZ: r1(bounds.minZ), maxZ: r1(bounds.maxZ) },
  districts: rects.map((r) => ({ id: r.id, n: r.n, minX: r1(r.minX), maxX: r1(r.maxX), minZ: r1(r.minZ), maxZ: r1(r.maxZ) })),
  nodes: nodes.flat(),
  roads,
  signals,
  bumps,
  pois,
  places,
  landmarks,
  globalAreas,
  landMask,
  chunks: chunkList,
};
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index));

// region registry for the game
const regFile = path.resolve('public/map/regions.json');
const reg = fs.existsSync(regFile) ? JSON.parse(fs.readFileSync(regFile, 'utf8')) : {};
reg[regionId] = { name: region.name, bbox: region.bbox, districts: areas.map((a) => a.id), path: `map/${regionId}/index.json` };
fs.writeFileSync(regFile, JSON.stringify(reg, null, 2));

const size = fs.readdirSync(outDir).reduce((s, f) => s + fs.statSync(path.join(outDir, f)).size, 0);
console.log(`wrote ${chunkList.length} chunks + index to ${outDir} (${(size / 1e6).toFixed(1)} MB)`);
