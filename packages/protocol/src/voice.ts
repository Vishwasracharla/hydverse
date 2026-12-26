/** Distances in metres between two avatars. */
export const VOICE_FULL = 3;
/** A listener starts hearing someone here... */
export const VOICE_ENTER = 23;
/** ...and the server stops sending their voice here. The gap stops flickering at the edge. */
export const VOICE_EXIT = 25;

/** Loudness from 1 at 3 m to 0 at 25 m. */
export function voiceGain(distance: number): number {
  const t = Math.min(1, Math.max(0, (distance - VOICE_FULL) / (VOICE_EXIT - VOICE_FULL)));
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
  /** Everyone this listener can hear talking now */
  | { op: 'talking'; peers: string[] }
  | { op: 'off' };

export interface VoiceStart {
  routerRtpCapabilities: unknown;
  send: TransportOffer;
  recv: TransportOffer;
  /** Relays for networks that block direct connections. Passwords stop working after a while. */
  iceServers: { urls: string[]; username: string; credential: string }[];
}
