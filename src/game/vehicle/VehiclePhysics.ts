import type { VehicleSpec } from './catalog';

/**
 * Vehicle dynamics: a planar two-track-equivalent ("bicycle") rigid-body model with
 *  - simplified Pacejka tyre curves and a friction ellipse per axle
 *  - longitudinal weight transfer feeding axle normal loads
 *  - engine torque curve, clutch slip from standstill, automatic / manual gearbox, reverse
 *  - aero drag, rolling resistance, engine braking, ABS-limited brakes, locking handbrake
 *  - vertical motion (gravity, flyover decks, speed breakers) and a sprung body
 *    (heave / pitch / roll spring-dampers) driven by acceleration and per-wheel ground height.
 *
 * World frame (Three.js): x east, z south, y up. Heading θ: forward = (sin θ, cos θ).
 * Body frame: u forward, v left, yaw rate r = dθ/dt (positive = turning left).
 */

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 left .. +1 right
  handbrake: boolean;
  shiftUp: boolean; // edge-triggered
  shiftDown: boolean;
}

export interface GroundSampler {
  /** Height of drivable ground at (x, z), given the vehicle's current height for deck selection. */
  height(x: number, z: number, refY: number): number;
  /** Surface grip multiplier (1 = dry asphalt). */
  grip(x: number, z: number): number;
}

const G = 9.81;
const SUBSTEP = 1 / 120;

export class VehiclePhysics {
  spec: VehicleSpec;
  // planar state
  x = 0;
  z = 0;
  heading = 0;
  u = 0;
  v = 0;
  r = 0;
  // vertical
  y = 0;
  vy = 0;
  grounded = true;
  airTime = 0;
  // drivetrain
  gear = 1; // -1 reverse, 0 neutral, 1..n
  rpm = 800;
  automatic = true;
  shiftTimer = 0;
  steerAngle = 0; // rad, + = left
  throttleApplied = 0;
  fuel = 30;
  engineOn = true;
  health = 100;
  // derived for HUD/audio/visual
  ax = 0;
  ay = 0;
  frontSlip = 0;
  rearSlip = 0;
  wheelSpin = 0;
  skid = 0; // 0..1 tyre squeal intensity
  smoke = 0; // 0..1 tyre smoke (sliding rear tyres, wheelspin, handbrake)
  wheelRot = 0; // accumulated wheel rotation (rad)
  lastShift = 0;
  // sprung body
  heave = 0;
  heaveV = 0;
  pitch = 0;
  pitchV = 0;
  roll = 0;
  rollV = 0;
  wheelOffsets = [0, 0, 0, 0]; // FL, FR, RL, RR vertical ground offsets
  // tuning multipliers
  powerMul = 1;
  brakeMul = 1;
  gripMul = 1;
  rideHeight = 0;
  odometer = 0; // metres this session

  private a: number;
  private b: number;
  private L: number;
  private Iz: number;
  private acc = 0;
  private prevU = 0;
  private prevV = 0;

  constructor(spec: VehicleSpec) {
    this.spec = spec;
    this.L = spec.wheelbase;
    // weight distribution: front-engined cars ~ 58% front, mid-engine ~ 42% front
    const frontShare = spec.id === 'indus' ? 0.42 : spec.drive === 'RWD' && spec.body !== 'pickup' ? 0.52 : 0.58;
    this.a = this.L * (1 - frontShare);
    this.b = this.L * frontShare;
    this.Iz = spec.mass * (spec.length * spec.length + spec.width * spec.width) / 12 * 1.15;
    this.fuel = spec.tank;
  }

  get speed() {
    return Math.hypot(this.u, this.v);
  }
  get kmh() {
    return this.u * 3.6;
  }
  get velX() {
    return this.u * Math.sin(this.heading) + this.v * Math.cos(this.heading);
  }
  get velZ() {
    return this.u * Math.cos(this.heading) - this.v * Math.sin(this.heading);
  }

  setVelocityWorld(vx: number, vz: number) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    this.u = vx * s + vz * c;
    this.v = vx * c - vz * s;
  }

  place(x: number, z: number, heading: number, y = 0) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.y = y;
    this.u = this.v = this.r = this.vy = 0;
    this.gear = 1;
    this.rpm = this.spec.idle;
    this.heave = this.pitch = this.roll = this.heaveV = this.pitchV = this.rollV = 0;
  }

  /** Apply an impulse (N·s) at a world-space point offset (ox, oz) from the centre of mass. */
  applyImpulse(ox: number, oz: number, jx: number, jz: number) {
    const vx = this.velX + jx / this.spec.mass;
    const vz = this.velZ + jz / this.spec.mass;
    this.setVelocityWorld(vx, vz);
    // torque about +y with our heading convention: dθ/dt contribution = (oz*jx - ox*jz) / I
    this.r += (oz * jx - ox * jz) / this.Iz;
  }

  pointVelocity(ox: number, oz: number) {
    return { x: this.velX + this.r * oz, z: this.velZ - this.r * ox };
  }

  get invMass() {
    return 1 / this.spec.mass;
  }
  get invInertia() {
    return 1 / this.Iz;
  }

  update(dt: number, input: DriveInput, ground: GroundSampler, steerSensitivity = 1) {
    this.handleGearbox(input);
    this.acc += Math.min(dt, 0.1);
    let steps = 0;
    while (this.acc >= SUBSTEP && steps < 16) {
      this.step(SUBSTEP, input, ground, steerSensitivity);
      this.acc -= SUBSTEP;
      steps++;
    }
    this.updateBody(dt, ground);
  }

  private torqueCurve(rpm: number) {
    const t = rpm / this.spec.redline;
    const peak = this.spec.diesel ? 0.42 : 0.62;
    const k = this.spec.diesel ? 1.9 : 1.6;
    return Math.max(0.35, 1 - k * (t - peak) * (t - peak));
  }

  private get ratio() {
    const s = this.spec;
    if (this.gear === 0) return 0;
    if (this.gear < 0) return -s.gears[0] * 1.1 * s.final;
    return s.gears[this.gear - 1] * s.final;
  }

  private handleGearbox(input: DriveInput) {
    const s = this.spec;
    const n = s.gears.length;
    if (this.automatic) {
      const fwdSpeed = this.u;
      // Drive <-> reverse selection like an automatic selector held by the driver
      if (this.gear > 0 && input.brake > 0.1 && input.throttle < 0.05 && fwdSpeed < 0.6) {
        this.gear = -1;
      } else if (this.gear < 0 && input.throttle > 0.1 && fwdSpeed > -0.6) {
        this.gear = 1;
      } else if (this.gear === 0) this.gear = 1;
      if (this.gear > 0 && this.shiftTimer <= 0) {
        const wheelRpm = this.wheelRpm();
        const up = (0.5 + 0.42 * this.throttleApplied) * s.redline;
        if (this.gear < n && wheelRpm * s.gears[this.gear - 1] * s.final > up && this.wheelSpin < 3) {
          this.gear++;
          this.shiftTimer = 0.22;
          this.lastShift = performance.now();
        } else if (this.gear > 1) {
          const lower = wheelRpm * s.gears[this.gear - 2] * s.final;
          if (lower < (0.55 + 0.3 * this.throttleApplied) * s.redline * 0.82 && wheelRpm * s.gears[this.gear - 1] * s.final < 0.33 * s.redline) {
            this.gear--;
            this.shiftTimer = 0.18;
            this.lastShift = performance.now();
          }
        }
      }
    } else {
      if (input.shiftUp && this.gear < n) {
        this.gear = this.gear === -1 ? 0 : this.gear + 1;
        this.shiftTimer = 0.15;
        this.lastShift = performance.now();
      }
      if (input.shiftDown && this.gear > -1) {
        if (this.gear === 0 && this.u > 1) return; // no reverse while rolling forward
        this.gear--;
        this.shiftTimer = 0.15;
        this.lastShift = performance.now();
      }
    }
  }

  private wheelRpm() {
    return (Math.abs(this.u) / this.spec.wheelRadius) * (60 / (2 * Math.PI));
  }

  private step(dt: number, input: DriveInput, ground: GroundSampler, steerSens: number) {
    const s = this.spec;
    const m = s.mass;
    const speed = Math.abs(this.u);

    // ---- steering: speed-sensitive lock, smooth rate-limited rack ----
    const lockScale = 1 / (1 + speed * speed * 0.0016);
    const maxSteer = s.maxSteer * Math.max(0.18, lockScale) * steerSens;
    const target = -input.steer * maxSteer;
    const rate = (input.steer === 0 ? 3.2 : 2.2) * Math.max(0.35, lockScale) + 0.5;
    const ds = target - this.steerAngle;
    this.steerAngle += Math.sign(ds) * Math.min(Math.abs(ds), rate * dt);

    // ---- normal loads with longitudinal weight transfer ----
    const wt = (m * this.ax * s.cgHeight) / this.L;
    let Fzf = (m * G * this.a) / this.L - wt;
    let Fzr = (m * G * this.b) / this.L + wt;
    Fzf = Math.max(Fzf, m * G * 0.12);
    Fzr = Math.max(Fzr, m * G * 0.12);
    const surf = ground.grip(this.x, this.z);
    const mu = s.grip * this.gripMul * surf;

    // ---- engine & drivetrain ----
    const throttleIn = this.gear < 0 ? input.brake : input.throttle;
    const brakeIn = this.gear < 0 ? input.throttle : input.brake;
    const canDrive = this.engineOn && this.fuel > 0 && this.health > 0;
    let throttle = canDrive ? throttleIn : 0;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      throttle *= 0.15;
    }
    this.throttleApplied += (throttle - this.throttleApplied) * Math.min(1, dt * 10);
    const ratio = this.ratio;
    const wheelRpm = this.wheelRpm();
    const clutchRpm = s.idle + this.throttleApplied * s.redline * 0.42;
    let targetRpm: number;
    if (ratio === 0) targetRpm = s.idle + this.throttleApplied * (s.redline - s.idle) * 0.95;
    else targetRpm = Math.max(wheelRpm * Math.abs(ratio), this.gear === 1 || this.gear === -1 ? clutchRpm : s.idle);
    targetRpm = Math.min(targetRpm, s.redline * 1.02);
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * (ratio === 0 ? 6 : 18));
    const limiter = this.rpm >= s.redline ? 0 : 1;
    const peakTorque = Math.max(s.torque, (s.powerKw * 1000) / ((s.redline * 0.85 * 2 * Math.PI) / 60));
    let engineTorque = peakTorque * this.torqueCurve(this.rpm) * this.throttleApplied * limiter * this.powerMul;
    // engine braking when off throttle
    if (ratio !== 0 && this.throttleApplied < 0.05) engineTorque -= peakTorque * 0.22 * (this.rpm / s.redline);
    let Fdrive = ratio === 0 ? 0 : (engineTorque * ratio * 0.88) / s.wheelRadius;
    // Engine braking always opposes motion (sign of ratio handles reverse)
    if (this.throttleApplied < 0.05 && ratio !== 0) Fdrive = -Math.sign(this.u) * Math.abs(Fdrive) * Math.min(1, speed / 2);
    // health below 25% reduces power
    if (this.health < 25) Fdrive *= 0.45 + this.health / 50;

    // fuel: proportional to engine load and rpm
    if (this.engineOn) {
      const load = 0.08 + this.throttleApplied * 0.92;
      const lph = s.economy * 0.6 * load * (this.rpm / (s.redline * 0.5)) * (this.powerMul * 0.5 + 0.5);
      this.fuel = Math.max(0, this.fuel - (lph / 3600) * dt * 1.6);
    }

    // split drive force between axles
    const fFront = s.drive === 'FWD' ? 1 : s.drive === 'AWD' ? 0.45 : 0;
    let FxF = Fdrive * fFront;
    let FxR = Fdrive * (1 - fFront);

    // brakes (ABS limited to ~ friction)
    const brakeForce = s.brake * this.brakeMul * brakeIn;
    const dir = Math.abs(this.u) > 0.05 ? Math.sign(this.u) : 0;
    if (brakeForce > 0) {
      FxF -= dir * Math.min(brakeForce * 0.66, mu * Fzf * 0.98);
      FxR -= dir * Math.min(brakeForce * 0.34, mu * Fzr * 0.98);
    }
    // handbrake locks rear wheels
    let rearMu = mu;
    if (input.handbrake) {
      FxR = -dir * mu * Fzr * 0.75;
      rearMu = mu * 0.55;
    }

    // ---- tyre lateral forces ----
    const cosd = Math.cos(this.steerAngle), sind = Math.sin(this.steerAngle);
    const vfx = this.u * cosd + (this.v + this.a * this.r) * sind;
    const vfy = -this.u * sind + (this.v + this.a * this.r) * cosd;
    const vry = this.v - this.b * this.r;
    const minV = 3.0;
    const alphaF = Math.atan2(vfy, Math.max(Math.abs(vfx), minV));
    const alphaR = Math.atan2(vry, Math.max(Math.abs(this.u), minV));
    const tyre = (alpha: number) => Math.sin(1.55 * Math.atan(9.5 * alpha - 0.97 * (9.5 * alpha - Math.atan(9.5 * alpha))));
    let FyF = -mu * Fzf * tyre(alphaF);
    let FyR = -rearMu * Fzr * tyre(alphaR);

    // friction ellipse per axle; longitudinal demand beyond grip = wheelspin / lock
    const limF = mu * Fzf, limR = rearMu * Fzr;
    let spin = 0;
    if (Math.abs(FxF) > limF) {
      spin += Math.abs(FxF) / limF - 1;
      FxF = Math.sign(FxF) * limF * 0.92;
    }
    if (Math.abs(FxR) > limR) {
      spin += Math.abs(FxR) / limR - 1;
      FxR = Math.sign(FxR) * limR * 0.92;
    }
    const ellF = Math.sqrt(Math.max(0, limF * limF - FxF * FxF));
    const ellR = Math.sqrt(Math.max(0, limR * limR - FxR * FxR));
    FyF = Math.max(-ellF, Math.min(ellF, FyF));
    FyR = Math.max(-ellR, Math.min(ellR, FyR));
    this.wheelSpin = spin * 10;

    // ---- resistances ----
    const drag = 0.5 * 1.2 * s.cda * this.u * Math.abs(this.u);
    const roll = 0.014 * m * G * Math.sign(this.u) * Math.min(1, Math.abs(this.u) / 0.5);

    // ---- body-frame equations of motion ----
    let Fx = FxF * cosd - FyF * sind + FxR - drag - roll;
    let Fy = FxF * sind + FyF * cosd + FyR;
    let Mz = this.a * (FxF * sind + FyF * cosd) - this.b * FyR;
    if (!this.grounded) {
      Fx = -drag;
      Fy = 0;
      Mz = 0;
    }

    // simple slope gravity component along heading
    const fwdX = Math.sin(this.heading), fwdZ = Math.cos(this.heading);
    const h0 = ground.height(this.x - fwdX * this.L * 0.5, this.z - fwdZ * this.L * 0.5, this.y);
    const h1 = ground.height(this.x + fwdX * this.L * 0.5, this.z + fwdZ * this.L * 0.5, this.y);
    const slope = Math.max(-0.3, Math.min(0.3, (h1 - h0) / this.L));
    if (this.grounded) Fx -= m * G * slope;

    const du = Fx / m + this.v * this.r;
    const dv = Fy / m - this.u * this.r;
    this.u += du * dt;
    this.v += dv * dt;
    this.r += (Mz / this.Iz) * dt;

    // stop creeping at standstill when braking or idling in neutral
    if (brakeForce > 0 && Math.abs(this.u) < 0.35 && throttle < 0.05) this.u *= 0.6;
    if (Math.abs(this.u) < 0.02 && throttle < 0.02) this.u = 0;

    // low-speed blend toward kinematic steering for stability (tyre model is singular near 0)
    const blend = Math.max(0, 1 - Math.abs(this.u) / 4);
    if (blend > 0 && this.grounded) {
      const rKin = (this.u * Math.tan(this.steerAngle)) / this.L;
      this.r += (rKin - this.r) * blend * Math.min(1, dt * 12);
      this.v *= 1 - blend * Math.min(1, dt * 10);
    }
    // gentle yaw damping (tyre relaxation / scrub)
    this.r *= 1 - dt * 0.15;

    // integrate pose
    const vx = this.u * fwdX + this.v * fwdZ;
    const vz = this.u * fwdZ - this.v * fwdX;
    this.x += vx * dt;
    this.z += vz * dt;
    this.heading += this.r * dt;
    this.odometer += Math.abs(this.u) * dt;
    this.wheelRot += (this.u / s.wheelRadius) * dt * (input.handbrake && this.grounded ? 0.0 : 1);

    // ---- vertical ----
    const gy = ground.height(this.x, this.z, this.y);
    if (this.y > gy + 0.05) {
      this.grounded = false;
      this.vy -= G * dt;
      this.y += this.vy * dt;
      this.airTime += dt;
      if (this.y <= gy) {
        if (this.vy < -7) this.health = Math.max(0, this.health - (-this.vy - 7) * 3);
        this.heaveV += this.vy * 0.4;
        this.y = gy;
        this.vy = 0;
        this.grounded = true;
        this.airTime = 0;
      }
    } else {
      // follow the ground; keep vertical velocity for ramps so cars can briefly take off
      const newVy = (gy - this.y) / dt;
      this.vy = this.grounded ? Math.min(newVy, 12) : newVy;
      this.y = gy;
      this.grounded = true;
    }

    // derived accelerations (smoothed) for weight transfer + body motion
    const axRaw = (this.u - this.prevU) / dt - this.v * this.r;
    const ayRaw = (this.v - this.prevV) / dt + this.u * this.r;
    this.prevU = this.u;
    this.prevV = this.v;
    this.ax += (Math.max(-15, Math.min(15, axRaw)) - this.ax) * Math.min(1, dt * 8);
    this.ay += (Math.max(-15, Math.min(15, ayRaw)) - this.ay) * Math.min(1, dt * 8);
    this.frontSlip = alphaF;
    this.rearSlip = alphaR;
    const slipMag = Math.max(Math.abs(alphaR) - 0.1, Math.abs(alphaF) - 0.12, 0) * 3 + Math.min(1, spin) * 0.8 + (input.handbrake && speed > 2 ? 0.6 : 0) + (brakeIn > 0.8 && speed > 8 && surf < 0.85 ? 0.3 : 0);
    this.skid += (Math.min(1, slipMag) * Math.min(1, speed / 4) - this.skid) * Math.min(1, dt * 10);
    // tyre smoke needs real sliding (drift, wheelspin, handbrake), not the front tyres scrubbing through a turn
    const smokeMag = Math.max(Math.abs(alphaR) - 0.2, 0) * 2.5 + Math.max(0, Math.min(1, spin) - 0.2) + (input.handbrake && speed > 4 ? 0.5 : 0);
    this.smoke += (Math.min(1, smokeMag) * Math.min(1, speed / 4) - this.smoke) * Math.min(1, dt * 8);
  }

  /** Sprung-body dynamics: heave/pitch/roll from accelerations and per-wheel ground height (bumps). */
  private updateBody(dt: number, ground: GroundSampler) {
    const s = this.spec;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = -fz, rz = fx; // right vector
    const hl = s.wheelbase / 2, ht = s.width * 0.42;
    const base = this.y;
    const pts = [
      [hl, -ht], [hl, ht], [-hl, -ht], [-hl, ht],
    ];
    for (let i = 0; i < 4; i++) {
      const [lf, lr] = pts[i];
      const wx = this.x + fx * lf + rx * lr, wz = this.z + fz * lf + rz * lr;
      const target = ground.height(wx, wz, this.y) - base;
      this.wheelOffsets[i] += (Math.max(-0.2, Math.min(0.35, target)) - this.wheelOffsets[i]) * Math.min(1, dt * 30);
    }
    const [fl, fr, rl, rr] = this.wheelOffsets;
    const groundPitch = Math.atan2((fl + fr) / 2 - (rl + rr) / 2, s.wheelbase);
    const groundRoll = Math.atan2((fl + rl) / 2 - (fr + rr) / 2, s.width * 0.84); // + = right side lower
    const groundHeave = (fl + fr + rl + rr) / 4;
    const soft = s.body === 'sports' ? 0.55 : s.body === 'suv' || s.body === 'pickup' ? 1.35 : 1;
    const tPitch = groundPitch + this.ax * 0.0065 * soft; // + = nose up: squats on launch, dives on braking
    const tRoll = groundRoll + this.ay * 0.0085 * soft; // body leans out of the corner
    const k = 140 / soft, c = 2 * Math.sqrt(k) * 0.32;
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      let a = -k * (this.pitch - tPitch) - c * this.pitchV;
      this.pitchV += a * sdt;
      this.pitch += this.pitchV * sdt;
      a = -k * (this.roll - tRoll) - c * this.rollV;
      this.rollV += a * sdt;
      this.roll += this.rollV * sdt;
      a = -k * 1.4 * (this.heave - groundHeave) - c * 1.2 * this.heaveV;
      this.heaveV += a * sdt;
      this.heave += this.heaveV * sdt;
    }
    this.pitch = Math.max(-0.12, Math.min(0.12, this.pitch));
    this.roll = Math.max(-0.12, Math.min(0.12, this.roll));
  }
}
