import type { VehicleKind } from '@hydverse/sim';

/** What there is to hear around the player this frame */
export interface Scene {
  kind: VehicleKind | null;
  /** Metres per second */
  speed: number;
  /** 0 is dry, 1 is heavy rain */
  raining: number;
  dark: boolean;
  /** Vehicles driving within earshot */
  traffic: number;
  horn: boolean;
  /** Tyres sliding, from 0 to 1 */
  slide: number;
  paused: boolean;
}

/** Rain, distant traffic, birds, crickets, steps, the horn, tyres and knocks. All made in the browser from noise and simple tones. */
export class Surroundings {
  private readonly rain: GainNode;
  private readonly hum: GainNode;
  private readonly tyres: GainNode;
  private readonly horn: GainNode;
  private readonly out: GainNode;
  private readonly noise: AudioBuffer;
  private birdAt = 2;
  private stepAt = 0;
  private before = 0;
  private knockedAt = 0;

  constructor(private readonly c: AudioContext, to: AudioNode) {
    this.out = c.createGain();
    this.out.connect(to);
    const n = (this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate)), data = n.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.rain = this.steady('highpass', 1400, 0.4);
    this.hum = this.steady('lowpass', 210, 0.7);
    this.tyres = this.steady('bandpass', 950, 5);
    this.horn = c.createGain();
    this.horn.gain.value = 0;
    this.horn.connect(this.out);
    for (const f of [392, 494]) {
      const o = new OscillatorNode(c, { type: 'square', frequency: f }), soft = new BiquadFilterNode(c, { type: 'lowpass', frequency: 1900 });
      o.connect(soft).connect(this.horn);
      o.start();
    }
  }

  private steady(type: BiquadFilterType, frequency: number, Q: number): GainNode {
    const { c } = this, source = new AudioBufferSourceNode(c, { buffer: this.noise, loop: true }), gain = new GainNode(c, { gain: 0 });
    source.connect(new BiquadFilterNode(c, { type, frequency, Q })).connect(gain).connect(this.out);
    source.start(0, Math.random() * 2);
    return gain;
  }

  /** A short burst of noise */
  private burst(frequency: number, level: number, seconds: number): void {
    const { c } = this, t = c.currentTime, source = new AudioBufferSourceNode(c, { buffer: this.noise }), gain = new GainNode(c, { gain: 0 });
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + seconds);
    source.connect(new BiquadFilterNode(c, { type: 'lowpass', frequency })).connect(gain).connect(this.out);
    source.start(t, Math.random() * 2, seconds + 0.02);
  }

  private chirp(from: number, to: number, at: number, seconds: number, level: number, side: number): void {
    const { c } = this, o = new OscillatorNode(c, { type: 'sine', frequency: from }), gain = new GainNode(c, { gain: 0 });
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + seconds);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + seconds * 0.3);
    gain.gain.linearRampToValueAtTime(0, at + seconds);
    o.connect(gain).connect(new StereoPannerNode(c, { pan: side })).connect(this.out);
    o.start(at);
    o.stop(at + seconds + 0.02);
  }

  update(s: Scene, volume: number): void {
    const { c } = this, now = c.currentTime, v = Math.abs(s.speed);
    const quiet = s.paused ? 0 : 1, inside = s.kind === 'car' ? 0.5 : 1;
    const to = (g: GainNode, level: number, seconds = 0.4) => g.gain.setTargetAtTime(level * quiet, now, seconds);
    this.out.gain.setTargetAtTime(volume, now, 0.05);
    to(this.rain, s.raining * 0.085 * inside);
    to(this.hum, (0.05 + Math.min(8, s.traffic) * 0.012) * inside * (s.dark ? 0.6 : 1));
    to(this.tyres, s.kind ? s.slide * 0.16 * Math.min(1, v / 8) : 0, 0.05);
    to(this.horn, s.horn && s.kind ? 0.05 : 0, 0.012);
    if (s.paused) {
      this.before = v;
      return;
    }
    // Losing speed far faster than the brakes can means something was hit.
    const lost = this.before - v;
    if (s.kind && lost > 1.4 && now > this.knockedAt + 0.35) {
      this.knockedAt = now;
      this.burst(420 + lost * 60, Math.min(0.7, lost * 0.09), 0.35);
      this.burst(2600, Math.min(0.2, lost * 0.025), 0.16);
    }
    this.before = v;
    if (!s.kind && v > 0.4 && now > this.stepAt) {
      this.stepAt = now + Math.min(0.62, 0.95 / Math.sqrt(v));
      this.burst(s.raining > 0.2 ? 1700 : 700, 0.07 + v * 0.008, 0.07);
    }
    if (now > this.birdAt && s.raining < 0.3) {
      this.birdAt = now + (s.dark ? 0.7 + Math.random() * 1.6 : 1.5 + Math.random() * 6);
      const side = Math.random() * 1.6 - 0.8, level = (s.dark ? 0.004 : 0.014) * inside, base = s.dark ? 4300 : 2300 + Math.random() * 1700;
      for (let k = 0, n = 2 + Math.floor(Math.random() * 4); k < n; k++) this.chirp(base, s.dark ? base : base * (0.8 + Math.random() * 0.5), now + 0.02 + k * (s.dark ? 0.055 : 0.13), s.dark ? 0.035 : 0.09, level, side);
    }
  }
}
