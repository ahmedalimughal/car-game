import * as THREE from 'three';

/**
 * Procedural building facades. Each style is drawn once into four aligned canvases:
 *  - colour (plaster near-white so the per-building tint shows; glass/frames in their own colour)
 *  - ORM: R = wall mask (takes building tint), G = roughness, B = metalness
 *  - height → converted to a normal map (recessed windows, protruding sunshades, balconies, AC units)
 *  - emissive: window lights at night (the shader switches a random subset off)
 * One texture tile = one bay group horizontally × two storeys (6.6 m) vertically.
 */

export type FacadeKind = 'house' | 'apartment' | 'commercial';

export interface FacadeSet {
  map: THREE.Texture;
  orm: THREE.Texture;
  normal: THREE.Texture;
  emissive: THREE.Texture;
  /** lit-window cells per tile horizontally, for the night-lighting shader */
  cols: number;
}

const S = 512;

interface Fill {
  col: string | CanvasGradient | ((g: CanvasRenderingContext2D) => string | CanvasGradient);
  wall: number;
  rough: number;
  metal: number;
  h: number;
  em?: string;
}

class Painter {
  c: CanvasRenderingContext2D;
  o: CanvasRenderingContext2D;
  h: CanvasRenderingContext2D;
  e: CanvasRenderingContext2D;
  canvases: HTMLCanvasElement[];
  rng: () => number;
  constructor(seed: number) {
    this.canvases = [0, 1, 2, 3].map(() => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      return cv;
    });
    [this.c, this.o, this.h, this.e] = this.canvases.map((cv) => cv.getContext('2d')!);
    let s = seed * 9301 + 49297;
    this.rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  }
  rect(x: number, y: number, w: number, hh: number, f: Fill) {
    const col = typeof f.col === 'function' ? f.col(this.c) : f.col;
    this.c.fillStyle = col;
    this.c.fillRect(x, y, w, hh);
    this.o.fillStyle = `rgb(${Math.round(f.wall * 255)},${Math.round(f.rough * 255)},${Math.round(f.metal * 255)})`;
    this.o.fillRect(x, y, w, hh);
    const hv = Math.round(f.h * 255);
    this.h.fillStyle = `rgb(${hv},${hv},${hv})`;
    this.h.fillRect(x, y, w, hh);
    this.e.fillStyle = f.em ?? '#000';
    this.e.fillRect(x, y, w, hh);
  }
  /** colour-only overlay (stains, shading) */
  tint(x: number, y: number, w: number, hh: number, style: string | CanvasGradient) {
    this.c.fillStyle = style;
    this.c.fillRect(x, y, w, hh);
  }
  plaster(base = '#f3f1ec') {
    this.rect(0, 0, S, S, { col: base, wall: 1, rough: 0.93, metal: 0, h: 0.5 });
    const g = this.c;
    for (let i = 0; i < 2600; i++) {
      const v = this.rng();
      g.fillStyle = v < 0.5 ? `rgba(0,0,0,${0.03 + this.rng() * 0.05})` : `rgba(255,255,255,${0.04 + this.rng() * 0.05})`;
      g.fillRect(this.rng() * S, this.rng() * S, 1 + this.rng() * 2, 1 + this.rng() * 2);
    }
    for (let i = 0; i < 14; i++) {
      const x = this.rng() * S, y = this.rng() * S, r = 20 + this.rng() * 60;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(80,70,55,${0.04 + this.rng() * 0.05})`);
      gr.addColorStop(1, 'rgba(80,70,55,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // plaster bumps in the height map
    for (let i = 0; i < 900; i++) {
      const v = 110 + Math.round(this.rng() * 36);
      this.h.fillStyle = `rgb(${v},${v},${v})`;
      this.h.fillRect(this.rng() * S, this.rng() * S, 2, 2);
    }
  }
  windowLight() {
    const r = this.rng();
    return r < 0.55 ? '#ffc77a' : r < 0.8 ? '#e9fff2' : '#bcd8ff';
  }
  glassGrad(x: number, y: number, hh: number, top: string, bottom: string) {
    return (g: CanvasRenderingContext2D) => {
      const gr = g.createLinearGradient(x, y, x, y + hh);
      gr.addColorStop(0, top);
      gr.addColorStop(1, bottom);
      return gr;
    };
  }
  /** framed glazed window with optional security grille and sunshade (chajja) */
  window(x: number, y: number, w: number, hh: number, o: { frame: string; grille?: boolean; chajja?: boolean; sill?: boolean; mullion?: boolean; glassTop?: string; glassBottom?: string }) {
    const em = this.windowLight();
    if (o.chajja) {
      this.tint(x - 18, y - 6, w + 36, 26, 'rgba(40,35,30,0.28)'); // shadow under the sunshade
      this.rect(x - 18, y - 20, w + 36, 13, { col: '#f6f5f2', wall: 1, rough: 0.9, metal: 0, h: 1 });
      this.tint(x - 18, y - 9, w + 36, 2, 'rgba(0,0,0,0.25)');
    }
    this.rect(x - 6, y - 6, w + 12, hh + 12, { col: o.frame, wall: 0, rough: 0.45, metal: 0.5, h: 0.72 });
    // tinted glass: dusty grey-green, as on most Karachi buildings (not the blue of a glass tower)
    this.rect(x, y, w, hh, { col: this.glassGrad(x, y, hh, o.glassTop ?? '#5f6b66', o.glassBottom ?? '#1f2724'), wall: 0, rough: 0.05, metal: 0.15, h: 0.3, em });
    if (o.mullion !== false) {
      this.rect(x + w / 2 - 2.5, y, 5, hh, { col: o.frame, wall: 0, rough: 0.45, metal: 0.5, h: 0.65 });
      this.rect(x, y + hh * 0.3, w, 4, { col: o.frame, wall: 0, rough: 0.45, metal: 0.5, h: 0.65 });
    }
    if (o.grille) {
      for (let gx = x + 8; gx < x + w - 2; gx += 15) this.rect(gx, y, 3, hh, { col: '#1e2023', wall: 0, rough: 0.5, metal: 0.6, h: 0.85 });
      this.rect(x, y + hh * 0.62, w, 3, { col: '#1e2023', wall: 0, rough: 0.5, metal: 0.6, h: 0.85 });
    }
    if (o.sill !== false) this.rect(x - 10, y + hh + 6, w + 20, 7, { col: '#eeeeea', wall: 1, rough: 0.9, metal: 0, h: 0.9 });
  }
  acUnit(x: number, y: number) {
    this.rect(x, y, 58, 40, { col: '#dcdcd8', wall: 0, rough: 0.55, metal: 0.15, h: 1 });
    const g = this.c;
    g.fillStyle = '#3d4044';
    g.beginPath();
    g.arc(x + 36, y + 20, 14, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#7c8086';
    g.fillRect(x + 4, y + 4, 12, 32);
    // drip stain beneath — a Karachi classic
    const gr = g.createLinearGradient(0, y + 40, 0, y + 140);
    gr.addColorStop(0, 'rgba(60,50,40,0.28)');
    gr.addColorStop(1, 'rgba(60,50,40,0)');
    g.fillStyle = gr;
    g.fillRect(x + 20, y + 40, 18, 100);
  }
  drainPipe(x: number) {
    this.rect(x, 0, 7, S, { col: '#55595c', wall: 0, rough: 0.6, metal: 0.2, h: 0.95 });
  }
  floorBand(y: number, hh = 10) {
    this.rect(0, y, S, hh, { col: '#e9e7e2', wall: 1, rough: 0.9, metal: 0, h: 0.82 });
    this.tint(0, y + hh, S, 4, 'rgba(0,0,0,0.12)');
  }
  /** breeze-block screen ("jaali"): a grid of small openings with dark shadow behind */
  jaali(x: number, y: number, w: number, hh: number) {
    this.rect(x - 4, y - 4, w + 8, hh + 8, { col: '#ecebe6', wall: 1, rough: 0.9, metal: 0, h: 0.85 });
    const cell = 16;
    for (let cy = y; cy + cell <= y + hh; cy += cell)
      for (let cx = x; cx + cell <= x + w; cx += cell) {
        this.rect(cx + 3, cy + 3, cell - 6, cell - 6, { col: '#2a2724', wall: 0, rough: 0.95, metal: 0, h: 0.25 });
      }
  }
  /** washing hung over a balcony railing: a few coloured cloths */
  laundry(x: number, y: number, w: number) {
    const cols = ['#c0392b', '#2e86c1', '#f4d03f', '#ecf0f1', '#8e44ad', '#16a085', '#e67e22', '#d5d8dc'];
    let cx = x + 6;
    while (cx < x + w - 30) {
      const cw = 18 + this.rng() * 26, ch = 26 + this.rng() * 34;
      if (this.rng() < 0.75) {
        this.rect(cx, y, cw, ch, { col: cols[Math.floor(this.rng() * cols.length)], wall: 0, rough: 0.95, metal: 0, h: 0.95 });
        this.tint(cx, y + ch - 6, cw, 6, 'rgba(0,0,0,0.18)');
      }
      cx += cw + 4 + this.rng() * 14;
    }
  }
  /** square wall tiles (commercial cladding) */
  tiles(x: number, y: number, w: number, hh: number, size: number) {
    for (let ty = y; ty < y + hh; ty += size) this.rect(x, ty, w, 2, { col: 'rgba(0,0,0,0.13)', wall: 1, rough: 0.7, metal: 0, h: 0.42 });
    for (let tx = x; tx < x + w; tx += size) this.rect(tx, y, 2, hh, { col: 'rgba(0,0,0,0.13)', wall: 1, rough: 0.7, metal: 0, h: 0.42 });
  }
}

function heightToNormal(src: HTMLCanvasElement, strength: number) {
  const g = src.getContext('2d')!;
  const d = g.getImageData(0, 0, S, S).data;
  const out = document.createElement('canvas');
  out.width = out.height = S;
  const og = out.getContext('2d')!;
  const img = og.createImageData(S, S);
  const H = (x: number, y: number) => d[(((y + S) % S) * S + ((x + S) % S)) * 4] / 255;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      img.data[i] = (-dx / len) * 127 + 128;
      img.data[i + 1] = (dy / len) * 127 + 128; // canvas y grows downwards; OpenGL normal maps expect +y up
      img.data[i + 2] = (1 / len) * 127 + 128;
      img.data[i + 3] = 255;
    }
  og.putImageData(img, 0, 0);
  return out;
}

function draw(kind: FacadeKind, variant: number, p: Painter): number {
  if (kind === 'house') {
    p.plaster(['#f5f4f0', '#f1ede4', '#f3efe6'][variant]);
    for (let j = 0; j < 2; j++) {
      const y0 = j * 256;
      if (variant === 1)
        for (let k = 1; k < 8; k++) p.rect(0, y0 + k * 30, S, 2, { col: 'rgba(0,0,0,0.09)', wall: 1, rough: 0.95, metal: 0, h: 0.35 });
      for (let i = 0; i < 2; i++) {
        const bx = i * 256;
        if (variant === 0) p.window(bx + 66, y0 + 76, 124, 108, { frame: '#4b5055', grille: true, chajja: true });
        else if (variant === 1) {
          p.window(bx + 50, y0 + 50, 58, 146, { frame: '#5b4130', mullion: false, glassTop: '#5a5f58', glassBottom: '#1e2320' });
          p.window(bx + 148, y0 + 50, 58, 146, { frame: '#5b4130', mullion: false, glassTop: '#5a5f58', glassBottom: '#1e2320' });
        } else {
          // older bungalow: green-painted grilles and a breeze-block screen beside each window
          p.window(bx + 38, y0 + 78, 112, 100, { frame: '#2f5d46', grille: true, chajja: true, glassTop: '#5d6660', glassBottom: '#202824' });
          p.jaali(bx + 176, y0 + 64, 48, 128);
        }
      }
      p.floorBand(y0 + 246);
    }
    return 2;
  }
  if (kind === 'apartment') {
    p.plaster(['#f2efe8', '#efece6', '#ece8df'][variant]);
    for (let j = 0; j < 2; j++) {
      const y0 = j * 256;
      for (let i = 0; i < 2; i++) {
        const bx = i * 256;
        if (variant === 0) {
          // recessed balcony with a glazed door, railing and a hanging AC unit
          p.rect(bx + 18, y0 + 30, 220, 216, { col: '#b9b4aa', wall: 1, rough: 0.95, metal: 0, h: 0.12 });
          p.tint(bx + 18, y0 + 30, 220, 30, 'rgba(0,0,0,0.22)');
          p.window(bx + 64, y0 + 74, 128, 160, { frame: '#3f4347', sill: false, glassTop: '#5b6662', glassBottom: '#1d2522' });
          p.rect(bx + 8, y0 + 234, 240, 14, { col: '#f4f3ef', wall: 1, rough: 0.9, metal: 0, h: 1 });
          p.rect(bx + 12, y0 + 170, 232, 6, { col: '#2a2c2f', wall: 0, rough: 0.4, metal: 0.7, h: 0.98 });
          for (let x = bx + 16; x < bx + 244; x += 11) p.rect(x, y0 + 176, 3, 58, { col: '#2a2c2f', wall: 0, rough: 0.4, metal: 0.7, h: 0.96 });
          if (i === 1) p.acUnit(bx + 184, y0 + 96);
        } else if (variant === 2) {
          // older block: open balcony with a solid parapet, washing on the line, AC units everywhere
          p.rect(bx + 14, y0 + 26, 228, 220, { col: '#a9a398', wall: 1, rough: 0.95, metal: 0, h: 0.12 });
          p.tint(bx + 14, y0 + 26, 228, 26, 'rgba(0,0,0,0.25)');
          p.window(bx + 40, y0 + 62, 90, 120, { frame: '#5b4130', sill: false, mullion: false, grille: true, glassTop: '#5a5f58', glassBottom: '#1e2320' });
          p.rect(bx + 150, y0 + 62, 64, 150, { col: '#6b4a32', wall: 0, rough: 0.8, metal: 0, h: 0.3 }); // wooden balcony door
          p.rect(bx + 6, y0 + 186, 244, 60, { col: '#f1efe9', wall: 1, rough: 0.92, metal: 0, h: 1 }); // parapet
          p.tint(bx + 6, y0 + 186, 244, 4, 'rgba(255,255,255,0.4)');
          p.laundry(bx + 12, y0 + 160, 232);
          if ((i + j) % 2 === 1) p.acUnit(bx + 186, y0 + 110);
        } else {
          p.window(bx + 52, y0 + 80, 152, 104, { frame: '#5a5f63', grille: i === 0, chajja: true });
          if ((i + j) % 2 === 0) p.acUnit(bx + 196, y0 + 120);
        }
      }
      p.floorBand(y0 + 244, 12);
    }
    p.drainPipe(variant ? 250 : 502);
    return 2;
  }
  // commercial (tile is 12 m wide)
  if (variant === 0) {
    // glass curtain wall
    p.rect(0, 0, S, S, { col: '#d9dcdf', wall: 1, rough: 0.6, metal: 0.1, h: 0.5 });
    for (let j = 0; j < 2; j++) {
      const y0 = j * 256;
      for (let i = 0; i < 4; i++) {
        const x = i * 128;
        const top = ['#6f93a3', '#5f8596', '#7aa0ad', '#668b9a'][(i + j) % 4];
        p.rect(x, y0, 128, 206, { col: p.glassGrad(x, y0, 206, top, '#2c4855'), wall: 0, rough: 0.03, metal: 0.55, h: 0.4, em: p.windowLight() });
      }
      p.rect(0, y0 + 206, S, 50, { col: '#2b3b45', wall: 0, rough: 0.18, metal: 0.5, h: 0.45 });
      for (let x = 0; x < S; x += 64) p.rect(x - (x % 128 ? 1.5 : 3), y0, x % 128 ? 3 : 6, 256, { col: '#9aa2a8', wall: 0, rough: 0.3, metal: 0.9, h: 0.8 });
      p.rect(0, y0 + 204, S, 4, { col: '#9aa2a8', wall: 0, rough: 0.3, metal: 0.9, h: 0.8 });
    }
    return 4;
  }
  if (variant === 2) {
    // Karachi plaza: tiled cladding, punched windows with grilles, an AC unit per office
    p.plaster('#eeece6');
    p.tiles(0, 0, S, S, 32);
    for (let j = 0; j < 2; j++) {
      const y0 = j * 256;
      for (let i = 0; i < 4; i++) {
        const x = i * 128;
        p.window(x + 22, y0 + 62, 84, 118, { frame: '#3c3f42', grille: (i + j) % 2 === 0, chajja: true, glassTop: '#5d6965', glassBottom: '#1d2522' });
        if ((i + j) % 3 === 1) p.acUnit(x + 34, y0 + 196);
      }
      p.floorBand(y0 + 240, 16);
    }
    p.drainPipe(254);
    return 4;
  }
  // concrete frame with ribbon windows
  p.plaster('#f0eeea');
  for (let j = 0; j < 2; j++) {
    const y0 = j * 256;
    for (let i = 0; i < 4; i++) {
      const x = i * 128;
      p.rect(x, y0 + 58, 128, 140, { col: p.glassGrad(x, y0 + 58, 140, '#6f7c78', '#232b28'), wall: 0, rough: 0.04, metal: 0.4, h: 0.3, em: p.windowLight() });
      p.rect(x + 62, y0 + 58, 4, 140, { col: '#4a4f54', wall: 0, rough: 0.4, metal: 0.7, h: 0.6 });
    }
    p.tint(0, y0 + 58, S, 10, 'rgba(0,0,0,0.3)');
    for (let i = 0; i <= 4; i++) p.rect(i * 128 - 9, y0, 18, 256, { col: '#f5f4f1', wall: 1, rough: 0.9, metal: 0, h: 1 });
    p.floorBand(y0 + 232, 24);
  }
  return 4;
}

const cache = new Map<string, FacadeSet>();

export function facadeSet(kind: FacadeKind, variant: number): FacadeSet {
  const key = kind + variant;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = new Painter(key.length * 31 + variant * 7 + kind.charCodeAt(0));
  const cols = draw(kind, variant, p);
  const tex = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const set: FacadeSet = {
    map: tex(p.canvases[0], true),
    orm: tex(p.canvases[1], false),
    normal: tex(heightToNormal(p.canvases[2], 6), false),
    emissive: tex(p.canvases[3], true),
    cols,
  };
  cache.set(key, set);
  return set;
}

/** Neutral (near-white) detail texture for ground surfaces; colour comes from vertex colours. */
export function groundDetailTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#e4e2dc';
  g.fillRect(0, 0, 512, 512);
  let s = 12345;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 30; i++) {
    const x = rnd() * 512, y = rnd() * 512, r = 30 + rnd() * 90;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const v = rnd() < 0.5 ? '0,0,0' : '255,255,255';
    gr.addColorStop(0, `rgba(${v},${0.05 + rnd() * 0.08})`);
    gr.addColorStop(1, `rgba(${v},0)`);
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 26000; i++) {
    const v = Math.round(150 + rnd() * 105);
    g.fillStyle = `rgba(${v},${v - 4},${v - 10},${0.35 + rnd() * 0.4})`;
    const sz = rnd() < 0.92 ? 1.5 : 2.5 + rnd() * 2;
    g.fillRect(rnd() * 512, rnd() * 512, sz, sz);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

