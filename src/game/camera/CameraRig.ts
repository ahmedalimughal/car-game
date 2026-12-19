import * as THREE from 'three';
import type { PlayerVehicle } from '../vehicle/PlayerVehicle';
import type { World } from '../world/World';

export type CameraMode = 'chase' | 'cockpit' | 'bonnet' | 'cinematic' | 'orbit';
export const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'bonnet', 'cinematic', 'orbit'];
export const CAMERA_LABEL: Record<CameraMode, string> = {
  chase: 'Chase', cockpit: 'Cockpit (RHD)', bonnet: 'Bonnet', cinematic: 'Cinematic', orbit: 'Free Orbit',
};

export class CameraRig {
  camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private orbitYaw = 0;
  private orbitPitch = 0.35;
  private orbitDist = 9;
  private dragYaw = 0;
  private dragDecay = 0;
  private cineTimer = 0;
  private cineShot = 0;
  private cinePos = new THREE.Vector3();
  private dragging = false;
  private lastMouse = { x: 0, y: 0 };
  private dom: HTMLElement;
  private shake = 0;
  private initialised = false;
  lookBack = false;
  sensitivity = 1;
  reducedMotion = false;

  constructor(camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    this.camera = camera;
    this.dom = dom;
    dom.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    dom.addEventListener('wheel', this.onWheel, { passive: true });
  }

  dispose() {
    this.dom.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.dom.removeEventListener('wheel', this.onWheel);
  }

  private onDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    this.dragging = true;
    this.lastMouse = { x: e.clientX, y: e.clientY };
  };
  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastMouse.x, dy = e.clientY - this.lastMouse.y;
    this.lastMouse = { x: e.clientX, y: e.clientY };
    if (this.mode === 'orbit') {
      this.orbitYaw -= dx * 0.006 * this.sensitivity;
      this.orbitPitch = Math.max(-0.1, Math.min(1.4, this.orbitPitch + dy * 0.005 * this.sensitivity));
    } else {
      this.dragYaw -= dx * 0.006 * this.sensitivity;
      this.dragDecay = 1.5;
    }
  };
  private onUp = () => {
    this.dragging = false;
  };
  private onWheel = (e: WheelEvent) => {
    if (this.mode === 'orbit' || this.mode === 'chase') this.orbitDist = Math.max(4, Math.min(30, this.orbitDist * (1 + Math.sign(e.deltaY) * 0.1)));
  };

  next() {
    const modes: CameraMode[] = ['chase', 'cockpit', 'bonnet', 'cinematic', 'orbit'];
    this.setMode(modes[(modes.indexOf(this.mode) + 1) % modes.length]);
  }

  setMode(m: CameraMode) {
    this.mode = m;
    this.initialised = false;
    this.cineTimer = 0;
  }

  addShake(amount: number) {
    if (!this.reducedMotion) this.shake = Math.min(1, this.shake + amount);
  }

  update(dt: number, car: PlayerVehicle, world: World) {
    const p = car.physics;
    const spec = car.spec;
    const fwd = new THREE.Vector3(Math.sin(p.heading), 0, Math.cos(p.heading));
    const carPos = new THREE.Vector3(p.x, p.y, p.z);
    const speed = p.speed;
    const interior = this.mode === 'cockpit';
    car.cockpit.group.visible = interior;
    // hide roof/glass in cockpit? keep body, the camera sits inside the cabin
    const targetFov = this.mode === 'chase' ? 62 + Math.min(14, speed * 0.35) : this.mode === 'cockpit' ? 70 : this.mode === 'bonnet' ? 68 + Math.min(10, speed * 0.25) : 50;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.near = interior ? 0.05 : 0.25;
    this.camera.updateProjectionMatrix();

    if (this.dragDecay > 0) {
      this.dragDecay -= dt;
      if (this.dragDecay <= 0 && !this.dragging) this.dragYaw *= 0.9;
    } else if (!this.dragging) this.dragYaw *= Math.max(0, 1 - dt * 2);

    let desiredPos = new THREE.Vector3();
    let desiredLook = new THREE.Vector3();
    let snap = !this.initialised;

    switch (this.mode) {
      case 'chase': {
        const back = this.lookBack ? -1 : 1;
        const yaw = p.heading + this.dragYaw + (this.lookBack ? Math.PI : 0);
        const dist = Math.max(spec.length * 1.3, 4.4) + this.orbitDist * 0.25 + speed * 0.05;
        const height = spec.height * 0.6 + 1.2 + speed * 0.006;
        // velocity-aligned so drifts are visible
        const vAng = p.u > 3 ? Math.atan2(p.velX, p.velZ) : p.heading;
        const blendYaw = this.lookBack ? yaw : yaw + angleDiff(vAng, p.heading) * 0.3;
        desiredPos.set(p.x - Math.sin(blendYaw) * dist, p.y + height, p.z - Math.cos(blendYaw) * dist);
        desiredLook.set(p.x + fwd.x * 4 * back, p.y + spec.height * 0.85 + 0.3, p.z + fwd.z * 4 * back);
        // camera collision: pull in front of walls
        const t = world.collision.raycast(p.x, p.z, desiredPos.x, desiredPos.z, p.y + 1.5);
        if (t < 1) {
          const k = Math.max(0.15, t - 0.08);
          desiredPos.x = p.x + (desiredPos.x - p.x) * k;
          desiredPos.z = p.z + (desiredPos.z - p.z) * k;
          desiredPos.y += (1 - k) * 1.5;
        }
        const ground = world.groundHeight(desiredPos.x, desiredPos.z, desiredPos.y) + 0.5;
        if (desiredPos.y < ground) desiredPos.y = ground;
        break;
      }
      case 'cockpit': {
        const seat = car.mesh.parts.driverSeat.clone();
        const m = car.mesh.body.matrixWorld;
        car.mesh.body.updateWorldMatrix(true, false);
        desiredPos.copy(seat).applyMatrix4(m);
        const lookYaw = this.dragYaw + (this.lookBack ? Math.PI : 0);
        const ahead = new THREE.Vector3(seat.x + Math.sin(lookYaw) * 10, seat.y - 0.6, seat.z + Math.cos(lookYaw) * 10).applyMatrix4(m);
        desiredLook.copy(ahead);
        snap = true;
        break;
      }
      case 'bonnet': {
        const m = car.mesh.body.matrixWorld;
        car.mesh.body.updateWorldMatrix(true, false);
        desiredPos.set(0, spec.height * 0.72, spec.length * 0.18).applyMatrix4(m);
        desiredLook.set(Math.sin(this.dragYaw) * 10, spec.height * 0.55, spec.length * 0.18 + Math.cos(this.dragYaw) * 10).applyMatrix4(m);
        snap = true;
        break;
      }
      case 'cinematic': {
        this.cineTimer -= dt;
        if (this.cineTimer <= 0) {
          this.cineTimer = 5 + Math.random() * 3;
          this.cineShot = (this.cineShot + 1) % 4;
          // roadside shot ahead of the car
          const side = Math.random() < 0.5 ? -1 : 1;
          const ahead = 25 + speed * 2.5;
          this.cinePos.set(p.x + fwd.x * ahead + fwd.z * side * 7, p.y + 1.2 + Math.random() * 3, p.z + fwd.z * ahead - fwd.x * side * 7);
          snap = true;
        }
        if (this.cineShot === 0 || this.cineShot === 2) {
          desiredPos.copy(this.cinePos);
        } else if (this.cineShot === 1) {
          // low tracking shot alongside the wheel
          const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
          desiredPos.copy(carPos).addScaledVector(right, spec.width + 1.2).addScaledVector(fwd, -0.5);
          desiredPos.y = p.y + 0.6;
        } else {
          // high helicopter
          desiredPos.set(p.x - fwd.x * 18, p.y + 16, p.z - fwd.z * 18);
        }
        desiredLook.copy(carPos).setY(p.y + 0.8);
        break;
      }
      case 'orbit': {
        const yaw = p.heading + this.orbitYaw;
        const d = this.orbitDist;
        desiredPos.set(p.x - Math.sin(yaw) * Math.cos(this.orbitPitch) * d, p.y + 1 + Math.sin(this.orbitPitch) * d, p.z - Math.cos(yaw) * Math.cos(this.orbitPitch) * d);
        desiredLook.set(p.x, p.y + 0.9, p.z);
        break;
      }
    }

    if (snap) {
      this.pos.copy(desiredPos);
      this.look.copy(desiredLook);
      this.initialised = true;
    } else {
      const k = this.mode === 'chase' ? 1 - Math.exp(-dt * 7) : 1 - Math.exp(-dt * 6);
      this.pos.lerp(desiredPos, k);
      this.look.lerp(desiredLook, 1 - Math.exp(-dt * 12));
    }
    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 2);
      const s = this.shake * 0.25;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
    // subtle road vibration at speed in close cameras
    if ((this.mode === 'bonnet' || this.mode === 'cockpit') && speed > 5) this.camera.position.y += (Math.random() - 0.5) * 0.004 * Math.min(1, speed / 30);
    this.camera.lookAt(this.look);
  }
}

function angleDiff(a: number, b: number) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
