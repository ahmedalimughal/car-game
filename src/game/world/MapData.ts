// Types for the compiled OpenStreetMap data produced by scripts/build-map.mjs.

export const ROAD_TYPE_NAMES = [
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service',
] as const;

export interface RoadRec {
  n: string; // English/default name
  u: string; // Urdu name
  t: number; // index into ROAD_TYPE_NAMES
  k: 0 | 1; // link / ramp
  w: number; // width (m)
  l: number; // lane count (total for two-way, per-direction for one-way)
  o: 0 | 1; // one-way (already oriented in node order)
  br: 0 | 1; // bridge / flyover
  ly: number;
  s: number; // maxspeed km/h (0 = unknown)
  p: number[]; // node indices
}

export interface BuildingRec {
  p: number[]; // footprint, flat [x, z, ...] relative to (x, z), CCW in x/z
  x: number;
  z: number;
  h: number;
  k: number; // 0 house, 1 apartment, 2 commercial, 3 religious, 4 industrial
  c: number; // colour index
  n?: string;
}

export type AreaKind = 'water' | 'sand' | 'scrub' | 'mangrove' | 'park' | 'pitch' | 'cemetery' | 'parking';
export interface AreaRec {
  k: AreaKind;
  p: number[];
  n?: string;
}

export interface Poi {
  k: string;
  n: string;
  x: number;
  z: number;
}

export interface Landmark {
  n: string;
  k: string;
  x: number;
  z: number;
  approx?: boolean;
  osm?: string;
}

export interface MapIndex {
  version: number;
  region: string;
  name: string;
  attribution: string;
  origin: { lat: number; lon: number };
  chunkSize: number;
  grid: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** a map built district by district: the rectangles built so far (bounds is their bounding box) */
  districts?: { id: string; n: string; minX: number; maxX: number; minZ: number; maxZ: number }[];
  nodes: number[]; // flat [x, z, y, ...]
  roads: RoadRec[];
  signals: [number, number][];
  bumps: [number, number][];
  pois: Poi[];
  places: { n: string; x: number; z: number }[];
  landmarks: Landmark[];
  globalAreas: AreaRec[];
  landMask?: { x0: number; z0: number; cell: number; w: number; h: number; data: string };
  chunks: string[];
}

export interface ChunkData {
  cx: number;
  cz: number;
  b: BuildingRec[];
  a: AreaRec[];
  t: number[] | 0; // signed coast distance grid ((CHUNK/GRID+1)^2), 0 = fully land
}

export interface RegionInfo {
  name: string;
  bbox: { south: number; west: number; north: number; east: number };
  path: string;
}

const base = import.meta.env.BASE_URL;

export async function loadRegions(): Promise<Record<string, RegionInfo>> {
  const res = await fetch(`${base}map/regions.json`);
  if (!res.ok) throw new Error('Map data missing. Run "npm run map:fetch" then "npm run map:build".');
  return res.json();
}

export async function loadMapIndex(regionId: string): Promise<MapIndex> {
  const res = await fetch(`${base}map/${regionId}/index.json`);
  if (!res.ok) throw new Error(`Map index for ${regionId} not found`);
  return res.json();
}

export async function loadChunk(regionId: string, key: string): Promise<ChunkData> {
  const res = await fetch(`${base}map/${regionId}/c_${key}.json`);
  if (!res.ok) throw new Error(`Chunk ${key} failed`);
  return res.json();
}

/** Local equirectangular projection shared with the build script. */
export function makeProjection(origin: { lat: number; lon: number }) {
  const lat0 = (origin.lat * Math.PI) / 180;
  const mLat = 111132.92 - 559.82 * Math.cos(2 * lat0) + 1.175 * Math.cos(4 * lat0);
  const mLon = 111412.84 * Math.cos(lat0) - 93.5 * Math.cos(3 * lat0);
  return {
    toWorld: (lat: number, lon: number) => ({ x: (lon - origin.lon) * mLon, z: -(lat - origin.lat) * mLat }),
    toLatLon: (x: number, z: number) => ({ lat: origin.lat - z / mLat, lon: origin.lon + x / mLon }),
  };
}
