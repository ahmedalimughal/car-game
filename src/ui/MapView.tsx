import { useEffect, useMemo, useRef, useState } from 'react';
import type { Game } from '../game/Game';
import type { Route } from '../game/world/RoadNetwork';
import { formatDist } from '../game/nav/Navigator';
import { mapTilesFor, TILE_LODS } from './map/MapTiles';
import { drawGlyph, drawPlayerArrow, drawWaypoint } from './map/glyphs';
import { Btn, Keycap, Legend, useLayer } from './kit';
import { uiSound } from './uiSound';

interface Cat {
  id: string;
  label: string;
  kinds: string[];
  color: string;
  glyph: string;
}

const CATS: Cat[] = [
  { id: 'fuel', label: 'Petrol pumps', kinds: ['fuel'], color: '#3d7fb0', glyph: 'fuel' },
  { id: 'landmark', label: 'Landmarks', kinds: ['@landmark'], color: '#b08a3d', glyph: 'landmark' },
  { id: 'shop', label: 'Shopping', kinds: ['mall', 'market'], color: '#8a5ba8', glyph: 'mall' },
  { id: 'food', label: 'Food', kinds: ['food'], color: '#a8603a', glyph: 'food' },
  { id: 'health', label: 'Hospitals', kinds: ['hospital'], color: '#b04848', glyph: 'hospital' },
  { id: 'worship', label: 'Mosques', kinds: ['mosque', 'worship'], color: '#3f8f6a', glyph: 'mosque' },
  { id: 'edu', label: 'Schools', kinds: ['school'], color: '#5a7fa8', glyph: 'school' },
  { id: 'bank', label: 'Banks', kinds: ['bank'], color: '#6f7d3d', glyph: 'bank' },
  { id: 'park', label: 'Parks', kinds: ['park'], color: '#3f8a4a', glyph: 'park' },
  { id: 'sight', label: 'Sights', kinds: ['sight'], color: '#a8913d', glyph: 'sight' },
];
const CAT_OF: Record<string, Cat> = {};
for (const c of CATS) for (const k of c.kinds) CAT_OF[k] = c;

interface Place {
  n: string;
  x: number;
  z: number;
  cat: Cat | null; // null = district / road point
  kind: string;
}

// filters and view persist for the session
const session = { filters: new Set(['fuel', 'landmark', 'shop', 'health']), view: null as null | { cx: number; cz: number; scale: number } };
const MIN_SCALE = 0.04, MAX_SCALE = 3.2;

export function MapView({ game, active }: { game: Game; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const p0 = game.player.physics;
  const view = useRef(session.view ?? { cx: p0.x, cz: p0.z, scale: 0.35 });
  const target = useRef({ ...view.current });
  const dirty = useRef(true);
  const keys = useRef(new Set<string>());
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [filters, setFilters] = useState(() => new Set(session.filters));
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Place | null>(null);
  const [preview, setPreview] = useState<Route | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; n: string } | null>(null);
  const [, bump] = useState(0);
  const index = game.index;
  const tiles = useMemo(() => mapTilesFor(game.regionId, index, game.world), [game, index]);
  const state = useRef({ filters, sel, preview });
  state.current = { filters, sel, preview };

  const places: Place[] = useMemo(() => {
    const list: Place[] = index.landmarks.map((l) => ({ n: l.n, x: l.x, z: l.z, cat: CAT_OF['@landmark'], kind: 'Landmark' }));
    for (const p of index.pois) {
      const c = CAT_OF[p.k];
      if (c) list.push({ n: p.n || c.label.replace(/s$/, ''), x: p.x, z: p.z, cat: c, kind: c.label });
    }
    return list;
  }, [index]);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const districts: Place[] = index.places.map((p) => ({ n: p.n, x: p.x, z: p.z, cat: null, kind: 'District' }));
    return [...districts, ...places].filter((d) => d.n.toLowerCase().includes(s)).slice(0, 40);
  }, [q, places, index]);

  useEffect(() => {
    session.filters = new Set(filters);
    dirty.current = true;
  }, [filters]);

  // draw loop: only redraws when something changed
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const v = view.current, t = target.current;
      // keyboard pan / zoom (continuous while held)
      const k = keys.current;
      if (k.size) {
        const step = 9 / v.scale;
        if (k.has('w') || k.has('arrowup')) t.cz -= step;
        if (k.has('s') || k.has('arrowdown')) t.cz += step;
        if (k.has('a') || k.has('arrowleft')) t.cx -= step;
        if (k.has('d') || k.has('arrowright')) t.cx += step;
        if (k.has('+') || k.has('=') || k.has('pageup')) t.scale = Math.min(MAX_SCALE, t.scale * 1.03);
        if (k.has('-') || k.has('pagedown')) t.scale = Math.max(MIN_SCALE, t.scale / 1.03);
      }
      const ease = game.save.settings.reducedMotion ? 1 : 0.22;
      const dx = t.cx - v.cx, dz = t.cz - v.cz, ds = Math.log(t.scale / v.scale);
      if (Math.abs(dx) * v.scale > 0.2 || Math.abs(dz) * v.scale > 0.2 || Math.abs(ds) > 0.002) {
        v.cx += dx * ease;
        v.cz += dz * ease;
        v.scale *= Math.exp(ds * ease);
        dirty.current = true;
      } else if (v.cx !== t.cx || v.cz !== t.cz || v.scale !== t.scale) {
        Object.assign(v, t);
        dirty.current = true;
      }
      if (tiles.pump(2)) dirty.current = true;
      if (!dirty.current) return;
      dirty.current = false;
      session.view = { ...t };
      draw();
    };
    const draw = () => {
      const c = ref.current;
      if (!c) return;
      const dpr = Math.min(2, window.devicePixelRatio);
      const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
      if (!W || !H) return;
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
      const g = c.getContext('2d')!;
      const v = view.current;
      const s = v.scale * dpr;
      const ox = W / 2 - v.cx * s, oz = H / 2 - v.cz * s;
      const sx = (x: number) => x * s + ox, sz = (z: number) => z * s + oz;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#0e1a20';
      g.fillRect(0, 0, W, H);
      const ov = tiles.overview();
      g.imageSmoothingEnabled = true;
      g.drawImage(ov.canvas, sx(ov.x0), sz(ov.z0), (ov.canvas.width / ov.res) * s, (ov.canvas.height / ov.res) * s);
      // detailed tiles when zoomed in
      const wx0 = -ox / s, wz0 = -oz / s, wx1 = (W - ox) / s, wz1 = (H - oz) / s;
      if (s >= 0.3) {
        const lod = s > TILE_LODS[0] * 1.5 ? 1 : 0;
        const cs = tiles.cs;
        const x0 = Math.floor(wx0 / cs), x1 = Math.floor(wx1 / cs), z0 = Math.floor(wz0 / cs), z1 = Math.floor(wz1 / cs);
        if ((x1 - x0 + 1) * (z1 - z0 + 1) <= 64) {
          for (let cx = x0; cx <= x1; cx++)
            for (let cz = z0; cz <= z1; cz++) {
              let t = tiles.get(cx, cz, lod);
              if (!t && lod === 1) t = tiles.get(cx, cz, 0);
              if (t) g.drawImage(t, sx(cx * cs), sz(cz * cs), cs * s + 0.6, cs * s + 0.6);
            }
          tiles.trimQueue((cx, cz) => cx >= x0 && cx <= x1 && cz >= z0 && cz <= z1);
        }
      }
      const inView = (x: number, z: number, m = 0) => x > wx0 - m && x < wx1 + m && z > wz0 - m && z < wz1 + m;
      // routes
      const drawRoute = (pts: { x: number; z: number }[], color: string, dashed: boolean) => {
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.setLineDash(dashed ? [8 * dpr, 7 * dpr] : []);
        g.strokeStyle = 'rgba(8,10,12,0.85)';
        g.lineWidth = Math.max(6 * dpr, 10 * s);
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(sx(p.x), sz(p.z)) : g.moveTo(sx(p.x), sz(p.z))));
        g.stroke();
        g.strokeStyle = color;
        g.lineWidth = Math.max(3.5 * dpr, 6 * s);
        g.stroke();
        g.setLineDash([]);
      };
      const st = state.current;
      if (st.preview) drawRoute(st.preview.pts, 'rgba(244,244,244,0.85)', true);
      if (game.nav.route) drawRoute(game.nav.route.pts, game.nav.color, false);
      // district labels
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const zoomed = s > 0.5;
      g.font = `700 ${Math.round((zoomed ? 15 : 12) * dpr)}px Bahnschrift, 'Arial Narrow', sans-serif`;
      const placed: [number, number, number, number][] = [];
      const free = (x: number, y: number, w: number, h: number) => {
        for (const [a, b, c2, d] of placed) if (x < c2 && x + w > a && y < d && y + h > b) return false;
        placed.push([x, y, x + w, y + h]);
        return true;
      };
      for (const p of index.places) {
        if (!inView(p.x, p.z, 200)) continue;
        const x = sx(p.x), y = sz(p.z);
        const text = p.n.toUpperCase();
        const w = g.measureText(text).width;
        if (!free(x - w / 2 - 4, y - 10 * dpr, w + 8, 20 * dpr)) continue;
        g.lineWidth = 3 * dpr;
        g.strokeStyle = 'rgba(10,11,13,0.85)';
        g.strokeText(text, x, y);
        g.fillStyle = 'rgba(244,244,244,0.72)';
        g.fillText(text, x, y);
      }
      // street names (zoomed in): one label per named road, along its longest visible segment
      if (s > 0.85) {
        const net = game.world.network;
        g.font = `${Math.round(11 * dpr)}px 'Segoe UI', sans-serif`;
        const seen = new Set<string>();
        const cs = tiles.cs;
        for (let cx = Math.floor(wx0 / cs); cx <= Math.floor(wx1 / cs); cx++)
          for (let cz = Math.floor(wz0 / cs); cz <= Math.floor(wz1 / cs); cz++)
            for (const sg of game.world.segmentsIn(`${cx}_${cz}`)) {
              const r = net.roads[sg >> 12];
              if (!r.n || r.t > 6 || seen.has(r.n)) continue;
              const a = r.p[sg & 4095], b = r.p[(sg & 4095) + 1];
              const ax = sx(net.nodeX[a]), ay = sz(net.nodeZ[a]), bx = sx(net.nodeX[b]), by = sz(net.nodeZ[b]);
              const len = Math.hypot(bx - ax, by - ay);
              const tw = g.measureText(r.n).width;
              if (len < tw + 16 * dpr) continue;
              const mx = (ax + bx) / 2, my = (ay + by) / 2;
              if (mx < 0 || my < 0 || mx > W || my > H) continue;
              if (!free(mx - tw / 2, my - 8 * dpr, tw, 16 * dpr)) continue;
              seen.add(r.n);
              let ang = Math.atan2(by - ay, bx - ax);
              if (ang > Math.PI / 2) ang -= Math.PI;
              if (ang < -Math.PI / 2) ang += Math.PI;
              g.save();
              g.translate(mx, my);
              g.rotate(ang);
              g.lineWidth = 3 * dpr;
              g.strokeStyle = 'rgba(10,11,13,0.9)';
              g.strokeText(r.n, 0, 0);
              g.fillStyle = 'rgba(220,221,224,0.9)';
              g.fillText(r.n, 0, 0);
              g.restore();
            }
      }
      // POIs
      const r = (s > 0.6 ? 9 : 7) * dpr;
      for (const p of places) {
        const c = p.cat!;
        if (!st.filters.has(c.id)) continue;
        if (c.id !== 'landmark' && c.id !== 'fuel' && s < 0.22) continue;
        if (!inView(p.x, p.z, 30 / s)) continue;
        drawGlyph(g, c.glyph, sx(p.x), sz(p.z), c.id === 'landmark' ? r * 1.15 : r, c.color);
      }
      // missions, waypoint, selection, player
      for (const m of game.missions.markers()) drawWaypoint(g, sx(m.x), sz(m.z), 9 * dpr, m.color);
      if (game.nav.destination && !game.missions.active) drawWaypoint(g, sx(game.nav.destination.x), sz(game.nav.destination.z), 9 * dpr, game.nav.color);
      if (st.sel) {
        g.strokeStyle = '#f4f4f4';
        g.lineWidth = 2 * dpr;
        g.beginPath();
        g.arc(sx(st.sel.x), sz(st.sel.z), 15 * dpr, 0, Math.PI * 2);
        g.stroke();
      }
      const pl = game.player.physics;
      drawPlayerArrow(g, sx(pl.x), sz(pl.z), Math.PI - pl.heading, 10 * dpr);
      bump((x) => x + 1); // scale bar
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => (dirty.current = true));
    if (wrap.current) ro.observe(wrap.current);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [game, index, places, tiles]);

  useEffect(() => {
    dirty.current = true;
  }, [sel, preview]);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const v = view.current;
    return { x: v.cx + (clientX - rect.left - rect.width / 2) / v.scale, z: v.cz + (clientY - rect.top - rect.height / 2) / v.scale };
  };
  const pickAt = (clientX: number, clientY: number): Place => {
    const w = toWorld(clientX, clientY);
    const tol = 14 / view.current.scale;
    let best: Place | null = null, bd = tol;
    for (const p of places) {
      if (!filters.has(p.cat!.id)) continue;
      const d = Math.hypot(p.x - w.x, p.z - w.z);
      if (d < bd) (bd = d), (best = p);
    }
    if (best) return best;
    const h = game.world.network.nearest(w.x, w.z, 150);
    const road = h ? game.world.network.roads[h.road].n : '';
    return { n: road || 'Map location', x: w.x, z: w.z, cat: null, kind: game.world.nearestPlaceName(w.x, w.z) || 'Karachi' };
  };
  const select = (p: Place | null, centre = false) => {
    setSel(p);
    if (!p) return setPreview(null);
    const pl = game.player.physics;
    setPreview(game.world.network.route(pl.x, pl.z, p.x, p.z, pl.heading));
    if (centre) Object.assign(target.current, { cx: p.x, cz: p.z, scale: Math.max(target.current.scale, 0.7) });
  };
  const setWaypoint = (p: Place | null) => {
    if (!p) return;
    if (game.missions.active) {
      uiSound.error();
      return;
    }
    uiSound.confirm();
    game.setDestination(p.x, p.z, p.n);
    setPreview(null);
    dirty.current = true;
  };
  const removeWaypoint = () => {
    if (!game.nav.destination || game.missions.active) return uiSound.error();
    uiSound.back();
    game.clearDestination();
    dirty.current = true;
    bump((x) => x + 1);
  };
  const centrePlayer = () => {
    const pl = game.player.physics;
    Object.assign(target.current, { cx: pl.x, cz: pl.z });
  };
  const zoomBy = (f: number, clientX?: number, clientY?: number) => {
    const t = target.current;
    const ns = Math.max(MIN_SCALE, Math.min(MAX_SCALE, t.scale * f));
    if (clientX !== undefined && clientY !== undefined) {
      // keep the point under the cursor fixed
      const rect = ref.current!.getBoundingClientRect();
      const mx = clientX - rect.left - rect.width / 2, my = clientY - rect.top - rect.height / 2;
      const wx = t.cx + mx / t.scale, wz = t.cz + my / t.scale;
      t.cx = wx - mx / ns;
      t.cz = wz - my / ns;
    }
    t.scale = ns;
  };

  useLayer(
    {
      onKey: (e) => {
        const k = e.key.toLowerCase();
        if (e.target instanceof HTMLInputElement) return;
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', '+', '=', '-', 'pageup', 'pagedown'].includes(k)) {
          keys.current.add(k);
          return true;
        }
        if (k === 'enter') {
          setWaypoint(sel ?? pickAt(...centreClient()));
          return true;
        }
        if (k === 'backspace' || k === 'delete') return removeWaypoint(), true;
        if (k === 'c') return centrePlayer(), true;
      },
    },
    active,
  );
  useEffect(() => {
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    const blur = () => keys.current.clear();
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);
  const centreClient = (): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };

  const pl = game.player.physics;
  const dist = sel ? Math.hypot(sel.x - pl.x, sel.z - pl.z) : 0;
  const isWp = !!sel && !!game.nav.destination && Math.hypot(game.nav.destination.x - sel.x, game.nav.destination.z - sel.z) < 5;
  // scale bar: a round distance that is 60–150 px long
  const sc = view.current.scale;
  const nice = [50, 100, 200, 500, 1000, 2000, 5000].find((m) => m * sc >= 60) ?? 5000;

  return (
    <div className="mapview">
      <div
        ref={wrap}
        className="map-canvas"
        tabIndex={0}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d && e.buttons) {
            const dx = e.clientX - d.x, dy = e.clientY - d.y;
            if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
            const t = target.current, v = view.current;
            t.cx -= dx / t.scale;
            t.cz -= dy / t.scale;
            v.cx -= dx / v.scale;
            v.cz -= dy / v.scale;
            dirty.current = true;
            d.x = e.clientX;
            d.y = e.clientY;
            setHover(null);
            return;
          }
          const w = toWorld(e.clientX, e.clientY);
          const tol = 12 / view.current.scale;
          const near = places.find((p) => filters.has(p.cat!.id) && Math.abs(p.x - w.x) < tol && Math.abs(p.z - w.z) < tol);
          const rect = ref.current!.getBoundingClientRect();
          setHover(near ? { x: e.clientX - rect.left, y: e.clientY - rect.top, n: near.n } : null);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved) {
            uiSound.tab();
            select(pickAt(e.clientX, e.clientY));
          }
        }}
        onDoubleClick={(e) => setWaypoint(pickAt(e.clientX, e.clientY))}
        onWheel={(e) => zoomBy(e.deltaY > 0 ? 0.8 : 1.25, e.clientX, e.clientY)}
        onContextMenu={(e) => {
          e.preventDefault();
          removeWaypoint();
        }}
      >
        <canvas ref={ref} />
        <div className="reticle" />
        {hover && (
          <div className="hover" style={{ left: hover.x, top: hover.y }}>
            {hover.n}
          </div>
        )}
        <div className="scale">
          <span>{nice >= 1000 ? `${nice / 1000} km` : `${nice} m`}</span>
          <i style={{ width: nice * sc }} />
        </div>
        <div className="attrib">© OpenStreetMap contributors</div>
      </div>
      <div className="map-side">
        <div className="box">
          <input className="search" placeholder="Search places, districts, landmarks" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.currentTarget.blur(), setQ(''))} />
          {results.length > 0 && (
            <div className="results">
              {results.map((d, i) => (
                <button
                  key={d.n + i}
                  className={`result-item ${sel === d ? 'sel' : ''}`}
                  onMouseEnter={() => uiSound.hover()}
                  onClick={() => {
                    uiSound.tab();
                    select(d, true);
                  }}
                >
                  <span>{d.n}</span>
                  <small>{d.kind}</small>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="box dest">
          {sel ? (
            <>
              <div className="cat">{sel.cat ? sel.cat.label.replace(/s$/, '') : sel.kind}</div>
              <h4>{sel.n}</h4>
              <div className="nums">
                <span>
                  Direct <b>{formatDist(dist)}</b>
                </span>
                <span>
                  By road <b>{preview ? formatDist(preview.length) : isWp && game.nav.route ? formatDist(game.nav.info().remaining) : '—'}</b>
                </span>
              </div>
              <div className="acts">
                {isWp ? (
                  <Btn sm onClick={removeWaypoint}>
                    <Keycap k="Del" ghost /> Remove waypoint
                  </Btn>
                ) : (
                  <Btn sm kind="primary" disabled={!!game.missions.active} onClick={() => setWaypoint(sel)}>
                    <Keycap k="Enter" ghost /> Set waypoint
                  </Btn>
                )}
                <Btn sm onClick={() => select(null)}>
                  Clear
                </Btn>
              </div>
              {game.missions.active && <div className="dim" style={{ fontSize: 12 }}>A mission is active — its route has priority.</div>}
            </>
          ) : game.nav.destination ? (
            <>
              <div className="cat">Active waypoint</div>
              <h4>{game.nav.destination.label}</h4>
              <div className="nums">
                <span>
                  Remaining <b>{game.nav.route ? formatDist(game.nav.info().remaining) : '—'}</b>
                </span>
              </div>
              {!game.missions.active && (
                <div className="acts">
                  <Btn sm onClick={removeWaypoint}>
                    <Keycap k="Del" ghost /> Remove waypoint
                  </Btn>
                </div>
              )}
            </>
          ) : (
            <div className="muted" style={{ fontSize: 14 }}>
              Click the map to inspect a place, double-click or press Enter to set a waypoint.
            </div>
          )}
        </div>
        <div className="box grow">
          <div className="filters">
            {CATS.map((c) => (
              <button
                key={c.id}
                className={`filter ${filters.has(c.id) ? 'on' : ''}`}
                onClick={() => {
                  uiSound.toggle(!filters.has(c.id));
                  const n = new Set(filters);
                  if (n.has(c.id)) n.delete(c.id);
                  else n.add(c.id);
                  setFilters(n);
                }}
              >
                <span className="sw" style={{ background: c.color, borderRadius: '50%' }} />
                {c.label}
                <span className="ck" />
              </button>
            ))}
          </div>
          <div className="filters" style={{ marginTop: 4 }}>
            <span className="filter on" style={{ cursor: 'default' }}>
              <span className="sw" style={{ background: game.nav.color }} /> GPS route
            </span>
            <span className="filter on" style={{ cursor: 'default' }}>
              <span className="sw" style={{ background: '#ffcc33', borderRadius: '50%' }} /> Mission
            </span>
            <span className="filter on" style={{ cursor: 'default' }}>
              <span className="sw" style={{ background: '#f4f4f4', clipPath: 'polygon(50% 0, 100% 100%, 50% 75%, 0 100%)' }} /> You
            </span>
            <span className="filter on" style={{ cursor: 'default' }}>
              <span className="sw" style={{ background: 'transparent', borderTop: '2px dashed #f4f4f4' }} /> Route preview
            </span>
          </div>
        </div>
        <div className="box">
          <Legend items={[['WASD', 'Pan'], ['+ −', 'Zoom'], ['C', 'Centre'], ['Enter', 'Waypoint'], ['Del', 'Remove']]} />
        </div>
      </div>
    </div>
  );
}
