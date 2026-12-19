import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Cinematic post-processing chain:
 *   HDR scene (MSAA) → ambient occlusion (ultra) → bloom → [ACES tone map + sRGB + colour grade in one pass].
 * The grade adds contrast, warm highlights / cool shadows, vignette, light chromatic
 * aberration and film grain — the "sun-baked city" look of modern open-world games.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uSat: { value: 1.12 },
    uContrast: { value: 1.1 },
    uWarm: { value: new THREE.Vector3(1.04, 1.0, 0.9) },
    uCool: { value: new THREE.Vector3(0.92, 0.98, 1.06) },
    uVignette: { value: 0.32 },
    uAberration: { value: 0.0007 },
    uGrain: { value: 0.018 },
    uSpeed: { value: 0 },
    uBright: { value: 1 },
    uUserContrast: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uSat, uContrast, uVignette, uAberration, uGrain, uSpeed, uBright, uUserContrast;
    uniform vec2 uRes;
    uniform vec3 uWarm, uCool;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * (uAberration + uSpeed * 0.003) * (0.3 + r2 * 2.0);
      vec3 c;
      c.r = texture2D(tDiffuse, vUv - off).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv + off).b;
      // speed: subtle radial streak towards the edges
      if (uSpeed > 0.01) {
        vec3 acc = c;
        for (int i = 1; i <= 4; i++) acc += texture2D(tDiffuse, vUv - d * float(i) * 0.012 * uSpeed).rgb;
        c = mix(c, acc / 5.0, smoothstep(0.03, 0.2, r2));
      }
      // the renderer injects toneMapping() (ACES, with exposure) and the sRGB encoder for the screen pass
      #ifdef TONE_MAPPING
      c = toneMapping(c);
      #endif
      c = linearToOutputTexel(vec4(c, 1.0)).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      c = (c - 0.5) * uContrast * uUserContrast + 0.5;
      c *= uBright;
      // split toning: warm highlights, cool shadows
      c *= mix(uCool, uWarm, smoothstep(0.15, 0.75, l));
      c *= 1.0 - uVignette * smoothstep(0.08, 0.55, r2);
      c += (hash(vUv * uRes + fract(uTime) * 91.7) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

export interface PostFXOptions {
  msaa: number;
  bloom: boolean;
  ambientOcclusion: boolean;
  motionBlur: boolean;
  grain: boolean;
}

export class PostFX {
  readonly composer: EffectComposer;
  private bloom: UnrealBloomPass | null = null;
  private ao: GTAOPass | null = null;
  private grade: ShaderPass;
  private time = 0;
  readonly opts: PostFXOptions;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, opts: PostFXOptions) {
    this.opts = { ...opts };
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: opts.msaa });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    if (opts.ambientOcclusion) {
      this.ao = new GTAOPass(scene, camera, size.x, size.y);
      this.ao.blendIntensity = 0.85;
      this.ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1, samples: 12 });
      this.composer.addPass(this.ao);
    }
    if (opts.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.12, 0.45, 6.0);
      this.composer.addPass(this.bloom);
    }
    this.grade = new ShaderPass(GradeShader);
    if (!opts.grain) {
      this.grade.uniforms.uGrain.value = 0;
      this.grade.uniforms.uAberration.value = 0;
    }
    this.composer.addPass(this.grade);
  }

  setSize(w: number, h: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    (this.grade.uniforms.uRes.value as THREE.Vector2).set(w * pixelRatio, h * pixelRatio);
  }

  /** night: 0..1, wet: 0..1, speed: 0..1 (normalised) */
  /** User display calibration (Settings → Display). */
  setCalibration(brightness: number, contrast: number) {
    this.grade.uniforms.uBright.value = brightness;
    this.grade.uniforms.uUserContrast.value = contrast;
  }

  /** Desaturate the frame (wrecked / failure states). 0 = normal, 1 = grey. */
  desaturate = 0;

  update(dt: number, night: number, wet: number, speed: number) {
    this.time += dt;
    const u = this.grade.uniforms;
    u.uTime.value = this.time;
    u.uSpeed.value = this.opts.motionBlur ? speed : 0;
    // night: cooler, more saturated neon; rain: desaturated, lower contrast
    u.uSat.value = (1.2 + night * 0.05 - wet * 0.25) * (1 - this.desaturate * 0.85);
    u.uContrast.value = 1.14 + night * 0.04 - wet * 0.06;
    (u.uWarm.value as THREE.Vector3).set(1.05 - wet * 0.04, 1.01, 0.91 + wet * 0.08);
    (u.uCool.value as THREE.Vector3).set(0.96 + wet * 0.02 - night * 0.06, 0.99, 1.03 + night * 0.08);
    u.uVignette.value = 0.3 + night * 0.12;
    if (this.bloom) {
      this.bloom.strength = 0.12 + night * 0.38 + wet * 0.05;
      this.bloom.threshold = 9.0 - night * 8.1;
      this.bloom.radius = 0.45 + night * 0.15;
    }
  }

  render() {
    this.composer.render();
  }

  dispose() {
    this.composer.dispose();
    this.ao?.dispose();
    this.bloom?.dispose();
  }
}
