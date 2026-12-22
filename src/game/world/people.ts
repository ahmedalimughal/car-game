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
export function setWalkMatrix(out: Float32Array, index: number, m: THREE.Matrix4, phase: number, amount: number) {
  const e = m.elements;
  const o = index * 16;
  for (let i = 0; i < 16; i++) out[o + i] = e[i];
  out[o + 3] = phase % (Math.PI * 2);
  out[o + 7] = amount;
}

/**
 * Vertex shader walk cycle: legs swing about the hip, arms about the shoulder the other way. The phase and
 * amount (0 standing .. 1 walking) are read from the instance matrix's bottom row, which is then reset so
 * the rest of the shader sees an ordinary transform.
 */
function patchWalk(shader: { vertexShader: string }, normals: boolean) {
  const setup = `mat4 pInst = instanceMatrix;
vec2 pWalk = vec2(pInst[0][3], pInst[1][3]);
pInst[0][3] = 0.0; pInst[1][3] = 0.0; pInst[2][3] = 0.0;
#define instanceMatrix pInst
float pSide = position.x >= 0.0 ? 1.0 : -1.0;
float pSw = sin(pWalk.x) * pWalk.y;
// legs fade out at the crotch so the inside of the thighs doesn't tear apart
float pLeg = _limb.y * smoothstep(0.0, 0.06, abs(position.x));
float wA = pSide * pSw * (pLeg * 0.42 - _limb.x * 0.32);
float wC = cos(wA), wS = sin(wA);
float wPivot = _limb.x > 0.0 ? _limb.z : _limb.w;
// knee: while a leg swings forward the shin folds back so the foot clears the ground
float kY = _limb.w * 0.52;
float kA = 0.85 * max(0.0, -pSide * cos(pWalk.x)) * pWalk.y * pLeg * smoothstep(kY + 0.06, kY - 0.06, position.y);
float kC = cos(kA), kS = sin(kA);
`;
  const move = `vec3 transformed = position;
float kRel = position.y - kY;
transformed.y = kY + kRel * kC - position.z * kS;
transformed.z = kRel * kS + position.z * kC;
float wY = transformed.y - wPivot;
float wZ = transformed.z;
transformed.y = wPivot + wY * wC - wZ * wS;
transformed.z = wY * wS + wZ * wC;
#ifdef USE_ALPHAHASH
  vPosition = vec3( position );
#endif`;
  let vs = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 _limb;');
  if (normals)
    vs = vs.replace(
      '#include <beginnormal_vertex>',
      `${setup}vec3 kN = vec3(normal.x, normal.y * kC - normal.z * kS, normal.y * kS + normal.z * kC);
vec3 objectNormal = vec3(kN.x, kN.y * wC - kN.z * wS, kN.y * wS + kN.z * wC);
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
