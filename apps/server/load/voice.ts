// Real browser voice clients against the real media server. Usage: pnpm load:voice [2 5 10 20]
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { chromium } from '@playwright/test';
import { MAX_PLAYERS } from '@hydverse/protocol';
import { VoiceHouse } from '@hydverse/voice';
import { build } from 'vite';
import type { BridgeRoom } from '../src/room';
import { SIM, boot, map, wait } from '../test/support/client';

const SECONDS = 10;
const out = fileURLToPath(new URL('../../../artifacts/load/', import.meta.url));
mkdirSync(out, { recursive: true });
const web = `${out}page`;
await build({
  configFile: false, logLevel: 'error', root: fileURLToPath(new URL('./page', import.meta.url)),
  define: { __SIM_HASH__: JSON.stringify(SIM), __BUILD_ID__: '"load"' }, build: { outDir: web, emptyOutDir: true },
});
type Stats = { streams: number; lost: number; received: number; concealed: number; samples: number; states: string[] };
type Load = { load: { join(names: string[], code: string | null, mapHash: string): Promise<string>; talk(i: number, on: boolean): void; stats(): Promise<Stats> } };

const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const counts = process.argv.slice(2).map(Number).filter(Boolean);
const results = [];
for (const count of counts.length ? counts : [2, 5, 10, 20]) {
  const house = await VoiceHouse.start({ addresses: ['127.0.0.1'], port: 0 });
  const server = await boot({ voice: house, web });
  const groups = Array.from({ length: Math.ceil(count / MAX_PLAYERS) }, (_, r) => Math.min(MAX_PLAYERS, count - r * MAX_PLAYERS));
  // One tab for each room.
  const pages = await Promise.all(groups.map(async (size, r) => {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/`);
    const names = Array.from({ length: size }, (_, i) => `P${r}-${i}`);
    const code = await page.evaluate(([n, h]) => (window as unknown as Load).load.join(n, null, h), [names, map.hash] as const);
    return { page, size, room: matchMaker.getLocalRoomById(code) as BridgeRoom };
  }));
  // One person talks in a small group, two at once in a bigger one.
  const talkers = (size: number) => (size > 3 ? 2 : 1);
  await Promise.all(pages.map(({ page, size }) => page.evaluate((n) => { for (let i = 0; i < n; i++) (window as unknown as Load).load.talk(i, true); }, talkers(size))));
  await wait(1500);
  const read = async () => ({
    at: performance.now(), cpu: await house.cpuSeconds(),
    bytes: (await Promise.all(pages.map((p) => p.room.voice!.bytesSent()))).reduce((a, b) => a + b, 0),
    stats: await Promise.all(pages.map((p) => p.page.evaluate(() => (window as unknown as Load).load.stats()))),
  });
  const a = await read();
  await wait(SECONDS * 1000);
  const b = await read();
  const seconds = (b.at - a.at) / 1000;
  const total = (r: typeof a, k: 'lost' | 'received' | 'concealed' | 'samples' | 'streams') => r.stats.reduce((sum, s) => sum + s[k], 0);
  const received = total(b, 'received') - total(a, 'received');
  const hearing = pages.reduce((sum, p) => sum + p.size * talkers(p.size) - talkers(p.size), 0);
  const row = {
    clients: count, rooms: groups.length, talking: groups.reduce((sum, s) => sum + talkers(s), 0), streams: total(b, 'streams'),
    mediaCpuPercentOfOneCore: ((b.cpu - a.cpu) / seconds) * 100,
    kbitPerSecondPerHeardVoice: ((b.bytes - a.bytes) * 8) / 1000 / seconds / hearing,
    kbitPerSecondPerListener: ((b.bytes - a.bytes) * 8) / 1000 / seconds / count,
    packetsReceived: received, packetsLost: total(b, 'lost') - total(a, 'lost'),
    concealedPercent: (100 * (total(b, 'concealed') - total(a, 'concealed'))) / Math.max(1, total(b, 'samples') - total(a, 'samples')),
    disconnected: b.stats.flatMap((s) => s.states).filter((s) => s !== 'ready').length,
  };
  results.push(row);
  console.log(JSON.stringify(row, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  await Promise.all(pages.map((p) => p.page.close()));
  await server.close();
}
await browser.close();
writeFileSync(`${out}voice-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify(results, null, 2));
process.exit(0);
