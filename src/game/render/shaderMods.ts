import * as THREE from 'three';

/**
 * Small, cheap shader patches applied to stock Three.js materials through onBeforeCompile.
 * They add world-space variation (so large surfaces never look flat or obviously tiled),
 * wet-road puddles, building weathering and procedural street-level shopfronts.
 */

const NOISE = /* glsl */ `
varying vec3 vKdWorld;
float kdHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float kdNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(kdHash(i), kdHash(i + vec2(1.0, 0.0)), u.x), mix(kdHash(i + vec2(0.0, 1.0)), kdHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float kdFbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { v += a * kdNoise(p); p = p * 2.03 + 1.7; a *= 0.5; } return v * 1.14; }
`;

type Shader = THREE.WebGLProgramParametersWithUniforms;

function worldPos(shader: Shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vKdWorld;')
    .replace('#include <project_vertex>', '#include <project_vertex>\n  vKdWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE);
}

/** Two-scale texture sampling: breaks up tiling of the small detail texture. */
const DETAIL_MAP = /* glsl */ `
#ifdef USE_MAP
  vec3 kdT1 = texture2D(map, vMapUv).rgb;
  vec3 kdT2 = texture2D(map, vMapUv * 0.137 + vec2(0.31, 0.77)).rgb;
  diffuseColor.rgb *= kdT1 * (0.45 + 0.6 * kdT2);
#endif
`;

/** Terrain, parks, sand: world-space macro variation and dry/dusty patches. */
export function groundMod(mat: THREE.MeshStandardMaterial, key: string, dry = 1) {
  mat.onBeforeCompile = (shader) => {
    worldPos(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', DETAIL_MAP)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
  float kdM = kdFbm(vKdWorld.xz * 0.011);
  float kdD = kdFbm(vKdWorld.xz * 0.043 + 13.7);
  diffuseColor.rgb *= 0.7 + 0.6 * kdM;
  diffuseColor.rgb *= 0.86 + 0.28 * kdNoise(vKdWorld.xz * 0.55);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 1.04, 0.74), smoothstep(0.38, 0.72, kdD) * ${dry.toFixed(2)});`,
      );
  };
  mat.customProgramCacheKey = () => 'kd-ground-' + key;
}

export interface RoadUniforms {
  uKdWet: { value: number };
}

/** Asphalt: patch repairs, tyre-polished wear, and puddles that turn mirror-like in the rain. */
export function roadMod(mat: THREE.MeshStandardMaterial, uniforms: RoadUniforms) {
  mat.onBeforeCompile = (shader) => {
    worldPos(shader);
    shader.uniforms.uKdWet = uniforms.uKdWet;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uKdWet;')
      .replace('#include <map_fragment>', DETAIL_MAP)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
  float kdM = kdFbm(vKdWorld.xz * 0.07);
  float kdP = kdFbm(vKdWorld.xz * 0.018 + 5.1);
  float kdPud = smoothstep(0.47, 0.6, kdFbm(vKdWorld.xz * 0.04 + 2.3));
  diffuseColor.rgb *= 0.84 + 0.32 * kdM;
  diffuseColor.rgb *= mix(1.0, 0.72, smoothstep(0.56, 0.6, kdP));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 1.03, 0.95), smoothstep(0.62, 0.66, kdP) * 0.8);
  diffuseColor.rgb *= 1.0 - uKdWet * (0.38 + 0.25 * kdPud);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
  roughnessFactor *= 0.88 + 0.24 * kdM;
  roughnessFactor = mix(roughnessFactor, mix(0.3, 0.025, kdPud), uKdWet);`,
      );
  };
  mat.customProgramCacheKey = () => 'kd-road';
}

export interface FacadeUniforms {
  uKdNight: { value: number };
}

/**
 * Building walls. The ORM texture (bound as roughness+metalness map) carries a wall mask in R:
 * only plaster takes the building tint, glass and frames keep their own colour.
 * Adds ground grime, rain streaks, per-window lighting variation at night and — for
 * apartment/commercial blocks — a procedural ground floor of shop shutters and painted signboards.
 */
export function facadeMod(mat: THREE.MeshStandardMaterial, key: string, uniforms: FacadeUniforms, opts: { shops: boolean; bays: number; cols: number }) {
  mat.onBeforeCompile = (shader) => {
    worldPos(shader);
    shader.uniforms.uKdNight = uniforms.uKdNight;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uKdNight;\n${opts.shops ? '#define KD_SHOPS\n' : ''}#define KD_BAYS ${opts.bays.toFixed(1)}\n#define KD_COLS ${opts.cols.toFixed(1)}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
  float kdWall = texture2D(roughnessMap, vRoughnessMapUv).r;
  vec3 kdTint = vec3(1.0);
#ifdef USE_COLOR
  kdTint = vColor.rgb;
  diffuseColor.rgb *= mix(vec3(1.0), vColor.rgb, kdWall);
#endif
  float kdY = vKdWorld.y;
  vec3 kdShopE = vec3(0.0);
  float kdShop = 0.0;
#ifdef KD_SHOPS
  if (kdY < 3.45) {
    kdShop = 1.0;
    float bu = vMapUv.x * KD_BAYS;
    float bayId = floor(bu);
    float bx = fract(bu);
    float h = kdHash(vec2(bayId * 1.37 + 0.5, dot(kdTint, vec3(17.0, 31.0, 7.0))));
    vec3 col;
    if (kdY > 2.8) {
      // painted signboard band, a different colour per shop, with blocky "lettering"
      vec3 sc = 0.5 + 0.5 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67)));
      sc = mix(sc, vec3(0.85, 0.1, 0.08), step(0.8, h));
      float ly = (kdY - 2.8) / 0.65;
      float cell = floor(bx * 11.0);
      float letters = step(0.18, fract(bx * 11.0)) * step(fract(bx * 11.0), 0.82) * step(0.25, ly) * step(ly, 0.75)
                    * step(0.12, bx) * step(bx, 0.88) * step(0.35, kdHash(vec2(cell, bayId + h * 13.0)));
      col = mix(sc * 0.8, vec3(0.97), letters);
      kdShopE = col * 1.6;
    } else if (kdY > 0.18) {
      if (h > 0.55) {
        // open shop: dim interior with goods, warm light at night
        float shelves = step(0.5, fract(kdY * 3.2)) * 0.25 + kdNoise(vec2(bx * 30.0, kdY * 6.0)) * 0.3;
        col = vec3(0.09, 0.075, 0.06) + vec3(0.25, 0.18, 0.1) * shelves;
        kdShopE = vec3(1.0, 0.72, 0.42) * (0.35 + shelves) * 0.9;
      } else {
        // rolled-down steel shutter
        float corr = 0.78 + 0.22 * sin(kdY * 110.0);
        col = vec3(0.46, 0.48, 0.5) * corr * (0.8 + 0.3 * kdNoise(vec2(bayId, kdY * 2.0)));
        col *= 1.0 - 0.35 * smoothstep(0.6, 0.0, kdY);
      }
    } else {
      col = vec3(0.32, 0.31, 0.29);
    }
    float pillar = step(bx, 0.06) + step(0.94, bx);
    col = mix(col, kdTint * 0.8, pillar);
    kdShopE *= 1.0 - pillar;
    diffuseColor.rgb = col;
  }
#endif
  // ground grime, rain streaks and broad stains
  diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 1.6, kdY));
  float kdStreak = kdNoise(vec2(vMapUv.x * 9.0, kdY * 0.12)) * kdNoise(vec2(vMapUv.x * 23.0, kdY * 0.4));
  diffuseColor.rgb *= 1.0 - kdWall * (1.0 - kdShop) * 0.32 * smoothstep(0.25, 0.7, kdStreak);
  diffuseColor.rgb *= 0.88 + 0.2 * kdFbm(vKdWorld.xz * 0.05 + kdY * 0.03);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, 0.6, kdShop);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `#include <metalnessmap_fragment>
  metalnessFactor = mix(metalnessFactor, 0.35 * (1.0 - step(2.8, kdY)), kdShop);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
  // not every window is lit, and lit ones vary in brightness
  float kdLit = kdHash(floor(vMapUv * vec2(KD_COLS, 2.0)) + floor(vKdWorld.xz * 0.02));
  totalEmissiveRadiance *= step(0.55, kdLit) * (kdLit - 0.2) * (1.0 - kdShop);
  totalEmissiveRadiance += kdShopE * uKdNight;`,
      );
  };
  mat.customProgramCacheKey = () => 'kd-facade-' + key;
}

/**
 * Kerbs along main roads, painted in alternating black and yellow 1 m blocks (uv.x runs along the kerb in
 * metres), faded and dusty.
 */
export function kerbPaintMod(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    worldPos(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      /* glsl */ `#include <color_fragment>
#ifdef USE_MAP
  float kdBlock = step(0.5, fract(vMapUv.x * 0.5));
  vec3 kdPaint = mix(vec3(0.86, 0.66, 0.1), vec3(0.06), kdBlock);
  float kdWorn = smoothstep(0.35, 0.75, kdFbm(vKdWorld.xz * 0.6));
  diffuseColor.rgb = mix(diffuseColor.rgb * kdPaint * 1.6, diffuseColor.rgb, kdWorn * 0.45);
#endif`,
    );
  };
  mat.customProgramCacheKey = () => 'kd-kerb-paint';
}

/** Flat-colour surfaces (roofs, pavements): gentle world-space dirt so they are never uniform. */
export function dirtMod(mat: THREE.MeshStandardMaterial, key: string, scale = 0.05, amount = 0.3) {
  mat.onBeforeCompile = (shader) => {
    worldPos(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      /* glsl */ `#include <color_fragment>
  diffuseColor.rgb *= ${(1 - amount).toFixed(2)} + ${(amount * 2).toFixed(2)} * kdFbm(vKdWorld.xz * ${scale.toFixed(3)});
  diffuseColor.rgb *= 0.9 + 0.2 * kdNoise(vKdWorld.xz * 1.7);`,
    );
  };
  mat.customProgramCacheKey = () => 'kd-dirt-' + key;
}
