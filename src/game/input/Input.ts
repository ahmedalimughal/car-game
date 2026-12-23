/**
 * Unified input: keyboard, standard-mapping gamepads and on-screen touch controls.
 * Analog values are smoothed for keyboard so steering doesn't snap.
 */

import { DEFAULT_BINDINGS, type KeyAction } from '../state/save';

export interface InputState {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

export type InputAction =
  | 'camera' | 'horn' | 'lights' | 'indicatorLeft' | 'indicatorRight' | 'hazard' | 'map' | 'reset' | 'pause'
  | 'shiftUp' | 'shiftDown' | 'transmission' | 'interact' | 'lookBack';

const ONE_SHOT: InputAction[] = [
  'camera', 'horn', 'lights', 'indicatorLeft', 'indicatorRight', 'hazard', 'map', 'reset', 'pause', 'shiftUp', 'shiftDown', 'transmission', 'interact', 'lookBack',
];
/** Fixed secondary keys that always work in addition to the (remappable) primary bindings. */
const FIXED: Record<string, InputAction> = { KeyP: 'pause', Escape: 'pause' };

export class Input {
  private keys = new Set<string>();
  private pressed = new Set<InputAction>();
  touch = { throttle: 0, brake: 0, steer: 0, handbrake: false, horn: false };
  hornHeld = false;
  lookBack = false;
  private smoothSteer = 0;
  private gpPrev: boolean[] = [];
  enabled = true;
  usingGamepad = false;
  private listeners: Array<[string, EventListener]> = [];
  private bind: Record<KeyAction, string> = { ...DEFAULT_BINDINGS };
  private keymap: Record<string, InputAction> = {};

  /** Apply (remapped) key bindings. Escape and P always pause so the menu can never be locked out. */
  setBindings(b: Record<KeyAction, string>) {
    this.bind = { ...b };
    const m: Record<string, InputAction> = { ...FIXED };
    for (const a of ONE_SHOT) if (b[a as KeyAction]) m[b[a as KeyAction]] = a;
    this.keymap = m;
  }

  constructor() {
    this.setBindings(DEFAULT_BINDINGS);
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!e.repeat) {
        const a = this.keymap[e.code];
        if (a) this.pressed.add(a);
      }
      this.keys.add(e.code);
      this.usingGamepad = false;
    };
    const up = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };
    const blur = () => this.keys.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    this.listeners.push(['keydown', down as EventListener], ['keyup', up as EventListener], ['blur', blur]);
  }

  dispose() {
    for (const [t, l] of this.listeners) window.removeEventListener(t, l);
  }

  trigger(a: InputAction) {
    this.pressed.add(a);
  }

  /** Returns and clears one-shot actions pressed since the last call. */
  consume(): Set<InputAction> {
    const out = new Set(this.pressed);
    this.pressed.clear();
    return out;
  }

  private key(...codes: string[]) {
    return codes.some((c) => this.keys.has(c));
  }

  /** On foot: move (x right, y forward) from the drive keys / arrows / left stick, Shift (or A / L3) to run,
   *  the handbrake key (or X) to jump. */
  readFoot(): { x: number; y: number; run: boolean; jump: boolean } {
    if (!this.enabled) return { x: 0, y: 0, run: false, jump: false };
    const b = this.bind;
    let x = (this.key(b.steerRight, 'ArrowRight') ? 1 : 0) - (this.key(b.steerLeft, 'ArrowLeft') ? 1 : 0);
    let y = (this.key(b.accelerate, 'ArrowUp') ? 1 : 0) - (this.key(b.brake, 'ArrowDown') ? 1 : 0);
    let run = this.key('ShiftLeft', 'ShiftRight');
    let jump = this.key(b.handbrake) || this.touch.handbrake;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const ax = gp.axes[0] ?? 0, ay = gp.axes[1] ?? 0;
      if (Math.hypot(ax, ay) > 0.15) {
        x = ax;
        y = -ay;
        this.usingGamepad = true;
      }
      run = run || !!gp.buttons[0]?.pressed || !!gp.buttons[10]?.pressed;
      jump = jump || !!gp.buttons[2]?.pressed;
      break;
    }
    if (this.touch.throttle || this.touch.brake || this.touch.steer) {
      x = this.touch.steer;
      y = this.touch.throttle - this.touch.brake;
    }
    return { x, y, run, jump };
  }

  read(dt: number): InputState {
    if (!this.enabled) return { throttle: 0, brake: 0, steer: 0, handbrake: false };
    const b = this.bind;
    let throttle = this.key(b.accelerate, 'ArrowUp') ? 1 : 0;
    let brake = this.key(b.brake, 'ArrowDown') ? 1 : 0;
    const left = this.key(b.steerLeft, 'ArrowLeft'), right = this.key(b.steerRight, 'ArrowRight');
    let handbrake = this.key(b.handbrake);
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    // keyboard steering: ramp in, faster return to centre
    const rate = target === 0 ? 6 : Math.sign(target) !== Math.sign(this.smoothSteer) && this.smoothSteer !== 0 ? 9 : 3.2;
    this.smoothSteer += Math.sign(target - this.smoothSteer) * Math.min(Math.abs(target - this.smoothSteer), rate * dt);
    let steer = this.smoothSteer;
    this.hornHeld = this.key(b.horn) || this.touch.horn;
    this.lookBack = this.key(b.lookBack);

    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const ax = gp.axes[0] ?? 0;
      const rt = gp.buttons[7]?.value ?? 0, lt = gp.buttons[6]?.value ?? 0;
      const btn = (i: number) => !!gp.buttons[i]?.pressed;
      if (Math.abs(ax) > 0.08 || rt > 0.05 || lt > 0.05 || gp.buttons.some((b) => b.pressed)) this.usingGamepad = true;
      if (this.usingGamepad) {
        const dz = Math.abs(ax) < 0.08 ? 0 : (ax - Math.sign(ax) * 0.08) / 0.92;
        steer = Math.sign(dz) * Math.pow(Math.abs(dz), 1.4);
        throttle = Math.max(throttle, rt);
        brake = Math.max(brake, lt);
        handbrake = handbrake || btn(0);
        this.hornHeld = this.hornHeld || btn(10);
        this.lookBack = this.lookBack || btn(11);
      }
      const edges: [number, InputAction][] = [[3, 'camera'], [1, 'reset'], [9, 'pause'], [8, 'map'], [5, 'shiftUp'], [4, 'shiftDown'], [2, 'lights'], [14, 'indicatorLeft'], [15, 'indicatorRight'], [12, 'interact']];
      for (const [i, a] of edges) {
        const p = btn(i);
        if (p && !this.gpPrev[i]) this.pressed.add(a);
        this.gpPrev[i] = p;
      }
      break;
    }

    // touch
    if (this.touch.throttle || this.touch.brake || this.touch.steer || this.touch.handbrake) {
      throttle = Math.max(throttle, this.touch.throttle);
      brake = Math.max(brake, this.touch.brake);
      steer = Math.abs(this.touch.steer) > Math.abs(steer) ? this.touch.steer : steer;
      handbrake = handbrake || this.touch.handbrake;
    }
    return { throttle, brake, steer: Math.max(-1, Math.min(1, steer)), handbrake };
  }
}
