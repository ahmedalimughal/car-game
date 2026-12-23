import * as THREE from 'three';
import { VehiclePhysics, type DriveInput } from './VehiclePhysics';
import { buildVehicleMesh, createVehicleMaterials, type VehicleMesh } from './VehicleModel';
import type { Customization, VehicleSpec } from './catalog';
import type { World } from '../world/World';
import type { TrafficSystem } from '../traffic/TrafficSystem';
import type { Contact } from '../world/Collision';

export interface ImpactEvent {
  speed: number;
  kind: 'wall' | 'pole' | 'vehicle';
}

export class PlayerVehicle {
  readonly physics: VehiclePhysics;
  readonly mesh: VehicleMesh;
  readonly spec: VehicleSpec;
  custom: Customization;
  headlightsOn = false;
  indicator: 'off' | 'left' | 'right' | 'hazard' = 'off';
  private headlights: THREE.SpotLight[] = [];
  private scene: THREE.Scene;
  private smoke: Smoke;
  private time = 0;
  private contacts: Contact[] = [];
  onImpact?: (e: ImpactEvent) => void;
  cockpit: Cockpit;
  inWater = false;

  constructor(scene: THREE.Scene, spec: VehicleSpec, custom: Customization, quality: number) {
    this.scene = scene;
    this.spec = spec;
    this.custom = custom;
    this.physics = new VehiclePhysics(spec);
    this.applyUpgrades();
    const mats = createVehicleMaterials(custom);
    this.mesh = buildVehicleMesh(spec.body, spec, mats, 7, custom.wheelStyle, true, { lod: 0, player: true });
    scene.add(this.mesh.root);
    // headlights (real spot lights)
    const p = this.mesh.parts;
    for (const sx of [-1, 1]) {
      const l = new THREE.SpotLight(custom.headlight === 'ice' ? '#d6e8ff' : custom.headlight === 'white' ? '#f2f6ff' : '#fff0d6', 0, 120, 0.62, 0.5, 1.0);
      l.position.set(sx * p.headlightX, p.headlightY, p.headlightZ);
      // aimed low and far, like dipped beams: lights the road ahead rather than a pool in front of the bumper
      l.target.position.set(sx * p.headlightX * 0.6, 0, p.headlightZ + 38);
      l.castShadow = quality >= 3 && sx === 1;
      if (l.castShadow) l.shadow.mapSize.set(512, 512);
      this.mesh.body.add(l, l.target);
      this.headlights.push(l);
    }
    this.smoke = new Smoke(scene);
    this.cockpit = new Cockpit(this.mesh, spec);
  }

  applyUpgrades() {
    const c = this.custom;
    this.physics.powerMul = 1 + c.engine * 0.09;
    this.physics.brakeMul = 1 + c.brakes * 0.12;
    this.physics.gripMul = 1 + c.brakes * 0.015;
    this.physics.rideHeight = c.suspension * 0.05;
  }

  /** Collision circles along the body (world space). */
  circles() {
    const p = this.physics;
    const r = this.spec.width * 0.5;
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    const half = this.spec.length / 2 - r;
    return [-half, 0, half].map((o) => ({ x: p.x + fx * o, z: p.z + fz * o, r, off: o }));
  }

  update(dt: number, input: DriveInput, world: World, traffic: TrafficSystem | null, steerSens: number, nightFactor: number) {
    this.time += dt;
    const p = this.physics;
    p.update(dt, input, { height: (x, z, y) => world.groundHeight(x, z, y), grip: (x, z) => world.gripAt(x, z) }, steerSens);

    // ---- static collisions ----
    const circles = this.circles();
    let maxImpact = 0;
    let impactKind: ImpactEvent['kind'] = 'wall';
    for (let iter = 0; iter < 2; iter++) {
      for (const c of circles) {
        this.contacts.length = 0;
        world.collision.queryCircle(c.x, c.z, c.r, p.y + 0.2, this.contacts);
        for (const ct of this.contacts) {
          const impact = this.resolveContact(ct.nx, ct.nz, ct.depth, ct.px, ct.pz, 0.18, 0);
          if (impact > maxImpact) {
            maxImpact = impact;
            impactKind = ct.kind === 3 || ct.kind === 4 ? 'pole' : 'wall';
          }
          const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
          c.x = p.x + fx * c.off;
          c.z = p.z + fz * c.off;
        }
      }
    }
    // ---- traffic collisions (AI treated as heavy, they get stunned) ----
    if (traffic) {
      const hits = traffic.collidePlayer(circles, p.y, p.speed);
      for (const h of hits) {
        const imp = this.resolveContact(h.nx, h.nz, h.depth * 0.8, h.px, h.pz, 0.25, h.agent.speed);
        if (imp > maxImpact) {
          maxImpact = imp;
          impactKind = 'vehicle';
        }
      }
    }
    if (maxImpact > 2.5) {
      const dmg = Math.pow(maxImpact - 2.5, 1.35) * 1.6;
      p.health = Math.max(0, p.health - dmg);
      this.onImpact?.({ speed: maxImpact, kind: impactKind });
      if (maxImpact > 5) this.dent(maxImpact);
    }

    // water: engine floods
    this.inWater = world.isInWater(p.x, p.z, p.y);
    if (this.inWater) {
      p.engineOn = false;
      p.u *= 0.96;
      p.v *= 0.96;
    }

    this.syncVisuals(dt, input, nightFactor);
    // tyre smoke while drifting / burning out
    if (p.smoke > 0.3 && p.speed > 3 && p.grounded) {
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      const rx = -fz, rz = fx;
      for (const side of [-1, 1]) {
        if (Math.random() < (p.smoke - 0.2) * 0.5) {
          const wx = p.x - fx * this.spec.wheelbase * 0.5 + rx * side * this.spec.width * 0.42;
          const wz = p.z - fz * this.spec.wheelbase * 0.5 + rz * side * this.spec.width * 0.42;
          this.smoke.emit(wx, p.y + 0.25, wz, 0.6, '#d9d9d9');
        }
      }
    }
    if (p.health < 30 && Math.random() < (30 - p.health) / 60) {
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      this.smoke.emit(p.x + fx * this.spec.length * 0.38, p.y + 1.0, p.z + fz * this.spec.length * 0.38, 0.7, p.health < 12 ? '#2a2a2a' : '#8a8a8a');
    }
    this.smoke.update(dt);
  }

  /** Impulse-based contact resolution. Returns normal impact speed. */
  private resolveContact(nx: number, nz: number, depth: number, px: number, pz: number, restitution: number, otherSpeed: number) {
    const p = this.physics;
    // positional correction
    p.x += nx * depth;
    p.z += nz * depth;
    const ox = px - p.x, oz = pz - p.z;
    const v = p.pointVelocity(ox, oz);
    const vn = v.x * nx + v.z * nz;
    if (vn >= 0) return 0;
    const c = oz * nx - ox * nz;
    const denom = p.invMass + c * c * p.invInertia;
    const j = (-(1 + restitution) * vn) / denom;
    p.applyImpulse(ox, oz, j * nx, j * nz);
    // friction along the wall
    const tx = -nz, tz = nx;
    const vt = v.x * tx + v.z * tz;
    const ct = oz * tx - ox * tz;
    const jt = Math.max(-j * 0.3, Math.min(j * 0.3, -vt / (p.invMass + ct * ct * p.invInertia))) * 0.5;
    p.applyImpulse(ox, oz, jt * tx, jt * tz);
    return -vn + otherSpeed * 0.3;
  }

  /** Crumple: push paint vertices near the impact inward. */
  private dent(severity: number) {
    const paint = this.mesh.body.getObjectByName('paint') as THREE.Mesh | undefined;
    if (!paint) return;
    const p = this.physics;
    const contact = this.contacts[0];
    let lx = 0, lz = this.spec.length / 2;
    if (contact) {
      const dx = contact.px - p.x, dz = contact.pz - p.z;
      const s = Math.sin(-p.heading), c = Math.cos(-p.heading);
      lx = dx * c + dz * s;
      lz = -dx * s + dz * c;
    }
    const pos = paint.geometry.getAttribute('position') as THREE.BufferAttribute;
    const strength = Math.min(0.12, (severity - 5) * 0.012 + 0.03);
    const len = Math.hypot(lx, lz) || 1;
    const ix = -lx / len, iz = -lz / len;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
      const d = Math.hypot(vx - lx, vz - lz, (vy - 0.6) * 0.5);
      if (d > 0.9) continue;
      const f = (1 - d / 0.9) * strength * (0.7 + Math.random() * 0.6);
      pos.setXYZ(i, vx + ix * f, vy - f * 0.3, vz + iz * f);
    }
    pos.needsUpdate = true;
    paint.geometry.computeVertexNormals();
  }

  repairVisuals() {
    // rebuild paint geometry by reloading from a fresh model
    const fresh = buildVehicleMesh(this.spec.body, this.spec, this.mesh.materials, 7, this.custom.wheelStyle, true, { lod: 0, player: true });
    const a = this.mesh.body.getObjectByName('paint') as THREE.Mesh;
    const b = fresh.body.getObjectByName('paint') as THREE.Mesh;
    if (a && b) {
      a.geometry.dispose();
      a.geometry = b.geometry.clone();
    }
    fresh.dispose();
  }

  syncVisuals(dt: number, input: DriveInput, nightFactor: number) {
    const p = this.physics;
    const m = this.mesh;
    m.root.position.set(p.x, p.y, p.z);
    m.root.rotation.set(0, p.heading, 0);
    m.body.position.y = p.heave * 0.6 + p.rideHeight;
    m.body.rotation.set(-p.pitch, 0, p.roll, 'YXZ');
    const wheels = m.parts.wheels;
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      const pivot = m.wheelPivots[i];
      pivot.rotation.y = w.front ? p.steerAngle : 0;
      const off = p.wheelOffsets[i] ?? 0;
      pivot.position.y = w.y + off * 0.8 + p.rideHeight * 0.3;
      m.wheelSpinners[i].rotation.x = p.wheelRot;
    }
    // lights
    const mats = m.materials;
    const braking = (p.gear >= 0 ? input.brake : input.throttle) > 0.05 && Math.abs(p.u) > 0.1;
    const reversing = p.gear < 0;
    mats.tail.emissiveIntensity = braking ? 3.2 : this.headlightsOn ? 1.0 : 0.05;
    mats.tail.emissive.set(reversing && !braking ? '#ffffff' : '#ff1a10');
    mats.head.emissiveIntensity = this.headlightsOn ? 3.5 : 0.0;
    const lightIntensity = this.headlightsOn ? 60 + nightFactor * 220 : 0;
    for (const l of this.headlights) {
      l.intensity = lightIntensity;
      l.visible = this.headlightsOn;
    }
    const blink = Math.floor(this.time * 2.6) % 2 === 0;
    const amberL = m.body.getObjectByName('amberL'), amberR = m.body.getObjectByName('amberR');
    mats.amber.emissiveIntensity = 2;
    if (amberL) amberL.visible = (this.indicator === 'left' || this.indicator === 'hazard') && blink;
    if (amberR) amberR.visible = (this.indicator === 'right' || this.indicator === 'hazard') && blink;
    this.cockpit.update(dt, p, this.indicator, blink, this.headlightsOn);
  }

  get blinkOn() {
    return Math.floor(this.time * 2.6) % 2 === 0;
  }

  dispose() {
    this.scene.remove(this.mesh.root);
    this.mesh.dispose();
    this.smoke.dispose();
    this.cockpit.dispose();
  }
}

/** Pooled billboard smoke puffs (tyre smoke, engine smoke). */
class Smoke {
  private sprites: { s: THREE.Sprite; life: number; vy: number; grow: number; size: number }[] = [];
  private scene: THREE.Scene;
  private tex: THREE.Texture;
  private idx = 0;
  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    grd.addColorStop(0, 'rgba(255,255,255,0.9)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    this.tex = new THREE.CanvasTexture(c);
    for (let i = 0; i < 70; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, opacity: 0 }));
      s.visible = false;
      scene.add(s);
      this.sprites.push({ s, life: 0, vy: 0, grow: 0, size: 1 });
    }
  }
  emit(x: number, y: number, z: number, size: number, color: string) {
    const p = this.sprites[this.idx++ % this.sprites.length];
    p.s.position.set(x + (Math.random() - 0.5) * 0.3, y, z + (Math.random() - 0.5) * 0.3);
    p.s.scale.setScalar(size);
    (p.s.material as THREE.SpriteMaterial).color.set(color);
    p.life = 1;
    p.size = size;
    p.vy = 0.5 + Math.random() * 0.4;
    p.grow = 1.5 + Math.random();
    p.s.visible = true;
  }
  update(dt: number) {
    for (const p of this.sprites) {
      if (p.life <= 0) continue;
      p.life -= dt * 0.8;
      p.s.position.y += p.vy * dt;
      // grows linearly to about 2.5x over its life (compounding per frame made puffs tens of metres wide)
      p.s.scale.setScalar(p.size * (1 + p.grow * (1 - p.life)));
      (p.s.material as THREE.SpriteMaterial).opacity = Math.max(0, p.life * 0.35);
      if (p.life <= 0) p.s.visible = false;
    }
  }
  dispose() {
    for (const p of this.sprites) {
      this.scene.remove(p.s);
      p.s.material.dispose();
    }
    this.tex.dispose();
  }
}

/** Right-hand-drive cockpit: steering wheel on the right, live analogue gauges, rear-view mirror. */
export class Cockpit {
  readonly group = new THREE.Group();
  private wheel: THREE.Group;
  private gauges: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private redraw = 0;
  private spec: VehicleSpec;
  mirrorTarget: THREE.WebGLRenderTarget;
  mirrorCamera: THREE.PerspectiveCamera;
  mirrorMesh: THREE.Mesh;

  constructor(mesh: VehicleMesh, spec: VehicleSpec) {
    this.spec = spec;
    const seat = mesh.parts.driverSeat;
    this.group.visible = false;
    mesh.body.add(this.group);
    // steering wheel (RHD: right side = -x)
    this.wheel = new THREE.Group();
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.02, 8, 28), new THREE.MeshStandardMaterial({ color: '#151515', roughness: 0.6 }));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 14), new THREE.MeshStandardMaterial({ color: '#202020', roughness: 0.5 }));
    hub.rotation.x = Math.PI / 2;
    const spokeGeo = new THREE.BoxGeometry(0.17, 0.025, 0.02);
    for (const a of [0, Math.PI, -Math.PI / 2]) {
      const sp = new THREE.Mesh(spokeGeo, rim.material);
      sp.position.set(Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0);
      sp.rotation.z = a;
      this.wheel.add(sp);
    }
    this.wheel.add(rim, hub);
    this.wheel.position.set(seat.x, seat.y - 0.4, seat.z + 0.5);
    this.wheel.rotation.x = -0.5;
    this.group.add(this.wheel);
    // gauge cluster
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 200;
    this.ctx = canvas.getContext('2d')!;
    this.gauges = new THREE.CanvasTexture(canvas);
    this.gauges.colorSpace = THREE.SRGBColorSpace;
    const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.15), new THREE.MeshBasicMaterial({ map: this.gauges }));
    cluster.position.set(seat.x, seat.y - 0.4, seat.z + 0.78);
    this.group.add(cluster);
    cluster.lookAt(seat.x, seat.y + 0.05, seat.z); // body is at the origin during construction
    // rear-view mirror with a render target
    this.mirrorTarget = new THREE.WebGLRenderTarget(320, 96);
    this.mirrorCamera = new THREE.PerspectiveCamera(40, 320 / 96, 0.5, 600);
    const mirrorMat = new THREE.MeshBasicMaterial({ map: this.mirrorTarget.texture });
    this.mirrorMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.085), mirrorMat);
    this.mirrorMesh.position.set(0, seat.y + 0.13, seat.z + 0.62);
    this.mirrorMesh.rotation.y = Math.PI; // face the driver
    this.mirrorMesh.scale.x = -1; // mirror image
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.11, 0.02), new THREE.MeshStandardMaterial({ color: '#111' }));
    frame.position.copy(this.mirrorMesh.position).add(new THREE.Vector3(0, 0, 0.012));
    this.group.add(frame, this.mirrorMesh);
    // cameras look down -Z, which is already rearward for the car; sit just behind the body
    this.mirrorCamera.position.set(0, seat.y + 0.1, -spec.length / 2 - 0.2);
    mesh.body.add(this.mirrorCamera);
  }

  update(dt: number, p: VehiclePhysics, indicator: string, blink: boolean, lights: boolean) {
    if (!this.group.visible) return;
    this.wheel.rotation.z = (p.steerAngle / Math.max(0.1, this.spec.maxSteer)) * 2.4 * Math.PI * 0.5;
    this.redraw -= dt;
    if (this.redraw > 0) return;
    this.redraw = 1 / 20;
    const g = this.ctx;
    const s = this.spec;
    g.fillStyle = '#07090c';
    g.fillRect(0, 0, 512, 200);
    const dial = (cx: number, value: number, max: number, label: string, ticks: number, red?: number) => {
      g.strokeStyle = '#2b3340';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(cx, 105, 82, 0.75 * Math.PI, 2.25 * Math.PI);
      g.stroke();
      for (let i = 0; i <= ticks; i++) {
        const a = 0.75 * Math.PI + (i / ticks) * 1.5 * Math.PI;
        const isRed = red !== undefined && i / ticks >= red;
        g.strokeStyle = isRed ? '#ff3b30' : '#c9d2dc';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * 70, 105 + Math.sin(a) * 70);
        g.lineTo(cx + Math.cos(a) * 80, 105 + Math.sin(a) * 80);
        g.stroke();
      }
      const a = 0.75 * Math.PI + Math.min(1, value / max) * 1.5 * Math.PI;
      g.strokeStyle = '#ff6a1a';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(cx, 105);
      g.lineTo(cx + Math.cos(a) * 72, 105 + Math.sin(a) * 72);
      g.stroke();
      g.fillStyle = '#9fb0c2';
      g.font = '14px Arial';
      g.textAlign = 'center';
      g.fillText(label, cx, 160);
    };
    dial(110, Math.abs(p.kmh), 220, 'km/h', 11);
    dial(402, p.rpm, s.redline * 1.15, 'x1000 rpm', 8, s.redline / (s.redline * 1.15));
    g.fillStyle = '#fff';
    g.font = 'bold 34px Arial';
    g.textAlign = 'center';
    g.fillText(String(Math.round(Math.abs(p.kmh))), 110, 120);
    g.fillText(p.gear < 0 ? 'R' : p.gear === 0 ? 'N' : String(p.gear), 256, 90);
    g.font = '13px Arial';
    g.fillStyle = '#9fb0c2';
    g.fillText(p.automatic ? 'AUTO' : 'MANUAL', 256, 112);
    // fuel bar
    g.fillStyle = '#1b222b';
    g.fillRect(206, 130, 100, 10);
    g.fillStyle = p.fuel / s.tank < 0.15 ? '#ff3b30' : '#3ddc84';
    g.fillRect(206, 130, 100 * (p.fuel / s.tank), 10);
    if (blink && (indicator === 'left' || indicator === 'hazard')) this.arrow(g, 220, 40, -1);
    if (blink && (indicator === 'right' || indicator === 'hazard')) this.arrow(g, 292, 40, 1);
    if (lights) {
      g.fillStyle = '#3ddc84';
      g.fillText('◐ LIGHTS', 256, 172);
    }
    this.gauges.needsUpdate = true;
  }

  private arrow(g: CanvasRenderingContext2D, x: number, y: number, dir: number) {
    g.fillStyle = '#3ddc84';
    g.beginPath();
    g.moveTo(x + dir * 14, y);
    g.lineTo(x - dir * 6, y - 11);
    g.lineTo(x - dir * 6, y + 11);
    g.fill();
  }

  dispose() {
    this.mirrorTarget.dispose();
    this.gauges.dispose();
  }
}
