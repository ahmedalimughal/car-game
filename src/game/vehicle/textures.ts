import * as THREE from 'three';

const cache = new Map<string, THREE.Texture>();

function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false) {
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  cache.set(key, t);
  return t;
}

/** Sindh-style number plate: white, black characters, small "SINDH" caption and an ajrak-pattern band. */
export function plateTexture(text: string) {
  return canvasTex('plate:' + text, 256, 64, (g) => {
    g.fillStyle = '#f7f7f2';
    g.fillRect(0, 0, 256, 64);
    // ajrak band
    g.fillStyle = '#7a1420';
    g.fillRect(0, 0, 46, 64);
    g.fillStyle = '#1b2350';
    for (let y = 4; y < 64; y += 12)
      for (let x = 4; x < 46; x += 12) {
        g.beginPath();
        g.arc(x + 2, y + 2, 3, 0, Math.PI * 2);
        g.fill();
      }
    g.fillStyle = '#fff';
    g.font = 'bold 9px sans-serif';
    g.save();
    g.translate(30, 58);
    g.rotate(-Math.PI / 2);
    g.fillText('SINDH', 0, 0);
    g.restore();
    g.strokeStyle = '#111';
    g.lineWidth = 4;
    g.strokeRect(2, 2, 252, 60);
    g.fillStyle = '#111';
    g.font = 'bold 40px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 150, 35);
  });
}

/** Procedural Pakistani truck-art panel: borders, chevrons, florals, mirror-work dots. */
export function truckArtTexture(seed: number) {
  return canvasTex('art:' + (seed % 6), 512, 256, (g) => {
    const pal = [
      ['#e6262e', '#ffd21f', '#11a34a', '#1f5fe0', '#ff7ab8', '#fff'],
      ['#ff8c00', '#0aa0a0', '#d4145a', '#fde047', '#6d28d9', '#fff'],
      ['#16a34a', '#facc15', '#dc2626', '#2563eb', '#f97316', '#fff'],
    ][seed % 3];
    g.fillStyle = pal[0];
    g.fillRect(0, 0, 512, 256);
    // chevron borders
    for (let row = 0; row < 2; row++) {
      const y = row ? 226 : 0;
      for (let x = 0; x < 512; x += 20) {
        g.fillStyle = pal[(x / 20) % 2 ? 1 : 2];
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 10, y + 30);
        g.lineTo(x + 20, y);
        g.fill();
      }
    }
    // central medallions with petals
    for (let i = 0; i < 4; i++) {
      const cx = 64 + i * 128, cy = 128;
      g.fillStyle = pal[3];
      g.beginPath();
      g.ellipse(cx, cy, 52, 70, 0, 0, Math.PI * 2);
      g.fill();
      for (let p = 0; p < 10; p++) {
        const a = (p / 10) * Math.PI * 2;
        g.fillStyle = pal[(p % 3) + 1];
        g.beginPath();
        g.ellipse(cx + Math.cos(a) * 26, cy + Math.sin(a) * 34, 12, 7, a, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = pal[4];
      g.beginPath();
      g.arc(cx, cy, 14, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = pal[5];
      g.beginPath();
      g.arc(cx, cy, 5, 0, Math.PI * 2);
      g.fill();
    }
    // mirror-work dots
    g.fillStyle = 'rgba(255,255,255,0.85)';
    for (let x = 8; x < 512; x += 16) {
      g.fillRect(x, 40, 4, 4);
      g.fillRect(x, 212, 4, 4);
    }
  });
}

/** Facade texture: window grid used on buildings (r = wall, g/b = windows). */
export function facadeTexture(kind: 'house' | 'apartment' | 'commercial') {
  return canvasTex('facade:' + kind, 256, 256, (g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    const cols = kind === 'commercial' ? 4 : 2;
    const rows = 2;
    const cw = 256 / cols, rh = 256 / rows;
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const x = i * cw, y = j * rh;
        if (kind === 'commercial') {
          g.fillStyle = '#3c4a58';
          g.fillRect(x + 6, y + 16, cw - 12, rh - 34);
        } else {
          g.fillStyle = '#c9c4b8';
          g.fillRect(x + cw * 0.18, y + rh * 0.2, cw * 0.64, rh * 0.5);
          g.fillStyle = '#2d3540';
          g.fillRect(x + cw * 0.22, y + rh * 0.24, cw * 0.56, rh * 0.42);
          g.fillStyle = '#8b8f94';
          g.fillRect(x + cw * 0.22, y + rh * 0.44, cw * 0.56, 3); // window grille
          if (kind === 'apartment') {
            g.fillStyle = '#d8d2c4';
            g.fillRect(x + cw * 0.12, y + rh * 0.74, cw * 0.76, 8); // balcony ledge
          }
        }
      }
    g.fillStyle = 'rgba(0,0,0,0.06)';
    for (let k = 0; k < 400; k++) g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }, true);
}

export function facadeEmissive(kind: 'house' | 'apartment' | 'commercial') {
  return canvasTex('facadeE:' + kind, 256, 256, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 256, 256);
    const cols = kind === 'commercial' ? 4 : 2;
    const cw = 256 / cols, rh = 128;
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < 2; j++) {
        if (Math.random() < 0.45) continue;
        const warm = Math.random() < 0.7;
        g.fillStyle = warm ? '#ffcf87' : '#d8ecff';
        const x = i * cw, y = j * rh;
        if (kind === 'commercial') g.fillRect(x + 6, y + 16, cw - 12, rh - 34);
        else g.fillRect(x + cw * 0.22, y + rh * 0.24, cw * 0.56, rh * 0.42);
      }
  }, true);
}

export function asphaltTexture() {
  return canvasTex('asphalt', 256, 256, (g) => {
    g.fillStyle = '#5a5a5c';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const v = 70 + Math.random() * 50;
      g.fillStyle = `rgba(${v},${v},${v + 2},0.55)`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 1.5);
    }
    // patches & cracks — Karachi roads are well-used
    for (let i = 0; i < 6; i++) {
      g.fillStyle = `rgba(40,40,42,${0.05 + Math.random() * 0.08})`;
      g.beginPath();
      g.ellipse(Math.random() * 256, Math.random() * 256, 10 + Math.random() * 30, 6 + Math.random() * 18, Math.random() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }, true);
}

export function groundTexture() {
  return canvasTex('ground', 256, 256, (g) => {
    g.fillStyle = '#b9a785';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 7000; i++) {
      const r = 150 + Math.random() * 60, gg = r - 15, b = r - 45;
      g.fillStyle = `rgba(${r},${gg},${b},0.5)`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
  }, true);
}

export function signTexture(english: string, urdu: string, bg = '#0b6b3a') {
  return canvasTex(`sign:${english}:${urdu}:${bg}`, 512, 160, (g) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, 512, 160);
    g.strokeStyle = '#fff';
    g.lineWidth = 6;
    g.strokeRect(6, 6, 500, 148);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = 'bold 40px "Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Urdu Typesetting", Tahoma, sans-serif';
    g.fillText(urdu, 256, 52);
    g.font = 'bold 38px Arial, sans-serif';
    let size = 38;
    while (g.measureText(english).width > 470 && size > 16) g.font = `bold ${--size}px Arial, sans-serif`;
    g.fillText(english, 256, 116);
  });
}

export function shopSignTexture(text: string, seed: number) {
  const cols = ['#c81d25', '#0d47a1', '#1b5e20', '#f9a825', '#6a1b9a', '#e65100'];
  return canvasTex(`shop:${text}:${seed % 6}`, 512, 96, (g) => {
    g.fillStyle = cols[seed % 6];
    g.fillRect(0, 0, 512, 96);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 46;
    g.font = `bold ${size}px Arial, sans-serif`;
    while (g.measureText(text).width > 490 && size > 14) g.font = `bold ${--size}px Arial, sans-serif`;
    g.fillText(text, 256, 50);
  });
}
