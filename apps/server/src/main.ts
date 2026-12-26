import { pathToFileURL } from 'node:url';
import { appendFileSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { VoiceHouse } from '@hydverse/voice';
import { buildId, simHash } from '../../../tools/build-info.mjs';
import { localCertificate } from './certificate';
import { readConfig } from './config';
import { loadServerMap } from './map';
import { relayLogin } from './relay';
import { startServer } from './server';

const lan = process.argv.includes('--lan');
const config = readConfig(process.env, lan);
const staging = config.mode === 'staging';
const addresses = lan
  ? Object.values(networkInterfaces()).flatMap((list) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address))
  : [];
const tls = lan ? localCertificate(addresses) : null;
const { relay } = config;

const voice = await VoiceHouse.start({
  addresses: staging ? ['0.0.0.0'] : ['127.0.0.1', ...addresses],
  port: config.voicePort,
  announced: config.publicAddress ?? undefined,
  relays: relay ? () => [relayLogin(relay.urls, relay.secret)] : undefined,
}).catch((error: unknown) => {
  console.warn(`Voice is off: ${error instanceof Error ? error.message : String(error)}. Driving still works.`);
  return null;
});

/** One line of JSON for each problem. No names, codes, addresses or positions. */
const problem = (kind: string, detail: unknown) => console.error(JSON.stringify({ at: new Date().toISOString(), kind, detail }));

const REPORTS = process.env.REPORTS_DIR || fileURLToPath(new URL('../reports', import.meta.url));
const server = await startServer({
  // A separate copy of the game to serve, so work on the source cannot disturb a session
  web: process.env.WEB_DIR || undefined,
  host: config.host, port: config.port, map: loadServerMap(process.env.WEB_DIR ? pathToFileURL(`${process.env.WEB_DIR}/maps/hyd-bridge/`) : undefined), build: buildId(), simHash: simHash(), tls, voice,
  maxRooms: config.maxRooms, maxPlayers: config.maxPlayers, inviteMinutes: config.inviteMinutes, joinsPerMinute: config.joinsPerMinute,
  origin: config.publicOrigin, proxied: staging,
  onReport: (report) => {
    mkdirSync(REPORTS, { recursive: true });
    appendFileSync(`${REPORTS}/reports.jsonl`, `${JSON.stringify({ at: new Date().toISOString(), ...report })}\n`);
  },
  onError: (where, error) => problem('room-failed', { where, stack: error.stack }),
  onClientError: (note) => problem('browser-error', note),
});
const scheme = tls ? 'https' : 'http';
console.log(`HYDverse ${config.mode} server ${buildId()} on ${config.publicOrigin ?? `${scheme}://localhost:${server.port}`}`);
for (const a of addresses) console.log(`On your network: ${scheme}://${a}:${server.port}`);
if (tls) console.log('Browsers will warn that this address is not private. That is expected for your own computer. Continue to the page.');
else if (lan) console.log('Install openssl to use microphones on other devices. Browsers only allow them on secure pages.');
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  // Ctrl+C is someone at the keyboard. SIGTERM is a planned restart.
  process.once(signal, () => void server.close(signal === 'SIGTERM' ? config.warnSeconds : 0).finally(() => process.exit(0)));
}
