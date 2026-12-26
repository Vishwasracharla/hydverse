import { isIPv4 } from 'node:net';

export interface Config {
  mode: 'development' | 'staging';
  host: string;
  port: number;
  voicePort: number;
  maxRooms: number;
  maxPlayers: number | undefined;
  inviteMinutes: number;
  joinsPerMinute: number | undefined;
  /** Seconds of warning before a planned stop */
  warnSeconds: number;
  /** Staging only */
  publicOrigin: string | null;
  publicAddress: string | null;
  relay: { urls: string[]; secret: string } | null;
}

/**
 * Development is the default and stays on this computer, or on the local network with --lan.
 * Staging is a public server behind our own HTTPS proxy, and refuses to start half configured.
 */
export function readConfig(env: Record<string, string | undefined>, lan = false): Config {
  const number = (name: string, fallback: number) => {
    const value = Number(env[name] || fallback);
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`);
    return value;
  };
  const mode = env.HYDVERSE_MODE || 'development';
  if (mode !== 'development' && mode !== 'staging') throw new Error('HYDVERSE_MODE must be development or staging');
  const common = {
    port: number('PORT', 2567), voicePort: number('VOICE_PORT', 2568),
    maxRooms: number('MAX_ROOMS', mode === 'staging' ? 3 : 10), inviteMinutes: number('INVITE_MINUTES', 360),
  };
  if (mode === 'development') {
    return {
      ...common, mode, host: lan ? '0.0.0.0' : '127.0.0.1', joinsPerMinute: lan ? 60 : undefined, warnSeconds: 0, maxPlayers: undefined,
      publicOrigin: null, publicAddress: null, relay: null,
    };
  }

  if (lan) throw new Error('--lan is for development only');
  const url = URL.canParse(env.PUBLIC_URL ?? '') ? new URL(env.PUBLIC_URL!) : null;
  if (url?.protocol !== 'https:') throw new Error('PUBLIC_URL must be the https address players open, such as https://ride.example.com');
  const publicAddress = env.PUBLIC_ADDRESS ?? '';
  if (!isIPv4(publicAddress)) throw new Error('PUBLIC_ADDRESS must be the public IPv4 address of this server');
  const secret = env.TURN_SECRET ?? '';
  if (secret.length < 32) throw new Error('TURN_SECRET must be at least 32 characters. Make one with: openssl rand -hex 32');
  // Only the rehearsal sets this. On a server the relay answers on the public address.
  const turnAddress = env.TURN_ADDRESS || publicAddress;
  if (!isIPv4(turnAddress)) throw new Error('TURN_ADDRESS must be an IPv4 address');
  const turn = `turn:${turnAddress}:${number('TURN_PORT', 3478)}`;
  return {
    // Only the proxy on this machine can reach the game port.
    ...common, mode, host: '127.0.0.1', joinsPerMinute: 30,
    // The most that has been load tested. Raise it only after testing more.
    maxPlayers: number('MAX_PLAYERS', 20), warnSeconds: number('WARN_SECONDS', 20),
    publicOrigin: url.origin, publicAddress,
    relay: { urls: [`${turn}?transport=udp`, `${turn}?transport=tcp`], secret },
  };
}
