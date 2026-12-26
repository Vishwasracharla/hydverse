import { REPORT_REASONS, VOICE_STYLES, type TransportOffer, type VoiceMessage, type VoiceStart, type VoiceStyle } from '@hydverse/protocol';
import type { Consumer, Producer, Router, RtpCapabilities, WebRtcServer, WebRtcTransport } from 'mediasoup/types';
import { Hearing, type Place } from './hearing';

/** Without fresh positions for this long, nobody hears anybody. */
export const STALE_MS = 500;
const CHECK_MS = 100;
const MAX_REPORTS = 5;
const BURST = 60;
const REFILL_PER_SECOND = 15;

interface Link {
  consumer: Consumer | null;
  /** The browser has set up playback */
  ready: boolean;
  /** Last instruction given to the media server */
  open: boolean;
}

interface Member {
  id: string;
  send(message: VoiceMessage): void;
  transports: { send: WebRtcTransport; recv: WebRtcTransport } | null;
  caps: RtpCapabilities | null;
  producer: Producer | null;
  talking: boolean;
  /** By speaker */
  links: Map<string, Link>;
  toldTalking: string;
  work: Promise<void>;
  allowance: number;
  refilledAt: number;
}

/**
 * Voice for one game room. Each listener gets a separate stream per speaker, and the media server only forwards it while
 * the hearing rules allow. The router is private to the room, so audio cannot cross rooms.
 */
export class VoiceRoom {
  private readonly members = new Map<string, Member>();
  private readonly reports = new Map<string, number>();
  private readonly hearing = new Hearing((listener, speaker) => this.apply(listener, speaker));
  private readonly watchdog: ReturnType<typeof setInterval>;
  private updatedAt = performance.now();
  private closed = false;
  /** Longest wait for the media server to confirm a stop, in milliseconds */
  slowestStopMs = 0;

  constructor(
    private readonly router: Router,
    private readonly server: WebRtcServer,
    private readonly onReport: (by: string, about: string, reason: string) => void,
    private readonly relays: () => VoiceStart['iceServers'] = () => [],
  ) {
    this.watchdog = setInterval(() => {
      if (performance.now() - this.updatedAt > STALE_MS) this.hearing.update(new Map());
    }, CHECK_MS);
  }

  /** Called every simulation step with the position of everyone connected. */
  update(places: ReadonlyMap<string, Place>): void {
    if (this.closed) return;
    this.updatedAt = performance.now();
    this.hearing.update(places);
  }

  join(id: string, send: (message: VoiceMessage) => void): void {
    this.disconnect(id);
    this.members.set(id, {
      id, send, transports: null, caps: null, producer: null, talking: false, links: new Map(), toldTalking: '',
      work: Promise.resolve(), allowance: BURST, refilledAt: performance.now(),
    });
  }

  /** Ends someone's audio in both directions. Their mute and block choices stay in case they return. */
  disconnect(id: string): void {
    const m = this.members.get(id);
    if (!m) return;
    this.members.delete(id);
    this.dropMedia(m);
  }

  leave(id: string): void {
    this.disconnect(id);
    this.hearing.forget(id);
    this.reports.delete(id);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.watchdog);
    for (const id of [...this.members.keys()]) this.disconnect(id);
    this.router.close();
  }

  /** Tells everyone that voice has stopped, after the media server fails. */
  fail(): void {
    for (const m of this.members.values()) m.send({ op: 'off' });
    this.close();
  }

  /** Handles one untrusted message. Requests from one person run in order. Returns false for rubbish. */
  receive(id: string, message: unknown): boolean {
    const m = this.members.get(id);
    if (!m || this.closed) return true;
    if (typeof message !== 'object' || message === null) return false;
    const now = performance.now();
    m.allowance = Math.min(BURST, m.allowance + ((now - m.refilledAt) / 1000) * REFILL_PER_SECOND);
    m.refilledAt = now;
    if (m.allowance < 1) return false;
    m.allowance--;
    const request = message as Record<string, unknown>;
    const n = typeof request.n === 'number' ? request.n : null;
    m.work = m.work.then(async () => {
      if (this.members.get(id) !== m) return;
      try {
        const data = await this.handle(m, request);
        if (n !== null) m.send({ op: 'reply', n, ok: true, data });
      } catch {
        // Bad parameters are refused by the media server. The reason is no use to the client.
        if (n !== null) m.send({ op: 'reply', n, ok: false });
      }
    });
    return true;
  }

  /** For tests and the health page: what the media server is doing for one listener and speaker. */
  async inspect(listener: string, speaker: string): Promise<{ allowed: boolean; paused: boolean; bytes: number; packets: number } | null> {
    const consumer = this.members.get(listener)?.links.get(speaker)?.consumer;
    if (!consumer) return null;
    const stats = (await consumer.getStats()).filter((s) => s.type === 'outbound-rtp');
    return {
      allowed: this.hearing.allowed(listener, speaker), paused: consumer.paused,
      bytes: stats.reduce((sum, s) => sum + s.bytesSent, 0), packets: stats.reduce((sum, s) => sum + s.packetsSent, 0),
    };
  }

  /** Audio bytes sent to listeners so far, including packet headers. */
  async bytesSent(): Promise<number> {
    const stats = await Promise.all([...this.members.values()].map((m) => m.transports?.recv.getStats()));
    return stats.reduce((sum, all) => sum + (all ?? []).reduce((n, s) => n + ('bytesSent' in s ? s.bytesSent : 0), 0), 0);
  }

  private async handle(m: Member, r: Record<string, unknown>): Promise<unknown> {
    switch (r.op) {
      case 'start':
        return this.start(m);
      case 'caps':
        if (!m.transports) throw new Error('Not started');
        m.caps = r.rtpCapabilities as RtpCapabilities;
        for (const speaker of this.members.keys()) this.apply(m.id, speaker);
        return undefined;
      case 'connect':
        if (!m.transports || (r.direction !== 'send' && r.direction !== 'recv')) throw new Error('Not started');
        await m.transports[r.direction].connect({ dtlsParameters: r.dtlsParameters as never });
        return undefined;
      case 'produce':
        return this.produce(m, r.rtpParameters);
      case 'micOff':
        this.stopProducer(m);
        return undefined;
      case 'talk':
        await this.talk(m, r.on === true);
        return undefined;
      case 'style':
        if (!VOICE_STYLES.includes(r.style as VoiceStyle)) throw new Error('Unknown style');
        this.hearing.setStyle(m.id, r.style as VoiceStyle);
        this.tellTalking();
        return undefined;
      case 'ready': {
        const link = m.links.get(String(r.peer));
        if (!link?.consumer) return undefined;
        link.ready = true;
        // The rules are read again here, because the pair may have moved apart during setup.
        this.apply(m.id, String(r.peer));
        return undefined;
      }
      case 'mute':
      case 'block': {
        const peer = this.other(m, r.peer);
        this.hearing[r.op](m.id, peer, r.on === true);
        return undefined;
      }
      case 'report': {
        const peer = this.other(m, r.peer);
        const reason = REPORT_REASONS[Number(r.reason)];
        const made = this.reports.get(m.id) ?? 0;
        if (!reason || made >= MAX_REPORTS) throw new Error('Refused');
        this.reports.set(m.id, made + 1);
        this.hearing.block(m.id, peer, true);
        this.onReport(m.id, peer, reason);
        return undefined;
      }
      default:
        throw new Error('Unknown request');
    }
  }

  private other(m: Member, peer: unknown): string {
    if (typeof peer !== 'string' || peer === m.id || !this.members.has(peer)) throw new Error('Unknown player');
    return peer;
  }

  private async start(m: Member): Promise<VoiceStart> {
    this.dropMedia(m);
    const make = () => this.router.createWebRtcTransport({ webRtcServer: this.server, enableUdp: true, enableTcp: true, preferUdp: true });
    const [send, recv] = await Promise.all([make(), make()]);
    if (this.members.get(m.id) !== m) {
      send.close();
      recv.close();
      throw new Error('Left');
    }
    m.transports = { send, recv };
    await send.setMaxIncomingBitrate(100_000);
    const offer = (t: WebRtcTransport): TransportOffer =>
      ({ id: t.id, iceParameters: t.iceParameters, iceCandidates: t.iceCandidates, dtlsParameters: t.dtlsParameters });
    return { routerRtpCapabilities: this.router.rtpCapabilities, send: offer(send), recv: offer(recv), iceServers: this.relays() };
  }

  private async produce(m: Member, rtpParameters: unknown): Promise<string> {
    if (!m.transports) throw new Error('Not started');
    this.stopProducer(m);
    const { send } = m.transports;
    const producer = await send.produce({ kind: 'audio', rtpParameters: rtpParameters as never, paused: true });
    if (send.closed || this.members.get(m.id) !== m) {
      producer.close();
      throw new Error('Left');
    }
    m.producer = producer;
    m.talking = false;
    for (const listener of this.members.keys()) this.apply(listener, m.id);
    return producer.id;
  }

  private async talk(m: Member, on: boolean): Promise<void> {
    if (!m.producer || m.talking === on) return;
    m.talking = on;
    this.tellTalking();
    await (on ? m.producer.resume() : m.producer.pause());
  }

  private stopProducer(m: Member): void {
    m.producer?.close();
    m.producer = null;
    m.talking = false;
    for (const l of this.members.values()) {
      const link = l.links.get(m.id);
      if (!link) continue;
      link.consumer?.close();
      l.links.delete(m.id);
      l.send({ op: 'gone', peer: m.id });
    }
    this.tellTalking();
  }

  private dropMedia(m: Member): void {
    this.stopProducer(m);
    m.links.clear();
    m.caps = null;
    // Closing a transport closes every stream on it.
    m.transports?.send.close();
    m.transports?.recv.close();
    m.transports = null;
    this.tellTalking();
  }

  /** Brings one stream in line with the rules. The only place that lets audio through. */
  private apply(listenerId: string, speakerId: string): void {
    const listener = this.members.get(listenerId);
    const speaker = this.members.get(speakerId);
    if (!listener || !speaker?.producer) return;
    const allowed = this.hearing.allowed(listenerId, speakerId);
    const link = listener.links.get(speakerId);
    if (!link) {
      if (allowed && listener.caps && listener.transports) void this.openLink(listener, speaker);
      return;
    }
    const open = allowed && link.ready;
    if (!link.consumer || link.open === open) return;
    link.open = open;
    this.tellTalking();
    // The media server runs these in the order they are sent, so the last decision wins.
    if (open) {
      link.consumer.resume().catch(() => {});
    } else {
      const asked = performance.now();
      link.consumer.pause().then(() => (this.slowestStopMs = Math.max(this.slowestStopMs, performance.now() - asked)), () => {});
    }
  }

  /** Prepares a stream, silent until the listener is ready and the rules are checked again. */
  private async openLink(listener: Member, speaker: Member): Promise<void> {
    const { producer } = speaker;
    const { transports, caps } = listener;
    if (!producer || !transports || !caps) return;
    const link: Link = { consumer: null, ready: false, open: false };
    listener.links.set(speaker.id, link);
    try {
      if (!this.router.canConsume({ producerId: producer.id, rtpCapabilities: caps })) throw new Error('Unsupported');
      const consumer = await transports.recv.consume({ producerId: producer.id, rtpCapabilities: caps, paused: true });
      if (listener.links.get(speaker.id) !== link) return consumer.close();
      link.consumer = consumer;
      listener.send({ op: 'consumer', peer: speaker.id, id: consumer.id, producerId: producer.id, rtpParameters: consumer.rtpParameters });
    } catch {
      if (listener.links.get(speaker.id) === link) listener.links.delete(speaker.id);
    }
  }

  /** Tells each listener only about people they can hear. */
  private tellTalking(): void {
    for (const l of this.members.values()) {
      const peers = [...l.links].filter(([id, link]) => link.open && this.members.get(id)?.talking).map(([id]) => id);
      const styles = peers.map((id) => this.hearing.style(id));
      const text = peers.map((id, i) => `${id} ${styles[i]}`).join();
      if (text === l.toldTalking) continue;
      l.toldTalking = text;
      l.send({ op: 'talking', peers, styles });
    }
  }
}
