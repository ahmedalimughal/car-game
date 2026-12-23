import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * Pedestrian character models: public/models/people/people.glb, made by scripts/add-npcs.mjs
 * (npm run people:add). Each character is a static mesh standing at the origin, facing +z, with a
 * _limb attribute (arm weight, leg weight, shoulder height, hip height) that the walk shader below uses
 * to swing arms and legs. All characters share one texture atlas, so one material.
 */
export interface PeopleManifest {
  file: string;
  credit?: string;
  licence?: string;
  source?: string;
  title?: string;
  characters: { name: string; height: number; tris: number }[];
}

export interface PeopleModels {
  geometries: THREE.BufferGeometry[];
  material: THREE.MeshStandardMaterial;
}

const BASE = import.meta.env.BASE_URL + 'models/people/';

let manifestPromise: Promise<PeopleManifest | null> | null = null;
export function loadPeopleManifest() {
  manifestPromise ??= fetch(BASE + 'people.json', { cache: 'no-cache' })
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<PeopleManifest>) : null))
    .catch(() => null);
  return manifestPromise;
}

let ready: PeopleModels | null = null;
let pending: Promise<PeopleModels | null> | null = null;

/** The loaded characters, or null if they haven't loaded (pedestrians then use the simple built-in figure). */
export function getPeopleModels() {
  return ready;
}

export function loadPeopleModels(): Promise<PeopleModels | null> {
  pending ??= (async () => {
    const manifest = await loadPeopleManifest();
    if (!manifest?.file) return null;
    try {
      const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(BASE + manifest.file);
      const geometries: THREE.BufferGeometry[] = [];
      let map: THREE.Texture | null = null;
      gltf.scene.updateMatrixWorld(true);
      for (const node of [...gltf.scene.children].sort((a, b) => a.name.localeCompare(b.name))) {
        node.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          // bake the node transform (meshopt quantisation stores a scale/offset there); the quantised
          // attributes are normalised integers, so they become floats first or they'd clamp to [-1, 1]
          const g = toFloat(mesh.geometry).applyMatrix4(mesh.matrixWorld);
          if (!g.getAttribute('_limb')) return;
          geometries.push(g);
          map ??= (mesh.material as THREE.MeshStandardMaterial).map;
        });
      }
      if (!geometries.length) return null;
      ready = { geometries, material: walkMaterial(map) };
      return ready;
    } catch (e) {
      console.warn('[people] could not load the pedestrian models; using the built-in figure.', e);
      return null;
    }
  })();
  return pending;
}

/** A copy of the geometry with every attribute as plain floats (meshopt-decoded data may be quantised). */
function toFloat(src: THREE.BufferGeometry) {
  const g = new THREE.BufferGeometry();
  const getters = ['getX', 'getY', 'getZ', 'getW'] as const;
  for (const [name, a] of Object.entries(src.attributes)) {
    const n = a.itemSize;
    const out = new Float32Array(a.count * n);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) out[i * n + c] = a[getters[c]](i);
    g.setAttribute(name, new THREE.BufferAttribute(out, n));
  }
  if (src.index) g.setIndex(src.index.clone());
  return g;
}

/**
 * Writes a pedestrian's instance matrix. The walk cycle rides along in the matrix's bottom row, which an
 * affine transform leaves unused (0, 0, 0, 1): one buffer per mesh to upload each frame instead of two.
 */
/**
 * @param run    0 walking .. 1 running (longer stride, pumping bent arms, forward lean)
 * @param breath -1..1 idle breathing (chest rises and falls while standing)
 */
export function setWalkMatrix(out: Float32Array, index: number, m: THREE.Matrix4, phase: number, amount: number, run = 0, breath = 0) {
  const e = m.elements;
  const o = index * 16;
  for (let i = 0; i < 16; i++) out[o + i] = e[i];
  out[o + 3] = phase % (Math.PI * 2);
  out[o + 7] = amount;
  out[o + 11] = run;
  out[o + 15] = 1 + breath * 0.5;
}

/**
 * Vertex shader gait, a small procedural rig driven by the `_limb` weights baked into each character
 * (arm, leg, shoulder height, hip height). Bottom up: knee and elbow fold, then thigh and upper arm swing
 * about the hip and shoulder, then the upper body twists against the hips and leans into a run, and rises
 * a little with each breath when standing. Phase, amount, run and breath ride in the instance matrix's
 * bottom row, which is then reset so the rest of the shader sees an ordinary transform.
 */
function patchWalk(shader: { vertexShader: string }, normals: boolean) {
  const fns = `
vec3 pRotX(vec3 p, float py, float a) {
  float c = cos(a), s = sin(a), y = p.y - py;
  return vec3(p.x, py + y * c - p.z * s, y * s + p.z * c);
}
vec3 pTwist(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}`;
  const setup = `mat4 pInst = instanceMatrix;
vec4 pWalk = vec4(pInst[0][3], pInst[1][3], pInst[2][3], pInst[3][3] * 2.0 - 2.0);
pInst[0][3] = 0.0; pInst[1][3] = 0.0; pInst[2][3] = 0.0; pInst[3][3] = 1.0;
#define instanceMatrix pInst
float pPh = pWalk.x, pAmt = clamp(pWalk.y, 0.0, 1.0), pRun = clamp(pWalk.z, 0.0, 1.0), pBreath = pWalk.w;
float pSide = position.x >= 0.0 ? 1.0 : -1.0;
float pSin = sin(pPh), pCos = cos(pPh);
float pHip = _limb.w, pSh = _limb.z;
// legs fade out at the crotch so the inside of the thighs doesn't tear apart
float pLeg = _limb.y * smoothstep(0.0, 0.06, abs(position.x));
float pArm = _limb.x;
// upper body: everything from the waist up (arms included) twists and leans with the chest
float pUp = smoothstep(pHip - 0.02, pHip + 0.25 * (pSh - pHip), position.y) * (1.0 - _limb.y);
// thigh (positive = foot back) and upper arm (opposite leg); a run swings further, thighs carried forward
float legA = pSide * pSin * pAmt * (0.42 + 0.3 * pRun) - pAmt * pRun * 0.12;
float armA = -pSide * pSin * pAmt * (0.3 + 0.38 * pRun);
float wA = legA * pLeg + armA * pArm;
float wPivot = pArm > 0.0 ? pSh : pHip;
// knee: folds back while the leg swings through, a little bent through the stance; much more when running
float kY = pHip * 0.52;
float swing = max(0.0, -pSide * pCos);
float kA = pAmt * pLeg * smoothstep(kY + 0.06, kY - 0.06, position.y) * ((0.8 + 0.9 * pRun) * swing + 0.08 + 0.25 * pRun);
// elbow: relaxed bend walking, deeper as the arm comes forward; ~80 degrees and pumping when running
float eY = pSh - 0.58 * (pSh - pHip);
float fwdArm = max(0.0, -armA);
float eA = -pArm * smoothstep(eY + 0.05, eY - 0.05, position.y) * (0.16 + pAmt * (0.12 + 0.6 * fwdArm) + pRun * pAmt * 1.15);
// torso: shoulders turn against the hips, lean into a run
float tw = -pSin * pAmt * (0.09 + 0.07 * pRun) * pUp;
float lean = (0.025 * pAmt + 0.2 * pRun * pAmt) * pUp;
`;
  const move = `vec3 transformed = pRotX(position, kY, kA);
transformed = pRotX(transformed, eY, eA);
transformed = pRotX(transformed, wPivot, wA);
transformed = pRotX(transformed, pHip, lean);
transformed = pTwist(transformed, tw);
transformed.y += pBreath * 0.007 * pUp * (1.0 - pAmt);
#ifdef USE_ALPHAHASH
  vPosition = vec3( position );
#endif`;
  let vs = shader.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 _limb;${fns}`);
  if (normals)
    vs = vs.replace(
      '#include <beginnormal_vertex>',
      `${setup}vec3 objectNormal = pTwist(pRotX(pRotX(pRotX(pRotX(normal, 0.0, kA), 0.0, eA), 0.0, wA), 0.0, lean), tw);
#ifdef USE_TANGENT
  vec3 objectTangent = vec3( tangent.xyz );
#endif`,
    );
  shader.vertexShader = vs.replace('#include <begin_vertex>', (normals ? '' : setup) + move);
}

function walkMaterial(map: THREE.Texture | null) {
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (shader) => patchWalk(shader, true);
  mat.customProgramCacheKey = () => 'people-walk';
  return mat;
}

/** Shadow-pass material: without it the packed bottom row would skew the shadows. */
export const peopleDepthMaterial = (() => {
  let mat: THREE.MeshDepthMaterial | null = null;
  return () => {
    if (mat) return mat;
    mat = new THREE.MeshDepthMaterial();
    mat.onBeforeCompile = (shader) => patchWalk(shader, false);
    mat.customProgramCacheKey = () => 'people-walk-depth';
    return mat;
  };
})();
