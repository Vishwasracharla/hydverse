import { appendFileSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { VoiceHouse } from '@hydverse/voice';
import { buildId, simHash } from '../../../tools/build-info.mjs';
import { localCertificate } from './certificate';
import { loadServerMap } from './map';
import { startServer } from './server';

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`);
  return value;
};

// Local only unless asked. --lan, used by pnpm play:lan, lets other devices on your network in.
const lan = process.argv.includes('--lan');
const host = lan ? '0.0.0.0' : '127.0.0.1';
const addresses = lan
  ? Object.values(networkInterfaces()).flatMap((list) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address))
  : [];
const tls = lan ? localCertificate(addresses) : null;

const voice = await VoiceHouse.start({ addresses: ['127.0.0.1', ...addresses], port: number('VOICE_PORT', 2568) }).catch((error: unknown) => {
  console.warn(`Voice is off: ${error instanceof Error ? error.message : String(error)}. Driving still works.`);
  return null;
});

const REPORTS = fileURLToPath(new URL('../reports/', import.meta.url));
const server = await startServer({
  host, port: number('PORT', 2567), map: loadServerMap(), build: buildId(), simHash: simHash(), tls, voice,
  maxRooms: number('MAX_ROOMS', 10), inviteMinutes: number('INVITE_MINUTES', 360),
  onReport: (report) => {
    mkdirSync(REPORTS, { recursive: true });
    appendFileSync(`${REPORTS}reports.jsonl`, `${JSON.stringify({ at: new Date().toISOString(), ...report })}\n`);
  },
});
const scheme = tls ? 'https' : 'http';
console.log(`HYDverse server ${buildId()} on ${scheme}://localhost:${server.port}`);
for (const a of addresses) console.log(`On your network: ${scheme}://${a}:${server.port}`);
if (tls) console.log('Browsers will warn that this address is not private. That is expected for your own computer. Continue to the page.');
else if (lan) console.log('Install openssl to use microphones on other devices. Browsers only allow them on secure pages.');
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void server.close().finally(() => process.exit(0)));
}
