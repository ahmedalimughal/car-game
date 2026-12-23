import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * The player's rigged characters: public/models/people/rig/, made by scripts/add-rig.mjs (npm run people:rig).
 * Each npcNN.glb is a pedestrian character with a fitted Universal Animation Library skeleton; anims.glb holds
 * the library's clips. Any clip plays on any character (bone names match, clips only rotate bones; the pelvis
 * height track is scaled to the character here).
 */
export interface RigClipInfo {
  clip: string;
  /** natural speed (m/s) and distance per cycle, for the locomotion loops */
  speed?: number;
  stride?: number;
}

export interface RigManifest {
  anims: string;
  credit?: string;
  licence?: string;
  source?: string;
  clips: Record<string, RigClipInfo>;
  characters: { name: string; file: string; height: number; scale: number }[];
}

export interface RigCharacter {
  root: THREE.Object3D;
  /** clips by game name (idle, walk, jog, ...), already fitted to this character */
  clips: Map<string, THREE.AnimationClip>;
  info: RigManifest['clips'];
}

const BASE = import.meta.env.BASE_URL + 'models/people/rig/';
const loader = () => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

let manifestP: Promise<RigManifest | null> | null = null;
export function loadRigManifest() {
  manifestP ??= fetch(BASE + 'rig.json', { cache: 'no-cache' })
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<RigManifest>) : null))
    .then((m) => (m?.characters?.length && m.anims ? m : null))
    .catch(() => null);
  return manifestP;
}

let clipsP: Promise<Map<string, THREE.AnimationClip> | null> | null = null;
function loadClips(m: RigManifest) {
  clipsP ??= loader()
    .loadAsync(BASE + m.anims)
    .then((g) => {
      const byName = new Map(g.animations.map((c) => [c.name, c]));
      const out = new Map<string, THREE.AnimationClip>();
      for (const [key, c] of Object.entries(m.clips)) {
        const clip = byName.get(c.clip);
        if (clip) out.set(key, clip);
      }
      return out.has('idle') && out.has('walk') ? out : null;
    })
    .catch((e) => {
      console.warn('[rig] could not load the animations', e);
      return null;
    });
  return clipsP;
}

/** Load character i (wrapped round the list), or null if the rigged set isn't there. */
export async function loadRigCharacter(i: number): Promise<RigCharacter | null> {
  const m = await loadRigManifest();
  if (!m) return null;
  const base = await loadClips(m);
  if (!base) return null;
  const c = m.characters[((i % m.characters.length) + m.characters.length) % m.characters.length];
  try {
    const g = await loader().loadAsync(BASE + c.file);
    const root = g.scene;
    root.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (!sm.isSkinnedMesh) return;
      sm.frustumCulled = false; // the bind-pose bounds don't follow the animation
      const mat = sm.material as THREE.MeshStandardMaterial;
      if (mat.map) mat.map.anisotropy = 4;
    });
    // the clips move the pelvis for a 1.83 m mannequin: scale that to this character
    const clips = new Map<string, THREE.AnimationClip>();
    for (const [key, clip] of base) {
      const cl = clip.clone();
      for (const t of cl.tracks) if (t.name === 'pelvis.position') for (let k = 0; k < t.values.length; k++) t.values[k] *= c.scale;
      if (key === 'idle') relaxStance(cl, root);
      clips.set(key, cl);
    }
    return { root, clips, info: m.clips };
  } catch (e) {
    console.warn('[rig] could not load', c.file, e);
    return null;
  }
}

/**
 * The library's idle stands in a wide, staggered "ready" stance (one foot well behind the other), which on a
 * street reads as frozen mid-step. Pull the hips and legs most of the way back to the rest pose (feet under the
 * hips, knees nearly straight), keeping the clip's upper-body breathing and weight shifts.
 */
function relaxStance(clip: THREE.AnimationClip, root: THREE.Object3D) {
  const pull: Record<string, number> = { pelvis: 0.6, spine_01: 0.3 };
  for (const s of ['l', 'r']) for (const b of ['thigh', 'calf', 'foot', 'ball']) pull[`${b}_${s}`] = 0.6;
  const q = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const t of clip.tracks) {
    const [name, prop] = t.name.split('.');
    const f = pull[name];
    const bone = f && root.getObjectByName(name);
    if (!bone) continue;
    const vals = t.values;
    if (prop === 'quaternion')
      for (let i = 0; i < vals.length; i += 4) q.fromArray(vals, i).slerp(bone.quaternion, f).toArray(vals, i);
    else if (prop === 'position')
      for (let i = 0; i < vals.length; i += 3) v.fromArray(vals, i).lerp(bone.position, f).toArray(vals, i);
  }
}

export function disposeRigCharacter(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      (mat as THREE.MeshStandardMaterial).map?.dispose();
      mat.dispose();
    }
  });
}
