import * as THREE from 'three';
import { loadMapIndex, type MapIndex } from './world/MapData';
import { World } from './world/World';
import { Environment, WEATHER_LABEL, type Weather } from './world/Environment';
import { TrafficSystem } from './traffic/TrafficSystem';
import { PlayerVehicle } from './vehicle/PlayerVehicle';
import { vehicleById, VEHICLES, type BodyType } from './vehicle/catalog';
import { preloadCarModels } from './vehicle/carModels';
import { loadPeopleModels } from './world/people';
import { CameraRig, CAMERA_LABEL, type CameraMode } from './camera/CameraRig';
import { OnFoot } from './player/OnFoot';
import { Input } from './input/Input';
import { AudioEngine } from './audio/AudioEngine';
import { Navigator, type NavInfo } from './nav/Navigator';
import { MissionSystem, MISSION_INFO, type MissionHud, type MissionType } from './missions/MissionSystem';
import { Store } from './store';
import { PostFX, type PostFXOptions } from './render/PostFX';
import { writeSave, resolveGraphics, bindingsOf, keyLabel, type SaveData, type Quality, type KeyAction, type ResolvedGraphics } from './state/save';

export const FUEL_PRICE = 265; // PKR per litre
export const REPAIR_PRICE_PER_HP = 450; // PKR per health point
export const ROADSIDE_FUEL_PRICE = 1500; // 5 L delivered
export const BODY_LABEL: Record<BodyType, string> = { kei: 'Kei car', hatch: 'Hatchback', sedan: 'Sedan', suv: 'SUV', pickup: 'Pickup', sports: 'Sports' };

export type NoteKind = 'info' | 'good' | 'bad' | 'money' | 'expense' | 'mission' | 'save' | 'warning';

/** A notification in the feed above the minimap. */
export interface Toast {
  id: number;
  text: string;
  kind: NoteKind;
  title?: string;
  amount?: number;
  count: number;
}

interface QueuedNote extends Toast {
  priority: number;
  dwell: number;
  shownAt: number;
}

/** Contextual interaction prompt: only published while the action is actually possible. */
export interface Prompt {
  id: string;
  key?: string; // label of the bound key
  text: string;
  tone?: 'warn' | 'danger';
}

export interface HelpCard {
  id: string;
  title: string;
  text: string;
  keys?: string[];
}

export interface Failure {
  kind: 'flooded' | 'wrecked' | 'fuel';
  title: string;
  text: string;
  action: string;
  cost: number;
  key: string;
}

export interface MissionResult {
  title: string;
  text: string;
  reward: number;
  ok: boolean;
  type?: MissionType;
}

export interface HudState {
  ready: boolean;
  loadingText: string;
  loadProgress: number; // 0..1, real (index, chunks, shader compile)
  loadError: string | null;
  speed: number;
  rpm: number;
  redline: number;
  gear: string;
  automatic: boolean;
  fuel: number; // 0..1
  fuelLitres: number;
  health: number;
  money: number;
  moneyDelta: { id: number; amount: number } | null;
  road: string;
  area: string;
  location: { id: number; area: string; road: string } | null;
  time: string;
  phase: string;
  weather: Weather;
  weatherLabel: string;
  camera: string;
  cameraMode: CameraMode;
  vehicle: { name: string; cls: string };
  nav: NavInfo | null;
  mission: MissionHud | null;
  missionIntro: { id: number; title: string; sub: string } | null;
  signal: { state: string; dist: number } | null;
  toasts: Toast[];
  indicator: string;
  blink: boolean;
  headlights: boolean;
  fps: number;
  paused: boolean;
  mapOpen: boolean;
  prompts: Prompt[];
  help: HelpCard | null;
  failure: Failure | null;
  result: MissionResult | null;
  inWater: boolean;
  speedLimit: number;
  /** the player is out of the car, walking */
  onFoot: boolean;
}

export interface GameOptions {
  container: HTMLElement;
  save: SaveData;
  regionId: string;
  spawn?: { x: number; z: number; heading?: number };
  mission?: MissionType;
  lesson?: string;
  weather?: Weather;
  hour?: number;
}

const QUALITY_INDEX: Record<Quality, number> = { low: 0, medium: 1, high: 2, ultra: 3 };
const NOTE_PRIORITY: Record<NoteKind, number> = { mission: 4, bad: 3, warning: 3, expense: 2, money: 2, good: 2, info: 1, save: 0 };
const MAX_VISIBLE_NOTES = 3;

export class Game {
  readonly store: Store<HudState>;
  renderer!: THREE.WebGLRenderer;
  post: PostFX | null = null;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(65, 1, 0.25, 6000);
  index!: MapIndex;
  world!: World;
  env!: Environment;
  traffic!: TrafficSystem;
  player!: PlayerVehicle;
  /** the player's own character, shown while walking */
  foot!: OnFoot;
  /** out of the car, on foot */
  walking = false;
  rig!: CameraRig;
  input = new Input();
  audio = new AudioEngine();
  nav!: Navigator;
  missions!: MissionSystem;
  save: SaveData;
  readonly regionId: string;
  private opts: GameOptions;
  private raf = 0;
  private last = 0;
  private hudTimer = 0;
  private saveTimer = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 0;
  private noteId = 0;
  private notes: QueuedNote[] = [];
  private disposed = false;
  private quality: number;
  private gfx: ResolvedGraphics;
  private mirrorFrame = 0;
  dynScale = 1;
  private dynTime = 0;
  private dynFrames = 0;
  private resizeObs: ResizeObserver;
  private lowFuelWarned = false;
  private lastMission: { type: MissionType; lesson?: string } | null = null;
  private eventId = 0;
  // location title debounce
  private curArea = '';
  private candArea = '';
  private candSince = 0;
  private areaShownAt = new Map<string, number>();
  // contextual help
  private helpUntil = 0;
  private driveTime = 0;
  private failureDismissed: Failure['kind'] | null = null;

  constructor(opts: GameOptions) {
    this.opts = opts;
    this.save = opts.save;
    this.regionId = opts.regionId;
    this.quality = QUALITY_INDEX[opts.save.settings.quality];
    this.gfx = resolveGraphics(opts.save.settings);
    this.store = new Store<HudState>({
      ready: false, loadingText: 'Loading Karachi…', loadProgress: 0, loadError: null, speed: 0, rpm: 0, redline: 6000, gear: 'N', automatic: true,
      fuel: 1, fuelLitres: 0, health: 100, money: opts.save.money, moneyDelta: null, road: '', area: '', location: null, time: '', phase: '',
      weather: 'sunny', weatherLabel: '', camera: 'Chase', cameraMode: 'chase', vehicle: { name: '', cls: '' }, nav: null, mission: null,
      missionIntro: null, signal: null, toasts: [], indicator: 'off', blink: false, headlights: false, fps: 0, paused: false, mapOpen: false, onFoot: false,
      prompts: [], help: null, failure: null, result: null, inWater: false, speedLimit: 0,
    });
    this.resizeObs = new ResizeObserver(() => this.resize());
  }

  async init() {
    try {
      await this.initInner();
    } catch (e) {
      console.error(e);
      if (!this.disposed) this.store.set({ loadError: e instanceof Error ? e.message : String(e) });
    }
  }

  private async initInner() {
    const q = this.quality;
    const g = this.gfx;
    // MSAA happens in the post-processing render target, not the default framebuffer
    const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    r.setPixelRatio(this.basePixelRatio());
    r.shadowMap.enabled = g.shadowMapSize > 0;
    r.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was removed in three r18x (it fell back to this anyway)
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.55;
    r.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = r;
    this.post = new PostFX(r, this.scene, this.camera, this.postOptions());
    this.opts.container.appendChild(r.domElement);
    r.domElement.style.display = 'block';
    this.resizeObs.observe(this.opts.container);
    this.resize();

    this.store.set({ loadingText: 'Loading OpenStreetMap road network', loadProgress: 0.02 });
    this.index = await loadMapIndex(this.opts.regionId);
    if (this.disposed) return;
    this.store.set({ loadingText: `Indexing ${this.index.roads.length.toLocaleString()} real roads`, loadProgress: 0.1 });
    await nextFrame();
    this.world = new World(this.scene, this.index, q);
    this.world.viewRadius = g.viewRadius;
    this.world.vegetationRadius = g.vegetationRadius;

    this.env = new Environment(this.scene, r, q);
    this.env.time = this.opts.hour ?? this.save.gameTime;
    this.env.setWeather(this.opts.weather ?? 'sunny');
    this.env.onThunder = () => this.audio.thunder();

    // spawn
    const spawn = this.resolveSpawn();
    this.store.set({ loadingText: 'Building city blocks', loadProgress: 0.16 });
    await this.world.preload(spawn.x, spawn.z, 520, (done, total) => {
      if (total > 0) this.store.set({ loadingText: `Building city blocks  ${done}/${total}`, loadProgress: 0.16 + 0.7 * (done / total) });
    });
    if (this.disposed) return;
    // real 3D car models (where the car has one): the player's at full detail, traffic at its lighter detail
    this.store.set({ loadingText: 'Loading car models', loadProgress: 0.86 });
    await preloadCarModels([this.save.selectedCar], 'full');
    await preloadCarModels(VEHICLES.filter((v) => v.body !== 'sports').map((v) => v.id), 'traffic', (done, total) => {
      if (total > 0) this.store.set({ loadingText: `Loading car models  ${done}/${total}` });
    });
    this.store.set({ loadingText: 'Loading people' });
    await loadPeopleModels();
    if (this.disposed) return;
    this.store.set({ loadingText: 'Starting engines', loadProgress: 0.88 });
    await nextFrame();

    this.spawnPlayer(spawn);
    this.foot = new OnFoot(this.scene, this.save.character ?? 0, this.quality >= 1);
    this.rig = new CameraRig(this.camera, r.domElement);
    this.traffic = new TrafficSystem(this.scene, this.world, q);
    this.traffic.density = this.save.settings.trafficDensity;
    this.traffic.events = {
      horn: (x, z, kind) => {
        const d = Math.hypot(x - this.player.physics.x, z - this.player.physics.z);
        const rel = new THREE.Vector3(x, 0, z).sub(this.camera.position).normalize();
        const right = new THREE.Vector3().crossVectors(this.camera.getWorldDirection(new THREE.Vector3()), new THREE.Vector3(0, 1, 0)).normalize();
        this.audio.horn(kind, Math.max(0.02, 0.22 * (1 - d / 100)), 0.2 + Math.random() * 0.4, rel.dot(right));
      },
      playerHitVehicle: (speed) => {
        if (speed > 4) this.notify(['Oye! Dekh ke chalao!', 'Bhai sahab, ye kya kiya?', 'Insurance hai na?'][Math.floor(Math.random() * 3)], 'bad');
      },
      redLightViolation: () => {
        this.save.stats.fines++;
        this.addMoney(-500, 'e-Challan · red light violation');
        this.missions.notifyRedLight();
      },
    };
    this.nav = new Navigator(this.scene, this.world);
    this.nav.setShowOnRoad(this.save.settings.routeOnRoad);
    this.nav.onArrive = () => {
      if (!this.missions.active) {
        this.notify(this.nav.destination?.label ?? 'Destination', 'good', { title: 'Arrived' });
        this.audio.chime(true);
        this.nav.clear();
      }
    };
    this.missions = new MissionSystem(this.scene, this.world, this.nav, {
      pay: (a, reason) => this.addMoney(a, reason),
      toast: (t, k) => this.notify(t, k === 'good' ? 'mission' : k),
      complete: (type, reward, extra) => this.onMissionComplete(type, reward, extra),
      failed: (type, reason) => {
        this.audio.chime(false);
        this.save.stats.failed++;
        this.record(type, false, 0, reason);
        this.store.set({ result: { title: `${MISSION_INFO[type].title} failed`, text: reason, reward: 0, ok: false, type } });
      },
    });
    this.audio.setVehicle(this.player.spec.cylinders, !!this.player.spec.diesel);
    this.applySettings();

    // warm-up frame so shaders compile before the first visible frame
    this.store.set({ loadingText: 'Compiling shaders', loadProgress: 0.92 });
    await nextFrame();
    this.env.update(0.016, new THREE.Vector3(spawn.x, 0, spawn.z), this.camera, this.world);
    this.rig.update(0.016, this.player, this.world);
    r.compile(this.scene, this.camera);

    if (this.opts.mission) this.startMission(this.opts.mission, this.opts.lesson);
    this.store.set({ ready: true, loadProgress: 1, vehicle: { name: this.player.spec.name, cls: BODY_LABEL[this.player.spec.body] } });
    this.last = performance.now();
    this.loop();
  }

  private resolveSpawn() {
    const s = this.opts.spawn ?? this.save.lastPos ?? (() => {
      const sv = this.index.landmarks.find((l) => /teen talwar/i.test(l.n)) ?? this.index.landmarks[0];
      return { x: sv.x, z: sv.z };
    })();
    return this.snapToRoad(s.x, s.z, (s as { heading?: number }).heading);
  }

  /** Find a road near the point and return a position in the left lane, heading along traffic. */
  snapToRoad(x: number, z: number, preferHeading?: number) {
    const net = this.world.network;
    const h = net.nearest(x, z, 400, (r) => r.t <= 6 && !r.br) ?? net.nearest(x, z, 2000);
    if (!h) return { x, z, heading: preferHeading ?? 0 };
    const r = net.roads[h.road];
    const A = r.p[h.seg], B = r.p[h.seg + 1];
    let ax = net.nodeX[A], az = net.nodeZ[A], bx = net.nodeX[B], bz = net.nodeZ[B];
    let heading = Math.atan2(bx - ax, bz - az);
    if (!r.o && preferHeading !== undefined && Math.cos(heading - preferHeading) < 0) {
      [ax, az, bx, bz] = [bx, bz, ax, az];
      heading += Math.PI;
    }
    const t = Math.max(0.15, Math.min(0.85, h.t));
    const L = Math.hypot(bx - ax, bz - az) || 1;
    const ux = (bx - ax) / L, uz = (bz - az) / L;
    const lane = r.o ? r.w / 2 - r.w / r.l / 2 : r.w / 4;
    return { x: ax + (bx - ax) * t + uz * lane, z: az + (bz - az) * t - ux * lane, heading };
  }

  /** Where the player is: the car, or the person walking. */
  get focus() {
    if (this.walking) return { x: this.foot.x, y: this.foot.y, z: this.foot.z, heading: this.foot.heading, speed: this.foot.speed };
    const p = this.player.physics;
    return { x: p.x, y: p.y, z: p.z, heading: p.heading, speed: p.speed };
  }

  /** Spots beside the car where the driver can step out: driver's door first (right-hand drive), then round it. */
  private doorSpots() {
    const p = this.player.physics, spec = this.player.spec;
    const seat = this.player.mesh.parts.driverSeat;
    const side = seat.x === 0 ? -1 : Math.sign(seat.x);
    const c = Math.cos(p.heading), s = Math.sin(p.heading);
    // local (x across, z forward) → world, matching the car's rotation.y = heading
    const at = (lx: number, lz: number) => ({ x: p.x + lx * c + lz * s, z: p.z - lx * s + lz * c, lx });
    const w = spec.width / 2 + 0.5;
    return [at(side * w, seat.z), at(-side * w, seat.z), at(0, -spec.length / 2 - 0.6), at(0, spec.length / 2 + 0.6), at(side * w, seat.z - 1.2), at(-side * w, seat.z - 1.2)];
  }

  /** Close enough to the car to get in? */
  nearCar() {
    if (!this.walking) return false;
    const p = this.player.physics;
    return Math.hypot(this.foot.x - p.x, this.foot.z - p.z) < this.player.spec.length / 2 + 1.4 && Math.abs(this.foot.y - p.y) < 2;
  }

  /** Get out of the car (it must be almost stopped) next to the driver's door. */
  exitCar() {
    if (this.walking) return;
    const p = this.player.physics;
    if (Math.abs(p.speed) > 2.5) return this.notify('Slow down to get out', 'info');
    if (this.player.inWater) return this.notify("You can't get out in the water", 'bad');
    const spot = this.doorSpots().find((s) => OnFoot.clear(this.world, s.x, s.z));
    if (!spot) return this.notify('No room to open a door here', 'info');
    this.walking = true;
    p.engineOn = false;
    p.u = p.v = 0;
    this.player.indicator = 'off';
    // step away from the car, facing outwards
    this.foot.spawn(spot.x, spot.z, p.heading + (spot.lx > 0 ? Math.PI / 2 : spot.lx < 0 ? -Math.PI / 2 : 0), this.world);
    this.rig.beginFoot(p.heading);
    this.store.set({ onFoot: true, prompts: [] });
  }

  /** Back behind the wheel. `force` skips the distance check (teleports, car changes). */
  enterCar(force = false) {
    if (!this.walking) return;
    if (!force && !this.nearCar()) return;
    this.walking = false;
    this.foot.hide();
    const p = this.player.physics;
    p.engineOn = p.fuel > 0 && p.health > 0 && !this.player.inWater;
    this.rig.endFoot();
    this.store.set({ onFoot: false, prompts: [] });
  }

  setCharacter(i: number) {
    this.save.character = i;
    this.foot?.setCharacter(i);
  }

  private spawnPlayer(spawn: { x: number; z: number; heading: number }) {
    if (this.walking) this.enterCar(true);
    const carId = this.save.selectedCar;
    const spec = vehicleById(carId);
    const owned = this.save.owned[carId];
    if (this.player) this.player.dispose();
    this.player = new PlayerVehicle(this.scene, spec, owned.custom, this.quality);
    const p = this.player.physics;
    p.place(spawn.x, spawn.z, spawn.heading, this.world.groundHeight(spawn.x, spawn.z, 50));
    p.fuel = owned.fuel;
    p.health = owned.health;
    p.automatic = this.save.settings.transmission === 'auto';
    this.player.headlightsOn = this.env.nightFactor > 0.5;
    this.player.onImpact = (e) => {
      this.audio.impact(e.speed);
      this.rig?.addShake(Math.min(1, e.speed / 15));
      this.missions?.notifyImpact(e.speed);
    };
  }

  private postOptions(): PostFXOptions {
    const g = this.gfx;
    const s = this.save.settings;
    return { msaa: g.msaa, bloom: g.bloom, ambientOcclusion: g.ambientOcclusion, motionBlur: g.motionBlur && !s.reducedMotion, grain: this.quality > 0 && !s.reducedMotion };
  }

  /** Apply every setting that can change live. Called on start and whenever Settings change. */
  applySettings() {
    const s = this.save.settings;
    this.gfx = resolveGraphics(s);
    const g = this.gfx;
    this.audio.setVolumes(s.masterVolume, s.sfxVolume, s.vehicleVolume, s.ambientVolume);
    this.input.setBindings(bindingsOf(s));
    if (this.player) this.player.physics.automatic = s.transmission === 'auto';
    if (this.traffic) this.traffic.density = s.trafficDensity;
    this.nav?.setShowOnRoad(s.routeOnRoad);
    if (this.rig) {
      this.rig.sensitivity = s.mouseSensitivity;
      this.rig.reducedMotion = s.reducedMotion;
    }
    if (this.world) {
      this.world.viewRadius = g.viewRadius;
      this.world.vegetationRadius = g.vegetationRadius;
    }
    if (this.renderer && this.env) {
      this.env.flashes = !s.reducedMotion;
      this.env.applyGraphics(g);
      const on = g.shadowMapSize > 0;
      if (this.renderer.shadowMap.enabled !== on) {
        this.renderer.shadowMap.enabled = on;
        // materials bake the shadow-map define into their programs
        this.scene.traverse((o) => {
          const m = (o as THREE.Mesh).material;
          if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
          else if (m) m.needsUpdate = true;
        });
      }
    }
    if (this.renderer && this.post) {
      const want = this.postOptions();
      const o = this.post.opts;
      if (o.msaa !== want.msaa || o.bloom !== want.bloom || o.ambientOcclusion !== want.ambientOcclusion || o.grain !== want.grain) {
        this.post.dispose();
        this.post = new PostFX(this.renderer, this.scene, this.camera, want);
      } else o.motionBlur = want.motionBlur;
      this.post.setCalibration(s.brightness, s.contrast);
      if (s.dynamicResolution === false) this.dynScale = 1;
      this.renderer.setPixelRatio(this.basePixelRatio());
      this.resize();
    }
  }

  private renderFrame(dt: number) {
    if (!this.post) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const kmh = this.player ? Math.abs(this.player.physics.u) * 3.6 : 0;
    const speedFx = this.rig?.mode === 'chase' || this.rig?.mode === 'bonnet' ? THREE.MathUtils.clamp((kmh - 90) / 110, 0, 1) : 0;
    const f = this.store.get().failure;
    this.post.desaturate += ((f ? 1 : 0) - this.post.desaturate) * Math.min(1, dt * 2.5);
    this.post.update(dt, this.env?.nightFactor ?? 0, this.world?.wetness ?? 0, speedFx);
    this.post.render();
  }

  private basePixelRatio() {
    return Math.min(window.devicePixelRatio, this.gfx.pixelRatioCap) * this.gfx.renderScale * this.dynScale;
  }

  /** Dynamic resolution: keep the frame rate up on integrated GPUs by trading a little sharpness. */
  private updateDynamicResolution(dt: number) {
    this.dynTime += dt;
    this.dynFrames++;
    if (this.dynTime < 2.5) return;
    const fps = this.dynFrames / this.dynTime;
    this.dynTime = 0;
    this.dynFrames = 0;
    // with a 30 FPS cap the target follows the cap
    const target = this.save.settings.fpsLimit === 30 ? 29 : 50;
    let s = this.dynScale;
    if (fps < target - 6 && s > 0.6) s = Math.max(0.6, +(s - 0.1).toFixed(2));
    else if (fps > target + 8 && s < 1) s = Math.min(1, +(s + 0.1).toFixed(2));
    if (s !== this.dynScale) {
      this.dynScale = s;
      this.renderer.setPixelRatio(this.basePixelRatio());
      this.resize();
    }
  }

  private resize() {
    if (!this.renderer) return;
    const w = this.opts.container.clientWidth, h = this.opts.container.clientHeight;
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h, this.renderer.getPixelRatio());
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    // the paused frame is not re-rendered every frame, so redraw it once after a resize
    if (this.store.get().paused && this.player) this.renderFrame(0);
  }

  // ───────────────────────── notifications ─────────────────────────

  /** Queue a notification. Identical messages merge (×2) instead of stacking. */
  notify(text: string, kind: NoteKind = 'info', o: { title?: string; amount?: number; dwell?: number } = {}) {
    const dup = this.notes.find((n) => n.text === text && n.kind === kind && n.title === o.title);
    if (dup) {
      dup.count++;
      if (dup.shownAt) dup.shownAt = performance.now();
      this.publishNotes();
      return;
    }
    this.notes.push({ id: ++this.noteId, text, kind, title: o.title, amount: o.amount, count: 1, priority: NOTE_PRIORITY[kind], dwell: o.dwell ?? (kind === 'save' ? 1800 : 4200), shownAt: 0 });
    // low-priority backlog never grows unbounded
    if (this.notes.length > 12) this.notes = this.notes.filter((n, i) => n.shownAt || n.priority > 1 || i > this.notes.length - 6);
    this.tickNotes(performance.now(), true);
  }

  /** Backwards-compatible alias. */
  toast(text: string, kind: 'info' | 'good' | 'bad' = 'info') {
    this.notify(text, kind);
  }

  private tickNotes(now: number, force = false) {
    let changed = force;
    const before = this.notes.length;
    this.notes = this.notes.filter((n) => !n.shownAt || now - n.shownAt < n.dwell);
    if (this.notes.length !== before) changed = true;
    let visible = this.notes.filter((n) => n.shownAt).length;
    if (visible < MAX_VISIBLE_NOTES) {
      const waiting = this.notes.filter((n) => !n.shownAt).sort((a, b) => b.priority - a.priority || a.id - b.id);
      for (const n of waiting) {
        if (visible >= MAX_VISIBLE_NOTES) break;
        n.shownAt = now;
        visible++;
        changed = true;
      }
    }
    if (changed) this.publishNotes();
  }

  private publishNotes() {
    this.store.set({
      toasts: this.notes.filter((n) => n.shownAt).map(({ id, text, kind, title, amount, count }) => ({ id, text, kind, title, amount, count })),
    });
  }

  /** Earn (positive) or spend (negative) money. Every change appears in the feed and in the cash delta. */
  addMoney(amount: number, reason: string) {
    amount = Math.round(amount);
    if (!amount) return;
    const before = this.save.money;
    this.save.money = Math.max(0, this.save.money + amount);
    const real = this.save.money - before;
    if (real > 0) {
      this.save.stats.earnings += real;
      this.notify(reason, 'money', { amount: real });
    } else if (real < 0) {
      this.save.stats.spent += -real;
      this.notify(reason, 'expense', { amount: real });
    }
    this.store.set({ money: this.save.money, moneyDelta: { id: ++this.eventId, amount: real } });
    this.persist();
  }

  private record(type: MissionType, ok: boolean, reward: number, detail: string) {
    this.save.history.unshift({ type, title: MISSION_INFO[type].title, ok, reward, detail, at: Date.now() });
    if (this.save.history.length > 40) this.save.history.length = 40;
  }

  private onMissionComplete(type: MissionType, reward: number, extra?: { lesson?: string; time?: number; key?: string }) {
    this.audio.chime(true);
    this.save.stats.missions++;
    if (type === 'taxi') this.save.stats.taxiFares++;
    if (type === 'delivery') this.save.stats.deliveries++;
    let text = 'Shabash! Well driven.';
    if (type === 'school' && extra?.lesson) {
      if (this.save.school[extra.lesson]) {
        reward = 0;
        text = 'Lesson passed again — practice makes perfect.';
      } else {
        this.save.school[extra.lesson] = true;
        text = 'Lesson passed. Certificate updated.';
      }
    }
    if (type === 'timetrial' && extra?.key && extra.time) {
      const best = this.save.stats.bestTimes[extra.key];
      if (!best || extra.time < best) {
        this.save.stats.bestTimes[extra.key] = extra.time;
        text = `New best time: ${extra.time.toFixed(1)} s`;
      } else text = `Time: ${extra.time.toFixed(1)} s (best ${best.toFixed(1)} s)`;
    }
    if (reward > 0) this.addMoney(reward, MISSION_INFO[type].title);
    this.record(type, true, reward, text);
    this.persist();
    this.store.set({ result: { title: `${MISSION_INFO[type].title} complete`, text, reward, ok: true, type } });
  }

  startMission(type: MissionType, lesson?: string) {
    if (type === 'coastal') {
      this.env.setWeather('sunny');
      if (this.env.time < 17 || this.env.time > 19) this.env.time = 17.6;
    }
    this.lastMission = { type, lesson };
    this.missions.start(type, this.player, { lesson });
    const info = MISSION_INFO[type];
    this.store.set({ missionIntro: { id: ++this.eventId, title: info.title, sub: info.desc }, result: null });
  }

  get canRetry() {
    return !!this.lastMission;
  }

  retryMission() {
    if (!this.lastMission) return;
    this.store.set({ result: null });
    this.startMission(this.lastMission.type, this.lastMission.lesson);
  }

  abandonMission() {
    if (!this.missions.active) return;
    const t = this.missions.active;
    this.missions.cancel(true);
    this.record(t, false, 0, 'Abandoned');
    this.notify(`${MISSION_INFO[t].title} abandoned`, 'warning');
  }

  setDestination(x: number, z: number, label: string) {
    const p = this.player.physics;
    this.nav.setDestination(x, z, label, { x: p.x, z: p.z, heading: p.heading });
    this.notify(label, 'info', { title: 'Waypoint set' });
  }

  clearDestination() {
    if (this.missions.active) return;
    this.nav.clear();
  }

  setPaused(paused: boolean) {
    this.store.set({ paused, mapOpen: paused ? this.store.get().mapOpen : false });
    this.input.enabled = !paused;
    if (paused) this.audio.suspend();
    else {
      this.audio.start();
      this.input.consume(); // drop keys pressed while the menu was open
      this.last = performance.now();
    }
  }

  /** The map lives in the pause menu (MAP tab). */
  setMapOpen(open: boolean) {
    this.store.set({ mapOpen: open });
    if (open && !this.store.get().paused) this.setPaused(true);
    if (!open) this.setPaused(false);
  }

  dismissResult() {
    this.store.set({ result: null });
  }

  dismissHelp() {
    this.helpUntil = 0;
    this.store.set({ help: null });
  }

  dismissFailure() {
    const f = this.store.get().failure;
    if (f) this.failureDismissed = f.kind;
    this.store.set({ failure: null });
  }

  /** R / recovery: back on the road. Out of fuel → roadside delivery (5 L); wrecked → mistri. */
  resetVehicle() {
    const p = this.player.physics;
    if (p.health <= 0) return this.recoverWreck();
    const s = this.snapToRoad(p.x, p.z, p.heading);
    p.place(s.x, s.z, s.heading, this.world.groundHeight(s.x, s.z, p.y + 2));
    p.engineOn = true;
    if (p.fuel < 0.5) {
      p.fuel = 5;
      this.addMoney(-ROADSIDE_FUEL_PRICE, 'Roadside help · 5 L fuel delivered');
    } else this.notify('Vehicle recovered to the road', 'info');
    this.failureDismissed = null;
    this.store.set({ failure: null });
  }

  /** A wrecked car is towed back to the road and patched up with what the player can afford (minimum 15%). */
  private recoverWreck() {
    const p = this.player.physics;
    const s = this.snapToRoad(p.x, p.z, p.heading);
    p.place(s.x, s.z, s.heading, this.world.groundHeight(s.x, s.z, p.y + 2));
    const afford = Math.floor(this.save.money / REPAIR_PRICE_PER_HP);
    const hp = Math.min(100, Math.max(15, afford));
    const cost = Math.min(afford, hp) * REPAIR_PRICE_PER_HP;
    p.health = hp;
    p.engineOn = true;
    this.player.repairVisuals();
    if (cost > 0) this.addMoney(-cost, `Mistri repair · ${hp}% condition`);
    else this.notify('The mistri patched it up for free — drive carefully', 'warning');
    this.failureDismissed = null;
    this.store.set({ failure: null });
  }

  teleport(x: number, z: number) {
    if (this.walking) this.enterCar(true);
    const s = this.snapToRoad(x, z);
    this.world.update(s.x, s.z, true);
    this.player.physics.place(s.x, s.z, s.heading, this.world.groundHeight(s.x, s.z, 50));
  }

  /** Nearest petrol station within `r` metres. */
  nearbyFuel(r = 22) {
    const p = this.player.physics;
    return this.world.fuelStations.find((f) => Math.hypot(f.x - p.x, f.z - p.z) < r);
  }

  refuel() {
    const p = this.player.physics;
    const need = this.player.spec.tank - p.fuel;
    const afford = Math.min(need, this.save.money / FUEL_PRICE);
    if (afford < 0.5) return this.notify(need < 0.5 ? 'Tank already full' : 'Not enough money for fuel', need < 0.5 ? 'info' : 'bad');
    p.fuel += afford;
    p.engineOn = true;
    this.addMoney(-Math.round(afford * FUEL_PRICE), `Refuelled ${afford.toFixed(1)} L`);
  }

  repair() {
    const p = this.player.physics;
    const need = 100 - p.health;
    const cost = Math.round(need * REPAIR_PRICE_PER_HP);
    if (need < 1) return this.notify('No repairs needed', 'info');
    if (this.save.money < cost) return this.notify(`Repair costs Rs ${cost.toLocaleString()} — not enough money`, 'bad');
    p.health = 100;
    this.player.repairVisuals();
    this.addMoney(-cost, 'Repaired at the mistri');
  }

  persist() {
    const p = this.player?.physics;
    if (p) {
      const owned = this.save.owned[this.save.selectedCar];
      owned.fuel = p.fuel;
      owned.health = p.health;
      owned.odometer += p.odometer / 1000;
      this.save.stats.distanceKm += p.odometer / 1000;
      p.odometer = 0;
      if (!this.player.inWater) this.save.lastPos = { x: p.x, z: p.z, heading: p.heading };
      this.save.gameTime = this.env.time;
    }
    writeSave(this.save);
  }

  /** Label of the key currently bound to an action. */
  keyFor(a: KeyAction) {
    return keyLabel(bindingsOf(this.save.settings)[a]);
  }

  private handleActions() {
    const acts = this.input.consume();
    const p = this.player.physics;
    for (const a of acts) {
      // on foot only the map, pause, lights and getting back in mean anything
      if (this.walking && a !== 'map' && a !== 'pause' && a !== 'interact' && a !== 'lights') continue;
      switch (a) {
        case 'camera':
          this.rig.next();
          break;
        case 'lights':
          this.player.headlightsOn = !this.player.headlightsOn;
          break;
        case 'indicatorLeft':
          this.player.indicator = this.player.indicator === 'left' ? 'off' : 'left';
          break;
        case 'indicatorRight':
          this.player.indicator = this.player.indicator === 'right' ? 'off' : 'right';
          break;
        case 'hazard':
          this.player.indicator = this.player.indicator === 'hazard' ? 'off' : 'hazard';
          break;
        case 'map':
          this.setMapOpen(true);
          break;
        case 'pause':
          this.setPaused(true);
          break;
        case 'reset':
          this.resetVehicle();
          break;
        case 'transmission':
          p.automatic = !p.automatic;
          this.save.settings.transmission = p.automatic ? 'auto' : 'manual';
          if (p.automatic && p.gear === 0) p.gear = 1;
          this.notify(p.automatic ? 'Automatic transmission' : `Manual transmission — ${this.keyFor('shiftUp')} / ${this.keyFor('shiftDown')} to shift`, 'info');
          break;
        case 'interact':
          // F: at a petrol pump with something to buy it refuels; otherwise it gets you out / back in
          if (this.walking) this.enterCar();
          else if (this.nearbyFuel() && p.speed < 1 && (this.player.spec.tank - p.fuel >= 0.5 || p.health < 99)) {
            this.refuel();
            if (p.health < 99) this.repair();
          } else this.exitCar();
          break;
      }
      if (a === 'map' || a === 'pause') break;
    }
    return acts;
  }

  private lastFrameAt = 0;

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const st = this.store.get();
    if (st.paused) {
      // the last frame stays on the canvas; nothing is simulated or rendered while a menu is open
      this.last = now;
      this.input.consume();
      return;
    }
    const limit = this.save.settings.fpsLimit;
    if (limit && now - this.lastFrameAt < 1000 / limit - 1.5) return;
    this.lastFrameAt = now;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime > 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
    const acts = this.handleActions();
    if (this.store.get().paused) return;
    const raw = this.input.read(dt);
    const p = this.player.physics;
    // turn indicators self-cancel after the turn (like a real stalk)
    if ((this.player.indicator === 'left' || this.player.indicator === 'right') && Math.abs(p.steerAngle) > 0.25) this.indicatorTurned = true;
    if (this.indicatorTurned && Math.abs(p.steerAngle) < 0.05) {
      this.player.indicator = 'off';
      this.indicatorTurned = false;
    }
    const walking = this.walking;
    // a parked car: no throttle, handbrake on
    const drive = walking ? { throttle: 0, brake: 0, steer: 0, handbrake: true } : raw;
    this.player.update(dt, { ...drive, shiftUp: !walking && acts.has('shiftUp'), shiftDown: !walking && acts.has('shiftDown') }, this.world, this.traffic, this.save.settings.steeringSensitivity, this.env.nightFactor);
    if (walking) {
      const car = this.player;
      this.foot.update(dt, this.input.readFoot(), this.rig.footYaw, this.world, (x, z, r, y, out) => {
        // the parked car is solid
        out.x = x;
        out.z = z;
        if (Math.abs(y - car.physics.y) < 2)
          for (const c of car.circles()) {
            const dx = out.x - c.x, dz = out.z - c.z;
            const d = Math.hypot(dx, dz);
            if (d < c.r + r && d > 1e-4) {
              out.x += (dx / d) * (c.r + r - d);
              out.z += (dz / d) * (c.r + r - d);
            }
          }
        this.traffic.pushPerson(out.x, out.z, r, y, out);
      });
    }
    const f = this.focus;
    this.world.update(f.x, f.z);
    // traffic reacts to the player: a car to follow, or a person to stop for
    this.traffic.update(
      dt,
      walking
        ? { x: f.x, z: f.z, y: f.y, heading: f.heading, speed: f.speed, length: 0.6, width: 0.6 }
        : { x: p.x, z: p.z, y: p.y, heading: p.heading, speed: p.speed, length: this.player.spec.length, width: this.player.spec.width },
      this.env.nightFactor,
    );
    this.nav.update(dt, f.x, f.z, f.heading);
    this.missions.update(dt, this.player, this.player.indicator);
    this.rig.lookBack = this.input.lookBack;
    if (walking) this.rig.updateFoot(dt, f, this.world);
    else this.rig.update(dt, this.player, this.world);
    this.env.update(dt, new THREE.Vector3(f.x, f.y, f.z), this.camera, this.world);
    if (this.env.nightFactor > 0.6 && !this.player.headlightsOn && !this.autoLightsDone) {
      this.player.headlightsOn = true;
      this.autoLightsDone = true;
    }
    if (this.env.nightFactor < 0.3) this.autoLightsDone = false;

    // audio
    this.audio.setPlayerHorn(!walking && this.input.hornHeld);
    const sd = this.world.terrainSd(f.x, f.z);
    this.audio.update(dt, {
      rpm: p.rpm, throttle: p.throttleApplied, speed: p.speed, skid: p.skid, gear: p.gear, engineOn: p.engineOn && p.fuel > 0,
      interior: !walking && this.rig.mode === 'cockpit', rain: this.env.rainAmount, seaDist: Math.max(0, sd), night: this.env.nightFactor,
    });

    // fuel warnings
    if (p.fuel > 0 && p.fuel / this.player.spec.tank < 0.12 && !this.lowFuelWarned) {
      this.notify('Fuel low — petrol pumps are marked on the minimap', 'warning');
      this.lowFuelWarned = true;
    } else if (p.fuel / this.player.spec.tank > 0.2) this.lowFuelWarned = false;

    // stats
    this.save.stats.playSeconds += dt;
    const kmh = Math.abs(p.kmh);
    if (kmh > this.save.stats.topSpeed) this.save.stats.topSpeed = kmh;
    if (kmh > 3 && !walking) this.driveTime += dt;

    // rear-view mirror (cockpit only, high quality)
    if (!walking && this.rig.mode === 'cockpit' && this.save.settings.mirrors && this.quality >= 2 && ++this.mirrorFrame % 2 === 0) {
      const cp = this.player.cockpit;
      cp.mirrorMesh.visible = false;
      this.renderer.setRenderTarget(cp.mirrorTarget);
      this.renderer.render(this.scene, cp.mirrorCamera);
      this.renderer.setRenderTarget(null);
      cp.mirrorMesh.visible = true;
    }
    this.renderFrame(dt);
    if (this.save.settings.dynamicResolution !== false) this.updateDynamicResolution(dt);

    this.hudTimer += dt;
    if (this.hudTimer > 1 / 15) {
      this.hudTimer = 0;
      this.publishHud(now);
    }
    this.saveTimer += dt;
    if (this.saveTimer > 20) {
      this.saveTimer = 0;
      this.persist();
      this.notify('Progress saved', 'save');
    }
  };
  private indicatorTurned = false;
  private autoLightsDone = false;

  /** First-time contextual help (top-left). Each card shows once per save, only when relevant. */
  private updateHelp(now: number) {
    const s = this.save;
    if (!s.settings.tutorials) return;
    const cur = this.store.get().help;
    if (cur) {
      if (now > this.helpUntil) this.store.set({ help: null });
      return;
    }
    const k = (a: KeyAction) => this.keyFor(a);
    const p = this.player.physics;
    let card: HelpCard | null = null;
    if (this.driveTime < 1 && !s.seenTips.includes('drive'))
      card = { id: 'drive', title: 'Drive on the left', text: 'Pakistan drives on the left. Accelerate and brake, steer, handbrake.', keys: [k('accelerate'), k('brake'), `${k('steerLeft')}/${k('steerRight')}`, k('handbrake')] };
    else if (this.driveTime > 25 && !s.seenTips.includes('map') && !this.nav.destination)
      card = { id: 'map', title: 'Set a waypoint', text: 'Open the map and click anywhere to plan a GPS route on real Karachi roads.', keys: [k('map')] };
    else if (this.driveTime > 50 && !s.seenTips.includes('indicators'))
      card = { id: 'indicators', title: 'Indicators', text: 'Signal before you turn. Indicators cancel themselves after the turn.', keys: [k('indicatorLeft'), k('indicatorRight'), k('hazard')] };
    else if (this.driveTime > 35 && p.speed < 1 && !this.walking && !s.seenTips.includes('onfoot'))
      card = { id: 'onfoot', title: 'Get out and walk', text: `Stopped? Step out with ${k('interact')}. Walk with ${k('accelerate')}${k('steerLeft')}${k('brake')}${k('steerRight')}, Shift to run, mouse to look. ${k('interact')} next to the car gets you back in.`, keys: [k('interact'), 'Shift'] };
    else if (this.walking && !s.seenTips.includes('walk'))
      card = { id: 'walk', title: 'On foot', text: `Walk with ${k('accelerate')}${k('steerLeft')}${k('brake')}${k('steerRight')}, hold Shift to run, ${k('handbrake')} to jump, move the mouse to look around. Go back to your car and press ${k('interact')} to drive.`, keys: [k('accelerate'), 'Shift', k('handbrake'), k('interact')] };
    else if (this.driveTime > 80 && !s.seenTips.includes('camera'))
      card = { id: 'camera', title: 'Camera', text: 'Cycle chase, cockpit, bonnet, cinematic and orbit views. Drag the mouse to look around.', keys: [k('camera'), k('lookBack')] };
    else if (p.fuel / this.player.spec.tank < 0.2 && !s.seenTips.includes('fuel'))
      card = { id: 'fuel', title: 'Refuelling', text: `Stop at any petrol pump (blue on the minimap) to refuel at Rs ${FUEL_PRICE}/L.`, keys: [k('interact')] };
    if (card) {
      s.seenTips.push(card.id);
      this.helpUntil = now + 9000;
      this.store.set({ help: card });
    }
  }

  private updateLocation(now: number, area: string, road: string) {
    if (!area) return;
    if (area === this.curArea) {
      this.candArea = area;
      return;
    }
    if (area !== this.candArea) {
      this.candArea = area;
      this.candSince = now;
      return;
    }
    // must stay in the new district for a moment (no flicker on boundaries)
    if (now - this.candSince < (this.curArea ? 2500 : 0)) return;
    this.curArea = area;
    if (!this.save.stats.districts.includes(area)) this.save.stats.districts.push(area);
    const last = this.areaShownAt.get(area) ?? -Infinity;
    if (now - last < 90_000) return;
    this.areaShownAt.set(area, now);
    this.store.set({ location: { id: ++this.eventId, area, road } });
  }

  private computeFailure(): Failure | null {
    const p = this.player.physics;
    const k = this.keyFor('reset');
    let f: Failure | null = null;
    if (this.player.inWater && p.speed < 2)
      f = { kind: 'flooded', title: 'Engine flooded', text: 'Sea water got into the engine. The car is pulled back to the nearest road.', action: 'Recover vehicle', cost: p.fuel < 0.5 ? ROADSIDE_FUEL_PRICE : 0, key: k };
    else if (p.health <= 0 && p.speed < 1) {
      const afford = Math.floor(this.save.money / REPAIR_PRICE_PER_HP);
      const hp = Math.min(100, Math.max(15, afford));
      f = { kind: 'wrecked', title: 'Vehicle wrecked', text: `Tow to the road and a mistri repair to ${hp}% condition.`, action: 'Call the mistri', cost: Math.min(afford, hp) * REPAIR_PRICE_PER_HP, key: k };
    } else if (p.fuel <= 0 && p.speed < 0.5 && !this.nearbyFuel(40))
      f = { kind: 'fuel', title: 'Out of fuel', text: 'Roadside help can deliver 5 litres of petrol.', action: 'Call roadside help', cost: ROADSIDE_FUEL_PRICE, key: k };
    if (f && f.kind === this.failureDismissed) return null;
    if (!f) this.failureDismissed = null;
    return f;
  }

  private publishHud(now: number) {
    const p = this.player.physics;
    const spec = this.player.spec;
    const fo = this.focus;
    const near = this.world.network.nearest(fo.x, fo.z, 30);
    const road = near ? this.world.network.roads[near.road] : null;
    const roadName = road?.n || (road ? 'Unnamed road' : this.walking ? '' : 'Off-road');
    const area = this.world.nearestPlaceName(fo.x, fo.z);
    const fuel = this.walking ? undefined : this.nearbyFuel();
    const prompts: Prompt[] = [];
    if (this.walking) {
      if (this.nearCar()) prompts.push({ id: 'enter', key: this.keyFor('interact'), text: `Get in · ${spec.name}` });
    } else if (fuel && p.speed < 1) {
      const need = spec.tank - p.fuel;
      const parts: string[] = [];
      if (need >= 0.5) parts.push(`Refuel ${need.toFixed(0)} L · Rs ${Math.round(need * FUEL_PRICE).toLocaleString()}`);
      if (p.health < 99) parts.push(`repair · Rs ${Math.round((100 - p.health) * REPAIR_PRICE_PER_HP).toLocaleString()}`);
      if (parts.length) prompts.push({ id: 'fuel', key: this.keyFor('interact'), text: `${parts.join(' & ')} — ${fuel.name}` });
    } else if (fuel && p.speed < 12) prompts.push({ id: 'fuel-stop', text: `${fuel.name} — stop to refuel` });
    const failure = this.walking ? null : this.computeFailure();
    if (!failure && !this.walking && p.speed < 0.5 && Math.abs(p.roll ?? 0) > 1.2) prompts.push({ id: 'flip', key: this.keyFor('reset'), text: 'Recover vehicle', tone: 'warn' });
    this.updateLocation(now, area, roadName);
    this.updateHelp(now);
    this.tickNotes(now);
    const limits = [80, 70, 60, 50, 40, 40, 30, 20, 20];
    this.store.set({
      speed: Math.abs(p.kmh),
      rpm: p.rpm,
      redline: spec.redline,
      gear: p.gear < 0 ? 'R' : p.gear === 0 ? 'N' : String(p.gear),
      automatic: p.automatic,
      fuel: p.fuel / spec.tank,
      fuelLitres: p.fuel,
      health: p.health,
      money: this.save.money,
      road: roadName,
      area,
      time: this.env.hourString,
      phase: this.env.phaseLabel,
      weather: this.env.weather,
      weatherLabel: WEATHER_LABEL[this.env.weather],
      camera: CAMERA_LABEL[this.rig.mode],
      cameraMode: this.rig.mode,
      nav: this.nav.info(),
      mission: this.missions.hud(),
      signal: this.walking ? null : this.traffic.signalAhead(p.x, p.z, p.heading),
      indicator: this.player.indicator,
      blink: this.player.blinkOn,
      headlights: this.player.headlightsOn,
      fps: this.fps,
      prompts: sameIds(prompts, this.store.get().prompts) ? this.store.get().prompts : prompts,
      failure: sameFailure(failure, this.store.get().failure) ? this.store.get().failure : failure,
      inWater: this.player.inWater,
      speedLimit: road && !this.walking ? road.s || limits[road.t] : 0,
      onFoot: this.walking,
    });
  }

  roadsNear(x: number, z: number, r: number) {
    return this.world.network.nearest(x, z, r);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    try {
      if (this.player) this.persist();
    } catch (e) {
      console.warn(e);
    }
    this.resizeObs.disconnect();
    this.input.dispose();
    this.rig?.dispose();
    this.foot?.dispose();
    this.traffic?.dispose();
    this.nav?.dispose();
    this.env?.dispose();
    this.audio.dispose();
    this.post?.dispose();
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
  }
}

function nextFrame() {
  return new Promise<void>((r) => requestAnimationFrame(() => r()));
}

function sameIds(a: Prompt[], b: Prompt[]) {
  return a.length === b.length && a.every((x, i) => x.id === b[i].id && x.text === b[i].text && x.key === b[i].key);
}

function sameFailure(a: Failure | null, b: Failure | null) {
  return a === b || (!!a && !!b && a.kind === b.kind && a.cost === b.cost && a.text === b.text);
}
