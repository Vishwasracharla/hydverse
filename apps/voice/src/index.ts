import type { Worker, WebRtcServer } from 'mediasoup/types';
import { VoiceRoom } from './voiceRoom';

export * from './hearing';
export { STALE_MS, VoiceRoom } from './voiceRoom';

const OPUS = { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2, preferredPayloadType: 111 } as const;

/** The media server program, shared by every room. Nothing is recorded. */
export class VoiceHouse {
  private readonly rooms = new Set<VoiceRoom>();
  private dead = false;

  private constructor(private readonly worker: Worker, private readonly server: WebRtcServer) {
    worker.on('died', () => {
      this.dead = true;
      console.error('The voice server stopped. Driving continues without voice until the game server restarts.');
      for (const room of this.rooms) room.fail();
      this.rooms.clear();
    });
  }

  /** Throws when the media program is not installed or a port is taken. The game runs without it. */
  static async start(options: { addresses: readonly string[]; port: number }): Promise<VoiceHouse> {
    const mediasoup = await import('mediasoup');
    const worker = await mediasoup.createWorker({ logLevel: 'error' });
    try {
      const server = await worker.createWebRtcServer({
        listenInfos: options.addresses.flatMap((ip) => (['udp', 'tcp'] as const).map((protocol) => ({ protocol, ip, port: options.port || undefined }))),
      });
      return new VoiceHouse(worker, server);
    } catch (error) {
      worker.close();
      throw error;
    }
  }

  get running(): boolean {
    return !this.dead;
  }

  async openRoom(onReport: (by: string, about: string, reason: string) => void): Promise<VoiceRoom | null> {
    if (this.dead) return null;
    const router = await this.worker.createRouter({ mediaCodecs: [OPUS] });
    const room = new VoiceRoom(router, this.server, onReport);
    this.rooms.add(room);
    router.observer.on('close', () => this.rooms.delete(room));
    return room;
  }

  close(): void {
    this.dead = true;
    this.worker.close();
  }
}
