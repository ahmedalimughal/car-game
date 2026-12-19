/**
 * Fully procedural audio (Web Audio API) — no external samples, so no licensing concerns.
 * Engine: harmonic oscillators at firing frequency + filtered noise, driven by RPM and load.
 * Ambience: city hum with distant horns, coastal waves near the sea, rain, wind with speed.
 */

type Kind = string;

export class AudioEngine {
  ctx: AudioContext;
  private master: GainNode;
  private sfx: GainNode;
  private amb: GainNode;
  private veh: GainNode;
  private interiorFilter: BiquadFilterNode;
  // engine
  private engOsc: OscillatorNode[] = [];
  private engGain: GainNode;
  private engFilter: BiquadFilterNode;
  private engNoiseGain: GainNode;
  private cylinders = 4;
  private diesel = false;
  // tyres / wind / rain / waves / city
  private skidGain: GainNode;
  private windGain: GainNode;
  private windFilter: BiquadFilterNode;
  private rainGain: GainNode;
  private waveGain: GainNode;
  private cityGain: GainNode;
  private noiseBuf: AudioBuffer;
  private hornNodes: { osc: OscillatorNode[]; gain: GainNode } | null = null;
  private started = false;
  private lastGear = 1;
  private ambientHornTimer = 4;
  private time = 0;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    this.interiorFilter = this.ctx.createBiquadFilter();
    this.interiorFilter.type = 'lowpass';
    this.interiorFilter.frequency.value = 20000;
    this.interiorFilter.connect(this.master);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.interiorFilter);
    this.amb = this.ctx.createGain();
    this.amb.gain.value = 0.7;
    this.amb.connect(this.interiorFilter);
    this.veh = this.ctx.createGain();
    this.veh.connect(this.interiorFilter);
    this.noiseBuf = this.makeNoise();

    // engine voice
    this.engFilter = this.ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 2.5;
    this.engGain = this.ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter.connect(this.engGain);
    this.engGain.connect(this.veh);
    const types: OscillatorType[] = ['sawtooth', 'square', 'triangle', 'sawtooth'];
    const mults = [1, 0.5, 2, 1.5];
    const gains = [0.35, 0.22, 0.12, 0.08];
    for (let i = 0; i < 4; i++) {
      const o = this.ctx.createOscillator();
      o.type = types[i];
      const g = this.ctx.createGain();
      g.gain.value = gains[i];
      o.connect(g);
      g.connect(this.engFilter);
      (o as OscillatorNode & { mult: number }).mult = mults[i];
      this.engOsc.push(o);
    }
    const engNoise = this.noiseSource();
    const nf = this.ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 900;
    this.engNoiseGain = this.ctx.createGain();
    this.engNoiseGain.gain.value = 0;
    engNoise.connect(nf).connect(this.engNoiseGain).connect(this.veh);

    this.skidGain = this.loopNoise('bandpass', 1400, 4, this.veh);
    const w = this.loopNoiseWithFilter('bandpass', 500, 0.7, this.veh);
    this.windGain = w.gain;
    this.windFilter = w.filter;
    this.rainGain = this.loopNoise('highpass', 2500, 0.5, this.amb);
    this.waveGain = this.loopNoise('lowpass', 600, 0.6, this.amb);
    this.cityGain = this.loopNoise('lowpass', 260, 0.8, this.amb);
  }

  private makeNoise() {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.6 + white * 0.4;
      d[i] = last;
    }
    return buf;
  }

  private noiseSource() {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    s.start();
    return s;
  }

  private loopNoise(type: BiquadFilterType, freq: number, q: number, dest: AudioNode) {
    return this.loopNoiseWithFilter(type, freq, q, dest).gain;
  }

  private loopNoiseWithFilter(type: BiquadFilterType, freq: number, q: number, dest: AudioNode) {
    const src = this.noiseSource();
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(dest);
    return { gain: g, filter: f };
  }

  setVehicle(cylinders: number, diesel: boolean) {
    this.cylinders = cylinders;
    this.diesel = !!diesel;
  }

  start() {
    if (this.started) {
      this.ctx.resume();
      return;
    }
    this.started = true;
    this.ctx.resume();
    this.engOsc.forEach((o) => o.start());
  }

  setVolumes(master: number, sfx: number, vehicle = 1, ambient = 1) {
    this.veh.gain.setTargetAtTime(sfx * vehicle, this.ctx.currentTime, 0.05);
    this.amb.gain.setTargetAtTime(0.7 * ambient, this.ctx.currentTime, 0.05);
    this.master.gain.setTargetAtTime(master, this.ctx.currentTime, 0.05);
    this.sfx.gain.setTargetAtTime(sfx, this.ctx.currentTime, 0.05);
  }

  suspend() {
    this.ctx.suspend();
  }

  update(dt: number, s: {
    rpm: number; throttle: number; speed: number; skid: number; gear: number; engineOn: boolean; interior: boolean;
    rain: number; seaDist: number; night: number;
  }) {
    if (!this.started) return;
    this.time += dt;
    const t = this.ctx.currentTime;
    const fire = (s.rpm / 60) * (this.cylinders / 2);
    for (const o of this.engOsc) o.frequency.setTargetAtTime(Math.max(18, fire * (o as OscillatorNode & { mult: number }).mult), t, 0.03);
    const load = 0.35 + s.throttle * 0.65;
    this.engFilter.frequency.setTargetAtTime(220 + s.rpm * (this.diesel ? 0.18 : 0.32) * load + s.throttle * 600, t, 0.05);
    let eg = s.engineOn ? 0.09 + s.throttle * 0.16 + Math.min(0.08, s.rpm / 60000) : 0;
    // gear change: brief dip
    if (s.gear !== this.lastGear) {
      this.lastGear = s.gear;
      this.engGain.gain.cancelScheduledValues(t);
      this.engGain.gain.setValueAtTime(eg * 0.35, t);
      this.blip(1200, 0.04, 0.05);
    }
    this.engGain.gain.setTargetAtTime(eg, t, 0.06);
    eg = 0;
    this.engNoiseGain.gain.setTargetAtTime(s.engineOn ? (this.diesel ? 0.06 : 0.03) * (0.4 + s.throttle) : 0, t, 0.1);
    this.skidGain.gain.setTargetAtTime(Math.min(0.5, s.skid * 0.5), t, 0.05);
    this.windGain.gain.setTargetAtTime(Math.min(0.25, (s.speed / 50) ** 2 * 0.25) * (s.interior ? 0.4 : 1), t, 0.2);
    this.windFilter.frequency.setTargetAtTime(300 + s.speed * 25, t, 0.2);
    this.rainGain.gain.setTargetAtTime(s.rain * (s.interior ? 0.35 : 0.22), t, 0.5);
    const waves = Math.max(0, 1 - s.seaDist / 350) * (0.2 + 0.12 * Math.sin(this.time * 0.55) + 0.06 * Math.sin(this.time * 1.3));
    this.waveGain.gain.setTargetAtTime(waves, t, 0.3);
    this.cityGain.gain.setTargetAtTime(0.05 * (1 - s.night * 0.5) * Math.min(1, s.seaDist / 200 + 0.3), t, 0.5);
    this.interiorFilter.frequency.setTargetAtTime(s.interior ? 2200 : 20000, t, 0.1);

    // distant ambient horns — Karachi soundscape
    this.ambientHornTimer -= dt;
    if (this.ambientHornTimer <= 0) {
      this.ambientHornTimer = 3 + Math.random() * 9 * (1 + s.night);
      this.horn(Math.random() < 0.3 ? 'bus' : 'car', 0.05 + Math.random() * 0.06, 0.15 + Math.random() * 0.4);
    }
  }

  private blip(freq: number, gain: number, dur: number) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.value = gain;
    g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur);
    o.connect(g).connect(this.sfx);
    o.start();
    o.stop(this.ctx.currentTime + dur);
  }

  /** One-shot horn (AI or ambient). Buses/trucks get the musical "pressure horn". */
  horn(kind: Kind, volume = 0.2, dur = 0.35, pan = 0) {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    g.gain.linearRampToValueAtTime(volume, t + 0.02);
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 900;
    f.Q.value = 0.8;
    g.connect(f).connect(p).connect(this.sfx);
    if (kind === 'bus' || kind === 'truck') {
      // melodic multi-tone pressure horn
      const notes = [523, 659, 784, 659, 523];
      notes.forEach((n, i) => {
        const o = this.ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = n;
        o.connect(g);
        o.start(t + i * 0.16);
        o.stop(t + i * 0.16 + 0.15);
      });
      g.gain.setValueAtTime(volume, t + notes.length * 0.16 - 0.05);
      g.gain.linearRampToValueAtTime(0, t + notes.length * 0.16);
      return;
    }
    const freqs = kind === 'bike' || kind === 'rickshaw' || kind === 'qingqi' ? [520] : [400, 500];
    for (const fr of freqs) {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = fr;
      o.connect(g);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    g.gain.setValueAtTime(volume, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.04);
  }

  /** Player horn: held while the key is down. */
  setPlayerHorn(on: boolean) {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    if (on && !this.hornNodes) {
      const g = this.ctx.createGain();
      g.gain.value = 0;
      g.gain.linearRampToValueAtTime(0.22, t + 0.02);
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1000;
      f.Q.value = 0.7;
      g.connect(f).connect(this.sfx);
      const osc = [415, 523].map((fr) => {
        const o = this.ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = fr;
        o.connect(g);
        o.start();
        return o;
      });
      this.hornNodes = { osc, gain: g };
    } else if (!on && this.hornNodes) {
      const h = this.hornNodes;
      h.gain.gain.cancelScheduledValues(t);
      h.gain.gain.setValueAtTime(h.gain.gain.value, t);
      h.gain.gain.linearRampToValueAtTime(0, t + 0.04);
      h.osc.forEach((o) => o.stop(t + 0.06));
      this.hornNodes = null;
    }
  }

  impact(strength: number) {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500 + strength * 80;
    const g = this.ctx.createGain();
    g.gain.value = Math.min(0.9, 0.15 + strength * 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4 + strength * 0.03);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + 0.8);
    // metallic clank
    this.blip(180 + Math.random() * 120, Math.min(0.25, strength * 0.02), 0.25);
  }

  thunder() {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 160;
    const g = this.ctx.createGain();
    g.gain.value = 0.0;
    g.gain.linearRampToValueAtTime(0.9, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, t + 3.5);
    src.connect(f).connect(g).connect(this.amb);
    src.loop = true;
    src.start(t);
    src.stop(t + 3.6);
  }

  chime(ok = true) {
    if (!this.started) return;
    const notes = ok ? [660, 880, 1320] : [440, 330];
    notes.forEach((n, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.value = n;
      const t = this.ctx.currentTime + i * 0.11;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.4);
    });
  }

  dispose() {
    this.ctx.close();
  }
}
