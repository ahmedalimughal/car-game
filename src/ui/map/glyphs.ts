/** Canvas versions of the map icons (24×24 SVG path data, drawn with Path2D). */
const GLYPH: Record<string, string> = {
  fuel: 'M6 20V6a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 14 6v14M5 20h10M8 9h4M14 10h2a1.5 1.5 0 0 1 1.5 1.5V16a1.2 1.2 0 0 0 2.4 0V9l-2.4-2.4',
  food: 'M8 4v7M6 4v4a2 2 0 0 0 4 0V4M8 11v9M17 20V4c-2 1.3-3 3.5-3 7h3',
  mall: 'M5 9h14l-1 11H6zM9 11V7.5a3 3 0 0 1 6 0V11',
  market: 'M4 10h16M5 10l1.5-5h11L19 10M6 10v9h12v-9M10 19v-5h4v5',
  hospital: 'M12 6.5v11M6.5 12h11',
  mosque: 'M5 20v-8h14v8M12 4c-3 2-5 4-5 8h10c0-4-2-6-5-8zM10 20v-3a2 2 0 0 1 4 0v3',
  worship: 'M12 3v18M7 8h10',
  bank: 'M4 9.5 12 5l8 4.5M6 10v7M10 10v7M14 10v7M18 10v7M4 19.5h16',
  park: 'M12 21v-6M12 15c-3.5 0-5.5-2.2-5.5-5S8.5 4 12 4s5.5 3 5.5 6-2 5-5.5 5z',
  sight: 'm12 4 2.3 4.8 5.2.7-3.8 3.6.9 5.2L12 15.8l-4.6 2.5.9-5.2-3.8-3.6 5.2-.7z',
  school: 'M4 10 12 5.5 20 10 12 14.5zM7 12v4c1.7 1.6 8.3 1.6 10 0v-4',
  landmark: 'M12 3 13.2 7h-2.4zM9.5 20V9.5h5V20M6.5 20v-5h3M14.5 15h3v5',
  flag: 'M7 20V4h10l-1.4 3.5L17 11H7',
};

const cache = new Map<string, Path2D>();
function path(name: string) {
  let p = cache.get(name);
  if (!p) cache.set(name, (p = new Path2D(GLYPH[name] ?? GLYPH.sight)));
  return p;
}

/** Round badge with a white line glyph. */
export function drawGlyph(g: CanvasRenderingContext2D, name: string, x: number, y: number, r: number, bg: string) {
  g.save();
  g.fillStyle = 'rgba(8,10,12,0.75)';
  g.beginPath();
  g.arc(x, y, r + Math.max(1, r * 0.16), 0, Math.PI * 2);
  g.fill();
  g.fillStyle = bg;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  const s = (r * 1.5) / 24;
  g.translate(x - 12 * s, y - 12 * s);
  g.scale(s, s);
  g.strokeStyle = '#f4f4f4';
  g.lineWidth = 2.1;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.stroke(path(name));
  g.restore();
}

/** Player position arrow (points "up" before rotation). */
export function drawPlayerArrow(g: CanvasRenderingContext2D, x: number, y: number, rot: number, r: number) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.beginPath();
  g.moveTo(0, -r * 1.25);
  g.lineTo(r, r);
  g.lineTo(0, r * 0.45);
  g.lineTo(-r, r);
  g.closePath();
  g.fillStyle = '#f4f4f4';
  g.strokeStyle = '#0a0b0d';
  g.lineWidth = Math.max(1.5, r * 0.22);
  g.lineJoin = 'miter';
  g.stroke();
  g.fill();
  g.restore();
}

/** Waypoint / mission marker. `edge` draws a smaller chevron-like badge when clamped to the frame. */
export function drawWaypoint(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, edge = false) {
  g.save();
  g.translate(x, y);
  g.fillStyle = '#0a0b0d';
  g.beginPath();
  g.arc(0, 0, r + Math.max(1.5, r * 0.25), 0, Math.PI * 2);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  if (!edge) {
    g.fillStyle = '#0a0b0d';
    g.beginPath();
    g.arc(0, 0, r * 0.36, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}
