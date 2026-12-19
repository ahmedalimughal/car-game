import * as THREE from 'three';
import type { Route, RouteStep } from '../world/RoadNetwork';
import type { World } from '../world/World';

export interface NavInfo {
  active: boolean;
  label: string;
  remaining: number;
  nextStep: RouteStep | null;
  nextStepDist: number;
  afterStep: RouteStep | null;
  recalculating: boolean;
}

/** GPS: A* routes on the real road graph, turn-by-turn, off-route detection and auto re-routing. */
export class Navigator {
  route: Route | null = null;
  destination: { x: number; z: number; label: string } | null = null;
  progress = 0; // metres along route
  private progressIdx = 0;
  private offTimer = 0;
  private recalcFlash = 0;
  private ribbon: THREE.Mesh | null = null;
  private ribbonMat: THREE.MeshBasicMaterial;
  private world: World;
  private scene: THREE.Scene;
  showOnRoad = true;
  onArrive?: () => void;
  color = '#2fd3ff';

  constructor(scene: THREE.Scene, world: World) {
    this.scene = scene;
    this.world = world;
    this.ribbonMat = new THREE.MeshBasicMaterial({ color: this.color, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -10, fog: true });
  }

  setDestination(x: number, z: number, label: string, from: { x: number; z: number; heading: number }, color = '#2fd3ff') {
    this.destination = { x, z, label };
    this.color = color;
    this.ribbonMat.color.set(color);
    this.compute(from);
  }

  clear() {
    this.destination = null;
    this.route = null;
    this.removeRibbon();
  }

  private compute(from: { x: number; z: number; heading: number }) {
    if (!this.destination) return;
    const r = this.world.network.route(from.x, from.z, this.destination.x, this.destination.z, from.heading);
    this.route = r;
    this.progress = 0;
    this.progressIdx = 0;
    this.offTimer = 0;
    this.buildRibbon();
  }

  private removeRibbon() {
    if (this.ribbon) {
      this.scene.remove(this.ribbon);
      this.ribbon.geometry.dispose();
      this.ribbon = null;
    }
  }

  private buildRibbon() {
    this.removeRibbon();
    if (!this.route || !this.showOnRoad) return;
    const pts = this.route.pts;
    const pos: number[] = [];
    const w = 1.4;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const L = Math.hypot(dx, dz) || 1;
      const lx = (dz / L) * w, lz = (-dx / L) * w;
      // keep to the left lane visually (LHT): shift ribbon 1.6 m to the left
      const sx = (dz / L) * 1.6, sz = (-dx / L) * 1.6;
      const ya = a.y + 0.12, yb = b.y + 0.12;
      pos.push(
        a.x + lx + sx, ya, a.z + lz + sz, a.x - lx + sx, ya, a.z - lz + sz, b.x + lx + sx, yb, b.z + lz + sz,
        b.x + lx + sx, yb, b.z + lz + sz, a.x - lx + sx, ya, a.z - lz + sz, b.x - lx + sx, yb, b.z - lz + sz,
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.ribbon = new THREE.Mesh(g, this.ribbonMat);
    this.ribbon.frustumCulled = false;
    this.ribbon.renderOrder = 2;
    this.scene.add(this.ribbon);
  }

  setShowOnRoad(v: boolean) {
    this.showOnRoad = v;
    if (v) this.buildRibbon();
    else this.removeRibbon();
  }

  update(dt: number, px: number, pz: number, heading: number) {
    if (!this.route || !this.destination) return;
    const pts = this.route.pts;
    // advance progress: closest point on segments within a window ahead
    let best = Infinity, bestIdx = this.progressIdx, bestT = 0;
    for (let i = Math.max(0, this.progressIdx - 2); i < Math.min(pts.length - 1, this.progressIdx + 40); i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const L2 = dx * dx + dz * dz || 1e-6;
      let t = ((px - a.x) * dx + (pz - a.z) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t));
      if (d < best) {
        best = d;
        bestIdx = i;
        bestT = t;
      }
    }
    this.progressIdx = bestIdx;
    this.progress = this.route.cum[bestIdx] + (this.route.cum[bestIdx + 1] - this.route.cum[bestIdx]) * bestT;
    this.ribbonMat.opacity = 0.4 + Math.sin(performance.now() * 0.004) * 0.12;

    if (best > 32) {
      this.offTimer += dt;
      if (this.offTimer > 1.5) {
        this.recalcFlash = 2.5;
        this.compute({ x: px, z: pz, heading });
      }
    } else this.offTimer = 0;
    if (this.recalcFlash > 0) this.recalcFlash -= dt;

    if (Math.hypot(px - this.destination.x, pz - this.destination.z) < 22 || this.route.length - this.progress < 12) {
      this.onArrive?.();
    }
  }

  info(): NavInfo {
    if (!this.route || !this.destination) return { active: false, label: '', remaining: 0, nextStep: null, nextStepDist: 0, afterStep: null, recalculating: false };
    const steps = this.route.steps;
    let i = steps.findIndex((s) => s.dist > this.progress + 3);
    if (i < 0) i = steps.length - 1;
    const next = steps[i];
    return {
      active: true,
      label: this.destination.label,
      remaining: Math.max(0, this.route.length - this.progress),
      nextStep: next,
      nextStepDist: Math.max(0, next.dist - this.progress),
      afterStep: steps[i + 1] ?? null,
      recalculating: this.recalcFlash > 0,
    };
  }

  dispose() {
    this.removeRibbon();
    this.ribbonMat.dispose();
  }
}

export function stepText(s: RouteStep | null): string {
  if (!s) return '';
  const road = s.road && s.road !== 'unnamed road' ? ` onto ${s.road}` : '';
  switch (s.type) {
    case 'left': return `Turn left${road}`;
    case 'right': return `Turn right${road}`;
    case 'slight-left': return `Keep left${road}`;
    case 'slight-right': return `Keep right${road}`;
    case 'uturn': return `Make a U-turn${road}`;
    case 'straight': return `Continue${road}`;
    case 'arrive': return 'Arrive at destination';
  }
}

export function stepIcon(s: RouteStep | null): string {
  if (!s) return '↑';
  return { left: '↰', right: '↱', 'slight-left': '↖', 'slight-right': '↗', uturn: '↶', straight: '↑', arrive: '◎' }[s.type];
}

export function formatDist(m: number) {
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km`;
  return `${Math.round(m / 10) * 10} m`;
}
