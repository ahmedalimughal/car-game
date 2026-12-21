// Add a downloaded 3D car model (glTF / GLB) to the game.
//
//   npm run car:add -- <car id> <path to .glb or .gltf> [options]
//
//   --forward=+z|-z|+x|-x   which way the car's nose points in the file (detected from part names if left out)
//   --mirror                mirror left/right (left-hand-drive model -> right-hand drive; badges get mirrored too)
//   --lod-tris=40000        target triangles for the traffic copy (or --lod-ratio=0.1 for a fraction)
//   --lod-error=0.015       how far (fraction of each part's size) the traffic copy may drift from the original
//   --max-tris=300000       the player copy is reduced towards this when the model is heavier
//   --hide=name1,name2      node or material names to leave out (display floors, walls, figures)
//   --credit="Author name"  --licence=CC-BY-4.0  --source=https://...   shown in the credits; read from
//                           Sketchfab files automatically
//
// It writes two files to public/models/cars/:
//   <id>.glb      the player / garage copy: cleaned up, textures at most 2048 px (WebP), meshopt-compressed
//   <id>.lod.glb  the traffic copy: about 40k triangles, 512 px textures
// and records them in public/models/cars/models.json, which the game reads at start-up.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cloneDocument, dedup, meshopt, prune, simplifyPrimitive, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'models', 'cars');
const manifestPath = path.join(outDir, 'models.json');

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => {
  const [k, ...v] = a.slice(2).split('=');
  return [k, v.length ? v.join('=') : true];
}));
const [id, input] = args.filter((a) => !a.startsWith('--'));

const catalog = fs.readFileSync(path.join(root, 'src', 'game', 'vehicle', 'catalog.ts'), 'utf8');
const ids = [...catalog.matchAll(/\bid: '([^']+)'/g)].map((m) => m[1]);

if (!id || !input) {
  console.log('Usage: npm run car:add -- <car id> <model.glb|model.gltf> [--forward=-z] [--mirror] [--credit="..."] [--licence=...] [--source=...]');
  console.log('Car ids: ' + ids.join(', '));
  process.exit(1);
}
if (!ids.includes(id)) {
  console.error(`Unknown car id "${id}". Car ids: ${ids.join(', ')}`);
  process.exit(1);
}
if (!fs.existsSync(input)) {
  console.error(`File not found: ${input}`);
  process.exit(1);
}
if (flags.forward && !['+z', '-z', '+x', '-x'].includes(flags.forward)) {
  console.error('--forward must be one of +z, -z, +x, -x');
  process.exit(1);
}

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

const triangles = (doc) => {
  let n = 0;
  const visit = (node) => {
    const mesh = node.getMesh();
    if (mesh)
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMode() !== 4) continue; // triangles only
        const idx = prim.getIndices();
        n += (idx ? idx.getCount() : prim.getAttribute('POSITION').getCount()) / 3;
      }
    node.listChildren().forEach(visit);
  };
  for (const scene of doc.getRoot().listScenes()) scene.listChildren().forEach(visit);
  return Math.round(n);
};
const mb = (file) => (fs.statSync(file).size / 1048576).toFixed(1) + ' MB';

console.log(`Reading ${input}`);
const doc = await io.read(input);
// --hide: drop display floors, walls, figures (by node name, or by the material of every part of a mesh)
if (typeof flags.hide === 'string') {
  const re = new RegExp(flags.hide.split(',').map((s) => s.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean).join('|'), 'i');
  let n = 0;
  for (const node of doc.getRoot().listNodes()) {
    const prims = node.getMesh()?.listPrimitives() ?? [];
    if (re.test(node.getName()) || (prims.length && prims.every((p) => re.test(p.getMaterial()?.getName() ?? '')))) {
      node.dispose();
      n++;
    }
  }
  await doc.transform(prune());
  console.log(`Left out ${n} part(s) matching --hide`);
}
const rawTris = triangles(doc);

// ---- report what the game will recognise, so naming problems show up now ----
const names = new Set();
doc.getRoot().listNodes().forEach((n) => n.getName() && names.add(n.getName()));
const matNames = doc.getRoot().listMaterials().map((m) => m.getName()).filter(Boolean);
const all = [...names, ...matNames];
const find = (re) => all.filter((n) => re.test(n));
const checks = [
  ['wheels', /wheel|tire|tyre|\brim|rim[_ .\d]|^rim|felge|reifen/i, 'the wheels will not steer or spin. Rename the wheel nodes (e.g. wheel_fl) or pass a pattern in models.json "wheel".'],
  ['paint', /paint|body|exterior|lack/i, 'paint colour may not apply. Add the body material name to models.json "paint".'],
  ['glass', /glass|window|windshield|windscreen/i, 'windows may look solid. Add the window material name to models.json "glass".'],
  ['headlights', /head.?(light|lamp)|headlight|front.?(light|lamp)|projector|^lights?$/i, 'headlights will not light up. Add their material name to models.json "head".'],
  ['tail lights', /tail|brake.?light|rear.?light|lights?_red/i, 'brake lights will not light up. Add their material name to models.json "tail".'],
];
console.log(`\n${rawTris.toLocaleString()} triangles, ${doc.getRoot().listMaterials().length} materials, ${doc.getRoot().listTextures().length} textures`);
console.log('Materials: ' + (matNames.join(', ') || '(unnamed)'));
for (const [label, re, warn] of checks) {
  const hit = find(re);
  console.log(hit.length ? `  ok   ${label}: ${hit.slice(0, 6).join(', ')}${hit.length > 6 ? ', ...' : ''}` : `  !!   ${label}: none found - ${warn}`);
}

// author / licence / source: Sketchfab writes them into the file's asset.extras
const extras = doc.getRoot().getAsset().extras ?? {};
const sketchfab = {
  credit: typeof extras.author === 'string' ? extras.author.replace(/\s*\(https?:[^)]*\)\s*$/, '') : undefined,
  licence: typeof extras.license === 'string' ? extras.license.replace(/\s*\(https?:[^)]*\)\s*$/, '') : undefined,
  source: typeof extras.source === 'string' ? extras.source : undefined,
};

const texture = (size) => textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 88 });
const textured = (m) => !!m && [m.getBaseColorTexture(), m.getNormalTexture(), m.getMetallicRoughnessTexture(), m.getEmissiveTexture(), m.getOcclusionTexture()].some(Boolean);
const keepAsIs = /glass|window|windshield|windscreen|lens|scheibe/i;

/**
 * Reduce a document to about `ratio` of its triangles. Hard-edge normals and UV seams split the mesh into
 * islands the simplifier can't reduce, so the normals are dropped (the game rebuilds them, creased at sharp
 * edges) and so are the UVs of untextured parts. Glass and lamp lenses are thin double-sided shells that tear
 * when simplified; they are few triangles, so they are kept as they are.
 */
async function reduce(d, ratio, error) {
  await d.transform(dedup(), prune());
  const list = [];
  for (const mesh of d.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4 || keepAsIs.test(prim.getMaterial()?.getName() ?? '') || keepAsIs.test(mesh.getName())) continue;
      prim.setAttribute('NORMAL', null);
      prim.setAttribute('TANGENT', null);
      if (!textured(prim.getMaterial())) for (const s of prim.listSemantics()) if (s.startsWith('TEXCOORD')) prim.setAttribute(s, null);
      list.push(prim);
    }
  await d.transform(weld());
  for (const prim of list) simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error, lockBorder: true });
  await d.transform(prune());
}

// ---- player / garage copy: kept as modelled unless it is very heavy ----
const maxTris = Number(flags['max-tris'] ?? 300000);
const lodDoc = cloneDocument(doc);
if (rawTris > maxTris) {
  console.log(`\nThe model is heavy; reducing the player copy towards ${maxTris.toLocaleString()} triangles...`);
  await reduce(doc, maxTris / rawTris, 0.004);
}
await doc.transform(dedup(), prune(), weld(), texture(2048), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
fs.mkdirSync(outDir, { recursive: true });
const fullFile = path.join(outDir, `${id}.glb`);
await io.write(fullFile, doc);

// ---- traffic copy: about 40k triangles ----
// Traffic is seen from outside: leave out the interior and make the windows dark tinted glass instead.
const interior = /interior|(?<![a-z])int(?![a-z])|seat|dash|carpet|pedal|stitch|steer|cabin|engine|suspension|speedo|leather|fabric|headliner|console|gear.?(knob|stick|lever)|door.?trim|zhongkong|diban|fangxiangpan|cockpit|gauge|airbag|sun.?visor|roof.?lining/i;
const glassName = /glass|window|windshield|windscreen|kaca|scheibe/i;
const lampName = /light|lamp|lens|led|head|tail|brake|indicator|signal/i;
let stripped = 0;
for (const node of lodDoc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  if (interior.test(node.getName())) {
    node.setMesh(null);
    stripped++;
    continue;
  }
  for (const prim of mesh.listPrimitives())
    if (interior.test(prim.getMaterial()?.getName() ?? '')) {
      mesh.removePrimitive(prim);
      stripped++;
    }
}
for (const mat of lodDoc.getRoot().listMaterials()) {
  const n = mat.getName();
  if (!glassName.test(n) || lampName.test(n)) continue;
  mat.setBaseColorFactor([0.04, 0.05, 0.06, 0.88]).setAlphaMode('BLEND').setMetallicFactor(0).setRoughnessFactor(0.08);
  mat.setBaseColorTexture(null);
  mat.setExtension('KHR_materials_transmission', null);
  mat.setExtension('KHR_materials_volume', null);
}
await lodDoc.transform(prune());
const lodStart = triangles(lodDoc);
if (stripped) console.log(`Traffic copy: left out ${stripped} interior part(s), ${(rawTris - lodStart).toLocaleString()} triangles`);
const lodTarget = Number(flags['lod-tris'] ?? 40000);
const ratio = Math.min(1, Math.max(0.01, Number(flags['lod-ratio'] ?? lodTarget / Math.max(1, lodStart))));
await reduce(lodDoc, ratio, Number(flags['lod-error'] ?? 0.015));
await lodDoc.transform(texture(512), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
const lodFile = path.join(outDir, `${id}.lod.glb`);
await io.write(lodFile, lodDoc);
const lodTris = triangles(lodDoc);

// ---- manifest ----
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
const prev = manifest[id] ?? {};
const entry = { ...prev, file: `${id}.glb`, lod: `${id}.lod.glb`, tris: triangles(doc), lodTris };
if (flags.forward) entry.forward = flags.forward;
if (flags.mirror) entry.mirror = true;
if (typeof flags.hide === 'string') entry.hide = flags.hide.split(',').map((s) => s.trim()).filter(Boolean);
for (const k of ['credit', 'licence', 'source']) {
  if (typeof flags[k] === 'string') entry[k] = flags[k];
  else if (sketchfab[k] && !entry[k]) entry[k] = sketchfab[k];
}
manifest[id] = entry;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

console.log(`\nWrote ${path.relative(root, fullFile)}  (${entry.tris.toLocaleString()} triangles, ${mb(fullFile)})`);
console.log(`Wrote ${path.relative(root, lodFile)}  (${lodTris.toLocaleString()} triangles, ${mb(lodFile)})`);
if (lodTris > 60000) console.log(`!! The traffic copy is still heavy (${lodTris} triangles). Try a higher --lod-error (e.g. 0.05), or --hide for parts traffic never shows.`);
console.log(`Updated ${path.relative(root, manifestPath)}. Reload the game to see it.`);
