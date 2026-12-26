/** Engine, road and wind sound made in the browser. Nothing is downloaded. */
export class EngineSound {
  private context: AudioContext | null = null;
  private engine: { a: OscillatorNode; b: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private road: { filter: BiquadFilterNode; gain: GainNode } | null = null;
  private rpm = 0.18;
  private readonly abort = new AbortController();
  enabled = true;

  constructor() {
    // Browsers allow sound only after the player has pressed something.
    const start = () => this.start();
    for (const e of ['keydown', 'pointerdown'] as const) window.addEventListener(e, start, { signal: this.abort.signal });
  }

  private start(): void {
    if (this.context || !this.enabled) return;
    const c = (this.context = new AudioContext());
    const master = c.createGain();
    master.gain.value = 0.5;
    master.connect(c.destination);
    const gain = c.createGain(), filter = c.createBiquadFilter();
    gain.gain.value = 0;
    filter.type = 'lowpass';
    filter.Q.value = 1.4;
    filter.connect(gain).connect(master);
    const osc = (type: OscillatorType, level: number) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = type;
      g.gain.value = level;
      o.connect(g).connect(filter);
      o.start();
      return o;
    };
    this.engine = { a: osc('sawtooth', 0.3), b: osc('square', 0.13), sub: osc('triangle', 0.5), filter, gain };
    const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = c.createBufferSource(), low = c.createBiquadFilter(), level = c.createGain();
    source.buffer = noise;
    source.loop = true;
    low.type = 'lowpass';
    level.gain.value = 0;
    source.connect(low).connect(level).connect(master);
    source.start();
    this.road = { filter: low, gain: level };
  }

  /** Speed in metres per second. Driving is false when on foot. */
  update(speed: number, throttle: number, kind: 'car' | 'bike' | null, dt: number): void {
    const { context: c, engine, road } = this;
    if (!c || !engine || !road) return;
    const v = Math.abs(speed), now = c.currentTime;
    // Five short gears, so the note rises and drops as in a real car.
    const top = [7, 13, 20, 28, 40], gear = Math.max(0, top.findIndex((t) => v < t)), low = gear ? top[gear - 1]! * 0.55 : 0;
    const wanted = kind ? 0.18 + 0.72 * Math.min(1, Math.max(0, (v - low) / (top[gear]! - low))) + throttle * 0.08 : 0.18;
    this.rpm += (wanted - this.rpm) * (1 - Math.exp(-6 * dt));
    const base = (kind === 'bike' ? 46 : 34) + this.rpm * (kind === 'bike' ? 150 : 112);
    engine.a.frequency.setTargetAtTime(base, now, 0.03);
    engine.b.frequency.setTargetAtTime(base * 1.503, now, 0.03);
    engine.sub.frequency.setTargetAtTime(base * 0.5, now, 0.03);
    engine.filter.frequency.setTargetAtTime(240 + this.rpm * 1300 + throttle * 500, now, 0.05);
    engine.gain.gain.setTargetAtTime(this.enabled && kind ? 0.1 + throttle * 0.09 + this.rpm * 0.05 : 0, now, 0.08);
    road.filter.frequency.setTargetAtTime(300 + v * 45, now, 0.1);
    road.gain.gain.setTargetAtTime(this.enabled && kind ? Math.min(0.2, v * 0.007) : 0, now, 0.15);
  }

  dispose(): void {
    this.abort.abort();
    void this.context?.close();
  }
}
