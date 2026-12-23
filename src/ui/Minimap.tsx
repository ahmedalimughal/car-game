import { useEffect, useRef } from 'react';
import type { Game } from '../game/Game';
import { mapTilesFor, TILE_LODS } from './map/MapTiles';
import { drawGlyph, drawPlayerArrow, drawWaypoint } from './map/glyphs';

/**
 * GPS minimap: cached OSM tiles (roads, buildings, coastline) + live route and markers.
 * Heading-up or north-up, speed-based auto zoom, ~30 Hz, idle while a menu is open.
 */
export function Minimap({ game, rotate, zoom }: { game: Game; rotate: boolean; zoom: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const northRef = useRef<HTMLDivElement>(null);
  const opts = useRef({ rotate, zoom });
  opts.current = { rotate, zoom };

  useEffect(() => {
    const tiles = mapTilesFor(game.regionId, game.index, game.world);
    let raf = 0;
    let frame = 0;
    let range = 200;
    let angle = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (++frame % 2) return; // ~30 Hz is plenty for a map
      const c = ref.current;
      if (!c || !game.player || game.store.get().paused) return;
      const dpr = Math.min(2, window.devicePixelRatio);
      const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
      if (!W || !H) return;
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
      const g = c.getContext('2d')!;
      const p = game.focus; // the car, or the player on foot
      const { rotate: rot, zoom: zm } = opts.current;
      // speed-based zoom: look further ahead at speed (smoothed)
      const want = (150 + Math.min(260, Math.abs(p.speed) * 6.5)) * zm;
      range += (want - range) * 0.06;
      const scale = (H * (rot ? 0.66 : 0.5)) / range; // px per metre
      const ax = W / 2, ay = rot ? H * 0.66 : H / 2;
      // smooth rotation (shortest arc)
      const target = rot ? Math.PI + p.heading : 0;
      let d = target - angle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      angle += d * 0.35;

      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#0e1a20';
      g.fillRect(0, 0, W, H);
      g.setTransform(1, 0, 0, 1, ax, ay);
      g.rotate(angle);
      g.scale(scale, scale);
      g.translate(-p.x, -p.z);

      // tiles covering the rotated view
      const lod = scale > TILE_LODS[0] * 1.25 ? 1 : 0;
      const reach = Math.hypot(Math.max(ax, W - ax), Math.max(ay, H - ay)) / scale;
      const cs = tiles.cs;
      const x0 = Math.floor((p.x - reach) / cs), x1 = Math.floor((p.x + reach) / cs);
      const z0 = Math.floor((p.z - reach) / cs), z1 = Math.floor((p.z + reach) / cs);
      g.imageSmoothingEnabled = true;
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          let t = tiles.get(cx, cz, lod);
          if (!t && lod === 1) t = tiles.get(cx, cz, 0);
          if (t) g.drawImage(t, cx * cs, cz * cs, cs + 0.5 / scale, cs + 0.5 / scale);
        }
      tiles.trimQueue((cx, cz) => cx >= x0 - 1 && cx <= x1 + 1 && cz >= z0 - 1 && cz <= z1 + 1);
      tiles.pump(1);

      // GPS route
      const route = game.nav?.route;
      if (route) {
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.strokeStyle = 'rgba(8,10,12,0.8)';
        g.lineWidth = 10 / scale;
        g.beginPath();
        route.pts.forEach((pt, i) => (i ? g.lineTo(pt.x, pt.z) : g.moveTo(pt.x, pt.z)));
        g.stroke();
        g.strokeStyle = game.nav.color;
        g.lineWidth = 6 / scale;
        g.stroke();
      }

      // screen-space overlays
      g.setTransform(1, 0, 0, 1, 0, 0);
      const cosA = Math.cos(angle), sinA = Math.sin(angle);
      const toScreen = (x: number, z: number) => {
        const dx = (x - p.x) * scale, dz = (z - p.z) * scale;
        return [ax + dx * cosA - dz * sinA, ay + dx * sinA + dz * cosA];
      };
      const m = 12 * dpr;
      const clampEdge = (sx: number, sy: number) => {
        const dx = sx - ax, dy = sy - ay;
        const kx = dx > 0 ? (W - m - ax) / dx : dx < 0 ? (m - ax) / dx : Infinity;
        const ky = dy > 0 ? (H - m - ay) / dy : dy < 0 ? (m - ay) / dy : Infinity;
        const k = Math.min(1, kx, ky);
        return [ax + dx * k, ay + dy * k, k < 1 ? 1 : 0] as const;
      };
      const vis2 = (reach + 40) ** 2;
      for (const f of game.world.fuelStations) {
        if ((f.x - p.x) ** 2 + (f.z - p.z) ** 2 > vis2) continue;
        const [sx, sy] = toScreen(f.x, f.z);
        if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
        drawGlyph(g, 'fuel', sx, sy, 9 * dpr, '#3d7fb0');
      }
      const marks = [...(game.missions?.markers() ?? [])];
      if (game.nav?.destination && !marks.length) marks.push({ x: game.nav.destination.x, z: game.nav.destination.z, color: game.nav.color });
      for (const mk of marks) {
        const [sx0, sy0] = toScreen(mk.x, mk.z);
        const [sx, sy, edge] = clampEdge(sx0, sy0);
        drawWaypoint(g, sx, sy, (edge ? 6 : 8) * dpr, mk.color, !!edge);
      }
      // the parked car while walking
      if (game.walking) {
        const cp = game.player.physics;
        const [cx0, cy0] = toScreen(cp.x, cp.z);
        const [cx, cy] = clampEdge(cx0, cy0);
        g.fillStyle = '#e8eef2';
        g.strokeStyle = '#0e1a20';
        g.lineWidth = 2 * dpr;
        g.beginPath();
        g.arc(cx, cy, 5 * dpr, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      // player
      drawPlayerArrow(g, ax, ay, rot ? 0 : Math.PI - p.heading, 9 * dpr);

      // north marker on the frame edge
      const n = northRef.current;
      if (n) {
        const ndx = Math.sin(angle), ndy = -Math.cos(angle); // world north (0,-1) rotated by angle
        const [nx, ny] = clampEdge(ax + ndx * 1e4, ay + ndy * 1e4);
        n.style.transform = `translate(${nx / dpr}px, ${ny / dpr}px)`;
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [game]);

  return (
    <div className="minimap">
      <canvas ref={ref} />
      <div ref={northRef} className="north" style={{ left: 0, top: 0 }} aria-label="North">N</div>
    </div>
  );
}
