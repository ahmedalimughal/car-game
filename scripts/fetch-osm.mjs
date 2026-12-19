// Downloads real OpenStreetMap data for a Karachi region via the Overpass API.
// Data © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright
//
// Usage: node scripts/fetch-osm.mjs [regionId]
// Raw responses are cached in data/raw/<region>/*.json (git-ignored).

import fs from 'node:fs';
import path from 'node:path';
import { REGIONS } from './regions.mjs';

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const regionId = process.argv[2] ?? 'dha-clifton';
const region = REGIONS[regionId];
if (!region) {
  console.error(`Unknown region "${regionId}". Known: ${Object.keys(REGIONS).join(', ')}`);
  process.exit(1);
}

const { south, west, north, east } = region.bbox;
const bb = `(${south},${west},${north},${east})`;
// The coastline is fetched with a margin so land/sea classification near the edges is correct.
const m = 0.03;
const bbWide = `(${south - m},${west - m},${north + m},${east + m})`;

const QUERIES = {
  roads: `[out:json][timeout:240];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]${bb};out body geom;`,
  areas: `[out:json][timeout:240];(way["natural"~"^(water|beach|sand|wood|scrub|wetland|grassland)$"]${bb};way["landuse"~"^(grass|recreation_ground|cemetery|forest|meadow|commercial|retail|industrial|residential)$"]${bb};way["leisure"~"^(park|garden|pitch|golf_course|playground|stadium)$"]${bb};way["amenity"="parking"]${bb};);out tags geom;`,
  coast: `[out:json][timeout:240];way["natural"="coastline"]${bbWide};out body geom;`,
  pois: `[out:json][timeout:240];(node["highway"~"^(traffic_signals|street_lamp|stop)$"]${bb};nwr["amenity"~"^(fuel|place_of_worship|restaurant|cafe|fast_food|hospital|school|university|bank|marketplace)$"]${bb};nwr["shop"="mall"]${bb};nwr["tourism"]${bb};nwr["historic"]${bb};nwr["leisure"="park"]["name"]${bb};);out center tags;`,
  extra: `[out:json][timeout:180];(node["traffic_calming"]${bb};node["place"~"^(suburb|neighbourhood|quarter|village)$"]${bb};way["place"~"^(suburb|neighbourhood|quarter)$"]${bb};);out center tags;`,
};

// Buildings are dense (tens of thousands in DHA), so they are fetched in a grid of small tiles.
const TILES = 6;
for (let i = 0; i < TILES; i++)
  for (let j = 0; j < TILES; j++) {
    const s = south + ((north - south) * i) / TILES, n = south + ((north - south) * (i + 1)) / TILES;
    const w = west + ((east - west) * j) / TILES, e = west + ((east - west) * (j + 1)) / TILES;
    QUERIES[`buildings_${i}_${j}`] = `[out:json][timeout:180];way["building"](${s},${w},${n},${e});out tags geom;`;
  }

const outDir = path.resolve('data/raw', regionId);
fs.mkdirSync(outDir, { recursive: true });

async function runQuery(name, q) {
  const file = path.join(outDir, `${name}.json`);
  if (fs.existsSync(file) && fs.statSync(file).size > 100) {
    console.log(`[cache] ${name}`);
    return;
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      console.log(`[fetch] ${name} from ${url} (attempt ${attempt + 1})`);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'KarachiDrive/0.1 (open-source game map builder)' },
        body: 'data=' + encodeURIComponent(q),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const json = JSON.parse(text);
      if (json.remark && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
      fs.writeFileSync(file, text);
      console.log(`[ok] ${name}: ${json.elements.length} elements, ${(text.length / 1e6).toFixed(1)} MB`);
      return;
    } catch (e) {
      console.warn(`[retry] ${name}: ${e.message}`);
      await new Promise((r) => setTimeout(r, Math.min(60000, 10000 * (attempt + 1))));
    }
  }
  throw new Error(`Failed to fetch ${name}`);
}

const failed = [];
for (const [name, q] of Object.entries(QUERIES)) {
  try {
    await runQuery(name, q);
  } catch (e) {
    failed.push(name);
    console.error(e.message);
  }
}
if (failed.length) {
  console.error(`\n${failed.length} queries failed (${failed.join(', ')}). Re-run this script later; finished parts are cached.`);
  process.exitCode = 1;
}
console.log('Done. Now run: node scripts/build-map.mjs ' + regionId);
