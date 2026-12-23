import * as THREE from 'three';
import type { World } from '../world/World';
import type { Contact } from '../world/Collision';
import { getPeopleModels, loadPeopleModels, peopleDepthMaterial, setWalkMatrix, type PeopleModels } from '../world/people';
import { disposeRigCharacter, loadRigCharacter, loadRigManifest, type RigCharacter } from './rig';

export interface FootInput {
  /** -1 left .. 1 right */
  x: number;
  /** -1 back .. 1 forward */
  y: number;
  run: boolean;
  jump?: boolean;
}

/** Something round the walker can't pass through (the parked car's body circles, AI cars). */
export interface Pusher {
  (x: number, z: number, r: number, y: number, out: { x: number; z: number }): void;
}

const WALK = 1.35; // m/s, an ordinary walking pace
const RUN = 5.4;
const RADIUS = 0.3;
const GRAVITY = 16; // a little stronger than real: game jumps feel floaty at 9.8
const JUMP_V = 4.6; // about 0.65 m high

/** A rigged character playing motion-captured clips. */
interface Rig {
  char: RigCharacter;
  mixer: THREE.AnimationMixer;
  idle: THREE.AnimationAction;
  walk: THREE.AnimationAction;
  jog: THREE.AnimationAction | null;
  air: THREE.AnimationAction | null;
  land: THREE.AnimationAction | null;
  /** distance per cycle of the walk and jog loops */
  walkStride: number;
  jogStride: number;
  /** where in its cycle each loop has the left foot furthest forward (0..1), so the two blend in step */
  walkFoot: number;
  jogFoot: number;
}

/**
 * The player on foot: one of the pedestrian characters, walked with WASD relative to the camera, Shift to
 * run, Space to jump. Collides with building walls, poles, trees, cars; steps up kerbs; never walks into the sea.
 * With the rigged set (public/models/people/rig) it plays motion-captured idle / walk / jog / jump clips,
 * walk and jog blended by speed in step with each other; otherwise it uses the street crowd's shader walk.
 */
export class OnFoot {
  x = 0;
  y = 0;
  z = 0;
  heading = 0;
  /** horizontal velocity (m/s) */
  vx = 0;
  vz = 0;
  speed = 0;
  running = false;
  active = false;
  /** in the air (jumping or falling) */
  airborne = false;
  private vy = 0;
  private jumpHeld = false;
  private phase = 0;
  private amp = 0;
  private cycle = 0;
  private airW = 0;
  private landW = 0;
  private scene: THREE.Scene;
  private mesh: THREE.InstancedMesh | THREE.Mesh | null = null;
  private rig: Rig | null = null;
  private models: PeopleModels | null = null;
  private rigCount = 0;
  private character: number;
  private loadSeq = 0;
  private contacts: Contact[] = [];
  private shadows: boolean;
  private disposed = false;

  constructor(scene: THREE.Scene, character: number, shadows: boolean) {
    this.scene = scene;
    this.character = character;
    this.shadows = shadows;
    void loadRigManifest().then((m) => {
      if (this.disposed) return;
      if (m) {
        this.rigCount = m.characters.length;
        void this.loadRig();
      } else this.loadShaderWalk();
    });
  }

  get characterCount() {
    return this.rigCount || this.models?.geometries.length || 1;
  }

  setCharacter(i: number) {
    this.character = i;
    if (this.rigCount) void this.loadRig();
    else if (this.models) this.useModels(this.models);
  }

  // ---------------- rigged character ----------------

  private async loadRig() {
    const seq = ++this.loadSeq;
    const char = await loadRigCharacter(this.character);
    if (this.disposed || seq !== this.loadSeq) {
      if (char) disposeRigCharacter(char.root);
      return;
    }
    if (!char) {
      this.rigCount = 0;
      this.loadShaderWalk();
      return;
    }
    this.removeMesh();
    char.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = this.shadows;
    });
    const mixer = new THREE.AnimationMixer(char.root);
    const action = (key: string, loop = true) => {
      const clip = char.clips.get(key);
      if (!clip) return null;
      const a = mixer.clipAction(clip);
      if (!loop) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      a.enabled = true;
      a.setEffectiveWeight(0);
      a.play();
      return a;
    };
    const walk = action('walk')!;
    const jog = action('jog');
    const rig: Rig = {
      char,
      mixer,
      idle: action('idle')!,
      walk,
      jog,
      air: action('jumpLoop'),
      land: action('jumpLand', false),
      walkStride: char.info.walk?.stride ?? 1.3,
      jogStride: char.info.jog?.stride ?? 5,
      walkFoot: 0,
      jogFoot: 0,
    };
    rig.walkFoot = this.footForward(rig, walk);
    if (jog) rig.jogFoot = this.footForward(rig, jog);
    this.rig = rig;
    char.root.visible = this.active;
    this.scene.add(char.root);
    this.pose(0);
  }

  /** The point of a loop (0..1) where the left foot is furthest ahead of the right. */
  private footForward(rig: Rig, a: THREE.AnimationAction) {
    const root = rig.char.root;
    const fl = root.getObjectByName('foot_l'), fr = root.getObjectByName('foot_r');
    if (!fl || !fr) return 0;
    for (const x of [rig.idle, rig.walk, rig.jog, rig.air, rig.land]) x?.setEffectiveWeight(0);
    a.setEffectiveWeight(1);
    const pl = new THREE.Vector3(), pr = new THREE.Vector3();
    let best = 0, bestD = -Infinity;
    const N = 32;
    for (let k = 0; k < N; k++) {
      a.time = (k / N) * a.getClip().duration;
      rig.mixer.update(0);
      root.updateMatrixWorld(true);
      fl.getWorldPosition(pl);
      fr.getWorldPosition(pr);
      root.worldToLocal(pl);
      root.worldToLocal(pr);
      if (pl.z - pr.z > bestD) {
        bestD = pl.z - pr.z;
        best = k / N;
      }
    }
    a.setEffectiveWeight(0);
    return best;
  }

  /** Blend the clips for the current speed and state, then move the skeleton. */
  private animate(dt: number) {
    const r = this.rig;
    if (!r) return;
    const v = this.airborne ? 0 : this.speed;
    // walking at all, and how far from walk towards jog
    const moving = THREE.MathUtils.smoothstep(v, 0.05, 0.8);
    const jogMix = r.jog ? THREE.MathUtils.smoothstep(v, WALK + 0.5, RUN - 0.8) : 0;
    // one shared cycle, advanced by distance (so the feet don't slide), each loop sampled at its own spot in it
    const stride = THREE.MathUtils.lerp(r.walkStride, r.jogStride, jogMix);
    this.cycle = (this.cycle + (v / stride) * dt) % 1;
    const walkDur = r.walk.getClip().duration;
    r.walk.time = (((this.cycle + r.walkFoot) % 1) + 1) % 1 * walkDur;
    r.walk.setEffectiveTimeScale(0);
    if (r.jog) {
      r.jog.time = (((this.cycle + r.jogFoot) % 1) + 1) % 1 * r.jog.getClip().duration;
      r.jog.setEffectiveTimeScale(0);
    }
    // in the air, and the landing settling out
    this.airW += ((this.airborne ? 1 : 0) - this.airW) * Math.min(1, dt * (this.airborne ? 10 : 14));
    this.landW = Math.max(0, this.landW - dt * 2.6);
    const air = r.air ? this.airW : 0;
    const land = r.land ? this.landW * (1 - air) : 0;
    const ground = (1 - air) * (1 - land);
    r.idle.setEffectiveWeight(ground * (1 - moving));
    r.walk.setEffectiveWeight(ground * moving * (1 - jogMix));
    r.jog?.setEffectiveWeight(ground * moving * jogMix);
    r.air?.setEffectiveWeight(air);
    r.land?.setEffectiveWeight(land);
    r.mixer.update(dt);
  }

  private pose(dt: number) {
    const r = this.rig;
    if (!r) return;
    const root = r.char.root;
    root.position.set(this.x, this.y, this.z);
    // lean a little into turns when running (the clips themselves lean forward)
    const bank = THREE.MathUtils.clamp(-this.turnRate * 0.035 * Math.min(1, this.speed / RUN), -0.14, 0.14);
    root.rotation.set(0, this.heading, 0);
    root.rotateZ(bank);
    this.animate(dt);
  }

  // ---------------- shader-walk fallback ----------------

  private loadShaderWalk() {
    const m = getPeopleModels();
    if (m) this.useModels(m);
    else
      void loadPeopleModels().then((mm) => {
        if (this.disposed || this.rig) return;
        if (mm) this.useModels(mm);
        else this.useFallback();
      });
  }

  private useModels(m: PeopleModels) {
    this.models = m;
    this.removeMesh();
    const g = m.geometries[((this.character % m.geometries.length) + m.geometries.length) % m.geometries.length];
    const mesh = new THREE.InstancedMesh(g, m.material, 1);
    mesh.frustumCulled = false;
    mesh.castShadow = this.shadows;
    mesh.customDepthMaterial = peopleDepthMaterial();
    mesh.visible = this.active;
    this.mesh = mesh;
    this.scene.add(mesh);
    this.writeMatrix();
  }

  private useFallback() {
    this.removeMesh();
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 1.2, 4, 10).translate(0, 0.85, 0), new THREE.MeshStandardMaterial({ color: '#3d6ea8', roughness: 0.8 }));
    mesh.castShadow = this.shadows;
    mesh.visible = this.active;
    this.mesh = mesh;
    this.scene.add(mesh);
  }

  private removeMesh() {
    if (this.rig) {
      this.scene.remove(this.rig.char.root);
      this.rig.mixer.stopAllAction();
      this.rig.mixer.uncacheRoot(this.rig.char.root);
      disposeRigCharacter(this.rig.char.root);
      this.rig = null;
    }
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    if (!(this.mesh instanceof THREE.InstancedMesh)) this.mesh.geometry.dispose();
    else this.mesh.dispose();
    this.mesh = null;
  }

  private get object(): THREE.Object3D | null {
    return this.rig?.char.root ?? this.mesh;
  }

  // ---------------- movement ----------------

  /** Appear at (x, z), facing `heading`. */
  spawn(x: number, z: number, heading: number, world: World) {
    this.x = x;
    this.z = z;
    this.y = world.groundHeight(x, z, 50);
    this.heading = heading;
    this.vx = this.vz = this.vy = this.speed = 0;
    this.airborne = false;
    this.airW = this.landW = 0;
    this.amp = 0;
    this.active = true;
    const o = this.object;
    if (o) o.visible = true;
    this.writeMatrix();
    this.pose(0);
  }

  hide() {
    this.active = false;
    const o = this.object;
    if (o) o.visible = false;
  }

  /** Is (x, z) a place a person can stand (not inside a wall or the sea)? */
  static clear(world: World, x: number, z: number) {
    const y = world.groundHeight(x, z, 50);
    if (world.isInWater(x, z, y)) return false;
    const c: Contact[] = [];
    world.collision.queryCircle(x, z, RADIUS + 0.05, y + 0.3, c);
    return c.length === 0;
  }

  /**
   * @param camYaw  camera heading; "forward" on the stick is away from the camera
   * @param push    pushes the walker out of cars (called after the static world)
   */
  update(dt: number, input: FootInput, camYaw: number, world: World, push: Pusher) {
    if (!this.active) return;
    // wanted velocity, camera-relative: forward = (sin yaw, cos yaw), right = (-cos yaw, sin yaw)
    let mx = input.x, my = input.y;
    const ml = Math.hypot(mx, my);
    if (ml > 1) {
      mx /= ml;
      my /= ml;
    }
    if (!this.airborne) this.running = input.run && ml > 0.1;
    const top = this.running ? RUN : WALK;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const wx = (fx * my - fz * mx) * top, wz = (fz * my + fx * mx) * top;
    // quick to start and stop, like a person (not a sliding box); little steering in the air
    const acc = this.airborne ? 2.5 : ml > 0.1 ? (this.running ? 14 : 10) : 16;
    const k = Math.min(1, acc * dt / Math.max(0.5, Math.hypot(wx - this.vx, wz - this.vz)));
    this.vx += (wx - this.vx) * k;
    this.vz += (wz - this.vz) * k;

    // jump (on the press, from the ground)
    const jump = !!input.jump;
    if (jump && !this.jumpHeld && !this.airborne) {
      this.airborne = true;
      this.vy = JUMP_V;
      this.y += 0.02;
    }
    this.jumpHeld = jump;

    const px = this.x, pz = this.z;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // walls, poles, trees: push out (twice, for corners)
    for (let it = 0; it < 2; it++) {
      this.contacts.length = 0;
      world.collision.queryCircle(this.x, this.z, RADIUS, this.y + 0.3, this.contacts);
      for (const c of this.contacts) {
        this.x += c.nx * c.depth;
        this.z += c.nz * c.depth;
      }
    }
    const o = { x: this.x, z: this.z };
    push(this.x, this.z, RADIUS, this.y, o);
    this.x = o.x;
    this.z = o.z;

    // ground: kerbs and steps up to ~0.45 m are climbed (higher ones only by jumping onto them), anything
    // higher is a wall; walking off something taller than a kerb is a fall
    const gy = world.groundHeight(this.x, this.z, this.y + 0.6);
    if (gy > this.y + 0.45 || world.isInWater(this.x, this.z, gy)) {
      this.x = px;
      this.z = pz;
      this.vx = this.vz = 0;
    }
    const ground = world.groundHeight(this.x, this.z, this.y + 0.6);
    if (this.airborne) {
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.y <= ground && this.vy <= 0) {
        this.y = ground;
        this.airborne = false;
        // a landing: the bigger the drop, the deeper the knees bend
        this.landW = Math.min(1, 0.45 + -this.vy * 0.08);
        if (this.rig?.land) {
          this.rig.land.reset();
          this.rig.land.setEffectiveTimeScale(1.5);
          this.rig.land.time = 0.15;
        }
        this.vy = 0;
      }
    } else if (ground < this.y - 0.5) {
      this.airborne = true;
      this.vy = 0;
    } else {
      // step up quickly, settle down a little slower (no hard snap off a kerb)
      this.y = ground > this.y ? this.y + Math.min(ground - this.y, dt * 3) : this.y + (ground - this.y) * Math.min(1, dt * 12);
    }

    const moved = Math.hypot(this.x - px, this.z - pz);
    this.speed = dt > 0 ? moved / dt : 0;

    // face where we're going
    const h0 = this.heading;
    if (Math.hypot(this.vx, this.vz) > 0.3) {
      const target = Math.atan2(this.vx, this.vz);
      let d = target - this.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.heading += d * Math.min(1, dt * (this.airborne ? 3 : this.running ? 9 : 11));
    }
    this.turnRate += ((dt > 0 ? (this.heading - h0) / dt : 0) - this.turnRate) * Math.min(1, dt * 8);

    if (this.rig) {
      this.pose(dt);
      return;
    }
    // shader walk: the run blend grows with speed, the stride lengthens with it and the cadence rises
    const wantRun = THREE.MathUtils.smoothstep(this.speed, 2.0, 4.2);
    this.run += (wantRun - this.run) * Math.min(1, dt * 5);
    const stride = 1.45 + 1.45 * this.run;
    const wantAmp = this.speed < 0.12 ? 0 : Math.min(1, this.speed / 1.1);
    this.amp += (wantAmp - this.amp) * Math.min(1, dt * (wantAmp > this.amp ? 6 : 9));
    this.phase += ((this.speed * Math.PI * 2) / stride) * dt;
    // standing: settle the feet together (finish the step instead of freezing mid-stride), then breathe
    if (this.amp < 0.05) this.phase += (Math.round(this.phase / Math.PI) * Math.PI - this.phase) * Math.min(1, dt * 6);
    this.breathT += dt;
    this.writeMatrix();
  }

  /** 0 walking .. 1 running (drives the shader's running pose) */
  private run = 0;
  private breathT = 0;
  private turnRate = 0;

  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private lean = new THREE.Quaternion();
  private pos = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);

  private writeMatrix() {
    const mesh = this.mesh;
    if (!mesh) return;
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, this.heading);
    // bank a little into turns when running (the upper-body lean itself is in the shader)
    this.lean.setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.clamp(-this.turnRate * 0.04 * this.run, -0.12, 0.12));
    this.q.multiply(this.lean);
    const s = Math.sin(this.phase);
    // walking: hips drop as the legs spread so both feet stay on the ground (lowest at double support);
    // running: the opposite: highest mid-flight, lowest at each footfall
    const legAngle = (0.42 + 0.3 * this.run) * this.amp * s;
    const walkDrop = 0.93 * (1 - Math.cos(legAngle));
    const runBounce = this.run * this.amp * (0.06 * Math.abs(Math.cos(this.phase)) - 0.035);
    // weight shifts over the standing foot: a small side-to-side sway, once per stride
    const sway = 0.028 * this.amp * (1 - 0.6 * this.run) * Math.cos(this.phase);
    const rx = Math.cos(this.heading), rz = -Math.sin(this.heading);
    this.pos.set(this.x + rx * sway, this.y - walkDrop * (1 - this.run) + runBounce, this.z + rz * sway);
    this.m.compose(this.pos, this.q, this.one);
    if (mesh instanceof THREE.InstancedMesh) {
      const breath = Math.sin(this.breathT * 1.7) * (1 - this.amp);
      setWalkMatrix(mesh.instanceMatrix.array as Float32Array, 0, this.m, this.phase, this.amp, this.run, breath);
      mesh.instanceMatrix.needsUpdate = true;
    } else {
      mesh.position.copy(this.pos);
      mesh.quaternion.copy(this.q);
    }
  }

  dispose() {
    this.disposed = true;
    this.removeMesh();
  }
}
