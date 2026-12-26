import { VOICE_STYLES, voiceGain, type VoiceStyle, type TransportOffer, type VoiceMessage, type VoiceRequest, type VoiceStart } from '@hydverse/protocol';
import type { types } from 'mediasoup-client';

export interface Spot { x: number; y: number; z: number }
export type MicState = 'off' | 'asking' | 'on' | 'denied' | 'missing' | 'insecure';

interface Peer {
  consumer: types.Consumer;
  /** Chrome only decodes a remote stream that is attached to an element. Muted, so nothing plays twice. */
  element: HTMLAudioElement;
  source: MediaStreamAudioSourceNode;
  gain: GainNode;
  panner: PannerNode;
  analyser: AnalyserNode | null;
}

const MODE_KEY = 'hydverse.voice';
const REPLY_MS = 10_000;
const RETRY_MS = [500, 1500, 4000, 8000];
/** Closer than this, direction fades out so a passenger is not stuck in one ear. */
const NEAR_FIELD = 1.5;

/** One player's voice. The server decides who can be heard. This plays what arrives, quieter with distance. */
export class Voice {
  state: 'connecting' | 'ready' | 'failed' | 'unavailable' = 'connecting';
  mic: MicState = 'off';
  /** Hold a key to talk, or stay open and use the key to mute */
  mode: 'push' | 'open' = localStorage.getItem(MODE_KEY) === 'open' ? 'open' : 'push';
  /** How far your voice carries */
  style: VoiceStyle = 'normal';
  talking = false;
  /** People talking within earshot */
  speakers: readonly string[] = [];
  readonly muted = new Set<string>();
  readonly blocked = new Set<string>();
  onChange = () => {};

  private sendSide: types.Transport | null = null;
  private recvSide: types.Transport | null = null;
  private producer: types.Producer | null = null;
  private track: MediaStreamTrack | null = null;
  private readonly styles = new Map<string, VoiceStyle>();
  private readonly peers = new Map<string, Peer>();
  private readonly replies = new Map<number, { resolve(data: unknown): void; reject(e: Error): void }>();
  private readonly context = new AudioContext({ latencyHint: 'interactive' });
  /** This player's own volume for everyone's voice */
  private readonly out = new GainNode(this.context);
  private readonly abort = new AbortController();
  private n = 0;
  /** Changes on every restart, so work from an older connection stops. */
  private round = 0;
  private attempts = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly send: (message: VoiceRequest & { n?: number }) => void) {
    // Browsers keep audio silent until the first click or key press.
    const wake = () => {
      if (this.context.state === 'suspended') void this.context.resume();
    };
    for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, wake, { signal: this.abort.signal, capture: true });
    wake();
    this.out.connect(this.context.destination);
  }

  /** From 0 to 1 */
  setVolume(level: number): void {
    this.out.gain.setTargetAtTime(level, this.context.currentTime, 0.04);
  }

  /** Connects, or connects again after the game connection returned. The microphone stays on if it was. */
  async start(): Promise<void> {
    this.stopMedia();
    const round = this.round;
    this.set({ state: 'connecting' });
    try {
      const { Device: MediaDevice } = await import('mediasoup-client');
      const offer = (await this.ask({ op: 'start' })) as VoiceStart;
      const device = new MediaDevice();
      await device.load({ routerRtpCapabilities: offer.routerRtpCapabilities as types.RtpCapabilities });
      if (round !== this.round) return;
      // Relays are only used when a direct connection fails. ?relay forces them, for finding network faults.
      const ice = {
        iceServers: offer.iceServers,
        iceTransportPolicy: new URLSearchParams(location.search).has('relay') ? 'relay' as const : 'all' as const,
      };
      this.sendSide = device.createSendTransport({ ...(offer.send as TransportOffer as types.TransportOptions), ...ice });
      this.recvSide = device.createRecvTransport({ ...(offer.recv as TransportOffer as types.TransportOptions), ...ice });
      for (const [direction, side] of [['send', this.sendSide], ['recv', this.recvSide]] as const) {
        side.on('connect', ({ dtlsParameters }, done, fail) => {
          this.ask({ op: 'connect', direction, dtlsParameters }).then(done, fail);
        });
        side.on('connectionstatechange', (s) => {
          if (round !== this.round) return;
          if (s === 'connected') this.attempts = 0;
          else if (s === 'failed') this.again();
        });
      }
      this.sendSide.on('produce', ({ rtpParameters }, done, fail) => {
        this.ask({ op: 'produce', rtpParameters }).then((id) => done({ id: String(id) }), fail);
      });
      await this.ask({ op: 'caps', rtpCapabilities: device.recvRtpCapabilities });
      this.send({ op: 'style', style: this.style }); // A reloaded page starts at normal again.
      if (round !== this.round) return;
      this.set({ state: 'ready' });
      if (this.track) await this.produce(this.track);
    } catch {
      if (round === this.round) this.again();
    }
  }

  /** The game connection is lost. The server has already stopped all audio. */
  pause(): void {
    this.stopMedia();
    this.set({ state: 'connecting' });
  }

  private again(): void {
    this.stopMedia();
    const wait = RETRY_MS[this.attempts++];
    if (wait === undefined) return this.set({ state: 'failed' });
    this.set({ state: 'connecting' });
    this.retry = setTimeout(() => void this.start(), wait);
  }

  // ---- microphone ----

  /** Only called from a button, so the browser's question never comes as a surprise. */
  async enableMic(): Promise<void> {
    if (this.track || this.mic === 'asking') return;
    if (!navigator.mediaDevices) return this.set({ mic: 'insecure' });
    this.set({ mic: 'asking' });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      const track = stream.getAudioTracks()[0]!;
      if (this.abort.signal.aborted) return track.stop();
      track.enabled = false;
      track.addEventListener('ended', () => {
        if (this.track !== track) return;
        this.disableMic();
        this.set({ mic: 'missing' });
      });
      this.track = track;
      this.set({ mic: 'on' });
      if (this.state === 'ready') await this.produce(track);
    } catch (error) {
      const denied = error instanceof DOMException && error.name === 'NotAllowedError';
      if (!this.track) this.set({ mic: denied ? 'denied' : 'missing' });
      // The microphone itself is fine, so the failure was in the connection.
      else this.again();
    }
  }

  /** Lets go of the microphone, which also clears the browser's recording mark. */
  disableMic(): void {
    this.track?.stop();
    this.track = null;
    if (this.producer) this.send({ op: 'micOff' });
    this.producer?.close();
    this.producer = null;
    this.set({ mic: 'off', talking: false });
  }

  setMode(mode: Voice['mode']): void {
    this.mode = mode;
    localStorage.setItem(MODE_KEY, mode);
    this.talk(mode === 'open');
  }

  /** Whisper, normal or shout. The server applies the distance. */
  setStyle(style: VoiceStyle): void {
    this.send({ op: 'style', style });
    this.set({ style });
  }
  nextStyle(): void {
    this.setStyle(VOICE_STYLES[(VOICE_STYLES.indexOf(this.style) + 1) % VOICE_STYLES.length]!);
  }

  /** The talk key. Released automatically when the window loses focus or a menu opens. */
  press(down: boolean): void {
    if (this.mode === 'push') this.talk(down);
    else if (down) this.talk(!this.talking);
  }

  private async produce(track: MediaStreamTrack): Promise<void> {
    const side = this.sendSide;
    if (!side) return;
    const producer = await side.produce({
      track, stopTracks: false, disableTrackOnPause: true, zeroRtpOnPause: true,
      encodings: [{ maxBitrate: 32_000 }], codecOptions: { opusStereo: false, opusDtx: true, opusFec: true },
    });
    if (side !== this.sendSide || this.track !== track) return producer.close();
    producer.pause();
    this.producer = producer;
    this.talk(this.mode === 'open');
  }

  private talk(on: boolean): void {
    const { producer } = this;
    if (!producer) on = false;
    if (on === this.talking) return;
    if (producer) {
      if (on) producer.resume();
      else producer.pause();
      this.send({ op: 'talk', on });
    }
    this.set({ talking: on });
  }

  // ---- other people ----

  mute(peer: string, on: boolean): void {
    this.choose(this.muted, 'mute', peer, on);
  }
  block(peer: string, on: boolean): void {
    this.choose(this.blocked, 'block', peer, on);
  }
  async report(peer: string, reason: number): Promise<boolean> {
    try {
      await this.ask({ op: 'report', peer, reason });
      this.blocked.add(peer);
      this.onChange();
      return true;
    } catch {
      return false;
    }
  }
  private choose(set: Set<string>, op: 'mute' | 'block', peer: string, on: boolean): void {
    if (on) set.add(peer);
    else set.delete(peer);
    this.send({ op, peer, on });
    this.onChange();
  }

  receive(m: VoiceMessage): void {
    if (m.op === 'reply') {
      const waiting = this.replies.get(m.n);
      this.replies.delete(m.n);
      if (m.ok) waiting?.resolve(m.data);
      else waiting?.reject(new Error('Refused'));
    } else if (m.op === 'consumer') {
      void this.addPeer(m).catch(() => {});
    } else if (m.op === 'gone') {
      this.removePeer(m.peer);
    } else if (m.op === 'talking') {
      m.peers.forEach((id, i) => this.styles.set(id, m.styles[i] ?? 'normal'));
      this.set({ speakers: m.peers });
    } else {
      this.stopMedia();
      this.set({ state: 'unavailable' });
    }
  }

  private async addPeer(m: Extract<VoiceMessage, { op: 'consumer' }>): Promise<void> {
    const side = this.recvSide;
    if (!side) return;
    this.removePeer(m.peer);
    const consumer = await side.consume({ id: m.id, producerId: m.producerId, kind: 'audio', rtpParameters: m.rtpParameters as types.RtpParameters });
    if (side !== this.recvSide) return consumer.close();
    this.removePeer(m.peer);
    const stream = new MediaStream([consumer.track]);
    const element = new Audio();
    element.muted = true;
    element.srcObject = stream;
    void element.play().catch(() => {});
    const source = this.context.createMediaStreamSource(stream);
    // Silent until the first position arrives.
    const gain = new GainNode(this.context, { gain: 0 });
    const panner = new PannerNode(this.context, { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0, positionZ: -1 });
    source.connect(gain).connect(panner).connect(this.out);
    this.peers.set(m.peer, { consumer, element, source, gain, panner, analyser: null });
    this.send({ op: 'ready', peer: m.peer });
  }

  private removePeer(id: string): void {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    p.consumer.close();
    p.element.srcObject = null;
    p.source.disconnect();
    p.gain.disconnect();
    p.panner.disconnect();
  }

  /** Sets loudness by avatar distance and direction by where the camera faces. */
  update(me: Spot, cameraYaw: number, places: ReadonlyMap<string, Spot>): void {
    const now = this.context.currentTime;
    for (const [id, peer] of this.peers) {
      const at = places.get(id);
      const [dx, dy, dz] = at ? [at.x - me.x, at.y - me.y, at.z - me.z] : [0, 0, 0];
      const d = Math.hypot(dx, dy, dz);
      peer.gain.gain.setTargetAtTime(at ? voiceGain(d, this.styles.get(id)) : 0, now, 0.04);
      const [sin, cos] = [Math.sin(cameraYaw), Math.cos(cameraYaw)];
      const right = dx * cos + dz * sin;
      const ahead = dx * sin - dz * cos;
      const side = Math.min(1, d / NEAR_FIELD) / Math.max(d, 0.001);
      const [x, y, z] = [right * side, dy * side, -ahead * side - (1 - Math.min(1, d / NEAR_FIELD))];
      peer.panner.positionX.setTargetAtTime(x, now, 0.04);
      peer.panner.positionY.setTargetAtTime(y, now, 0.04);
      peer.panner.positionZ.setTargetAtTime(z, now, 0.04);
    }
  }

  /** For tests: what reaches this browser, before distance is applied. */
  probe(): { state: string; mic: MicState; talking: boolean; speakers: readonly string[]; audio: string; peers: { id: string; gain: number; level: number; x: number }[] } {
    return {
      state: this.state, mic: this.mic, talking: this.talking, speakers: this.speakers, audio: this.context.state,
      peers: [...this.peers].map(([id, p]) => {
        if (!p.analyser) p.source.connect((p.analyser = new AnalyserNode(this.context, { fftSize: 2048 })));
        const wave = new Float32Array(2048);
        p.analyser.getFloatTimeDomainData(wave);
        return { id, gain: p.gain.gain.value, level: Math.max(...wave.map(Math.abs)), x: p.panner.positionX.value };
      }),
    };
  }

  dispose(): void {
    this.abort.abort();
    this.onChange = () => {};
    this.stopMedia();
    this.track?.stop();
    this.track = null;
    void this.context.close();
  }

  private stopMedia(): void {
    this.round++;
    clearTimeout(this.retry);
    for (const id of [...this.peers.keys()]) this.removePeer(id);
    this.producer?.close();
    this.sendSide?.close();
    this.recvSide?.close();
    this.producer = this.sendSide = this.recvSide = null;
    if (this.track) this.track.enabled = false;
    for (const r of this.replies.values()) r.reject(new Error('Closed'));
    this.replies.clear();
    this.set({ talking: false, speakers: [] });
  }

  private ask(message: VoiceRequest): Promise<unknown> {
    const n = ++this.n;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.replies.delete(n);
        reject(new Error('No answer'));
      }, REPLY_MS);
      const done = <T>(next: (value: T) => void) => (value: T) => {
        clearTimeout(timer);
        next(value);
      };
      this.replies.set(n, { resolve: done(resolve), reject: done(reject) });
      this.send({ ...message, n });
    });
  }

  private set(patch: Partial<Pick<Voice, 'state' | 'mic' | 'talking' | 'speakers' | 'style'>>): void {
    Object.assign(this, patch);
    this.onChange();
  }
}
