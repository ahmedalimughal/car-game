/**
 * Synthesised interface sounds (no samples). The AudioContext is created lazily on the first
 * user gesture, so browsers' autoplay rules are respected; volume follows master × interface.
 */
let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let volume = 0.56;
let lastHover = 0;

export function setUiVolume(master: number, ui: number) {
  volume = master * ui;
  if (out && ctx) out.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
}

function ensure(): AudioContext | null {
  if (volume <= 0.001) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
      out = ctx.createGain();
      out.gain.value = volume;
      out.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
  return ctx;
}

function blip(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', glide = 0, delay = 0) {
  const c = ensure();
  if (!c || !out) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(freq * glide, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const uiSound = {
  hover() {
    const now = performance.now();
    if (now - lastHover < 45) return; // no machine-gun ticks when sweeping a list
    lastHover = now;
    blip(2300, 0.025, 0.05, 'triangle');
  },
  select() {
    blip(880, 0.07, 0.12, 'triangle');
    blip(1320, 0.09, 0.09, 'triangle', 0, 0.045);
  },
  back() {
    blip(660, 0.08, 0.1, 'triangle', 0.7);
  },
  tab() {
    blip(1500, 0.04, 0.08, 'square', 0.85);
  },
  toggle(on: boolean) {
    blip(on ? 1180 : 780, 0.05, 0.09, 'triangle');
  },
  error() {
    blip(220, 0.16, 0.12, 'sawtooth', 0.8);
  },
  confirm() {
    blip(660, 0.08, 0.1, 'triangle');
    blip(990, 0.12, 0.09, 'triangle', 0, 0.07);
  },
};
