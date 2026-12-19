import * as THREE from 'three';
import type { World } from '../world/World';
import type { Navigator } from '../nav/Navigator';
import type { PlayerVehicle } from '../vehicle/PlayerVehicle';
import { buildVehicleMesh, createVehicleMaterials } from '../vehicle/VehicleModel';
import { VEHICLES } from '../vehicle/catalog';
import { pedestrianGeom } from '../world/props';

export type MissionType = 'taxi' | 'delivery' | 'parking' | 'timetrial' | 'coastal' | 'school';

export const MISSION_INFO: Record<MissionType, { title: string; urdu: string; desc: string }> = {
  taxi: { title: 'Taxi Driver', urdu: 'ٹیکسی ڈرائیور', desc: 'Pick up passengers and drop them across Karachi. Smooth driving earns tips.' },
  delivery: { title: 'Delivery Rider', urdu: 'ڈیلیوری', desc: 'Collect food from restaurants and deliver it hot before the timer runs out.' },
  parking: { title: 'Parking Challenge', urdu: 'پارکنگ', desc: 'Squeeze into tight roadside spots between parked cars.' },
  timetrial: { title: 'Time Trial', urdu: 'ٹائم ٹرائل', desc: 'Race through checkpoints on real Karachi roads against the clock.' },
  coastal: { title: 'Coastal Drive', urdu: 'ساحلی سفر', desc: 'A relaxed sunset cruise along Sea View towards Do Darya.' },
  school: { title: 'Driving School', urdu: 'ڈرائیونگ اسکول', desc: 'Learn the basics, traffic signals, indicators, parking and reversing.' },
};

export const SCHOOL_LESSONS = [
  { id: 'basics', title: 'Lesson 1 — Accelerate & Stop', text: 'Drive to the marker ahead and come to a complete stop inside it.' },
  { id: 'signals', title: 'Lesson 2 — Signals & Speed', text: 'Follow the GPS. Stay under 50 km/h and never run a red light.' },
  { id: 'indicators', title: 'Lesson 3 — Indicators', text: 'Use Q / E indicators before every turn on the route.' },
  { id: 'parking', title: 'Lesson 4 — Parallel Parking', text: 'Park on the left between the two cars. Take your time.' },
  { id: 'reverse', title: 'Lesson 5 — Reversing', text: 'Reverse back along the road into the marker behind you.' },
];

export interface MissionHud {
  type: MissionType;
  title: string;
  objective: string;
  timeLeft: number | null;
  elapsed: number;
  reward: number;
  progress: string;
  condition: number | null; // passenger comfort / parcel condition
}

interface Target {
  x: number;
  z: number;
  radius: number;
  stop: boolean;
  label: string;
  heading?: number; // required heading (parking)
  reverse?: boolean;
}

export interface MissionCallbacks {
  pay(amount: number, reason: string): void;
  toast(text: string, kind?: 'info' | 'good' | 'bad'): void;
  complete(type: MissionType, reward: number, extra?: { lesson?: string; time?: number; key?: string }): void;
  failed(type: MissionType, reason: string): void;
}

export class MissionSystem {
  active: MissionType | null = null;
  private world: World;
  private nav: Navigator;
  private scene: THREE.Scene;
  private cb: MissionCallbacks;
  private stage = 0;
  private targets: Target[] = [];
  private timeLeft: number | null = null;
  private elapsed = 0;
  private reward = 0;
  private condition: number | null = null;
  private title = '';
  private objective = '';
  private stopTimer = 0;
  private beacon: THREE.Mesh;
  private beaconRing: THREE.Mesh;
  private gates: THREE.Mesh[] = [];
  private props: THREE.Object3D[] = [];
  private extraColliders = false;
  private passenger: THREE.Mesh | null = null;
  private lesson = '';
  private speedViolation = 0;
  private routeLen = 0;
  private indicatorNodes: { x: number; z: number; type: string; checked: boolean }[] = [];
  private trialKey = '';
  private rng = Math.random;

  constructor(scene: THREE.Scene, world: World, nav: Navigator, cb: MissionCallbacks) {
    this.scene = scene;
    this.world = world;
    this.nav = nav;
    this.cb = cb;
    const mat = new THREE.MeshBasicMaterial({ color: '#ffcc33', transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
    this.beacon = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 60, 24, 1, true), mat);
    this.beacon.visible = false;
    this.beaconRing = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.2, 32), new THREE.MeshBasicMaterial({ color: '#ffcc33', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    this.beaconRing.rotation.x = -Math.PI / 2;
    this.beaconRing.visible = false;
    scene.add(this.beacon, this.beaconRing);
  }

  hud(): MissionHud | null {
    if (!this.active) return null;
    return {
      type: this.active,
      title: this.title,
      objective: this.objective,
      timeLeft: this.timeLeft,
      elapsed: this.elapsed,
      reward: this.reward,
      progress: this.active === 'timetrial' ? `Checkpoint ${Math.min(this.stage + 1, this.targets.length)}/${this.targets.length}` : '',
      condition: this.condition,
    };
  }

  /** Random point on a drivable road roughly `min..max` metres away. */
  private randomRoadPoint(px: number, pz: number, min: number, max: number, filter = (t: number) => t >= 2 && t <= 6) {
    const net = this.world.network;
    for (let i = 0; i < 40; i++) {
      const a = this.rng() * Math.PI * 2, d = min + this.rng() * (max - min);
      const h = net.nearest(px + Math.cos(a) * d, pz + Math.sin(a) * d, 80, (r) => filter(r.t) && !r.br);
      if (!h) continue;
      const r = net.roads[h.road];
      const A = r.p[h.seg], B = r.p[h.seg + 1];
      const x = net.nodeX[A] + (net.nodeX[B] - net.nodeX[A]) * h.t, z = net.nodeZ[A] + (net.nodeZ[B] - net.nodeZ[A]) * h.t;
      if (this.world.terrainHeight(x, z) < -0.1) continue;
      const route = net.route(px, pz, x, z);
      if (!route || route.length < min * 0.6) continue;
      return { x, z, road: r, hit: h, routeLen: route.length };
    }
    return null;
  }

  private placeName(x: number, z: number) {
    const h = this.world.network.nearest(x, z, 60);
    const road = h ? this.world.network.roads[h.road].n : '';
    const area = this.world.nearestPlaceName(x, z);
    return road ? `${road}${area ? ', ' + area : ''}` : area || 'Karachi';
  }

  start(type: MissionType, car: PlayerVehicle, opts: { lesson?: string } = {}) {
    this.cancel(true);
    const p = car.physics;
    this.active = type;
    this.stage = 0;
    this.elapsed = 0;
    this.timeLeft = null;
    this.condition = null;
    this.targets = [];
    this.stopTimer = 0;
    this.speedViolation = 0;
    this.title = MISSION_INFO[type].title;
    const from = { x: p.x, z: p.z, heading: p.heading };
    const fail = (msg: string) => {
      this.cb.toast(msg, 'bad');
      this.active = null;
      return false;
    };

    if (type === 'taxi') {
      const pick = this.randomRoadPoint(p.x, p.z, 250, 700);
      if (!pick) return fail('No passengers nearby — try another area.');
      const drop = this.randomRoadPoint(pick.x, pick.z, 1200, 3200);
      if (!drop) return fail('No passengers nearby — try another area.');
      this.targets = [
        { x: pick.x, z: pick.z, radius: 9, stop: true, label: `Passenger at ${this.placeName(pick.x, pick.z)}` },
        { x: drop.x, z: drop.z, radius: 10, stop: true, label: this.placeName(drop.x, drop.z) },
      ];
      this.routeLen = drop.routeLen;
      this.reward = Math.round((150 + (drop.routeLen / 1000) * 65) / 10) * 10;
      this.condition = 100;
      this.objective = `Pick up the passenger near ${this.targets[0].label.replace('Passenger at ', '')}`;
      this.spawnPassenger(pick.x, pick.z);
    } else if (type === 'delivery') {
      const foods = this.world.index.pois.filter((q) => q.k === 'food' && q.n && Math.hypot(q.x - p.x, q.z - p.z) < 1500 && Math.hypot(q.x - p.x, q.z - p.z) > 200);
      const shop = foods.length ? foods[Math.floor(this.rng() * foods.length)] : null;
      const pick = shop ? { x: shop.x, z: shop.z } : this.randomRoadPoint(p.x, p.z, 300, 800);
      if (!pick) return fail('No restaurants nearby.');
      const drop = this.randomRoadPoint(pick.x, pick.z, 1000, 2800, (t) => t >= 4 && t <= 7);
      if (!drop) return fail('No delivery address found nearby.');
      const shopName = shop?.n || 'the restaurant';
      this.targets = [
        { x: pick.x, z: pick.z, radius: 14, stop: true, label: shopName },
        { x: drop.x, z: drop.z, radius: 10, stop: true, label: this.placeName(drop.x, drop.z) },
      ];
      this.routeLen = drop.routeLen;
      this.reward = Math.round((250 + (drop.routeLen / 1000) * 45) / 10) * 10;
      this.condition = 100;
      this.objective = `Collect the order from ${shopName}`;
    } else if (type === 'parking' || (type === 'school' && opts.lesson === 'parking')) {
      const spot = this.parkingSpot(p.x, p.z, type === 'school' ? 60 : 150, type === 'school' ? 200 : 420);
      if (!spot) return fail('No suitable parking spot nearby.');
      this.targets = [spot];
      this.timeLeft = type === 'school' ? null : 75 + Math.hypot(spot.x - p.x, spot.z - p.z) / 9;
      this.reward = type === 'school' ? 2000 : 700;
      this.objective = 'Park between the cars on the LEFT side of the road';
    } else if (type === 'timetrial') {
      const lm = this.world.index.landmarks.filter((l) => {
        const d = Math.hypot(l.x - p.x, l.z - p.z);
        return d > 1800 && d < 4500;
      });
      const dest = lm.length ? lm[Math.floor(this.rng() * lm.length)] : null;
      const target = dest ? { x: dest.x, z: dest.z } : this.randomRoadPoint(p.x, p.z, 2000, 3500);
      if (!target) return fail('No time-trial route available here.');
      const route = this.world.network.route(p.x, p.z, target.x, target.z, p.heading);
      if (!route) return fail('No time-trial route available here.');
      // checkpoints every ~300 m
      for (let d = 300; d < route.length - 50; d += 300) {
        const i = route.cum.findIndex((c) => c >= d);
        const pt = route.pts[Math.max(0, i)];
        this.targets.push({ x: pt.x, z: pt.z, radius: 14, stop: false, label: 'Checkpoint' });
      }
      const end = route.pts[route.pts.length - 1];
      this.targets.push({ x: end.x, z: end.z, radius: 15, stop: false, label: dest?.n ?? 'Finish' });
      this.timeLeft = Math.round(route.length / 15.5 + 12);
      this.reward = Math.round((800 + route.length * 0.25) / 50) * 50;
      this.trialKey = `${Math.round(p.x / 200)}_${Math.round(p.z / 200)}->${dest?.n ?? 'pt'}`;
      this.title = `Time Trial: to ${dest?.n ?? 'Finish'}`;
      this.objective = 'Reach every checkpoint before time runs out';
      this.buildGates();
    } else if (type === 'coastal') {
      const sea = this.world.index.landmarks.find((l) => /sea view/i.test(l.n));
      const dd = this.world.index.landmarks.find((l) => /do darya/i.test(l.n));
      if (!sea || !dd) return fail('Coastal landmarks unavailable.');
      const nearSea = Math.hypot(sea.x - p.x, sea.z - p.z) < 400;
      this.targets = nearSea
        ? [{ x: dd.x, z: dd.z, radius: 30, stop: false, label: 'Do Darya' }]
        : [{ x: sea.x, z: sea.z, radius: 40, stop: false, label: 'Sea View' }, { x: dd.x, z: dd.z, radius: 30, stop: false, label: 'Do Darya' }];
      this.reward = 500;
      this.objective = nearSea ? 'Cruise along the coast to Do Darya' : 'Head to Sea View beach';
    } else if (type === 'school') {
      this.lesson = opts.lesson ?? 'basics';
      const L = SCHOOL_LESSONS.find((l) => l.id === this.lesson)!;
      this.title = L.title;
      this.objective = L.text;
      this.reward = 2000;
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      if (this.lesson === 'basics') {
        this.targets = [{ x: p.x + fx * 110, z: p.z + fz * 110, radius: 5, stop: true, label: 'Stop marker' }];
      } else if (this.lesson === 'reverse') {
        this.targets = [{ x: p.x - fx * 35, z: p.z - fz * 35, radius: 3.5, stop: true, label: 'Reverse marker', heading: p.heading, reverse: true }];
      } else {
        const dest = this.randomRoadPoint(p.x, p.z, 600, 1300, (t) => t >= 2 && t <= 6);
        if (!dest) return fail('Could not plan a lesson route here.');
        this.targets = [{ x: dest.x, z: dest.z, radius: 10, stop: true, label: this.placeName(dest.x, dest.z) }];
      }
    }
    this.cb.toast(`${this.title} started`, 'info');
    this.setStageTarget(from);
    return true;
  }

  private setStageTarget(from: { x: number; z: number; heading: number }) {
    const t = this.targets[this.stage];
    if (!t) return;
    this.beacon.visible = true;
    this.beaconRing.visible = true;
    const y = this.world.groundHeight(t.x, t.z, 50);
    this.beacon.position.set(t.x, y + 30, t.z);
    this.beaconRing.position.set(t.x, y + 0.15, t.z);
    this.beacon.scale.set(t.radius / 3, 1, t.radius / 3);
    this.beaconRing.scale.setScalar(t.radius / 3);
    const color = this.active === 'timetrial' ? '#ff4fd8' : this.active === 'school' ? '#3ddc84' : '#ffcc33';
    (this.beacon.material as THREE.MeshBasicMaterial).color.set(color);
    (this.beaconRing.material as THREE.MeshBasicMaterial).color.set(color);
    if (!(this.active === 'school' && (this.lesson === 'basics' || this.lesson === 'reverse'))) this.nav.setDestination(t.x, t.z, t.label, from, color);
    // lesson 3: remember turn nodes on the route for indicator checks
    if (this.active === 'school' && this.lesson === 'indicators' && this.nav.route) {
      const net = this.world.network;
      this.indicatorNodes = this.nav.route.steps
        .filter((s) => s.type === 'left' || s.type === 'right')
        .map((s) => ({ x: net.nodeX[s.node], z: net.nodeZ[s.node], type: s.type, checked: false }));
    }
  }

  private buildGates() {
    const mat = new THREE.MeshBasicMaterial({ color: '#ff4fd8', transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false });
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      const next = this.targets[i + 1] ?? t;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(7, 0.35, 8, 40), mat);
      const y = this.world.groundHeight(t.x, t.z, 50);
      ring.position.set(t.x, y + 4, t.z);
      ring.rotation.y = Math.atan2(next.x - t.x, next.z - t.z);
      this.scene.add(ring);
      this.gates.push(ring);
    }
  }

  private parkingSpot(px: number, pz: number, min: number, max: number): Target | null {
    const net = this.world.network;
    for (let i = 0; i < 60; i++) {
      const a = this.rng() * Math.PI * 2, d = min + this.rng() * (max - min);
      const h = net.nearest(px + Math.cos(a) * d, pz + Math.sin(a) * d, 60, (r) => (r.t === 6 || r.t === 5 || r.t === 4) && !r.br);
      if (!h) continue;
      const r = net.roads[h.road];
      const A = r.p[h.seg], B = r.p[h.seg + 1];
      const dx = net.nodeX[B] - net.nodeX[A], dz = net.nodeZ[B] - net.nodeZ[A];
      const L = Math.hypot(dx, dz);
      if (L < 34) continue;
      const ux = dx / L, uz = dz / L;
      const t = 0.5;
      const off = r.w / 2 + 1.1; // left kerb (LHT): left normal = (uz, -ux)
      const cx = net.nodeX[A] + dx * t + uz * off, cz = net.nodeZ[A] + dz * t - ux * off;
      if (this.world.terrainHeight(cx, cz) < -0.1) continue;
      // two parked cars, 6.8 m apart centre to centre gap for the slot
      const slot = 7.2;
      const spec = VEHICLES[4];
      for (const s of [-1, 1]) {
        const mats = createVehicleMaterials(null, { paint: s > 0 ? '#a8adb3' : '#7b1b1b', plate: 'PRK-' + (100 + Math.floor(this.rng() * 899)) });
        const m = buildVehicleMesh(spec.body, spec, mats, 3, 0, true, { lod: 1, player: false });
        const ox = cx + ux * s * slot, oz = cz + uz * s * slot;
        m.root.position.set(ox, this.world.groundHeight(ox, oz, 1), oz);
        m.root.rotation.y = Math.atan2(ux, uz);
        this.scene.add(m.root);
        this.props.push(m.root);
        const rr = spec.width / 2;
        for (const k of [-1, 0, 1]) this.world.collision.add('mission', { type: 1, x: ox + ux * k * (spec.length / 2 - rr), z: oz + uz * k * (spec.length / 2 - rr), r: rr, y0: -1, y1: 2, kind: 2 });
      }
      this.extraColliders = true;
      // painted bay lines
      const lines = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 6.2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18, depthWrite: false }));
      lines.rotation.set(-Math.PI / 2, 0, Math.atan2(ux, uz));
      lines.position.set(cx, 0.12, cz);
      this.scene.add(lines);
      this.props.push(lines);
      return { x: cx, z: cz, radius: 1.3, stop: true, label: 'Parking spot', heading: Math.atan2(ux, uz) };
    }
    return null;
  }

  private spawnPassenger(x: number, z: number) {
    this.passenger = new THREE.Mesh(pedestrianGeom(), new THREE.MeshStandardMaterial({ vertexColors: true, color: '#e0c070' }));
    const h = this.world.network.nearest(x, z, 40);
    let px = x, pz = z;
    if (h) {
      const r = this.world.network.roads[h.road];
      const A = r.p[h.seg], B = r.p[h.seg + 1];
      const net = this.world.network;
      const dx = net.nodeX[B] - net.nodeX[A], dz = net.nodeZ[B] - net.nodeZ[A];
      const L = Math.hypot(dx, dz) || 1;
      px = x + (dz / L) * (r.w / 2 + 1.5);
      pz = z - (dx / L) * (r.w / 2 + 1.5);
    }
    this.passenger.position.set(px, 0.05, pz);
    this.passenger.castShadow = true;
    this.scene.add(this.passenger);
  }

  /** Called by the game for impacts (passenger comfort / parcel condition). */
  notifyImpact(speed: number) {
    if (this.condition !== null && this.stage >= 1) {
      this.condition = Math.max(0, this.condition - speed * 3);
      if (this.active === 'taxi' && speed > 4) this.cb.toast('Passenger: "Bhai, aaram se!"', 'bad');
    }
  }

  notifyRedLight() {
    if (this.active === 'school' && (this.lesson === 'signals' || this.lesson === 'indicators')) {
      this.cb.failed('school', 'You ran a red light. Lesson failed.');
      this.cancel(true);
    } else if (this.active === 'taxi') {
      this.condition = Math.max(0, (this.condition ?? 100) - 15);
    }
  }

  update(dt: number, car: PlayerVehicle, indicator: string) {
    if (!this.active) return;
    const p = car.physics;
    this.elapsed += dt;
    if (this.timeLeft !== null) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.cb.failed(this.active, 'Out of time!');
        this.cancel(true);
        return;
      }
    }
    this.beacon.rotation.y += dt;
    const pulse = 1 + Math.sin(this.elapsed * 4) * 0.06;
    this.beaconRing.scale.setScalar((this.targets[this.stage]?.radius ?? 3) / 3 * pulse);

    // comfort: harsh accelerations upset passengers / spill food
    if (this.condition !== null && this.stage >= 1) {
      const g = Math.hypot(p.ax, p.ay) / 9.81;
      if (g > 0.65) this.condition = Math.max(0, this.condition - (g - 0.65) * dt * 25);
    }
    // driving school constraints
    if (this.active === 'school' && (this.lesson === 'signals' || this.lesson === 'indicators')) {
      if (p.kmh > 55) {
        this.speedViolation += dt;
        if (this.speedViolation > 3) {
          this.cb.failed('school', 'Speeding! Keep under 50 km/h.');
          this.cancel(true);
          return;
        }
      } else this.speedViolation = Math.max(0, this.speedViolation - dt);
    }
    if (this.active === 'school' && this.lesson === 'indicators') {
      for (const n of this.indicatorNodes) {
        if (n.checked) continue;
        const d = Math.hypot(n.x - p.x, n.z - p.z);
        if (d < 25 && d > 8) {
          const ok = (n.type === 'left' && indicator === 'left') || (n.type === 'right' && indicator === 'right');
          if (ok) {
            n.checked = true;
            this.cb.toast('Good — indicator on before the turn', 'good');
          }
        } else if (d <= 8) {
          n.checked = true;
          if (!((n.type === 'left' && indicator === 'left') || (n.type === 'right' && indicator === 'right'))) {
            this.cb.failed('school', `You turned ${n.type} without indicating. Lesson failed.`);
            this.cancel(true);
            return;
          }
        }
      }
    }

    const t = this.targets[this.stage];
    if (!t) return;
    const d = Math.hypot(t.x - p.x, t.z - p.z);
    let inside = d < t.radius;
    if (inside && t.heading !== undefined) {
      // parking/reversing: alignment
      let dh = Math.abs(((p.heading - t.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
      if (!t.reverse) dh = Math.min(dh, Math.PI - dh); // parallel parking either direction acceptable
      inside = dh < 0.22;
      if (t.reverse && p.gear >= 0) inside = false;
    }
    if (t.stop) {
      if (inside && Math.abs(p.kmh) < 2) {
        this.stopTimer += dt;
        if (this.stopTimer > (t.heading !== undefined ? 1.2 : 0.6)) this.advance(car);
      } else this.stopTimer = 0;
    } else if (inside) this.advance(car);
  }

  private advance(car: PlayerVehicle) {
    const p = car.physics;
    const type = this.active!;
    this.stopTimer = 0;
    this.stage++;
    if (type === 'taxi' && this.stage === 1) {
      if (this.passenger) {
        this.scene.remove(this.passenger);
        this.passenger = null;
      }
      this.cb.toast('Passenger aboard: "Salaam! Please take me there."', 'good');
      this.objective = `Drop off at ${this.targets[1].label}`;
    } else if (type === 'delivery' && this.stage === 1) {
      this.timeLeft = Math.round(this.routeLen / 9.5 + 45);
      this.cb.toast('Order collected — deliver it hot!', 'good');
      this.objective = `Deliver to ${this.targets[1].label}`;
    } else if (type === 'timetrial' && this.stage < this.targets.length) {
      const gate = this.gates[this.stage - 1];
      if (gate) gate.visible = false;
      this.cb.toast(`Checkpoint ${this.stage}/${this.targets.length}`, 'info');
    } else if (type === 'coastal' && this.stage === 1 && this.targets.length > 1) {
      this.objective = 'Cruise along the coast to Do Darya';
    }
    if (this.stage >= this.targets.length) {
      // complete
      let reward = this.reward;
      if (this.condition !== null) reward = Math.round((reward * (0.4 + (this.condition / 100) * 0.6)) / 10) * 10;
      if (type === 'taxi' && this.condition !== null && this.condition > 85) {
        const tip = 100 + Math.round(this.rng() * 4) * 50;
        reward += tip;
        this.cb.toast(`Tip received: Rs ${tip}`, 'good');
      }
      if (type === 'timetrial' && this.timeLeft !== null) reward += Math.round(this.timeLeft * 20);
      this.cb.complete(type, reward, { lesson: this.lesson, time: this.elapsed, key: this.trialKey });
      this.cancel(false);
      return;
    }
    this.setStageTarget({ x: p.x, z: p.z, heading: p.heading });
  }

  cancel(clearNav: boolean) {
    this.active = null;
    this.beacon.visible = false;
    this.beaconRing.visible = false;
    for (const g of this.gates) {
      this.scene.remove(g);
      g.geometry.dispose();
    }
    this.gates = [];
    for (const o of this.props) this.scene.remove(o);
    this.props = [];
    if (this.extraColliders) {
      this.world.collision.removeOwner('mission');
      this.extraColliders = false;
    }
    if (this.passenger) {
      this.scene.remove(this.passenger);
      this.passenger = null;
    }
    this.indicatorNodes = [];
    if (clearNav) this.nav.clear();
    else this.nav.clear();
  }

  /** Targets for the minimap. */
  markers(): { x: number; z: number; color: string }[] {
    if (!this.active) return [];
    const t = this.targets[this.stage];
    return t ? [{ x: t.x, z: t.z, color: this.active === 'timetrial' ? '#ff4fd8' : '#ffcc33' }] : [];
  }
}
