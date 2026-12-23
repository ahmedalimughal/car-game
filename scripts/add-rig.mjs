// Give the pedestrian characters a real skeleton and motion-captured animations, for the player on foot.
//
//   npm run people:rig -- <npc pack.glb> <UAL1_Standard.glb> [--tris=7000] [--tex=1024]
//
// <npc pack.glb>       the same static T-pose pack that `npm run people:add` was given (same character order)
// <UAL1_Standard.glb>  Quaternius' Universal Animation Library (CC0), the version without root motion; the
//                      _RM file next to it (if present) is read only to measure how fast each clip moves
//
// For every character the library's skeleton is fitted to the mesh (scaled to its height, the arm chain laid
// along its arms, the legs on its legs), and every vertex gets skin weights from where it sits on the body
// (arm, leg or torso, then blended along that limb's bones). The library's clips then play on it unchanged:
// a clip only rotates bones, and the fitted skeleton keeps the library's bone orientations, so its motion
// carries over to any body shape. The pelvis height track is scaled per character at runtime.
//
// Writes public/models/people/rig/: anims.glb (skeleton + chosen clips), npcNN.glb (skinned character with
// its own texture) and rig.json (clips, their natural speeds, characters).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune, resample, simplifyPrimitive, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import * as THREE from 'three';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'models', 'people', 'rig');
const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => {
  const [k, ...v] = a.slice(2).split('=');
  return [k, v.length ? v.join('=') : true];
}));
const [packPath, ualPath] = args.filter((a) => !a.startsWith('--'));
if (!packPath || !ualPath || !fs.existsSync(packPath) || !fs.existsSync(ualPath)) {
  console.log('Usage: npm run people:rig -- <npc pack.glb> <UAL1_Standard.glb> [--tris=7000] [--tex=1024]');
  process.exit(1);
}
const targetTris = Number(flags.tris ?? 7000);
const TEX = Number(flags.tex ?? 1024);

/** game name -> library clip */
const CLIPS = {
  idle: 'Idle_Loop',
  walk: 'Walk_Loop',
  jog: 'Jog_Fwd_Loop',
  sprint: 'Sprint_Loop',
  jumpStart: 'Jump_Start',
  jumpLoop: 'Jump_Loop',
  jumpLand: 'Jump_Land',
};

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
fs.mkdirSync(outDir, { recursive: true });

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ================= library: skeleton and clips =================
const ual = await io.read(ualPath);
const skin = ual.getRoot().listSkins()[0];
if (!skin) throw new Error('no skeleton in ' + ualPath);
const joints = skin.listJoints();
const jointNames = joints.map((j) => j.getName());
const armature = ual.getRoot().listScenes()[0].listChildren().find((n) => n.listChildren().includes(joints[0])) ?? null;
const ualHeight = (() => {
  const p = ual.getRoot().listMeshes()[0]?.listPrimitives()[0]?.getAttribute('POSITION');
  return p ? p.getMax([])[1] - p.getMin([])[1] : 1.83;
})();

// natural speed of each clip, from the root-motion twin
const speeds = {};
const rmPath = ualPath.replace(/\.glb$/i, '_RM.glb');
if (fs.existsSync(rmPath)) {
  const rm = await io.read(rmPath);
  for (const a of rm.getRoot().listAnimations()) {
    for (const c of a.listChannels()) {
      if (c.getTargetPath() !== 'translation' || c.getTargetNode()?.getName() !== 'root') continue;
      const o = c.getSampler().getOutput(), d = c.getSampler().getInput().getMax([])[0];
      const p0 = o.getElement(0, []), p1 = o.getElement(o.getCount() - 1, []);
      speeds[a.getName()] = { distance: Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]), duration: d };
    }
  }
}

// the rest skeleton as three.js bones (local TRS straight from the file)
function buildBones() {
  const bones = new Map();
  for (const j of joints) {
    const b = new THREE.Bone();
    b.name = j.getName();
    b.position.fromArray(j.getTranslation());
    b.quaternion.fromArray(j.getRotation());
    b.scale.fromArray(j.getScale());
    bones.set(b.name, b);
  }
  const top = new THREE.Object3D();
  if (armature) {
    top.position.fromArray(armature.getTranslation());
    top.quaternion.fromArray(armature.getRotation());
    top.scale.fromArray(armature.getScale());
  }
  for (const j of joints) {
    const parent = j.getParentNode();
    const pb = parent && bones.get(parent.getName());
    (pb ?? top).add(bones.get(j.getName()));
  }
  top.updateMatrixWorld(true);
  return { top, bones };
}
const ualRest = buildBones();
const ualPos = new Map([...ualRest.bones].map(([n, b]) => [n, b.getWorldPosition(new THREE.Vector3())]));
const P = (n) => ualPos.get(n).clone();
for (const n of ['pelvis', 'spine_01', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'middle_04_leaf_l', 'thigh_l', 'calf_l', 'foot_l', 'ball_l'])
  if (!ualPos.has(n)) throw new Error(`the skeleton has no "${n}" bone (expected the Universal Animation Library rig)`);
if (P('upperarm_l').x < 0) throw new Error('expected the left arm on +x (character facing +z)');

// ---- anims.glb: the skeleton (no mesh) and the chosen clips ----
{
  const doc = await io.read(ualPath);
  const r = doc.getRoot();
  const keep = new Set(Object.values(CLIPS));
  for (const a of r.listAnimations()) {
    if (!keep.has(a.getName())) {
      for (const c of a.listChannels()) c.dispose();
      for (const s of a.listSamplers()) s.dispose();
      a.dispose();
      continue;
    }
    // bones keep each character's own lengths: drop every translation track except the pelvis (hip bob and
    // sway), and every scale track
    for (const c of a.listChannels()) {
      const p = c.getTargetPath(), n = c.getTargetNode()?.getName();
      if (p === 'scale' || (p === 'translation' && n !== 'pelvis')) {
        const s = c.getSampler();
        c.dispose();
        if (!s.listParents().some((x) => x.propertyType === 'AnimationChannel')) s.dispose();
      }
    }
  }
  for (const n of r.listNodes()) {
    const mesh = n.getMesh();
    if (!mesh) continue;
    n.setMesh(null).setSkin(null);
    for (const p of mesh.listPrimitives()) p.dispose();
    mesh.dispose();
  }
  for (const s of r.listSkins()) s.dispose();
  for (const m of r.listMaterials()) m.dispose();
  // whatever the mannequin used and nothing uses now
  for (const a of r.listAccessors()) if (a.listParents().every((p) => p.propertyType === 'Root')) a.dispose();
  await doc.transform(prune({ keepLeaves: true }), resample(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(path.join(outDir, 'anims.glb'), doc);
}

// ================= characters =================
const src = await io.read(packPath);
const allNodes = src.getRoot().listNodes();
const hasMesh = (n) => !!n.getMesh() || n.listChildren().some(hasMesh);
let chars = allNodes.filter((n) => /^(npc|character|char|person|people)[ _-]?\d+$/i.test(n.getName()) && hasMesh(n));
if (!chars.length) {
  let n = src.getRoot().listScenes()[0].listChildren()[0];
  while (n && n.listChildren().length === 1) n = n.listChildren()[0];
  chars = (n?.listChildren() ?? []).filter(hasMesh);
}
chars.sort((a, b) => a.getName().localeCompare(b.getName(), undefined, { numeric: true }));
console.log(`${chars.length} characters, ${jointNames.length} bones`);

const v = new THREE.Vector3();
const nm = new THREE.Matrix3();
const list = [];

for (const [ci, ch] of chars.entries()) {
  // ---- gather the T-pose mesh in metres, feet on y = 0, centred (same as add-npcs) ----
  let Pos = [], Nor = [], UV = [], Idx = [];
  let image = null;
  const visit = (node) => {
    const mesh = node.getMesh();
    if (mesh) {
      const m = new THREE.Matrix4().fromArray(node.getWorldMatrix());
      nm.getNormalMatrix(m);
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMode() !== 4) continue;
        const pos = prim.getAttribute('POSITION'), nor = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0');
        const base = Pos.length / 3, e = [0, 0, 0];
        for (let i = 0; i < pos.getCount(); i++) {
          v.fromArray(pos.getElement(i, e)).applyMatrix4(m);
          Pos.push(v.x, v.y, v.z);
          if (nor) v.fromArray(nor.getElement(i, e)).applyMatrix3(nm).normalize();
          else v.set(0, 1, 0);
          Nor.push(v.x, v.y, v.z);
          const t = uv ? uv.getElement(i, [0, 0]) : [0.5, 0.5];
          UV.push(t[0], t[1]);
        }
        const idx = prim.getIndices();
        if (idx) for (let i = 0; i < idx.getCount(); i++) Idx.push(base + idx.getScalar(i));
        else for (let i = 0; i < pos.getCount(); i++) Idx.push(base + i);
        image ??= prim.getMaterial()?.getBaseColorTexture()?.getImage() ?? null;
      }
    }
    node.listChildren().forEach(visit);
  };
  visit(ch);
  {
    let n = Pos.length / 3;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, Pos[i * 3]); maxX = Math.max(maxX, Pos[i * 3]);
      minY = Math.min(minY, Pos[i * 3 + 1]);
      minZ = Math.min(minZ, Pos[i * 3 + 2]); maxZ = Math.max(maxZ, Pos[i * 3 + 2]);
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    for (let i = 0; i < n; i++) {
      Pos[i * 3] -= cx;
      Pos[i * 3 + 1] -= minY;
      Pos[i * 3 + 2] -= cz;
    }
  }

  // ---- reduce first (weights are worked out on the final vertices) ----
  {
    const tmp = new Document();
    const buf = tmp.createBuffer();
    const acc = (type, arr) => tmp.createAccessor().setType(type).setArray(arr).setBuffer(buf);
    const prim = tmp.createPrimitive()
      .setAttribute('POSITION', acc('VEC3', new Float32Array(Pos)))
      .setAttribute('NORMAL', acc('VEC3', new Float32Array(Nor)))
      .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(UV)))
      .setIndices(acc('SCALAR', new Uint32Array(Idx)));
    tmp.createScene().addChild(tmp.createNode().setMesh(tmp.createMesh().addPrimitive(prim)));
    await tmp.transform(weld());
    const before = prim.getIndices().getCount() / 3;
    if (before > targetTris) simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: targetTris / before, error: 0.004, lockBorder: false });
    Pos = Array.from(prim.getAttribute('POSITION').getArray());
    Nor = Array.from(prim.getAttribute('NORMAL').getArray());
    UV = Array.from(prim.getAttribute('TEXCOORD_0').getArray());
    Idx = Array.from(prim.getIndices().getArray());
  }
  const n = Pos.length / 3;
  let H = 0, reach = 0;
  for (let i = 0; i < n; i++) {
    H = Math.max(H, Pos[i * 3 + 1]);
    reach = Math.max(reach, Math.abs(Pos[i * 3]));
  }

  // ---- measure the body ----
  // arms: a line y = a + b*|x| through the outer half of each arm
  const fitArm = (lo) => {
    let s = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const u = Math.abs(Pos[i * 3]);
      if (u < lo) continue;
      const y = Pos[i * 3 + 1];
      s++; sx += u; sy += y; sxx += u * u; sxy += u * y;
    }
    const b = (s * sxy - sx * sy) / (s * sxx - sx * sx);
    return { a: (sy - b * sx) / s, b };
  };
  const { a, b } = fitArm(reach * 0.5);
  const armY = (u) => a + b * u;
  const ys = armY(0.2);
  const chest = [];
  for (let i = 0; i < n; i++) {
    const u = Math.abs(Pos[i * 3]), y = Pos[i * 3 + 1];
    if (y > ys - 0.34 && y < ys - 0.2 && u < 0.4 && Math.abs(y - armY(u)) > 0.1) chest.push(u);
  }
  chest.sort((p, q) => p - q);
  const chestHalf = chest.length ? chest[Math.floor(chest.length * 0.97)] : 0.2;
  const px = chestHalf - 0.02;
  // arm depth (z) and leg spacing
  let az = 0, an = 0, lx = 0, ln = 0;
  for (let i = 0; i < n; i++) {
    const u = Math.abs(Pos[i * 3]), y = Pos[i * 3 + 1];
    if (u > (px + reach) / 2 && Math.abs(y - armY(u)) < 0.12) { az += Pos[i * 3 + 2]; an++; }
    if (y > H * 0.12 && y < H * 0.28 && u < 0.3) { lx += u; ln++; }
  }
  az = an ? az / an : 0;
  const s = H / ualHeight;
  const legX = THREE.MathUtils.clamp(ln ? lx / ln : P('thigh_l').x * s, 0.05 * s, 0.16 * s);
  const crotch = H * 0.47;
  const hip = H * 0.515;

  // ---- target joint positions on this body ----
  const target = new Map();
  for (const [name, p] of ualPos) target.set(name, p.clone().multiplyScalar(s));
  // arms along the fitted arm line; the joints split the arm in the library's proportions
  const tipU = P('middle_04_leaf_l').x, shU = P('upperarm_l').x;
  const fr = (nm2) => (P(nm2).x - shU) / (tipU - shU);
  const shoulderX = Math.max(px - 0.05, 0.1 * s);
  const along = (f) => shoulderX + f * (reach - shoulderX);
  const dyShoulder = armY(shoulderX) - P('upperarm_l').y * s;
  for (const side of ['l', 'r']) {
    const sg = side === 'l' ? 1 : -1;
    for (const [bn, f] of [['upperarm', 0], ['lowerarm', fr('lowerarm_l')], ['hand', fr('hand_l')], ['middle_01', fr('middle_01_l')]]) {
      const u = along(f);
      target.set(`${bn}_${side}`, new THREE.Vector3(sg * u, armY(u), az));
    }
    const c = target.get(`clavicle_${side}`);
    c.y += dyShoulder;
    // legs: same heights, hips/knees/ankles over the measured leg line
    for (const bn of ['thigh', 'calf', 'foot']) target.get(`${bn}_${side}`).x = sg * legX;
  }
  for (const bn of ['spine_03', 'neck_01', 'Head']) target.get(bn).y += dyShoulder * (bn === 'spine_03' ? 0.5 : 1);

  // ---- fit the skeleton: bind pose on the mesh, rest rotations from the library ----
  const { top, bones } = buildBones();
  const restQ = new Map([...bones].map(([nm2, bb]) => [nm2, bb.quaternion.clone()]));
  for (const bb of bones.values()) bb.position.multiplyScalar(s);
  top.updateMatrixWorld(true);
  // bones placed exactly (their translation isn't animated, so any offset is fine)
  const place = new Set(['upperarm_l', 'upperarm_r', 'thigh_l', 'thigh_r', 'clavicle_l', 'clavicle_r', 'neck_01', 'spine_03']);
  // bones swung so the next joint down the limb lands on its target
  const swing = { upperarm_l: 'lowerarm_l', lowerarm_l: 'hand_l', hand_l: 'middle_01_l', upperarm_r: 'lowerarm_r', lowerarm_r: 'hand_r', hand_r: 'middle_01_r', thigh_l: 'calf_l', calf_l: 'foot_l', thigh_r: 'calf_r', calf_r: 'foot_r' };
  const wq = new THREE.Quaternion(), pq = new THREE.Quaternion(), sw = new THREE.Quaternion();
  const jp = new THREE.Vector3(), cp = new THREE.Vector3();
  for (const name of jointNames) {
    const bone = bones.get(name);
    if (place.has(name)) {
      top.updateMatrixWorld(true);
      bone.position.copy(bone.parent.worldToLocal(target.get(name).clone()));
    }
    const childName = swing[name];
    if (childName) {
      top.updateMatrixWorld(true);
      const child = bones.get(childName);
      bone.getWorldPosition(jp);
      child.getWorldPosition(cp);
      const want = target.get(childName).clone().sub(jp);
      const cur = cp.sub(jp);
      child.position.multiplyScalar(want.length() / Math.max(1e-6, cur.length()));
      sw.setFromUnitVectors(cur.normalize(), want.normalize());
      bone.getWorldQuaternion(wq);
      bone.parent.getWorldQuaternion(pq);
      bone.quaternion.copy(pq.invert().multiply(sw.multiply(wq)));
    }
  }
  top.updateMatrixWorld(true);
  const J = new Map([...bones].map(([nm2, bb]) => [nm2, bb.getWorldPosition(new THREE.Vector3())]));
  const jIndex = new Map(jointNames.map((nm2, i) => [nm2, i]));

  // ---- skin weights ----
  const JOINTS = new Uint16Array(n * 4), WEIGHTS = new Float32Array(n * 4);
  const sp = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'];
  const spY = sp.map((nm2) => J.get(nm2).y);
  /** blend along a chain: t is the position along it, cuts[k] the joint between bones[k] and bones[k+1] */
  const chain = (w, t, bonesList, cuts, widths, add) => {
    // bone k gets what passed every cut before it, times what didn't pass the next one
    let passed = 1;
    for (let k = 0; k < bonesList.length; k++) {
      const next = k < cuts.length ? smooth(cuts[k] - widths[k], cuts[k] + widths[k], t) : 0;
      add(bonesList[k], w * passed * (1 - next));
      passed *= next;
    }
  };
  for (let i = 0; i < n; i++) {
    const x = Pos[i * 3], y = Pos[i * 3 + 1], z = Pos[i * 3 + 2];
    const u = Math.abs(x), side = x >= 0 ? 'l' : 'r';
    const acc = new Map();
    const add = (bn, w) => { if (w > 1e-4) acc.set(bn, (acc.get(bn) ?? 0) + w); };
    // arm: beyond the shoulder and near the arm line
    const nearArm = Math.abs(y - armY(u)) < 0.17 && y > armY(shoulderX) - 0.2;
    const wArm = nearArm ? smooth(shoulderX - 0.02, shoulderX + 0.1, u) : 0;
    if (wArm > 0) {
      const sh = J.get(`upperarm_${side}`), el = J.get(`lowerarm_${side}`), wr = J.get(`hand_${side}`);
      const dir = wr.clone().sub(sh).normalize();
      const t = v.set(x, y, z).sub(sh).dot(dir);
      const tEl = el.clone().sub(sh).dot(dir), tWr = wr.clone().sub(sh).dot(dir);
      chain(wArm, t, [`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`], [tEl, tWr], [0.04, 0.025], add);
    }
    // legs: below the hips; between the legs (skirts) shared by both sides
    const legW = (1 - wArm) * smooth(hip + 0.04, crotch - 0.08, y);
    if (legW > 0) {
      const left = smooth(-0.04, 0.04, x);
      for (const [sd, f] of [['l', left], ['r', 1 - left]]) {
        if (f <= 0) continue;
        const kn = J.get(`calf_${sd}`), an2 = J.get(`foot_${sd}`), ba = J.get(`ball_${sd}`);
        // down the leg: thigh above the knee, calf to the ankle, then the foot and toes by depth
        const below = smooth(an2.y + 0.03, an2.y - 0.03, y);
        chain(legW * f * (1 - below), -y, [`thigh_${sd}`, `calf_${sd}`], [-kn.y], [0.06], add);
        if (below > 0) {
          const toe = smooth(ba.z - 0.03, ba.z + 0.03, z);
          add(`foot_${sd}`, legW * f * below * (1 - toe));
          add(`ball_${sd}`, legW * f * below * toe);
        }
      }
    }
    // torso and head by height; the top of the shoulders follows the collarbones
    const wT = 1 - wArm - legW;
    if (wT > 1e-4) {
      const clav = smooth(chestHalf * 0.35, chestHalf * 0.85, u) * smooth(spY[3] + 0.02, J.get('upperarm_l').y - 0.02, y);
      const cuts = [spY[1], (spY[2] + spY[3]) / 2, spY[3] + 0.04, spY[4] + 0.02, spY[5] - 0.01].map((c, k) => (k === 0 ? Math.min(c, hip + 0.06) : c));
      chain(wT * (1 - clav), y, sp, cuts, [0.06, 0.06, 0.05, 0.04, 0.03], add);
      add(`clavicle_${side}`, wT * clav);
    }
    const top4 = [...acc].sort((p, q) => q[1] - p[1]).slice(0, 4);
    const sum = top4.reduce((t, e) => t + e[1], 0) || 1;
    for (let k = 0; k < 4; k++) {
      JOINTS[i * 4 + k] = top4[k] ? jIndex.get(top4[k][0]) : 0;
      WEIGHTS[i * 4 + k] = top4[k] ? top4[k][1] / sum : 0;
    }
    if (!top4.length) { JOINTS[i * 4] = jIndex.get('pelvis'); WEIGHTS[i * 4] = 1; }
  }

  // ---- write npcNN.glb ----
  const out = new Document();
  const buffer = out.createBuffer();
  const acc = (type, arr) => out.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
  const scene = out.createScene('player');
  const nodes = new Map();
  const outTop = out.createNode('Armature').setTranslation(top.position.toArray()).setRotation(top.quaternion.toArray()).setScale(top.scale.toArray());
  for (const name of jointNames) {
    const bb = bones.get(name);
    nodes.set(name, out.createNode(name).setTranslation(bb.position.toArray()).setRotation(restQ.get(name).toArray()));
  }
  for (const name of jointNames) {
    const parentName = bones.get(name).parent?.name;
    (nodes.get(parentName) ?? outTop).addChild(nodes.get(name));
  }
  const ibm = new Float32Array(jointNames.length * 16);
  jointNames.forEach((name, k) => ibm.set(new THREE.Matrix4().copy(bones.get(name).matrixWorld).invert().toArray(), k * 16));
  const outSkin = out.createSkin('skin').setSkeleton(nodes.get(jointNames[0])).setInverseBindMatrices(acc('MAT4', ibm));
  for (const name of jointNames) outSkin.addJoint(nodes.get(name));
  const tex = image
    ? out.createTexture('skin').setImage(new Uint8Array(await sharp(Buffer.from(image)).resize(TEX, TEX, { fit: 'inside', withoutEnlargement: true }).png().toBuffer())).setMimeType('image/png')
    : null;
  const material = out.createMaterial('body').setRoughnessFactor(0.85).setMetallicFactor(0);
  if (tex) material.setBaseColorTexture(tex);
  const prim = out.createPrimitive()
    .setAttribute('POSITION', acc('VEC3', new Float32Array(Pos)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(Nor)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(UV)))
    .setAttribute('JOINTS_0', acc('VEC4', JOINTS))
    .setAttribute('WEIGHTS_0', acc('VEC4', WEIGHTS))
    .setIndices(acc('SCALAR', new Uint32Array(Idx)))
    .setMaterial(material);
  const name = `npc${String(ci + 1).padStart(2, '0')}`;
  const meshNode = out.createNode('body').setMesh(out.createMesh(name).addPrimitive(prim)).setSkin(outSkin);
  scene.addChild(out.createNode(name).addChild(outTop).addChild(meshNode).setExtras({ height: +H.toFixed(3), scale: +s.toFixed(4) }));
  await out.transform(prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 88 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const file = `${name}.glb`;
  await io.write(path.join(outDir, file), out);
  list.push({ name, file, height: +H.toFixed(3), scale: +s.toFixed(4), tris: Idx.length / 3, kb: Math.round(fs.statSync(path.join(outDir, file)).size / 1024) });
  console.log(`  ${name}  ${H.toFixed(2)} m  scale ${s.toFixed(3)}  ${Idx.length / 3} tris  arm tilt ${(Math.atan(b) * 57.3).toFixed(0)} deg  legs ±${legX.toFixed(3)}  ${list.at(-1).kb} KB`);
}

const clips = Object.fromEntries(Object.entries(CLIPS).map(([k, c]) => {
  const sp = speeds[c];
  return [k, { clip: c, ...(sp && sp.distance > 0.01 ? { speed: +(sp.distance / sp.duration).toFixed(3), stride: +sp.distance.toFixed(3) } : {}) }];
}));
const manifest = {
  anims: 'anims.glb',
  credit: 'Universal Animation Library by Quaternius',
  licence: 'CC0-1.0',
  source: 'https://quaternius.com/packs/universalanimationlibrary.html',
  clips,
  characters: list.map(({ name, file, height, scale }) => ({ name, file, height, scale })),
};
fs.writeFileSync(path.join(outDir, 'rig.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`\nWrote ${path.relative(root, outDir)}: anims.glb (${Math.round(fs.statSync(path.join(outDir, 'anims.glb')).size / 1024)} KB), ${list.length} characters (${list.reduce((t, c) => t + c.kb, 0)} KB), rig.json`);
