import { networkInterfaces } from 'node:os';
import { buildId, simHash } from '../../../tools/build-info.mjs';
import { loadServerMap } from './map';
import { startServer } from './server';

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`);
  return value;
};

// Local only unless asked. --lan, used by pnpm play:lan, lets other devices on your network in.
const host = process.argv.includes('--lan') ? '0.0.0.0' : process.env.HOST ?? '127.0.0.1';
const server = await startServer({
  host, port: number('PORT', 2567), map: loadServerMap(), build: buildId(), simHash: simHash(),
  maxRooms: number('MAX_ROOMS', 10), inviteMinutes: number('INVITE_MINUTES', 360),
});
console.log(`HYDverse server ${buildId()} on http://localhost:${server.port}`);
if (host === '0.0.0.0') {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`On your network: http://${a.address}:${server.port}`);
  }
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void server.close().finally(() => process.exit(0)));
}
