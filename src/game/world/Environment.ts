import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { World } from './World';
import { SHADOW_ONLY_LAYER } from '../vehicle/VehicleModel';

export type Weather = 'sunny' | 'cloudy' | 'fog' | 'rain' | 'dust';
export const WEATHER_LABEL: Record<Weather, string> = {
  sunny: 'Sunny', cloudy: 'Cloudy', fog: 'Coastal Fog', rain: 'Monsoon Rain', dust: 'Dusty Haze',
};

interface WeatherParams {
  fog: number;
  fogColor: THREE.Color;
  sun: number;
  turbidity: number;
  rayleigh: number;
  clouds: number;
  rain: number;
  wet: number;
}

const PRESETS: Record<Weather, Omit<WeatherParams, 'fogColor'> & { fogColor: string }> = {
  sunny: { fog: 0.0011, fogColor: '#c8d3dc', sun: 3.1, turbidity: 5, rayleigh: 1.4, clouds: 0.15, rain: 0, wet: 0 },
  cloudy: { fog: 0.0019, fogColor: '#b9c0c6', sun: 1.3, turbidity: 9, rayleigh: 0.8, clouds: 0.85, rain: 0, wet: 0 },
  fog: { fog: 0.0105, fogColor: '#cfd5d8', sun: 0.9, turbidity: 12, rayleigh: 0.6, clouds: 0.6, rain: 0, wet: 0.15 },
  rain: { fog: 0.0055, fogColor: '#7d8790', sun: 0.45, turbidity: 14, rayleigh: 0.4, clouds: 1, rain: 1, wet: 1 },
  dust: { fog: 0.0062, fogColor: '#c4a473', sun: 1.9, turbidity: 18, rayleigh: 2.2, clouds: 0.2, rain: 0, wet: 0 },
};

export class Environment {
  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;
  sky: Sky;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  time = 16.5; // hours
  timeScale = 1 / 60; // game hours per real second (1 game min / s)
  weather: Weather = 'sunny';
  private cur: WeatherParams;
  private rain: THREE.LineSegments;
  private rainPos: Float32Array;
  private clouds: THREE.Mesh;
  /** grey ceiling that closes in under heavy cloud (monsoon / overcast) */
  private overcast: THREE.Mesh;
  private stars: THREE.Points;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envScene = new THREE.Scene();
  private envSky: Sky;
  private lastEnvSun = new THREE.Vector3(0, -2, 0);
  private lastEnvWeather = '';
  private poolLights: THREE.PointLight[] = [];
  private lampsOn = true;
  private sunDir = new THREE.Vector3();
  nightFactor = 0;
  shadowsEnabled: boolean;
  private lightning = 0;
  onThunder?: () => void;
  /** Settings → Graphics → Weather effects (rain particles). Weather itself still changes the world. */
  weatherFx = true;
  /** Accessibility: no lightning flashes (thunder audio remains). */
  flashes = true;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: number) {
    this.scene = scene;
    this.renderer = renderer;
    this.shadowsEnabled = quality >= 1;
    this.sky = new Sky();
    this.sky.scale.setScalar(20000);
    tameSky(this.sky);
    scene.add(this.sky);
    this.envSky = new Sky();
    this.envSky.scale.setScalar(1000);
    tameSky(this.envSky);
    this.envScene.add(this.envSky);

    this.sun = new THREE.DirectionalLight('#fff4e0', 3);
    this.sun.castShadow = this.shadowsEnabled;
    const sm = [1024, 1024, 2048, 4096][quality];
    this.sun.shadow.mapSize.set(sm, sm);
    const ext = [50, 60, 80, 110][quality];
    Object.assign(this.sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 600 });
    // also draw shadow-only proxies (the player car's light shadow caster) into the shadow map
    this.sun.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight('#cfe3ff', '#8a7a5c', 0.9);
    scene.add(this.hemi);
    this.fog = new THREE.FogExp2('#c8d3dc', 0.0012);
    scene.fog = this.fog;
    const p = PRESETS.sunny;
    this.cur = { ...p, fogColor: new THREE.Color(p.fogColor) };

    // rain
    const N = [1500, 3000, 5000, 7000][quality];
    this.rainPos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) this.resetDrop(i, true);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: '#aebdcc', transparent: true, opacity: 0.45 }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    scene.add(this.rain);

    // cloud layer
    this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshBasicMaterial({ map: cloudTexture(), transparent: true, opacity: 0.3, depthWrite: false, fog: false }));
    this.clouds.rotation.x = Math.PI / 2;
    this.clouds.position.y = 700;
    (this.clouds.material as THREE.MeshBasicMaterial).map!.repeat.set(3, 3);
    scene.add(this.clouds);
    {
      const g = new THREE.SphereGeometry(4800, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.55);
      const pos = g.getAttribute('position');
      const col = new Float32Array(pos.count * 3);
      const zen = new THREE.Color('#59616a'), hor = new THREE.Color('#a3abb2'), c = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const el = Math.max(0, pos.getY(i) / 4800);
        c.copy(hor).lerp(zen, Math.pow(el, 0.6));
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this.overcast = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, side: THREE.BackSide, depthWrite: false, fog: false }));
      this.overcast.renderOrder = -1;
      this.overcast.frustumCulled = false;
      scene.add(this.overcast);
    }

    // stars
    const sp = new Float32Array(1500 * 3);
    for (let i = 0; i < 1500; i++) {
      const v = new THREE.Vector3().randomDirection();
      v.y = Math.abs(v.y) + 0.05;
      v.normalize().multiplyScalar(8000);
      sp.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#ffffff', size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    scene.add(this.stars);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    const poolSize = [0, 4, 8, 10][quality];
    for (let i = 0; i < poolSize; i++) {
      const l = new THREE.PointLight('#ffd8a0', 0, 34, 1.6);
      scene.add(l);
      this.poolLights.push(l);
    }

    // Every other streetlamp throws a painted pool of sodium light on the ground (one instanced draw call,
    // no per-pixel lights): this is what lights the roads at night on Low and beyond the real lights' reach.
    this.lampPools = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: glowTexture(), color: '#ffc27a', transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      }),
      LAMP_POOLS,
    );
    this.lampPools.frustumCulled = false;
    this.lampPools.count = 0;
    this.lampPools.renderOrder = 1;
    scene.add(this.lampPools);
  }

  private lampPools: THREE.InstancedMesh;
  private poolsAt = new THREE.Vector3(1e9, 0, 0);

  private updateLampPools(world: World, focus: THREE.Vector3, night: number) {
    const mesh = this.lampPools;
    (mesh.material as THREE.MeshBasicMaterial).opacity = night * 0.85;
    mesh.visible = this.lampsOn;
    if (!this.lampsOn) {
      this.poolsAt.set(1e9, 0, 0);
      return;
    }
    if (this.poolsAt.distanceToSquared(focus) < 12 * 12) return;
    this.poolsAt.copy(focus);
    // the nearest lamps already have real point lights: paint pools under the rest
    const skip = this.poolLights.length;
    const lamps = world.nearbyLamps(focus.x, focus.z, LAMP_POOLS + skip);
    const m = new THREE.Matrix4();
    let n = 0;
    for (let i = skip; i < lamps.length; i++) {
      const v = lamps[i];
      const y = world.groundHeight(v.x, v.z, v.y - 1) + 0.24;
      m.makeScale(32, 1, 32).setPosition(v.x, y, v.z);
      mesh.setMatrixAt(n++, m);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Live graphics changes from Settings. Returns true if the shadow map was switched on/off (materials need a recompile). */
  applyGraphics(g: { shadowMapSize: number; shadowExtent: number; weatherEffects: boolean }) {
    const on = g.shadowMapSize > 0;
    const toggled = on !== this.shadowsEnabled;
    this.shadowsEnabled = on;
    this.sun.castShadow = on;
    if (on && this.sun.shadow.mapSize.x !== g.shadowMapSize) {
      this.sun.shadow.mapSize.set(g.shadowMapSize, g.shadowMapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    const ext = g.shadowExtent;
    Object.assign(this.sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.weatherFx = g.weatherEffects;
    return toggled;
  }

  setWeather(w: Weather) {
    this.weather = w;
  }

  private resetDrop(i: number, anywhere: boolean) {
    const x = (Math.random() - 0.5) * 80, z = (Math.random() - 0.5) * 80;
    const y = anywhere ? Math.random() * 40 : 40;
    this.rainPos.set([x, y, z, x + 0.05, y + 0.7, z], i * 6);
  }

  get hourString() {
    const h = Math.floor(this.time) % 24, m = Math.floor((this.time % 1) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  get phaseLabel() {
    const h = this.time;
    if (h >= 5 && h < 7) return 'Sunrise';
    if (h >= 7 && h < 12) return 'Morning';
    if (h >= 12 && h < 16) return 'Afternoon';
    if (h >= 16 && h < 18.5) return 'Evening';
    if (h >= 18.5 && h < 19.6) return 'Sunset';
    return 'Night';
  }

  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera, world: World) {
    this.time = (this.time + dt * this.timeScale) % 24;
    const target = PRESETS[this.weather];
    const k = Math.min(1, dt * 0.25);
    this.cur.fog += (target.fog - this.cur.fog) * k;
    this.cur.sun += (target.sun - this.cur.sun) * k;
    this.cur.turbidity += (target.turbidity - this.cur.turbidity) * k;
    this.cur.rayleigh += (target.rayleigh - this.cur.rayleigh) * k;
    this.cur.clouds += (target.clouds - this.cur.clouds) * k;
    this.cur.rain += (target.rain - this.cur.rain) * k;
    this.cur.wet += (target.wet - this.cur.wet) * k * 0.6;
    this.cur.fogColor.lerp(new THREE.Color(target.fogColor), k);

    // sun path: rises in the east ~6:15, sets in the west ~18:45 (Karachi, approx.)
    const dayT = (this.time - 6.25) / 12.5; // 0 sunrise .. 1 sunset
    const elev = Math.sin(dayT * Math.PI) * THREE.MathUtils.degToRad(70);
    const az = THREE.MathUtils.clamp(dayT, -0.2, 1.2) * Math.PI; // 0 = east (+x), pi/2 = south (+z), pi = west
    this.sunDir.set(Math.cos(elev) * Math.cos(az), Math.sin(elev), Math.cos(elev) * Math.sin(az));
    this.sunDir.normalize();
    const sunUp = this.sunDir.y;
    const day = THREE.MathUtils.smoothstep(sunUp, -0.08, 0.18);
    this.nightFactor = 1 - THREE.MathUtils.smoothstep(sunUp, -0.12, 0.06);

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.turbidity.value = this.cur.turbidity;
    u.rayleigh.value = this.cur.rayleigh * (0.6 + day * 0.4);
    u.mieCoefficient.value = 0.005 + this.cur.clouds * 0.01;
    u.mieDirectionalG.value = 0.85;
    this.renderer.toneMappingExposure = 0.5 + day * 0.08 + this.nightFactor * 0.5;

    // lights
    const warm = THREE.MathUtils.smoothstep(sunUp, 0.0, 0.35);
    this.sun.color.setRGB(1, 0.62 + warm * 0.35, 0.38 + warm * 0.55);
    // daytime: the sun; at night a cool, dim moon from the opposite side of the sky lights the city
    const moon = this.nightFactor > 0.5;
    const lightDir = moon ? new THREE.Vector3(-this.sunDir.x, Math.max(0.35, -this.sunDir.y), -this.sunDir.z).normalize() : this.sunDir;
    this.sun.intensity = moon ? 1.9 * (1 - this.cur.clouds * 0.4) : this.cur.sun * day;
    if (moon) this.sun.color.set('#a9bcff');
    // snap the shadow camera to a coarse grid so shadow texels do not shimmer while driving
    const snapped = new THREE.Vector3(Math.round(focus.x / 2) * 2, focus.y, Math.round(focus.z / 2) * 2);
    this.sun.position.copy(snapped).addScaledVector(lightDir, 300);
    this.sun.target.position.copy(snapped);
    this.sun.castShadow = this.shadowsEnabled && (day > 0.05 || moon);
    const night = this.nightFactor;
    // modest sky fill by day keeps sun/shadow contrast high; overcast days lean on fill light instead
    // night: the city's own glow (street lights, signs, sky glow) keeps roads and buildings readable
    this.hemi.intensity = 0.2 + day * (0.22 + this.cur.clouds * 0.35) + night * 2.1;
    // a less blue night: dark asphalt barely reflects blue, so a cold fill left the roads black
    this.hemi.color.setRGB(0.55 + day * 0.25, 0.62 + day * 0.25, 0.85 + day * 0.1).lerp(new THREE.Color('#7f88a6'), night * 0.7);
    this.hemi.groundColor.setRGB(0.45 * day + 0.08 + night * 0.2, 0.4 * day + 0.07 + night * 0.16, 0.3 * day + 0.08 + night * 0.11);

    // fog colour follows sky brightness
    const nightFog = new THREE.Color('#161e2b');
    const duskFog = new THREE.Color('#d39a6a');
    const fogC = this.cur.fogColor.clone();
    const dusk = Math.max(0, 1 - Math.abs(sunUp - 0.03) / 0.12) * (1 - this.cur.clouds * 0.6);
    fogC.lerp(duskFog, dusk * 0.5).lerp(nightFog, night * 0.9);
    this.fog.color.copy(fogC);
    this.fog.density = this.cur.fog * (1 + night * 0.4);
    if (this.weather !== 'fog' && this.weather !== 'rain' && this.weather !== 'dust') this.fog.density = Math.max(0.0007, this.fog.density);

    // clouds & stars
    const cm = this.clouds.material as THREE.MeshBasicMaterial;
    // overcast: the cloud deck closes up and turns slate-grey in the monsoon
    cm.opacity = Math.min(0.96, this.cur.clouds * 0.7 + this.cur.rain * 0.3);
    cm.color.setScalar(0.25 + day * 0.75).lerp(new THREE.Color('#4a5058'), this.cur.rain * 0.75);
    cm.map!.offset.x += dt * 0.002;
    this.clouds.position.set(focus.x, 700, focus.z);
    const om = this.overcast.material as THREE.MeshBasicMaterial;
    om.opacity = THREE.MathUtils.clamp((this.cur.clouds - 0.45) * 1.8, 0, 0.92);
    om.color.setScalar(0.15 + day * 0.85);
    this.overcast.visible = om.opacity > 0.01;
    this.overcast.position.copy(camera.position);
    (this.stars.material as THREE.PointsMaterial).opacity = night * (1 - this.cur.clouds) * 0.9;
    this.stars.position.copy(camera.position);

    // rain
    this.rain.visible = this.weatherFx && this.cur.rain > 0.05;
    if (this.cur.rain > 0.05 && Math.random() < dt * 0.04 * this.cur.rain) {
      // lightning during monsoon
      if (this.flashes) this.lightning = 1;
      setTimeout(() => this.onThunder?.(), 600 + Math.random() * 2500);
    }
    if (this.rain.visible) {
      (this.rain.material as THREE.LineBasicMaterial).opacity = this.cur.rain * 0.5;
      const n = this.rainPos.length / 6;
      const fall = 28 * dt;
      for (let i = 0; i < n; i++) {
        const o = i * 6;
        this.rainPos[o + 1] -= fall;
        this.rainPos[o + 4] -= fall;
        if (this.rainPos[o + 1] < 0) this.resetDrop(i, false);
      }
      (this.rain.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      this.rain.position.set(camera.position.x, camera.position.y - 15, camera.position.z);
    }
    if (this.lightning > 0) {
      this.lightning = Math.max(0, this.lightning - dt * 4);
      this.hemi.intensity += this.lightning * 2.5;
    }

    world.setWetness(this.cur.wet);
    world.setNight(night);

    // pooled real lights at nearest streetlamps (night only)
    if (this.poolLights.length) {
      // Lights with zero intensity still cost every pixel: switch the whole pool off by day.
      // (Toggled as a block, with hysteresis, so shader programs only change at dusk/dawn.)
      const want = this.lampsOn ? night > 0.03 : night > 0.08;
      if (want !== this.lampsOn) {
        this.lampsOn = want;
        for (const l of this.poolLights) l.visible = want;
      }
      const lamps = this.lampsOn ? world.nearbyLamps(focus.x, focus.z, this.poolLights.length) : [];
      this.poolLights.forEach((l, i) => {
        const p = lamps[i];
        if (p) {
          l.position.set(p.x, p.y - 0.4, p.z);
          l.intensity = night * 70;
        } else l.intensity = 0;
      });
    } else this.lampsOn = night > 0.05;
    this.updateLampPools(world, focus, night);

    // refresh the environment map when the sun or weather moved noticeably
    if (this.sunDir.distanceTo(this.lastEnvSun) > 0.06 || this.lastEnvWeather !== this.weather) {
      this.lastEnvSun.copy(this.sunDir);
      this.lastEnvWeather = this.weather;
      const eu = this.envSky.material.uniforms;
      for (const key of ['sunPosition', 'turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG'] as const) {
        const v = u[key].value;
        eu[key].value = v instanceof THREE.Vector3 ? v.clone() : v;
      }
      this.envRT?.dispose();
      this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 1000);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = 0.3 + day * (0.2 + this.cur.clouds * 0.2);
    }
  }

  get wetness() {
    return this.cur.wet;
  }
  get rainAmount() {
    return this.cur.rain;
  }

  dispose() {
    this.envRT?.dispose();
    this.pmrem.dispose();
    for (const l of this.poolLights) this.scene.remove(l);
    this.lampPools.geometry.dispose();
    (this.lampPools.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.lampPools.material as THREE.MeshBasicMaterial).dispose();
    this.scene.remove(this.lampPools, this.sky, this.sun, this.hemi, this.rain, this.clouds, this.stars);
  }
}

/**
 * The sky shader's sun disc is hundreds of times brighter than anything else in the frame. Bloom spread
 * that over the whole screen when driving towards a low sun (the road and even the player's car vanished in
 * white), and it blew out reflections. Capped, the disc still reads as pure white.
 */
function tameSky(sky: Sky) {
  const m = sky.material;
  const before = m.fragmentShader;
  m.fragmentShader = before.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor, vec3( 2.5 ) ), 1.0 );');
  if (m.fragmentShader === before) console.warn('[sky] could not cap the sun brightness (three.js Sky shader changed)');
  m.needsUpdate = true;
}

const LAMP_POOLS = 200;

/** Soft round light pool: bright core, long smooth falloff (inverse-square-ish), transparent edge. */
function glowTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  for (let i = 0; i <= 10; i++) {
    const r = i / 10;
    const a = Math.pow(1 - r, 2.2) * (1 / (1 + r * r * 6));
    grad.addColorStop(r, `rgba(255,255,255,${a.toFixed(3)})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function cloudTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, s, s);
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * s, y = Math.random() * s, r = 12 + Math.random() * 40;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.5)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    for (const [dx, dy] of [[0, 0], [s, 0], [-s, 0], [0, s], [0, -s]]) {
      g.save();
      g.translate(dx, dy);
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
