// Cut a region out of a downloaded OpenStreetMap extract (.osm.pbf, e.g. Geofabrik's Pakistan file) into the
// raw layer files build-map.mjs reads: the same shape the Overpass queries in fetch-osm.mjs return, one folder
// per district, each marked done. Use it when the public Overpass servers are too busy.
// Data © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright
//
//   curl -L -o data/osm/pakistan-latest.osm.pbf https://download.geofabrik.de/asia/pakistan/pakistan-latest.osm.pbf
//   node scripts/osm-extract.mjs data/osm/pakistan-latest.osm.pbf [regionId]
//   node scripts/build-map.mjs [regionId]

import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import parseOSM from 'osm-pbf-parser';
import { REGIONS } from './regions.mjs';

const [pbf, regionId = 'karachi'] = process.argv.slice(2);
const region = REGIONS[regionId];
if (!pbf || !fs.existsSync(pbf) || !region) {
  console.log('Usage: node scripts/osm-extract.mjs <extract.osm.pbf> [regionId]   regions: ' + Object.keys(REGIONS).join(', '));
  process.exit(1);
}

const MARGIN = 0.03; // keep nodes a little beyond the map (roads leaving it, the coastline around it)
const B = region.bbox;
const box = { south: B.south - MARGIN, west: B.west - MARGIN, north: B.north + MARGIN, east: B.east + MARGIN };
const rawRoot = path.resolve('data/raw', regionId);
const targets = (region.districts ?? [{ id: '', bbox: B }]).map((d) => ({ ...d, dir: path.join(rawRoot, d.id), layers: { roads: [], areas: [], pois: [], extra: [], buildings: [], coast: [] } }));

// ---- which features each layer holds (mirrors the Overpass queries) ----
const ROAD = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$/;
const isArea = (t) =>
  /^(water|beach|sand|wood|scrub|wetland|grassland)$/.test(t.natural ?? '') ||
  /^(grass|recreation_ground|cemetery|forest|meadow|commercial|retail|industrial|residential)$/.test(t.landuse ?? '') ||
  /^(park|garden|pitch|golf_course|playground|stadium)$/.test(t.leisure ?? '') ||
  t.amenity === 'parking';
const isPoi = (t, node) =>
  (node && /^(traffic_signals|street_lamp|stop)$/.test(t.highway ?? '')) ||
  /^(fuel|place_of_worship|restaurant|cafe|fast_food|hospital|school|university|bank|marketplace)$/.test(t.amenity ?? '') ||
  t.shop === 'mall' || !!t.tourism || !!t.historic || (t.leisure === 'park' && !!t.name);
const isExtra = (t, node) =>
  node ? !!t.traffic_calming || /^(suburb|neighbourhood|quarter|village)$/.test(t.place ?? '') : /^(suburb|neighbourhood|quarter)$/.test(t.place ?? '');

// ---- node coordinates inside the box (ids arrive sorted, so a binary search finds them) ----
let cap = 1 << 20, count = 0;
let ids = new Float64Array(cap), lats = new Float64Array(cap), lons = new Float64Array(cap);
let sorted = true;
const keep = (id, lat, lon) => {
  if (count === cap) {
    cap *= 2;
    const grow = (a) => { const b = new Float64Array(cap); b.set(a); return b; };
    ids = grow(ids); lats = grow(lats); lons = grow(lons);
  }
  if (count && id < ids[count - 1]) sorted = false;
  ids[count] = id; lats[count] = lat; lons[count] = lon;
  count++;
};
const find = (id) => {
  let lo = 0, hi = count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, v = ids[mid];
    if (v === id) return mid;
    if (v < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
};
const inBox = (lat, lon, b, m = 0) => lat >= b.south - m && lat <= b.north + m && lon >= b.west - m && lon <= b.east + m;
const overlaps = (e, b, m = 0) => e.n >= b.south - m && e.s <= b.north + m && e.e >= b.west - m && e.w <= b.east + m;

// ---- features ----
const put = (layer, el, ext, how) => {
  for (const t of targets) {
    const hit = how === 'centre'
      ? inBox((ext.s + ext.n) / 2, (ext.w + ext.e) / 2, t.bbox)
      : how === 'coast' ? overlaps(ext, t.bbox, MARGIN) : overlaps(ext, t.bbox, 0.002);
    if (!hit) continue;
    t.layers[layer].push(el);
    if (how === 'centre') break; // a building belongs to one district
  }
};

let nodesSeen = 0, waysSeen = 0;
const t0 = Date.now();
function handle(items) {
  for (const it of items) {
    if (it.type === 'node') {
      nodesSeen++;
      if (!inBox(it.lat, it.lon, box)) continue;
      keep(it.id, it.lat, it.lon);
      const t = it.tags;
      if (!t || !Object.keys(t).length) continue;
      const ext = { s: it.lat, n: it.lat, w: it.lon, e: it.lon };
      const el = { type: 'node', id: it.id, lat: it.lat, lon: it.lon, tags: t };
      if (isPoi(t, true)) put('pois', el, ext, 'point');
      if (isExtra(t, true)) put('extra', el, ext, 'point');
    } else if (it.type === 'way') {
      waysSeen++;
      const t = it.tags ?? {};
      const layer = t.natural === 'coastline' ? 'coast'
        : ROAD.test(t.highway ?? '') ? 'roads'
        : t.building ? 'buildings'
        : isArea(t) ? 'areas'
        : isPoi(t, false) ? 'pois'
        : isExtra(t, false) ? 'extra'
        : null;
      if (!layer) continue;
      // the longest run of the way's nodes that lies inside the box
      let best = [0, 0], start = 0;
      const idx = it.refs.map((r) => find(r));
      for (let i = 0; i <= idx.length; i++) {
        if (i === idx.length || idx[i] < 0) {
          if (i - start > best[1] - best[0]) best = [start, i];
          start = i + 1;
        }
      }
      const run = idx.slice(best[0], best[1]);
      if (run.length < 2) continue;
      const ext = { s: Infinity, n: -Infinity, w: Infinity, e: -Infinity };
      for (const k of run) {
        ext.s = Math.min(ext.s, lats[k]); ext.n = Math.max(ext.n, lats[k]);
        ext.w = Math.min(ext.w, lons[k]); ext.e = Math.max(ext.e, lons[k]);
      }
      if (layer === 'pois' || layer === 'extra') {
        put(layer, { type: 'way', id: it.id, center: { lat: (ext.s + ext.n) / 2, lon: (ext.w + ext.e) / 2 }, tags: t }, ext, 'point');
        continue;
      }
      // a polygon cut by the box edge is no polygon any more
      if ((layer === 'buildings' || layer === 'areas') && run.length !== it.refs.length) continue;
      const el = { type: 'way', id: it.id, tags: t, geometry: run.map((k) => ({ lat: lats[k], lon: lons[k] })) };
      if (layer === 'roads' || layer === 'coast') el.nodes = it.refs.slice(best[0], best[1]);
      put(layer, el, ext, layer === 'buildings' ? 'centre' : layer === 'coast' ? 'coast' : 'way');
    }
  }
  if (!sorted) throw new Error('the extract is not sorted by id (expected a Geofabrik-style .osm.pbf)');
}
await pipeline(
  fs.createReadStream(pbf),
  parseOSM(),
  new Writable({ objectMode: true, highWaterMark: 4, write(items, _enc, done) { try { handle(items); done(); } catch (e) { done(e); } } }),
);
console.log(`read ${(nodesSeen / 1e6).toFixed(1)}M nodes, ${(waysSeen / 1e6).toFixed(1)}M ways in ${((Date.now() - t0) / 1000).toFixed(0)} s; kept ${(count / 1e6).toFixed(2)}M nodes in the box`);

const stamp = fs.statSync(pbf).mtime.toISOString();
for (const t of targets) {
  fs.mkdirSync(t.dir, { recursive: true });
  // remove tiles left over from an Overpass download, so the folder holds one copy of every layer
  for (const f of fs.readdirSync(t.dir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(t.dir, f));
  for (const [layer, els] of Object.entries(t.layers)) fs.writeFileSync(path.join(t.dir, `${layer}.json`), JSON.stringify({ elements: els }));
  fs.writeFileSync(path.join(t.dir, 'done.json'), JSON.stringify({ bbox: t.bbox, source: path.basename(pbf), extract: stamp, at: new Date().toISOString() }));
  console.log(`  ${t.id || regionId}: ` + Object.entries(t.layers).map(([k, v]) => `${k} ${v.length}`).join(', '));
}
console.log(`\nNow run: node scripts/build-map.mjs ${regionId}`);
