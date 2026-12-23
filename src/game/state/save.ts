import { defaultCustomization, vehicleById, type Customization } from '../vehicle/catalog';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

/** Individual graphics options. Undefined = take the value from the quality preset. */
export interface GraphicsOverrides {
  renderScale?: number; // 0.5 .. 1 (multiplies the preset's pixel-ratio cap)
  shadows?: 'off' | 'low' | 'high';
  drawDistance?: 'near' | 'normal' | 'far';
  antiAliasing?: 'off' | 'msaa2' | 'msaa4';
  bloom?: boolean;
  motionBlur?: boolean;
  ambientOcclusion?: boolean;
  weatherEffects?: boolean;
  vegetation?: 'low' | 'high';
}

export type KeyAction =
  | 'accelerate' | 'brake' | 'steerLeft' | 'steerRight' | 'handbrake'
  | 'camera' | 'horn' | 'lights' | 'indicatorLeft' | 'indicatorRight' | 'hazard' | 'map' | 'reset' | 'pause'
  | 'shiftUp' | 'shiftDown' | 'transmission' | 'interact' | 'lookBack';

export interface Settings {
  quality: Quality;
  gfx: GraphicsOverrides;
  fpsLimit: 0 | 30 | 60;
  dynamicResolution?: boolean;
  // display / HUD
  hudVisible: boolean;
  hudScale: number; // 0.8 .. 1.3
  minimapSize: 'small' | 'medium' | 'large';
  minimapRotate: boolean;
  brightness: number; // 0.8 .. 1.2
  contrast: number; // 0.85 .. 1.15
  safeZone: number; // 0 .. 6 (% inset)
  pauseBlur: boolean;
  showFps: boolean;
  // audio
  masterVolume: number;
  musicVolume: number; // kept for save compatibility — the game has no music yet
  sfxVolume: number;
  vehicleVolume: number;
  ambientVolume: number;
  uiVolume: number;
  // controls
  transmission: 'auto' | 'manual';
  steeringSensitivity: number; // 0.5..1.5
  mouseSensitivity: number; // 0.4..2
  keyBindings: Partial<Record<KeyAction, string>>;
  // gameplay
  trafficDensity: number; // 0..1.5
  routeOnRoad: boolean;
  mirrors: boolean;
  tutorials: boolean;
  // accessibility
  reducedMotion: boolean;
  highContrast: boolean;
  textScale: number; // 0.9 .. 1.4
  subtitleSize: 'small' | 'medium' | 'large';
}

export interface OwnedCar {
  custom: Customization;
  fuel: number; // litres
  health: number; // 0..100
  odometer: number; // km
}

export interface MissionRecord {
  type: string;
  title: string;
  ok: boolean;
  reward: number;
  detail: string;
  at: number; // epoch ms
}

export interface SaveData {
  version: 1;
  money: number;
  /** true once the save has received STARTING_GRANT (new saves start with it; older saves get it once on load) */
  granted?: boolean;
  /** true once the graphics preset has been matched to the GPU (a weak GPU is moved from High/Ultra to Low once) */
  gpuChecked?: boolean;
  selectedCar: string;
  owned: Record<string, OwnedCar>;
  stats: {
    missions: number; earnings: number; distanceKm: number; taxiFares: number; deliveries: number; bestTimes: Record<string, number>;
    spent: number; fines: number; failed: number; playSeconds: number; topSpeed: number; districts: string[];
  };
  history: MissionRecord[];
  school: Record<string, boolean>;
  settings: Settings;
  seenTips: string[];
  lastPos?: { x: number; z: number; heading: number };
  /** which pedestrian model the player walks as (index into the people pack) */
  character?: number;
  gameTime: number; // hours 0..24
}

const KEY = 'karachi-drive-save-v1';

export const DEFAULT_BINDINGS: Record<KeyAction, string> = {
  accelerate: 'KeyW', brake: 'KeyS', steerLeft: 'KeyA', steerRight: 'KeyD', handbrake: 'Space',
  camera: 'KeyC', horn: 'KeyH', lights: 'KeyL', indicatorLeft: 'KeyQ', indicatorRight: 'KeyE', hazard: 'KeyG',
  map: 'KeyM', reset: 'KeyR', pause: 'Escape', shiftUp: 'KeyX', shiftDown: 'KeyZ', transmission: 'KeyT',
  interact: 'KeyF', lookBack: 'KeyB',
};

export function bindingsOf(s: Settings): Record<KeyAction, string> {
  return { ...DEFAULT_BINDINGS, ...s.keyBindings };
}

/** Human-readable key label for a KeyboardEvent.code. */
export function keyLabel(code: string) {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map: Record<string, string> = {
    Space: 'Space', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'R Shift',
    ControlLeft: 'Ctrl', ControlRight: 'R Ctrl', AltLeft: 'Alt', AltRight: 'R Alt', Enter: 'Enter', Tab: 'Tab', Backspace: 'Bksp',
    Semicolon: ';', Comma: ',', Period: '.', Slash: '/', BracketLeft: '[', BracketRight: ']', Quote: "'", Backquote: '`', Minus: '-', Equal: '=',
  };
  return map[code] ?? code.replace(/^Numpad/, 'Num ');
}

let weakGpuCache: boolean | null = null;
/**
 * Integrated (Intel UHD / Iris) and software GPUs run the game at ~30 FPS on High but ~100 on Low
 * (measured on Intel UHD 730), so a new profile on one starts on Low. Intel Arc is a discrete GPU.
 */
function weakGpu(): boolean {
  if (weakGpuCache !== null) return weakGpuCache;
  weakGpuCache = false;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      weakGpuCache = /Intel|SwiftShader|llvmpipe|Microsoft Basic Render/i.test(name) && !/\bArc\b/i.test(name);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    // no WebGL here: keep the default
  }
  return weakGpuCache;
}

export function defaultSettings(): Settings {
  const mobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  return {
    quality: mobile || (typeof document !== 'undefined' && weakGpu()) ? 'low' : 'high',
    gfx: {},
    fpsLimit: 0,
    dynamicResolution: true,
    hudVisible: true,
    hudScale: 1,
    minimapSize: 'medium',
    minimapRotate: true,
    brightness: 1,
    contrast: 1,
    safeZone: 2,
    pauseBlur: true,
    showFps: false,
    masterVolume: 0.8,
    musicVolume: 0.5,
    sfxVolume: 0.9,
    vehicleVolume: 1,
    ambientVolume: 1,
    uiVolume: 0.7,
    transmission: 'auto',
    steeringSensitivity: 1,
    mouseSensitivity: 1,
    keyBindings: {},
    trafficDensity: 1,
    routeOnRoad: true,
    mirrors: true,
    tutorials: true,
    reducedMotion: typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches,
    highContrast: false,
    textScale: 1,
    subtitleSize: 'medium',
  };
}

/** Concrete graphics values for the renderer, from the preset plus any individual overrides. */
export interface ResolvedGraphics {
  pixelRatioCap: number;
  renderScale: number;
  shadowMapSize: number; // 0 = off
  shadowExtent: number;
  viewRadius: number;
  vegetationRadius: number;
  msaa: number;
  bloom: boolean;
  motionBlur: boolean;
  ambientOcclusion: boolean;
  weatherEffects: boolean;
  lampLights: number;
}

const PRESET: Record<Quality, Required<GraphicsOverrides>> = {
  low: { renderScale: 1, shadows: 'off', drawDistance: 'near', antiAliasing: 'off', bloom: false, motionBlur: false, ambientOcclusion: false, weatherEffects: true, vegetation: 'low' },
  medium: { renderScale: 1, shadows: 'low', drawDistance: 'normal', antiAliasing: 'msaa2', bloom: true, motionBlur: true, ambientOcclusion: false, weatherEffects: true, vegetation: 'low' },
  high: { renderScale: 1, shadows: 'high', drawDistance: 'normal', antiAliasing: 'msaa2', bloom: true, motionBlur: true, ambientOcclusion: false, weatherEffects: true, vegetation: 'high' },
  ultra: { renderScale: 1, shadows: 'high', drawDistance: 'far', antiAliasing: 'msaa4', bloom: true, motionBlur: true, ambientOcclusion: true, weatherEffects: true, vegetation: 'high' },
};

export function presetOf(q: Quality): Required<GraphicsOverrides> {
  return PRESET[q];
}

export function resolveGraphics(s: Settings): ResolvedGraphics {
  const q = s.quality;
  const o = { ...PRESET[q], ...s.gfx };
  const qi = ['low', 'medium', 'high', 'ultra'].indexOf(q);
  return {
    pixelRatioCap: [0.75, 1, 1.5, 2][qi],
    renderScale: o.renderScale,
    shadowMapSize: o.shadows === 'off' ? 0 : o.shadows === 'low' ? 1024 : q === 'ultra' ? 4096 : 2048,
    shadowExtent: o.shadows === 'low' ? 60 : q === 'ultra' ? 110 : 80,
    viewRadius: { near: 600, normal: 900, far: 1300 }[o.drawDistance],
    vegetationRadius: o.vegetation === 'high' ? 650 : 380,
    msaa: o.antiAliasing === 'msaa4' ? 4 : o.antiAliasing === 'msaa2' ? 2 : 0,
    bloom: o.bloom,
    motionBlur: o.motionBlur,
    ambientOcclusion: o.ambientOcclusion,
    weatherEffects: o.weatherEffects,
    lampLights: [0, 4, 8, 10][qi],
  };
}

/** Money every player gets: a new profile starts with it, an existing one has it added once. */
export const STARTING_GRANT = 10_000_000_000_000;

export function newSave(): SaveData {
  const spec = vehicleById('pak800');
  return {
    version: 1,
    money: STARTING_GRANT,
    granted: true,
    gpuChecked: true, // defaultSettings() already picked the preset for this GPU
    selectedCar: spec.id,
    owned: { [spec.id]: { custom: defaultCustomization(spec, 0.42), fuel: spec.tank * 0.8, health: 100, odometer: 0 } },
    stats: { missions: 0, earnings: 0, distanceKm: 0, taxiFares: 0, deliveries: 0, bestTimes: {}, spent: 0, fines: 0, failed: 0, playSeconds: 0, topSpeed: 0, districts: [] },
    history: [],
    school: {},
    settings: defaultSettings(),
    seenTips: [],
    gameTime: 16.5,
  };
}

export function hasSave(): boolean {
  try {
    return !!localStorage.getItem(KEY);
  } catch {
    return false;
  }
}

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw) as SaveData;
      const def = newSave();
      if (!data.granted) {
        // a save from before the grant (or a partial one): add it once
        data.money = (typeof data.money === 'number' ? data.money : 0) + STARTING_GRANT;
        data.granted = true;
      }
      if (!data.gpuChecked) {
        // saves made before the GPU check started on High; on an integrated GPU that runs at ~30 FPS, Low at ~100
        if (data.settings && (data.settings.quality === 'high' || data.settings.quality === 'ultra') && typeof document !== 'undefined' && weakGpu()) data.settings.quality = 'low';
        data.gpuChecked = true;
      }
      return {
        ...def,
        ...data,
        settings: { ...def.settings, ...data.settings, gfx: { ...data.settings?.gfx }, keyBindings: { ...data.settings?.keyBindings } },
        stats: { ...def.stats, ...data.stats },
        history: data.history ?? [],
        seenTips: data.seenTips ?? [],
      };
    }
  } catch (e) {
    console.warn('Save corrupted, starting fresh', e);
  }
  return newSave();
}

export function writeSave(data: SaveData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) {
    console.warn('Could not save', e);
  }
}

export function resetSave() {
  localStorage.removeItem(KEY);
}

export const formatPKR = (n: number) => 'Rs ' + Math.round(n).toLocaleString('en-PK');
