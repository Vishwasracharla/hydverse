import { createHmac, randomBytes } from 'node:crypto';
import type { VoiceStart } from '@hydverse/protocol';

/** Longer than an evening's ride, short enough that a leaked password is soon useless. */
const HOURS = 12;

/** Passwords for the coturn relay, made from a secret both share. The secret itself never leaves the server. */
export function relayLogin(urls: string[], secret: string, now = Date.now()): VoiceStart['iceServers'][number] {
  const username = `${Math.floor(now / 1000) + HOURS * 3600}:${randomBytes(6).toString('hex')}`;
  return { urls, username, credential: createHmac('sha1', secret).update(username).digest('base64') };
}
