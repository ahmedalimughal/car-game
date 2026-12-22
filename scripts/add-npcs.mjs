// Turn a pack of static (unrigged) T-pose characters into the game's pedestrians.
//
//   npm run people:add -- <pack.glb> [--tris=2500] [--tile=256] [--credit="..."] [--licence=...] [--source=...]
//
// Every top-level character (a node named like "NPC 01", or each direct child of the root holding meshes) is
//   - baked into one mesh in metres, feet on y = 0, centred on x/z, facing +z
//   - re-posed: the arms are swung down from the T-pose to the sides (the pack has no skeleton)
//   - tagged with a _LIMB attribute (arm weight, leg weight, shoulder height, hip height) so the game's vertex
//     shader can swing arms and legs while walking
//   - reduced to about --tris triangles
// All base-colour textures are packed into one WebP atlas so every character shares one material.
// Writes public/models/people/people.glb and people.json (credit, licence, list of characters).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune, simplifyPrimitive, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import * as THREE from 'three';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'models', 'people');
const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => {
  const [k, ...v] = a.slice(2).split('=');
  return [k, v.length ? v.join('=') : true];
}));
const [input] = args.filter((a) => !a.startsWith('--'));
if (!input || !fs.existsSync(input)) {
  console.log('Usage: npm run people:add -- <pack.glb> [--tris=2500] [--tile=256]');
  process.exit(1);
}
const targetTris = Number(flags.tris ?? 2500);
const TILE = Number(flags.tile ?? 256);
const PAD = Math.max(2, Math.round(TILE / 64)); // edge pixels repeated around each tile so mip levels don't bleed

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const src = await io.read(input);

// ---- find the characters ----
const allNodes = src.getRoot().listNodes();
const hasMesh = (n) => !!n.getMesh() || n.listChildren().some(hasMesh);
let chars = allNodes.filter((n) => /^(npc|character|char|person|people)[ _-]?\d+$/i.test(n.getName()) && hasMesh(n));
if (!chars.length) {
  // fall back to the deepest node whose children are each a separate meshed object
  let n = src.getRoot().listScenes()[0].listChildren()[0];
  while (n && n.listChildren().length === 1) n = n.listChildren()[0];
  chars = (n?.listChildren() ?? []).filter(hasMesh);
}
chars.sort((a, b) => a.getName().localeCompare(b.getName(), undefined, { numeric: true }));
console.log(`${chars.length} characters`);

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const v = new THREE.Vector3();
const nm = new THREE.Matrix3();

const out = new Document();
const buffer = out.createBuffer();
const scene = out.createScene('people');
const cols = Math.ceil(Math.sqrt(chars.length));
const rows = Math.ceil(chars.length / cols);
const tiles = [];
const list = [];

for (const [ci, ch] of chars.entries()) {
  // gather every triangle primitive under the character, in world space
  const P = [], N = [], UV = [], I = [];
  let image = null;
  const visit = (node) => {
    const mesh = node.getMesh();
    if (mesh) {
      const m = new THREE.Matrix4().fromArray(node.getWorldMatrix());
      nm.getNormalMatrix(m);
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMode() !== 4) continue;
        const pos = prim.getAttribute('POSITION'), nor = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0');
        const base = P.length / 3, e = [0, 0, 0];
        for (let i = 0; i < pos.getCount(); i++) {
          v.fromArray(pos.getElement(i, e)).applyMatrix4(m);
          P.push(v.x, v.y, v.z);
          if (nor) v.fromArray(nor.getElement(i, e)).applyMatrix3(nm).normalize();
          else v.set(0, 1, 0);
          N.push(v.x, v.y, v.z);
          const t = uv ? uv.getElement(i, [0, 0]) : [0.5, 0.5];
          UV.push(t[0], t[1]);
        }
        const idx = prim.getIndices();
        if (idx) for (let i = 0; i < idx.getCount(); i++) I.push(base + idx.getScalar(i));
        else for (let i = 0; i < pos.getCount(); i++) I.push(base + i);
        image ??= prim.getMaterial()?.getBaseColorTexture()?.getImage() ?? null;
      }
    }
    node.listChildren().forEach(visit);
  };
  visit(ch);
  const n = P.length / 3;

  // feet on y = 0, centred on x and z
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, P[i * 3]); maxX = Math.max(maxX, P[i * 3]);
    minY = Math.min(minY, P[i * 3 + 1]); maxY = Math.max(maxY, P[i * 3 + 1]);
    minZ = Math.min(minZ, P[i * 3 + 2]); maxZ = Math.max(maxZ, P[i * 3 + 2]);
  }
  // centre x on the legs (the arms are symmetric anyway), z on the torso
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  for (let i = 0; i < n; i++) {
    P[i * 3] -= cx;
    P[i * 3 + 1] -= minY;
    P[i * 3 + 2] -= cz;
  }
  const H = maxY - minY;
  const reach = (maxX - minX) / 2;

  // ---- arms: fit a line y = a + b*|x| through the outer half of each arm ----
  const fit = (lo) => {
    let s = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const u = Math.abs(P[i * 3]);
      if (u < lo) continue;
      const y = P[i * 3 + 1];
      s++; sx += u; sy += y; sxx += u * u; sxy += u * y;
    }
    const b = (s * sxy - sx * sy) / (s * sxx - sx * sx);
    return { a: (sy - b * sx) / s, b };
  };
  const { a, b } = fit(reach * 0.5);
  const armY = (u) => a + b * u;
  // chest half-width: widest point of the torso a little below the armpit, away from the arm line
  const ys = armY(0.2);
  const chest = [];
  for (let i = 0; i < n; i++) {
    const u = Math.abs(P[i * 3]), y = P[i * 3 + 1];
    if (y > ys - 0.34 && y < ys - 0.2 && u < 0.4 && Math.abs(y - armY(u)) > 0.1) chest.push(u);
  }
  chest.sort((p, q) => p - q);
  const chestHalf = chest.length ? chest[Math.floor(chest.length * 0.97)] : 0.2;
  const px = chestHalf - 0.02;
  const py = armY(px);
  // hip joint from body proportions (measuring the crotch is unreliable with skirts and baggy trousers)
  const crotch = H * 0.47;
  const hip = H * 0.515;

  const tilt = Math.atan(b); // current arm angle (negative = already drooping)
  const delta = -1.4 - tilt; // swing to about 80 degrees below horizontal
  const cd = Math.cos(delta), sd = Math.sin(delta);
  const LIMB = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1];
    const u = Math.abs(x), s = Math.sign(x) || 1;
    // arm region: beyond the shoulder pivot and near the arm line
    const near = Math.abs(y - armY(u)) < 0.17 && y > py - 0.2;
    const w = near ? smooth(px - 0.04, px + 0.1, u) : 0;
    if (w > 0) {
      const du = u - px, dy = y - py;
      const ru = px + du * cd - dy * sd + 0.035, ry = py + du * sd + dy * cd;
      P[i * 3] = s * (u + (ru - u) * w);
      P[i * 3 + 1] = y + (ry - y) * w;
      const nu = N[i * 3] * s, ny = N[i * 3 + 1];
      const rnu = nu * cd - ny * sd, rny = nu * sd + ny * cd;
      v.set(s * (nu + (rnu - nu) * w), ny + (rny - ny) * w, N[i * 3 + 2]).normalize();
      N[i * 3] = v.x; N[i * 3 + 1] = v.y; N[i * 3 + 2] = v.z;
    }
    const legW = w > 0 ? 0 : smooth(hip + 0.04, crotch - 0.08, P[i * 3 + 1]);
    LIMB.set([w, legW, py, hip], i * 4);
  }

  // ---- atlas tile: u, v of this character squeezed into its cell ----
  const col = ci % cols, row = Math.floor(ci / cols);
  const inner = TILE - PAD * 2;
  const W = cols * TILE, Ht = rows * TILE;
  let uMin = Infinity, uMax = -Infinity;
  for (let i = 0; i < n; i++) {
    let tu = UV[i * 2], tv = UV[i * 2 + 1];
    uMin = Math.min(uMin, tu, tv); uMax = Math.max(uMax, tu, tv);
    tu = Math.min(1, Math.max(0, tu)); tv = Math.min(1, Math.max(0, tv));
    UV[i * 2] = (col * TILE + PAD + tu * inner) / W;
    UV[i * 2 + 1] = (row * TILE + PAD + tv * inner) / Ht;
  }
  if (uMin < -0.01 || uMax > 1.01) console.log(`  !! ${ch.getName()}: texture coordinates outside 0..1 (${uMin.toFixed(2)}..${uMax.toFixed(2)}), clamped`);
  const tile = image
    ? await sharp(Buffer.from(image)).resize(inner, inner, { fit: 'fill' }).extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, extendWith: 'copy' }).png().toBuffer()
    : await sharp({ create: { width: TILE, height: TILE, channels: 3, background: '#808080' } }).png().toBuffer();
  tiles.push({ input: tile, left: col * TILE, top: row * TILE });

  const acc = (type, arr) => out.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
  const prim = out.createPrimitive()
    .setAttribute('POSITION', acc('VEC3', new Float32Array(P)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(N)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(UV)))
    .setAttribute('_LIMB', acc('VEC4', LIMB))
    .setIndices(acc('SCALAR', new Uint32Array(I)));
  const name = `npc${String(ci + 1).padStart(2, '0')}`;
  const mesh = out.createMesh(name).addPrimitive(prim);
  scene.addChild(out.createNode(name).setMesh(mesh).setExtras({ height: +H.toFixed(3) }));
  list.push({ name, prim, tris: I.length / 3, H, chestHalf, py, hip, tilt });
}

// ---- atlas ----
const atlas = await sharp({ create: { width: cols * TILE, height: rows * TILE, channels: 3, background: '#808080' } }).composite(tiles).png().toBuffer();
const material = out.createMaterial('people').setRoughnessFactor(0.85).setMetallicFactor(0)
  .setBaseColorTexture(out.createTexture('people').setImage(new Uint8Array(atlas)).setMimeType('image/png'));
for (const c of list) c.prim.setMaterial(material);

// ---- reduce ----
await out.transform(weld());
for (const c of list) {
  const before = c.prim.getIndices().getCount() / 3;
  simplifyPrimitive(c.prim, { simplifier: MeshoptSimplifier, ratio: Math.min(1, targetTris / before), error: Number(flags.error ?? 0.012), lockBorder: false });
  c.after = c.prim.getIndices().getCount() / 3;
}
await out.transform(prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 86 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));

fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, 'people.glb');
await io.write(file, out);

const extras = src.getRoot().getAsset().extras ?? {};
const strip = (s) => (typeof s === 'string' ? s.replace(/\s*\(https?:[^)]*\)\s*$/, '') : undefined);
const manifest = {
  file: 'people.glb',
  credit: flags.credit ?? strip(extras.author),
  licence: flags.licence ?? strip(extras.license),
  source: flags.source ?? (typeof extras.source === 'string' ? extras.source : undefined),
  title: typeof extras.title === 'string' ? extras.title : undefined,
  characters: list.map((c) => ({ name: c.name, height: +c.H.toFixed(3), tris: c.after })),
};
fs.writeFileSync(path.join(outDir, 'people.json'), JSON.stringify(manifest, null, 2) + '\n');

for (const c of list)
  console.log(`  ${c.name}  ${c.H.toFixed(2)} m  ${c.tris} -> ${c.after} tris  chest ${c.chestHalf.toFixed(2)}  shoulder ${c.py.toFixed(2)}  hip ${c.hip.toFixed(2)}  arm tilt ${(c.tilt * 57.3).toFixed(0)} deg`);
console.log(`\nWrote ${path.relative(root, file)} (${(fs.statSync(file).size / 1048576).toFixed(2)} MB) and people.json`);
