// Downloads the CC0 PBR texture sets used by the game from Poly Haven (https://polyhaven.com)
// and writes public/textures/manifest.json (asset, source, licence, authors, files, modifications).
// Usage: node scripts/fetch-textures.mjs   (re-running skips files that already exist)
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('public/textures');
const RES = '1k';
// id -> what the game uses it for
const SETS = {
  asphalt_02: 'road surface (base)',
  road_damaged_clean: 'road surface (worn variant, blended by world-space noise)',
  concrete_pavers_02: 'footpath paving',
  rough_concrete: 'kerbs, medians, concrete barriers',
  sandy_gravel_02: 'open ground / empty plots',
  sparse_grass: 'parks and verges',
  white_plaster_rough_01: 'building plaster detail (normal/roughness)',
};
const MAPS = { Diffuse: 'diff', nor_gl: 'nor', Rough: 'rough' };

const get = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': 'karachi-drive-asset-fetch' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
};

fs.mkdirSync(OUT, { recursive: true });
const manifest = [];
for (const [id, use] of Object.entries(SETS)) {
  const files = await (await get(`https://api.polyhaven.com/files/${id}`)).json();
  const info = await (await get(`https://api.polyhaven.com/info/${id}`)).json();
  const out = {};
  for (const [key, short] of Object.entries(MAPS)) {
    const entry = files[key]?.[RES]?.jpg ?? files[key]?.[RES]?.png;
    if (!entry) continue;
    const ext = entry.url.split('.').pop();
    const file = `${id}_${short}.${ext}`;
    const dest = path.join(OUT, file);
    if (!fs.existsSync(dest)) {
      const buf = Buffer.from(await (await get(entry.url)).arrayBuffer());
      fs.writeFileSync(dest, buf);
      console.log('downloaded', file, (buf.length / 1024).toFixed(0), 'KB');
    }
    out[short] = `textures/${file}`;
  }
  manifest.push({
    asset: info.name ?? id,
    id,
    use,
    source: `https://polyhaven.com/a/${id}`,
    license: 'CC0 1.0 Universal (public domain)',
    authors: Object.keys(info.authors ?? {}),
    resolution: RES,
    files: out,
    modifications: 'none (tiling, tinting and blending are done in shaders at runtime)',
  });
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('manifest written:', manifest.length, 'sets');
