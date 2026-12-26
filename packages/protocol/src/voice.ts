/** How loudly someone talks: the distance in metres at which the server stops sending their voice. */
export const VOICE_RANGE = { whisper: 3, normal: 20, shout: 40 } as const;
export type VoiceStyle = keyof typeof VOICE_RANGE;
export const VOICE_STYLES = Object.keys(VOICE_RANGE) as VoiceStyle[];
/** A listener starts hearing at this share of the range. The gap stops flickering at the edge. */
export const VOICE_ENTER = 0.92;
/** Full loudness up to this share of the range */
const FULL = 0.15;

/** Loudness from 1 close by to 0 at the edge of the speaker's range. */
export function voiceGain(distance: number, style: VoiceStyle = 'normal'): number {
  const range = VOICE_RANGE[style];
  const t = Math.min(1, Math.max(0, (distance / range - FULL) / (1 - FULL)));
  return 1 - t * t * (3 - 2 * t);
}

export const REPORT_REASONS = ['Harassment or hate', 'Sexual content', 'Threats', 'Other'] as const;

/**
 * Client to server, on the game connection that already identifies the player. `n` asks for a reply.
 * There is no way to ask to hear someone.
 */
export type VoiceRequest =
  | { op: 'start' }
  | { op: 'caps'; rtpCapabilities: unknown }
  | { op: 'connect'; direction: 'send' | 'recv'; dtlsParameters: unknown }
  | { op: 'produce'; rtpParameters: unknown }
  | { op: 'micOff' }
  | { op: 'talk'; on: boolean }
  | { op: 'style'; style: VoiceStyle }
  /** The browser is ready to play this person */
  | { op: 'ready'; peer: string }
  | { op: 'mute'; peer: string; on: boolean }
  | { op: 'block'; peer: string; on: boolean }
  | { op: 'report'; peer: string; reason: number };

export interface TransportOffer {
  id: string;
  iceParameters: unknown;
  iceCandidates: unknown;
  dtlsParameters: unknown;
}

/** Server to client */
export type VoiceMessage =
  | { op: 'reply'; n: number; ok: boolean; data?: unknown }
  | { op: 'consumer'; peer: string; id: string; producerId: string; rtpParameters: unknown }
  | { op: 'gone'; peer: string }
  /** Everyone this listener can hear talking now, and how loudly each one talks */
  | { op: 'talking'; peers: string[]; styles: VoiceStyle[] }
  | { op: 'off' };

export interface VoiceStart {
  routerRtpCapabilities: unknown;
  send: TransportOffer;
  recv: TransportOffer;
  /** Relays for networks that block direct connections. Passwords stop working after a while. */
  iceServers: { urls: string[]; username: string; credential: string }[];
}
