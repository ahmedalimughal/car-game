// Downloads real OpenStreetMap data for a Karachi region via the Overpass API.
// Data © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright
//
// Usage: node scripts/fetch-osm.mjs [regionId] [district] [--build]
//   --build  rebuild the map (build-map.mjs) after each district finishes, so it is playable straight away
// Raw responses are cached in data/raw/<region>/ (git-ignored); a region made of districts gets one folder per
// district, marked finished with a done.json once every query of it succeeded. Re-running skips what is cached,
// so an interrupted download just carries on.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { REGIONS } from './regions.mjs';

const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const buildEach = process.argv.includes('--build');
const regionId = args[0] ?? 'dha-clifton';
const onlyDistrict = args[1];
const region = REGIONS[regionId];
if (!region) {
  console.error(`Unknown region "${regionId}". Known: ${Object.keys(REGIONS).join(', ')}`);
  process.exit(1);
}

/** All the queries for one rectangle. The coastline comes with a margin so land / sea near the edges is right. */
function queriesFor({ south, west, north, east }) {
  const m = 0.03;
  const Q = { coast: `[out:json][timeout:240];way["natural"="coastline"](${south - m},${west - m},${north + m},${east + m});out body geom;` };
  // a grid of small tiles (the public servers cut off anything slow when they're busy); ways crossing a tile border come back twice, build-map keeps one
  const tiled = (name, deg, q) => {
    const ny = Math.max(1, Math.round((north - south) / deg)), nx = Math.max(1, Math.round((east - west) / deg));
    for (let i = 0; i < ny; i++)
      for (let j = 0; j < nx; j++) {
        const s = south + ((north - south) * i) / ny, n = south + ((north - south) * (i + 1)) / ny;
        const w = west + ((east - west) * j) / nx, e = west + ((east - west) * (j + 1)) / nx;
        Q[ny * nx === 1 ? name : `${name}_${i}_${j}`] = q(`(${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)})`);
      }
  };
  tiled('roads', 0.02, (b) => `[out:json][timeout:240];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]${b};out body geom;`);
  tiled('areas', 0.04, (b) => `[out:json][timeout:240];(way["natural"~"^(water|beach|sand|wood|scrub|wetland|grassland)$"]${b};way["landuse"~"^(grass|recreation_ground|cemetery|forest|meadow|commercial|retail|industrial|residential)$"]${b};way["leisure"~"^(park|garden|pitch|golf_course|playground|stadium)$"]${b};way["amenity"="parking"]${b};);out tags geom;`);
  tiled('pois', 0.04, (b) => `[out:json][timeout:240];(node["highway"~"^(traffic_signals|street_lamp|stop)$"]${b};nwr["amenity"~"^(fuel|place_of_worship|restaurant|cafe|fast_food|hospital|school|university|bank|marketplace)$"]${b};nwr["shop"="mall"]${b};nwr["tourism"]${b};nwr["historic"]${b};nwr["leisure"="park"]["name"]${b};);out center tags;`);
  tiled('extra', 0.04, (b) => `[out:json][timeout:180];(node["traffic_calming"]${b};node["place"~"^(suburb|neighbourhood|quarter|village)$"]${b};way["place"~"^(suburb|neighbourhood|quarter)$"]${b};);out center tags;`);
  tiled('buildings', 0.01, (b) => `[out:json][timeout:240];way["building"]${b};out tags geom;`);
  return Q;
}

let lastGood = 0;
async function runQuery(dir, name, q) {
  const file = path.join(dir, `${name}.json`);
  if (fs.existsSync(file) && fs.statSync(file).size > 100) return true;
  for (let attempt = 0; attempt < 10; attempt++) {
    // start with the server that answered last (the public ones take turns being overloaded)
    const url = ENDPOINTS[(lastGood + attempt) % ENDPOINTS.length];
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'KarachiDrive/0.1 (open-source game map builder)' },
        body: 'data=' + encodeURIComponent(q),
        signal: AbortSignal.timeout(300000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const json = JSON.parse(text);
      if (json.remark && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
      fs.writeFileSync(file, text);
      lastGood = ENDPOINTS.indexOf(url);
      console.log(`[ok] ${name}: ${json.elements.length} elements, ${(text.length / 1e6).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s (${new URL(url).host})`);
      // be gentle with the shared public servers
      await new Promise((r) => setTimeout(r, 1500));
      return true;
    } catch (e) {
      console.warn(`[retry] ${name}: ${e.message} (${new URL(url).host})`);
      await new Promise((r) => setTimeout(r, Math.min(30000, 5000 * (attempt + 1))));
    }
  }
  console.error(`[failed] ${name}`);
  return false;
}

async function fetchArea(dir, bbox, label) {
  fs.mkdirSync(dir, { recursive: true });
  const Q = Object.entries(queriesFor(bbox));
  const todo = Q.filter(([name]) => !(fs.existsSync(path.join(dir, `${name}.json`)) && fs.statSync(path.join(dir, `${name}.json`)).size > 100));
  console.log(`\n== ${label}: ${Q.length} queries, ${todo.length} to download`);
  let ok = 0;
  for (const [i, [name, q]] of todo.entries()) {
    if (await runQuery(dir, name, q)) ok++;
    if ((i + 1) % 10 === 0) console.log(`   ${label}: ${i + 1}/${todo.length}`);
  }
  const done = ok === todo.length;
  if (done) fs.writeFileSync(path.join(dir, 'done.json'), JSON.stringify({ bbox, at: new Date().toISOString() }));
  console.log(done ? `== ${label}: complete` : `== ${label}: ${todo.length - ok} queries failed, re-run to retry`);
  return done;
}

const root = path.resolve('data/raw', regionId);
if (region.districts) {
  const list = onlyDistrict ? region.districts.filter((d) => d.id === onlyDistrict) : region.districts;
  if (!list.length) {
    console.error(`Unknown district "${onlyDistrict}". Known: ${region.districts.map((d) => d.id).join(', ')}`);
    process.exit(1);
  }
  let allDone = true;
  for (const d of list) {
    const dir = path.join(root, d.id);
    if (fs.existsSync(path.join(dir, 'done.json'))) {
      console.log(`== ${d.id}: already complete`);
      continue;
    }
    const ok = await fetchArea(dir, d.bbox, d.id);
    allDone = ok && allDone;
    // the first district must be in before the city map can replace the old one (build-map checks)
    if (ok && buildEach && fs.existsSync(path.join(root, region.districts[0].id, 'done.json'))) {
      console.log(`== building the map with ${d.id}`);
      try {
        execFileSync(process.execPath, ['--max-old-space-size=8192', 'scripts/build-map.mjs', regionId], { stdio: 'inherit' });
      } catch (e) {
        console.error('build failed: ' + e.message);
      }
    }
  }
  if (!allDone) process.exitCode = 1;
  console.log(`\nNow run: node scripts/build-map.mjs ${regionId}   (builds every finished district)`);
} else {
  const ok = await fetchArea(root, region.bbox, regionId);
  if (!ok) process.exitCode = 1;
  console.log('Now run: node scripts/build-map.mjs ' + regionId);
}
