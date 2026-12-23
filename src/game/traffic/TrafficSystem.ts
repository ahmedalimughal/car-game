import * as THREE from 'three';
import type { World } from '../world/World';
import type { RoadNetwork } from '../world/RoadNetwork';
import { buildVehicleMesh, createVehicleMaterials, type ModelKind, type VehicleMaterials, type VehicleMesh } from '../vehicle/VehicleModel';
import { getCarModel } from '../vehicle/carModels';
import { VEHICLES, randomPlate } from '../vehicle/catalog';
import { mulberry32, pedestrianGeom, signalPoleGeom } from '../world/props';
import { FootpathNav, Pedestrian } from './pedestrians';
import { getPeopleModels, loadPeopleModels, peopleDepthMaterial, setWalkMatrix, type PeopleModels } from '../world/people';

/**
 * AI traffic for Pakistani roads:
 *  - drives on the LEFT (lane offsets are to the left of the travel direction)
 *  - Intelligent Driver Model car-following, lane changes / overtaking on multi-lane roads
 *  - obeys signalised junctions (two-phase controllers built from real OSM traffic_signals)
 *  - indicators before turns, headlights at night, frequent horns (it's Karachi)
 */

type AgentState = 'drive' | 'stunned';

interface Agent {
  id: number;
  kind: ModelKind;
  /** the copy on screen: `detail` near the player, `lite` (if any) further away */
  mesh: VehicleMesh;
  detail: VehicleMesh;
  /** built-in light body for a car drawn from a 3D model, shown beyond DETAIL_FAR */
  lite: VehicleMesh | null;
  len: number;
  width: number;
  from: number;
  to: number;
  road: number;
  s: number; // distance along current edge
  edgeLen: number;
  speed: number;
  desired: number;
  lane: number;
  laneOffset: number; // current lateral offset (left of travel direction)
  laneTarget: number;
  next: { to: number; road: number } | null;
  turnSign: number; // -1 left, 1 right, 0 straight (for indicators)
  state: AgentState;
  stunTimer: number;
  honkCooldown: number;
  blockedTime: number;
  x: number;
  z: number;
  y: number;
  heading: number;
  wheelRot: number;
  /** Smooth corner through the node ahead: curve starts nr1 before it and ends nr2 after it (0 = none). */
  nr1: number;
  nr2: number;
  /** Corner just passed (still being driven): the previous edge's start node, offset and radii. pf < 0 = none. */
  pf: number;
  poff: number;
  cr1: number;
  cr2: number;
  yawRate: number;
  steer: number;
  /** safe speed for the corner ahead (cornerV) and for the one being driven out of (curV) */
  cornerV: number;
  curV: number;
  /** sideways speed while changing lanes (eases in and out) */
  latV: number;
  active: boolean;
  aggressiveness: number;
  stopForSignal: boolean;
}

interface SignalController {
  nodes: number[];
  axis: number; // reference bearing (rad) for phase A
  phase: number; // 0 A green, 1 A yellow, 2 all red, 3 B green, 4 B yellow, 5 all red
  timer: number;
  x: number;
  z: number;
  heads: { mesh: THREE.Group; group: 0 | 1 }[];
  built: boolean;
}

const PHASE_DUR = [16, 3, 1.5, 14, 3, 1.5];

/**
 * Traffic cars with a 3D model (20-130k triangles each) show it only near the player; further away they
 * switch to the built-in body, which looks the same at that size and costs a fraction. Two distances so a
 * car at the boundary doesn't flicker between the two.
 */
const DETAIL_NEAR = 45;
const DETAIL_FAR = 55;

export interface TrafficEvents {
  horn(x: number, z: number, kind: ModelKind): void;
  playerHitVehicle(speed: number, kind: ModelKind): void;
  redLightViolation(): void;
}

export class TrafficSystem {
  private world: World;
  private net: RoadNetwork;
  private scene: THREE.Scene;
  agents: Agent[] = [];
  private rng = mulberry32(1234);
  private controllers: SignalController[] = [];
  private nodeController = new Map<number, SignalController>();
  private lampMats: Record<string, THREE.MeshStandardMaterial>;
  private poleGeom = signalPoleGeom();
  private propsMat: THREE.Material;
  private sharedMats: Omit<VehicleMaterials, 'paint' | 'plate' | 'art' | 'rider'>;
  private paintMats: THREE.MeshPhysicalMaterial[];
  private pedestrians: Pedestrian[] = [];
  private walk: FootpathNav;
  /** Simple built-in figure, used until (or if) the character models load. */
  private pedMesh: THREE.InstancedMesh | null;
  /**
   * One instanced mesh per character model. Each has three instance-matrix buffers used in turn: writing to
   * a buffer the GPU may still be drawing from the frame before stalls the whole frame on some drivers.
   */
  private people: { meshes: THREE.InstancedMesh[]; ring: THREE.InstancedBufferAttribute[][]; frame: number } | null = null;
  private pedShadows: boolean;
  private disposed = false;
  density = 1;
  maxAgents = 40;
  spawnRadius = 260;
  events: TrafficEvents | null = null;
  private playerPrevSignalNode = -1;
  private time = 0;

  constructor(scene: THREE.Scene, world: World, quality: number) {
    this.scene = scene;
    this.world = world;
    this.net = world.network;
    this.maxAgents = [18, 30, 42, 56][quality];
    this.spawnRadius = [180, 230, 280, 340][quality];
    this.propsMat = world.mats.props;
    const base = createVehicleMaterials(null);
    this.sharedMats = { trim: base.trim, chrome: base.chrome, glass: base.glass, head: base.head, tail: base.tail, amber: base.amber, interior: base.interior, tire: base.tire, rim: base.rim };
    this.paintMats = ['#f2f2f0', '#d9d9d6', '#1f2023', '#8e959c', '#b3121f', '#1d3f7a', '#e3dccb', '#3c4e3c', '#7b1b1b', '#c4c8cc', '#2c2c2c', '#f4f4f4'].map(
      (c) => new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.15, roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.15 }),
    );
    this.lampMats = {
      redOn: new THREE.MeshStandardMaterial({ color: '#ff2a1a', emissive: '#ff2a1a', emissiveIntensity: 2.5 }),
      redOff: new THREE.MeshStandardMaterial({ color: '#3a0d0a' }),
      yellowOn: new THREE.MeshStandardMaterial({ color: '#ffb000', emissive: '#ffb000', emissiveIntensity: 2.5 }),
      yellowOff: new THREE.MeshStandardMaterial({ color: '#3a2a05' }),
      greenOn: new THREE.MeshStandardMaterial({ color: '#19e07a', emissive: '#19e07a', emissiveIntensity: 2.5 }),
      greenOff: new THREE.MeshStandardMaterial({ color: '#06301a' }),
    };
    this.buildSignals();
    this.createPool();
    // pedestrians
    this.walk = new FootpathNav(this.net, world.roadGeo, this.rng);
    const pedCount = [12, 24, 36, 50][quality];
    this.pedMesh = new THREE.InstancedMesh(pedestrianGeom(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), pedCount);
    this.pedShadows = quality >= 2;
    this.pedMesh.castShadow = this.pedShadows;
    this.pedMesh.frustumCulled = false;
    const clothes = ['#f1ece2', '#d8d2c0', '#3f5d7a', '#7a2e3a', '#2f5d46', '#9a7a4e', '#5a5a5a', '#c8a2c8', '#1f2a44', '#e0c070'];
    for (let i = 0; i < pedCount; i++) {
      const p = new Pedestrian();
      p.look = this.rng();
      p.phase = this.rng() * Math.PI * 2;
      this.pedestrians.push(p);
      this.pedMesh.setColorAt(i, new THREE.Color(clothes[i % clothes.length]));
    }
    scene.add(this.pedMesh);
    const models = getPeopleModels();
    if (models) this.usePeople(models);
    else void loadPeopleModels().then((m) => m && !this.disposed && this.usePeople(m));
  }

  /** Swap the built-in figures for the character models. */
  private usePeople(models: PeopleModels) {
    const cap = this.pedestrians.length;
    const ring: THREE.InstancedBufferAttribute[][] = [];
    const meshes = models.geometries.map((g) => {
      const mesh = new THREE.InstancedMesh(g, models.material, cap);
      const bufs = [0, 1, 2].map(() => new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16).setUsage(THREE.DynamicDrawUsage));
      ring.push(bufs);
      mesh.instanceMatrix = bufs[0];
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = this.pedShadows;
      mesh.customDepthMaterial = peopleDepthMaterial();
      this.scene.add(mesh);
      return mesh;
    });
    this.people = { meshes, ring, frame: 0 };
    if (this.pedMesh) {
      this.scene.remove(this.pedMesh);
      this.pedMesh.dispose();
      this.pedMesh = null;
    }
  }

  // ---------------- signals ----------------
  private buildSignals() {
    const net = this.net;
    const sigNodes: number[] = [];
    for (const [x, z] of this.world.index.signals) {
      const h = net.nearest(x, z, 20);
      if (!h) continue;
      const r = net.roads[h.road];
      const n = h.t < 0.5 ? r.p[h.seg] : r.p[h.seg + 1];
      sigNodes.push(n);
    }
    // cluster signal nodes within 45 m into one controller (dual carriageways have several)
    const used = new Set<number>();
    for (const n of sigNodes) {
      if (used.has(n)) continue;
      const cluster = sigNodes.filter((m) => !used.has(m) && Math.hypot(net.nodeX[m] - net.nodeX[n], net.nodeZ[m] - net.nodeZ[n]) < 45);
      cluster.forEach((m) => used.add(m));
      // reference axis: bearing of the first incoming edge
      let axis = 0;
      const first = cluster[0];
      for (const e of net.adj[first]) {
        axis = Math.atan2(net.nodeX[e.to] - net.nodeX[first], net.nodeZ[e.to] - net.nodeZ[first]);
        break;
      }
      const cx = cluster.reduce((s, m) => s + net.nodeX[m], 0) / cluster.length;
      const cz = cluster.reduce((s, m) => s + net.nodeZ[m], 0) / cluster.length;
      const c: SignalController = { nodes: cluster, axis, phase: Math.floor(this.rng() * 6), timer: this.rng() * 10, x: cx, z: cz, heads: [], built: false };
      this.controllers.push(c);
      cluster.forEach((m) => this.nodeController.set(m, c));
    }
  }

  /** Which phase group an approach (travel bearing) belongs to: 0 = A, 1 = B. */
  private approachGroup(c: SignalController, bearing: number): 0 | 1 {
    let d = Math.abs(((bearing - c.axis) % Math.PI) + Math.PI) % Math.PI;
    if (d > Math.PI / 2) d = Math.PI - d;
    return d < Math.PI / 4 ? 0 : 1;
  }

  /** 'green' | 'yellow' | 'red' for an approach with the given travel bearing. */
  signalState(c: SignalController, bearing: number): 'green' | 'yellow' | 'red' {
    const g = this.approachGroup(c, bearing);
    const p = c.phase;
    if (g === 0) return p === 0 ? 'green' : p === 1 ? 'yellow' : 'red';
    return p === 3 ? 'green' : p === 4 ? 'yellow' : 'red';
  }

  private buildSignalHeads(c: SignalController) {
    const net = this.net;
    c.built = true;
    for (const n of c.nodes) {
      // one pole per incoming approach, placed on the left kerb before the junction (LHT)
      const incoming: { from: number; road: number }[] = [];
      for (const e of net.adj[n]) {
        // reverse edges: approaches are nodes m with an edge m -> n
        for (const back of net.adj[e.to]) if (back.to === n) incoming.push({ from: e.to, road: back.road });
      }
      for (const inc of incoming.slice(0, 4)) {
        const fx = net.nodeX[inc.from], fz = net.nodeZ[inc.from];
        const dx = net.nodeX[n] - fx, dz = net.nodeZ[n] - fz;
        const L = Math.hypot(dx, dz) || 1;
        const ux = dx / L, uz = dz / L;
        const w = net.roads[inc.road].w;
        const back = Math.min(L * 0.6, w * 0.5 + 6);
        const px = net.nodeX[n] - ux * back + uz * (w / 2 + 1.2);
        const pz = net.nodeZ[n] - uz * back - ux * (w / 2 + 1.2);
        const grp = new THREE.Group();
        grp.position.set(px, net.nodeY[n], pz);
        grp.rotation.y = Math.atan2(-ux, -uz); // face oncoming traffic
        const pole = new THREE.Mesh(this.poleGeom, this.propsMat);
        pole.castShadow = true;
        grp.add(pole);
        const lampGeom = new THREE.SphereGeometry(0.11, 10, 8);
        const mk = (y: number, name: string) => {
          const m = new THREE.Mesh(lampGeom, this.lampMats.redOff);
          m.position.set(0, y, 0.17);
          m.name = name;
          grp.add(m);
        };
        mk(3.75, 'r');
        mk(3.42, 'y');
        mk(3.1, 'g');
        this.scene.add(grp);
        c.heads.push({ mesh: grp, group: this.approachGroup(c, Math.atan2(ux, uz)) });
      }
    }
  }

  private updateSignals(dt: number, px: number, pz: number) {
    for (const c of this.controllers) {
      c.timer += dt;
      if (c.timer >= PHASE_DUR[c.phase]) {
        c.timer = 0;
        c.phase = (c.phase + 1) % 6;
      }
      const near = Math.hypot(c.x - px, c.z - pz) < 450;
      if (near && !c.built) this.buildSignalHeads(c);
      if (!near && c.built && Math.hypot(c.x - px, c.z - pz) > 600) {
        for (const h of c.heads) this.scene.remove(h.mesh);
        c.heads = [];
        c.built = false;
      }
      if (c.built) {
        for (const h of c.heads) {
          const p = c.phase;
          const st = h.group === 0 ? (p === 0 ? 'g' : p === 1 ? 'y' : 'r') : p === 3 ? 'g' : p === 4 ? 'y' : 'r';
          for (const child of h.mesh.children) {
            if (!(child instanceof THREE.Mesh) || child.name.length !== 1) continue;
            const on = child.name === st;
            child.material = this.lampMats[(child.name === 'r' ? 'red' : child.name === 'y' ? 'yellow' : 'green') + (on ? 'On' : 'Off')];
          }
        }
      }
    }
  }

  // ---------------- agents ----------------
  private createPool() {
    const kinds: [ModelKind, number][] = [['car', 0.5], ['bike', 0.18], ['rickshaw', 0.12], ['qingqi', 0.05], ['bus', 0.05], ['truck', 0.04], ['van', 0.06]] as unknown as [ModelKind, number][];
    for (let i = 0; i < this.maxAgents; i++) {
      let r = this.rng(), kind: ModelKind = 'sedan';
      for (const [k, p] of kinds) {
        if (r < p) {
          kind = k;
          break;
        }
        r -= p;
      }
      let spec;
      if ((kind as string) === 'car') {
        const pool = VEHICLES.filter((v) => v.body !== 'sports');
        spec = pool[Math.floor(this.rng() * pool.length)];
        kind = spec.body;
      }
      const seed = Math.floor(this.rng() * 1000);
      const mats: VehicleMaterials = {
        ...this.sharedMats,
        paint: kind === 'rickshaw' ? this.rickshawPaint() : this.paintMats[Math.floor(this.rng() * this.paintMats.length)],
        plate: createVehicleMaterials(null, { plate: randomPlate(this.rng()) }).plate,
        art: createVehicleMaterials(null, { seed }).art,
        rider: createVehicleMaterials(null, { seed }).rider,
      };
      if (kind === 'rickshaw') mats.art = new THREE.MeshStandardMaterial({ color: this.rng() < 0.5 ? '#1a1a1a' : '#e7c21b', roughness: 0.7, side: THREE.DoubleSide });
      if (kind === 'qingqi') mats.paint = this.paintMats[4];
      const wheelStyle = Math.floor(this.rng() * 3);
      const mesh = buildVehicleMesh(kind, spec, mats, seed, wheelStyle, false);
      mesh.root.visible = false;
      this.scene.add(mesh.root);
      let lite: VehicleMesh | null = null;
      if (spec && getCarModel(spec.id, 'traffic')) {
        lite = buildVehicleMesh(kind, spec, mats, seed, wheelStyle, false, { lod: 1, player: false, procedural: true });
        lite.root.visible = false;
        this.scene.add(lite.root);
      }
      const desiredBase = { bus: 11, truck: 10, rickshaw: 10, qingqi: 9, bike: 14, van: 12 }[kind as string] ?? 15;
      this.agents.push({
        id: i, kind, mesh, detail: mesh, lite, len: mesh.parts.length, width: mesh.parts.width, from: 0, to: 0, road: 0, s: 0, edgeLen: 1, speed: 0,
        desired: desiredBase * (0.85 + this.rng() * 0.35), lane: 0, laneOffset: 0, laneTarget: 0, next: null, turnSign: 0,
        state: 'drive', stunTimer: 0, honkCooldown: 5 + this.rng() * 10, blockedTime: 0, x: 0, z: 0, y: 0, heading: 0, wheelRot: 0, nr1: 0, nr2: 0, pf: -1, poff: 0, cr1: 0, cr2: 0, yawRate: 0, steer: 0, cornerV: 99, curV: 99, latV: 0,
        active: false, aggressiveness: this.rng(), stopForSignal: false,
      });
    }
  }

  private rickshawPaint() {
    return new THREE.MeshPhysicalMaterial({ color: this.rng() < 0.7 ? '#1f8a3c' : '#e3b51a', metalness: 0.3, roughness: 0.4, clearcoat: 0.6 });
  }

  private speedLimit(road: number) {
    const t = this.net.roads[road].t;
    return [22, 20, 17, 15, 12, 11, 9, 7, 6][t];
  }

  /** Place agent on a random edge near (px, pz) but not too close / in front of the player. */
  private spawn(a: Agent, px: number, pz: number, initial: boolean): boolean {
    const net = this.net;
    for (let tries = 0; tries < 12; tries++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = initial ? 40 + this.rng() * this.spawnRadius : this.spawnRadius * (0.75 + this.rng() * 0.2);
      const sx = px + Math.cos(ang) * dist, sz = pz + Math.sin(ang) * dist;
      const h = net.nearest(sx, sz, 60, (r) => r.t <= 7 && (a.kind !== 'bus' && a.kind !== 'truck' ? true : r.t <= 4));
      if (!h) continue;
      const r = net.roads[h.road];
      let from = r.p[h.seg], to = r.p[h.seg + 1];
      if (!r.o && this.rng() < 0.5) [from, to] = [to, from];
      if (this.world.terrainHeight(net.nodeX[from], net.nodeZ[from]) < -0.1) continue;
      // keep spacing from other agents
      const x = net.nodeX[from], z = net.nodeZ[from];
      if (this.agents.some((o) => o.active && o !== a && Math.hypot(o.x - x, o.z - z) < 14)) continue;
      a.from = from;
      a.to = to;
      a.road = h.road;
      a.edgeLen = Math.hypot(net.nodeX[to] - x, net.nodeZ[to] - z) || 1;
      a.s = this.rng() * a.edgeLen * 0.8;
      const lanesDir = r.o ? r.l : Math.max(1, Math.floor(r.l / 2));
      a.lane = a.kind === 'bike' || a.kind === 'rickshaw' || a.kind === 'qingqi' || a.kind === 'bus' ? 0 : Math.floor(this.rng() * lanesDir);
      a.laneOffset = a.laneTarget = this.laneOffset(h.road, a.lane);
      a.speed = Math.min(a.desired, this.speedLimit(h.road)) * 0.7;
      a.next = null;
      a.nr1 = a.nr2 = 0;
      a.pf = -1;
      a.latV = 0;
      a.state = 'drive';
      a.active = true;
      a.mesh.root.visible = true;
      a.blockedTime = 0;
      this.place(a, 0);
      return true;
    }
    return false;
  }

  /** Lateral offset to the LEFT of the travel direction for a lane index (0 = kerb lane). */
  laneOffset(road: number, lane: number) {
    const r = this.net.roads[road];
    const lw = r.w / r.l;
    if (r.o) return r.w / 2 - (lane + 0.5) * lw;
    return r.w / 2 - (lane + 0.5) * lw > 0 ? r.w / 2 - (lane + 0.5) * lw : (lane + 0.5) * lw;
  }

  private chooseNext(a: Agent): { to: number; road: number } | null {
    const net = this.net;
    const opts = net.adj[a.to].filter((e) => e.to !== a.from && net.roads[e.road].t <= 7 && !(net.roads[e.road].t === 8));
    if (!opts.length) {
      const back = net.adj[a.to].find((e) => e.to === a.from);
      return back ? { to: back.to, road: back.road } : null;
    }
    const hx = net.nodeX[a.to] - net.nodeX[a.from], hz = net.nodeZ[a.to] - net.nodeZ[a.from];
    const hl = Math.hypot(hx, hz) || 1;
    let total = 0;
    const weights = opts.map((e) => {
      const dx = net.nodeX[e.to] - net.nodeX[a.to], dz = net.nodeZ[e.to] - net.nodeZ[a.to];
      const dl = Math.hypot(dx, dz) || 1;
      const dot = (hx * dx + hz * dz) / (hl * dl);
      const r = net.roads[e.road];
      let w = 0.4 + Math.max(0, dot) * 2.2 + (e.road === a.road ? 1.5 : 0);
      w *= r.t <= 3 ? 1.6 : r.t >= 6 ? 0.6 : 1;
      if ((a.kind === 'bus' || a.kind === 'truck') && r.t >= 5) w *= 0.1;
      total += w;
      return w;
    });
    let pick = this.rng() * total;
    for (let i = 0; i < opts.length; i++) {
      pick -= weights[i];
      if (pick <= 0) return { to: opts[i].to, road: opts[i].road };
    }
    return { to: opts[0].to, road: opts[0].road };
  }

  private laneRate(a: Agent) {
    return Math.min(1.2, 0.1 + a.speed * 0.12);
  }

  /** Pick where to go at the node ahead, signal it, and size the corner curve. */
  private planNext(a: Agent, distToNode: number) {
    const net = this.net;
    a.next = this.chooseNext(a);
    if (!a.next) return;
    const hx = net.nodeX[a.to] - net.nodeX[a.from], hz = net.nodeZ[a.to] - net.nodeZ[a.from];
    const dx = net.nodeX[a.next.to] - net.nodeX[a.to], dz = net.nodeZ[a.next.to] - net.nodeZ[a.to];
    const ang = Math.atan2(hx * dz - hz * dx, hx * dx + hz * dz);
    a.turnSign = net.degree[a.to] >= 3 && Math.abs(ang) > 0.5 ? Math.sign(ang) : 0;
    [a.nr1, a.nr2] = this.cornerRadii(a.from, a.to, a.next.to, a.road, a.next.road);
    // never start a corner we are already past
    if (distToNode < a.nr1) a.nr1 = a.nr2 = 0;
    a.cornerV = this.cornerSpeed(a.from, a.to, a.next.to, a.road, a.next.road, a.laneOffset);
    // look further along the road (curved roads, roundabouts are chains of short edges): brake early enough
    // for any tighter bend within 40 m, at ~3 m/s²
    let p = a.to, q = a.next.to, road = a.next.road;
    let d = Math.hypot(net.nodeX[q] - net.nodeX[p], net.nodeZ[q] - net.nodeZ[p]);
    for (let guard = 0; d < 40 && guard < 12; guard++) {
      const opts = net.adj[q].filter((e) => e.to !== p && net.roads[e.road].t <= 7);
      if (opts.length !== 1) break;
      const c = opts[0];
      const vc = this.cornerSpeed(p, q, c.to, road, c.road, a.laneOffset);
      a.cornerV = Math.min(a.cornerV, Math.sqrt(vc * vc + 2 * 3 * d));
      d += Math.hypot(net.nodeX[c.to] - net.nodeX[q], net.nodeZ[c.to] - net.nodeZ[q]);
      p = q;
      q = c.to;
      road = c.road;
    }
  }

  /** Safe speed through the corner a→b→c: radius = tangent length / tan(half the turn), ~4 m/s² sideways. */
  private cornerSpeed(na: number, nb: number, nc: number, roadIn: number, roadOut: number, off: number) {
    const net = this.net;
    const hx = net.nodeX[nb] - net.nodeX[na], hz = net.nodeZ[nb] - net.nodeZ[na];
    const dx = net.nodeX[nc] - net.nodeX[nb], dz = net.nodeZ[nc] - net.nodeZ[nb];
    const turn = Math.abs(Math.atan2(hx * dz - hz * dx, hx * dx + hz * dz));
    if (turn < 0.05) return 99;
    const [r1, r2] = this.cornerRadii(na, nb, nc, roadIn, roadOut);
    const r = Math.max(1, Math.min(r1 || 3, r2 || 3));
    // the lane may sit on the inside of the bend (mini-roundabouts): take the tighter radius
    const R = Math.max(1.5, r / Math.tan(Math.min(turn, 2.8) / 2) - Math.abs(off) * 0.8);
    return Math.max(2.5, Math.sqrt(4 * R));
  }

  /** Lateral lane offset the agent will have on its next edge. */
  private nextOffset(a: Agent) {
    const n = a.next!;
    if (n.road === a.road) return a.laneOffset;
    const nr = this.net.roads[n.road];
    const nl = nr.o ? nr.l : Math.max(1, Math.floor(nr.l / 2));
    return this.laneOffset(n.road, Math.min(a.lane, nl - 1));
  }

  /** How far before / after node `b` the corner curve from edge a→b onto b→c reaches. */
  private cornerRadii(a: number, b: number, c: number, roadIn: number, roadOut: number): [number, number] {
    const net = this.net;
    const l1 = Math.hypot(net.nodeX[b] - net.nodeX[a], net.nodeZ[b] - net.nodeZ[a]);
    const l2 = Math.hypot(net.nodeX[c] - net.nodeX[b], net.nodeZ[c] - net.nodeZ[b]);
    if (l1 < 0.5 || l2 < 0.5) return [0, 0];
    const cos = ((net.nodeX[b] - net.nodeX[a]) * (net.nodeX[c] - net.nodeX[b]) + (net.nodeZ[b] - net.nodeZ[a]) * (net.nodeZ[c] - net.nodeZ[b])) / (l1 * l2);
    // a real turn sweeps across the junction mouth (wider roads, wider sweep); a polyline bend only needs rounding
    const w = Math.max(net.roads[roadIn].w, net.roads[roadOut].w);
    const want = cos > 0.95 ? 5 : cos > 0.6 ? 7 + w * 0.25 : 5 + w * 0.55;
    // up to half of each edge: on a chain of short edges (roundabouts, curved roads) consecutive curves then
    // meet end to end and the car follows one continuous arc instead of arc-straight-arc wobbles
    return [Math.min(want, l1 * 0.5), Math.min(want, l2 * 0.5)];
  }

  /**
   * Point and tangent on the corner curve: a cubic Bezier from the incoming lane line (r1 before node b)
   * to the outgoing lane line (r2 after it).
   */
  private cornerPoint(na: number, nb: number, nc: number, off1: number, off2: number, r1: number, r2: number, t: number, out: { x: number; z: number; tx: number; tz: number }) {
    const net = this.net;
    const bx = net.nodeX[nb], bz = net.nodeZ[nb];
    let u1x = bx - net.nodeX[na], u1z = bz - net.nodeZ[na];
    const l1 = Math.hypot(u1x, u1z) || 1;
    u1x /= l1; u1z /= l1;
    let u2x = net.nodeX[nc] - bx, u2z = net.nodeZ[nc] - bz;
    const l2 = Math.hypot(u2x, u2z) || 1;
    u2x /= l2; u2z /= l2;
    // left normals (uz, -ux), lanes are offset to the left of travel
    const a1x = bx + u1z * off1, a1z = bz - u1x * off1;
    const a2x = bx + u2z * off2, a2z = bz - u2x * off2;
    const p0x = a1x - u1x * r1, p0z = a1z - u1z * r1;
    const p3x = a2x + u2x * r2, p3z = a2z + u2z * r2;
    // cubic Bezier: leaves along the incoming lane and arrives along the outgoing one whatever the geometry
    // (inside/outside lanes, tight angles, U-turns), so the heading never kinks where the curve meets a lane.
    // Handle length that makes a circular arc for the turn angle: h = chord * (4/3)·tan(θ/4) / (2·sin(θ/2)).
    const dot = Math.max(-1, Math.min(1, u1x * u2x + u1z * u2z));
    const th = Math.acos(dot);
    const chord = Math.hypot(p3x - p0x, p3z - p0z) || 0.01;
    const h = chord * (th < 0.05 ? 1 / 3 : ((4 / 3) * Math.tan(th / 4)) / (2 * Math.sin(th / 2)));
    const c1x = p0x + u1x * h, c1z = p0z + u1z * h;
    const c2x = p3x - u2x * h, c2z = p3z - u2z * h;
    const s = 1 - t;
    const b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t;
    out.x = b0 * p0x + b1 * c1x + b2 * c2x + b3 * p3x;
    out.z = b0 * p0z + b1 * c1z + b2 * c2z + b3 * p3z;
    out.tx = 3 * s * s * (c1x - p0x) + 6 * s * t * (c2x - c1x) + 3 * t * t * (p3x - c2x);
    out.tz = 3 * s * s * (c1z - p0z) + 6 * s * t * (c2z - c1z) + 3 * t * t * (p3z - c2z);
    const p2x = p3x, p2z = p3z;
    // degenerate end (control point on top of an end point): fall back to the chord, never a zero tangent
    if (out.tx * out.tx + out.tz * out.tz < 1e-4) {
      out.tx = p2x - p0x;
      out.tz = p2z - p0z;
    }
  }

  private cp = { x: 0, z: 0, tx: 0, tz: 0 };

  /** Position the agent on its edge (or corner curve) and turn it smoothly. dt = 0 snaps the heading. */
  private place(a: Agent, dt: number) {
    const net = this.net;
    const t = a.s / a.edgeLen;
    const fx = net.nodeX[a.from], fz = net.nodeZ[a.from];
    const dx = net.nodeX[a.to] - fx, dz = net.nodeZ[a.to] - fz;
    const ux = dx / a.edgeLen, uz = dz / a.edgeLen;
    const toNode = a.edgeLen - a.s;
    const cp = this.cp;
    let tx = ux, tz = uz;
    if (a.pf >= 0 && a.s < a.cr2) {
      // finishing the corner we turned at the start of this edge
      this.cornerPoint(a.pf, a.from, a.to, a.poff, a.laneOffset, a.cr1, a.cr2, (a.cr1 + a.s) / (a.cr1 + a.cr2), cp);
      a.x = cp.x; a.z = cp.z; tx = cp.tx; tz = cp.tz;
    } else if (a.next && a.nr1 > 0 && toNode < a.nr1) {
      // entering the corner at the end of this edge
      this.cornerPoint(a.from, a.to, a.next.to, a.laneOffset, this.nextOffset(a), a.nr1, a.nr2, (a.nr1 - toNode) / (a.nr1 + a.nr2), cp);
      a.x = cp.x; a.z = cp.z; tx = cp.tx; tz = cp.tz;
    } else {
      if (a.pf >= 0) a.pf = -1;
      // left normal = (uz, -ux)
      a.x = fx + dx * t + uz * a.laneOffset;
      a.z = fz + dz * t - ux * a.laneOffset;
    }
    // drifting across lanes (overtaking) angles the car slightly into the move
    const lat = a.latV;
    const tl = Math.hypot(tx, tz) || 1;
    const sp = Math.max(a.speed, 2);
    const hx = (tx / tl) * sp + uz * lat, hz = (tz / tl) * sp - ux * lat;
    const targetHeading = Math.atan2(hx, hz);
    let dh = targetHeading - a.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    const turn = dt > 0 ? dh * Math.min(1, dt * 10) : dh;
    a.heading += turn;
    a.yawRate = dt > 0 ? turn / dt : 0;
    const ny = net.nodeY[a.from] + (net.nodeY[a.to] - net.nodeY[a.from]) * t;
    a.y = ny > 0.1 ? ny + 0.04 : this.world.groundHeight(a.x, a.z, ny + 0.5);
  }

  update(dt: number, player: { x: number; z: number; y: number; heading: number; speed: number; length: number; width: number }, nightFactor: number) {
    this.time += dt;
    const net = this.net;
    this.updateSignals(dt, player.x, player.z);
    const target = Math.round(this.maxAgents * Math.min(1.5, this.density));
    let activeCount = 0;
    for (const a of this.agents) if (a.active) activeCount++;
    // spawn / despawn
    for (const a of this.agents) {
      if (a.active && Math.hypot(a.x - player.x, a.z - player.z) > this.spawnRadius * 1.25) {
        a.active = false;
        a.mesh.root.visible = false;
        activeCount--;
      }
    }
    for (const a of this.agents) {
      if (activeCount >= Math.min(target, this.agents.length)) break;
      if (!a.active && this.spawn(a, player.x, player.z, this.time < 1)) activeCount++;
    }
    const pfx = Math.sin(player.heading), pfz = Math.cos(player.heading);

    for (const a of this.agents) {
      if (!a.active) continue;
      const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
      // ---- leader search (agents + player) ----
      let gap = 1e9, leaderSpeed = 0;
      const consider = (ox: number, oz: number, ofx: number, ofz: number, ospeed: number, olen: number, isPlayer: boolean) => {
        const rx = ox - a.x, rz = oz - a.z;
        const ahead = rx * fx + rz * fz;
        if (ahead <= 0 || ahead > 60) return;
        const lateral = Math.abs(rx * -fz + rz * fx);
        const sameDir = ofx * fx + ofz * fz;
        const laneWidth = isPlayer ? 2.2 : 1.9;
        if (lateral > laneWidth) return;
        const g = ahead - (a.len + olen) / 2;
        if (g < gap) {
          gap = g;
          leaderSpeed = sameDir > 0.3 ? ospeed * sameDir : 0;
        }
      };
      for (const o of this.agents) {
        if (o === a || !o.active) continue;
        if (Math.abs(o.x - a.x) > 60 || Math.abs(o.z - a.z) > 60) continue;
        consider(o.x, o.z, Math.sin(o.heading), Math.cos(o.heading), o.speed, o.len, false);
      }
      consider(player.x, player.z, pfx, pfz, player.speed, player.length, true);
      for (const p of this.pedestrians) if (p.active && p.crossing) consider(p.x, p.z, 0, 0, 0, 0.5, false);

      // ---- signals: stop line before a red / yellow node ahead ----
      a.stopForSignal = false;
      const distToNode = a.edgeLen - a.s;
      const ctrl = this.nodeController.get(a.to);
      if (ctrl && a.state === 'drive') {
        const bearing = Math.atan2(net.nodeX[a.to] - net.nodeX[a.from], net.nodeZ[a.to] - net.nodeZ[a.from]);
        const st = this.signalState(ctrl, bearing);
        const stopDist = distToNode - (net.roads[a.road].w * 0.5 + 5);
        if ((st === 'red' || (st === 'yellow' && stopDist > a.speed * 1.2)) && stopDist > -2 && stopDist < 80) {
          if (stopDist < gap) {
            gap = Math.max(0.1, stopDist);
            leaderSpeed = 0;
            a.stopForSignal = true;
          }
        }
      }

      // ---- IDM ----
      const limit = this.speedLimit(a.road);
      // corner ahead: the speed from which ~3 m/s² of braking reaches the corner speed at the node
      const corner = Math.min(a.next ? Math.sqrt(a.cornerV * a.cornerV + 2 * 3 * Math.max(0, distToNode - a.nr1 * 0.5)) : 1e9, a.pf >= 0 ? a.curV : 1e9);
      const v0 = Math.max(2, Math.min(a.desired, limit * (0.9 + a.aggressiveness * 0.3), corner));
      const aMax = a.kind === 'bus' || a.kind === 'truck' ? 1.0 : a.kind === 'bike' ? 2.6 : 1.8;
      const bComf = 3.0;
      const s0 = a.kind === 'bike' ? 1.2 : 2.0;
      const T = 0.9 + (1 - a.aggressiveness) * 0.7; // Karachi: short headways
      const dv = a.speed - leaderSpeed;
      const sStar = s0 + Math.max(0, a.speed * T + (a.speed * dv) / (2 * Math.sqrt(aMax * bComf)));
      let acc = aMax * (1 - Math.pow(a.speed / v0, 4)) - (gap < 1e8 ? aMax * Math.pow(sStar / Math.max(gap, 0.1), 2) : 0);
      if (a.state === 'stunned') {
        a.stunTimer -= dt;
        acc = -6;
        if (a.stunTimer <= 0) a.state = 'drive';
      }
      a.speed = Math.max(0, Math.min(v0 * 1.1, a.speed + Math.max(-8, acc) * dt));

      // ---- horn behaviour ----
      a.honkCooldown -= dt;
      if (a.speed < 1 && gap < 12 && !a.stopForSignal) a.blockedTime += dt;
      else a.blockedTime = Math.max(0, a.blockedTime - dt);
      if (this.events && a.honkCooldown <= 0) {
        const nearPlayer = Math.hypot(a.x - player.x, a.z - player.z) < 90;
        if (nearPlayer && (a.blockedTime > 2.5 || a.state === 'stunned' || this.rng() < 0.04)) {
          this.events.horn(a.x, a.z, a.kind);
          a.honkCooldown = 3 + this.rng() * 8;
        } else a.honkCooldown = 1 + this.rng() * 3;
      }

      // ---- lane change / overtaking on multi-lane roads ----
      const r = net.roads[a.road];
      const lanesDir = r.o ? r.l : Math.max(1, Math.floor(r.l / 2));
      // no lane changes in or just before a corner: the curve's end lane must not move under the car
      const inCorner = a.pf >= 0 || (!!a.next && a.nr1 > 0 && distToNode < a.nr1 + 15);
      if (inCorner) {
        /* keep the lane through the corner */
      } else if (lanesDir > 1 && gap < 25 && leaderSpeed < a.desired * 0.75 && !a.stopForSignal && Math.abs(a.laneOffset - a.laneTarget) < 0.05 && this.rng() < dt * 0.8) {
        const newLane = a.lane + 1 < lanesDir ? a.lane + 1 : a.lane - 1;
        if (newLane >= 0) {
          const off = this.laneOffset(a.road, newLane);
          const blocked = this.agents.some((o) => {
            if (o === a || !o.active) return false;
            const rx = o.x - a.x, rz = o.z - a.z;
            const ahead = rx * fx + rz * fz;
            const lat = rx * fz - rz * fx; // left-positive lateral
            return Math.abs(ahead) < 12 && Math.abs(lat - (off - a.laneOffset)) < 1.6;
          });
          if (!blocked) {
            a.lane = newLane;
            a.laneTarget = off;
          }
        }
      } else if (lanesDir > 1 && a.lane > 0 && gap > 50 && this.rng() < dt * 0.2) {
        a.lane--;
        a.laneTarget = this.laneOffset(a.road, a.lane);
      }
      // a car only drifts sideways as fast as it rolls forward (no sliding across lanes while crawling)
      {
        const diff = a.laneTarget - a.laneOffset;
        // eases into the move and slows down as the new lane comes up (no sudden sideways jerk)
        const want = Math.sign(diff) * Math.min(this.laneRate(a), Math.sqrt(2 * 0.8 * Math.abs(diff)));
        a.latV += (want - a.latV) * Math.min(1, dt * 3);
        const step = a.latV * dt;
        if (Math.abs(diff) < 0.01 || (Math.sign(step) === Math.sign(diff) && Math.abs(step) >= Math.abs(diff))) {
          a.laneOffset = a.laneTarget;
          a.latV = 0;
        } else a.laneOffset += step;
      }

      // ---- advance along the graph ----
      a.s += a.speed * dt;
      if (!a.next && distToNode < 40) this.planNext(a, distToNode);
      let guard = 0;
      while (a.s >= a.edgeLen && guard++ < 4) {
        a.s -= a.edgeLen;
        const curved = !!a.next && a.nr1 > 0;
        const nxt = a.next ?? this.chooseNext(a);
        if (!nxt) {
          a.active = false;
          a.mesh.root.visible = false;
          break;
        }
        // hand the corner over to the new edge so the curve continues past the node
        a.pf = curved ? a.from : -1;
        a.poff = a.laneOffset;
        a.cr1 = a.nr1;
        a.cr2 = a.nr2;
        a.curV = curved ? a.cornerV : 99;
        a.cornerV = 99;
        a.nr1 = a.nr2 = 0;
        a.from = a.to;
        a.to = nxt.to;
        if (nxt.road !== a.road) {
          a.road = nxt.road;
          const nr = net.roads[a.road];
          const nl = nr.o ? nr.l : Math.max(1, Math.floor(nr.l / 2));
          a.lane = Math.min(a.lane, nl - 1);
          a.laneTarget = this.laneOffset(a.road, a.lane);
          if (curved) {
            a.laneOffset = a.laneTarget; // the curve already ended in the new lane
            a.latV = 0;
          }
        }
        a.edgeLen = Math.hypot(net.nodeX[a.to] - net.nodeX[a.from], net.nodeZ[a.to] - net.nodeZ[a.from]) || 1;
        a.next = null;
        a.turnSign = 0;
        // plan the next corner straight away: on short edges a frame late means a corner taken without a curve
        if (a.edgeLen - a.s < 40) this.planNext(a, a.edgeLen - a.s);
      }
      if (!a.active) continue;
      this.place(a, dt);

      // ---- visuals ----
      if (a.lite) {
        const d2 = (a.x - player.x) ** 2 + (a.z - player.z) ** 2;
        const near = d2 < (a.mesh === a.detail ? DETAIL_FAR : DETAIL_NEAR) ** 2;
        const want = near ? a.detail : a.lite;
        if (want !== a.mesh) {
          a.mesh.root.visible = false;
          want.root.visible = true;
          a.mesh = want;
        }
      }
      const m = a.mesh;
      m.root.position.set(a.x, a.y, a.z);
      m.root.rotation.y = a.heading;
      a.wheelRot += (a.speed / 0.3) * dt;
      for (const sp of m.wheelSpinners) sp.rotation.x = a.wheelRot;
      if (a.mesh.wheelPivots.length) {
        // front wheels follow the real turn rate (bicycle model: angle ≈ yaw rate × wheelbase / speed)
        const want = Math.max(-0.55, Math.min(0.55, (a.yawRate * a.len * 0.6) / Math.max(a.speed, 1.5)));
        a.steer += (want - a.steer) * Math.min(1, dt * 8);
        const steer = a.steer;
        for (let i = 0; i < m.wheelPivots.length; i++) if (m.parts.wheels[i].front) m.wheelPivots[i].rotation.y = steer;
      }
      m.body.rotation.x = Math.max(-0.04, Math.min(0.04, -acc * 0.006));
      // indicators
      const blink = Math.floor(this.time * 2.6) % 2 === 0;
      const amberL = m.body.getObjectByName('amberL'), amberR = m.body.getObjectByName('amberR');
      if (amberL) amberL.visible = a.turnSign < 0 && blink;
      if (amberR) amberR.visible = a.turnSign > 0 && blink;
    }
    // shared lamp materials: headlights at night, brake lights
    this.sharedMats.head.emissiveIntensity = nightFactor * 3;
    this.sharedMats.tail.emissiveIntensity = 0.05 + nightFactor * 1.4;
    this.sharedMats.amber.emissiveIntensity = Math.floor(this.time * 2.6) % 2 === 0 ? 1.6 : 0.0;

    this.updatePedestrians(dt, player);
    this.checkPlayerSignal(player);
  }

  private checkPlayerSignal(player: { x: number; z: number; heading: number; speed: number }) {
    const h = this.net.nearest(player.x, player.z, 12);
    if (!h) return;
    const r = this.net.roads[h.road];
    const node = h.t < 0.5 ? r.p[h.seg] : r.p[h.seg + 1];
    const c = this.nodeController.get(node);
    const d = Math.hypot(this.net.nodeX[node] - player.x, this.net.nodeZ[node] - player.z);
    if (c && d < 6 && node !== this.playerPrevSignalNode && player.speed > 3) {
      this.playerPrevSignalNode = node;
      if (this.signalState(c, player.heading) === 'red') this.events?.redLightViolation();
    } else if (!c || d > 30) {
      if (node !== this.playerPrevSignalNode && d > 30) this.playerPrevSignalNode = -1;
    }
  }

  /** Signal state for the player's approach to the nearest controlled junction (for HUD). */
  signalAhead(x: number, z: number, heading: number): { state: string; dist: number } | null {
    let best: { state: string; dist: number } | null = null;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    for (const c of this.controllers) {
      const dx = c.x - x, dz = c.z - z;
      const ahead = dx * fx + dz * fz;
      if (ahead < 5 || ahead > 120) continue;
      if (Math.abs(dx * fz - dz * fx) > 18) continue;
      if (!best || ahead < best.dist) best = { state: this.signalState(c, heading), dist: ahead };
    }
    return best;
  }

  /** Push a person (circle at x, z) out of the AI cars; writes the corrected position to `out`. */
  pushPerson(x: number, z: number, r: number, y: number, out: { x: number; z: number }) {
    out.x = x;
    out.z = z;
    for (const a of this.agents) {
      if (!a.active || Math.abs(a.y - y) > 2 || Math.abs(a.x - x) > 8 || Math.abs(a.z - z) > 8) continue;
      const n = a.len > 5 ? 4 : a.len > 3 ? 3 : 2;
      const rA = a.width * 0.5;
      const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
      for (let i = 0; i < n; i++) {
        const off = -a.len / 2 + rA + ((a.len - 2 * rA) * i) / (n - 1);
        const dx = out.x - (a.x + fx * off), dz = out.z - (a.z + fz * off);
        const d = Math.hypot(dx, dz);
        if (d < r + rA && d > 1e-4) {
          out.x += (dx / d) * (r + rA - d);
          out.z += (dz / d) * (r + rA - d);
        }
      }
    }
  }

  /** Resolve collisions between the player (circles) and AI vehicles. Returns contacts. */
  collidePlayer(circles: { x: number; z: number; r: number }[], py: number, playerSpeed: number) {
    const out: { nx: number; nz: number; depth: number; px: number; pz: number; agent: Agent }[] = [];
    for (const a of this.agents) {
      if (!a.active || Math.abs(a.y - py) > 2.5) continue;
      if (Math.abs(a.x - circles[1].x) > 12 || Math.abs(a.z - circles[1].z) > 12) continue;
      // agent as a capsule of circles along its length
      const n = a.len > 5 ? 4 : a.len > 3 ? 3 : 2;
      const rA = a.width * 0.5;
      const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
      for (let i = 0; i < n; i++) {
        const off = -a.len / 2 + rA + ((a.len - 2 * rA) * i) / (n - 1);
        const ax = a.x + fx * off, az = a.z + fz * off;
        for (const c of circles) {
          const dx = c.x - ax, dz = c.z - az;
          const d = Math.hypot(dx, dz);
          const rr = c.r + rA;
          if (d < rr && d > 1e-4) {
            out.push({ nx: dx / d, nz: dz / d, depth: rr - d, px: ax + (dx / d) * rA, pz: az + (dz / d) * rA, agent: a });
          }
        }
      }
    }
    const hitAgents = new Set(out.map((o) => o.agent));
    for (const a of hitAgents) {
      if (a.state !== 'stunned') this.events?.playerHitVehicle(playerSpeed, a.kind);
      a.state = 'stunned';
      a.stunTimer = 4 + this.rng() * 3;
      a.speed *= 0.3;
      a.honkCooldown = 0;
    }
    return out;
  }

  // ---------------- pedestrians ----------------
  private updatePedestrians(dt: number, player: { x: number; z: number; speed: number }) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const people = this.people;
    const counts = people ? people.meshes.map(() => 0) : null;
    const slot = people ? (people.frame = (people.frame + 1) % 3) : 0;
    this.pedestrians.forEach((p, i) => {
      if (!p.active || Math.hypot(p.x - player.x, p.z - player.z) > 170) {
        // respawn on a footpath near the player (one try per frame)
        const ang = this.rng() * Math.PI * 2, dist = 30 + this.rng() * 120;
        p.active = false;
        this.walk.spawn(p, player.x + Math.cos(ang) * dist, player.z + Math.sin(ang) * dist);
      }
      if (p.active) {
        // a car bearing down on them: step back from the kerb, or hurry across
        const pd = Math.hypot(p.x - player.x, p.z - player.z);
        if (pd < 7 && player.speed > 2) p.dodge = Math.min(1, p.dodge + dt * 4);
        else p.dodge = Math.max(0, p.dodge - dt);
        this.walk.step(p, dt);
        // they only ever stand still on a footpath, never mid-road
        const standing = p.idle > 0 && !p.route;
        q.setFromAxisAngle(up, p.heading);
        // walk cycle: 1.4 m per stride (two steps), so the planted foot doesn't slide; ease in and out
        p.amp += ((standing ? 0 : 1) - p.amp) * Math.min(1, dt * 4);
        p.phase += dt * p.speed * (1 + p.dodge * (p.route ? 1 : -0.5)) * 4.5 * p.amp;
        const s = 0.94 + 0.12 * ((p.look * 97) % 1);
        if (people && counts) {
          const v = Math.min(people.meshes.length - 1, Math.floor(p.look * people.meshes.length));
          const k = counts[v]++;
          // hips drop as the legs spread (both feet stay on the ground) and rise as they pass
          const legAngle = 0.42 * p.amp * Math.sin(p.phase);
          pos.set(p.x, p.y - 0.93 * s * (1 - Math.cos(legAngle)), p.z);
          scale.setScalar(s);
          m.compose(pos, q, scale);
          setWalkMatrix(people.ring[v][slot].array as Float32Array, k, m, p.phase, p.amp);
        } else if (this.pedMesh) {
          const walk = p.amp * Math.abs(Math.sin(p.phase));
          m.compose(pos.set(p.x, p.y + 0.03 + walk * 0.05, p.z), q, scale.set(1, 1, 1));
          this.pedMesh.setMatrixAt(i, m);
        }
      } else if (this.pedMesh) {
        m.makeScale(0, 0, 0);
        this.pedMesh.setMatrixAt(i, m);
      }
    });
    if (people && counts)
      people.meshes.forEach((mesh, v) => {
        mesh.count = counts[v];
        mesh.visible = counts[v] > 0;
        if (!counts[v]) return;
        const buf = people.ring[v][slot];
        buf.clearUpdateRanges();
        buf.addUpdateRange(0, counts[v] * 16);
        buf.needsUpdate = true;
        mesh.instanceMatrix = buf;
      });
    if (this.pedMesh) this.pedMesh.instanceMatrix.needsUpdate = true;
  }

  /** Simple radius query for the minimap. */
  forEachActive(cb: (x: number, z: number, heading: number, kind: ModelKind) => void) {
    for (const a of this.agents) if (a.active) cb(a.x, a.z, a.heading, a.kind);
  }

  dispose() {
    for (const a of this.agents) {
      for (const m of a.lite ? [a.detail, a.lite] : [a.detail]) {
        this.scene.remove(m.root);
        m.dispose();
      }
    }
    for (const c of this.controllers) for (const h of c.heads) this.scene.remove(h.mesh);
    this.disposed = true;
    if (this.pedMesh) {
      this.scene.remove(this.pedMesh);
      this.pedMesh.dispose();
    }
    // the character geometry and material are shared between games. dispose() frees the current instance
    // buffer; the other two (a few KB each) go when the renderer is disposed.
    for (const mesh of this.people?.meshes ?? []) {
      this.scene.remove(mesh);
      mesh.dispose();
    }
  }
}


