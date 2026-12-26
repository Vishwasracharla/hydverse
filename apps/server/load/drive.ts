// Scripted players in one process, the real server in another. Usage: pnpm load:drive [2 5 10 20]
import { fork } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAX_PLAYERS } from '@hydverse/protocol';
import { stepTimes } from '../src/room';
import { Bot, boot, request, wait } from '../test/support/client';

const SECONDS = 10;
if (process.send) {
  const [port, count] = process.argv.slice(2).map(Number) as [number, number];
  const bots: Bot[] = [];
  let dropped = 0;
  let code = '';
  for (let i = 0; i < count; i++) {
    const bot = await Bot.join(port, i % MAX_PLAYERS === 0 ? { create: request(`P${i}`) } : { code, as: request(`P${i}`) });
    if (i % MAX_PLAYERS === 0) code = bot.welcome.code;
    bot.room.onLeave(() => dropped++);
    bots.push(bot);
  }
  await wait(300);
  // In each room one person drives, one rides and the rest run about.
  bots.forEach((b, i) => b.press(i % MAX_PLAYERS === 0 ? { interact: true } : i % MAX_PLAYERS === 1 ? { ride: true } : {}));
  await wait(300);
  const move = setInterval(() => bots.forEach((b, i) => b.press({ forward: 1, sprint: true, turn: Math.sin(Date.now() / 900 + i) * 0.4, yaw: i })), 50);
  bots.forEach((b) => (b.snaps.length = 0));
  process.send('measure');
  await wait(SECONDS * 1000);
  clearInterval(move);
  const rates = bots.map((b) => b.snaps.length / SECONDS);
  process.send({ dropped, slowestSnapshotsPerSecond: Math.min(...rates), worstDelayMs: Math.max(...bots.map((b) => b.net.latency)) });
  await wait(300);
  process.exit(0);
}

const counts = process.argv.slice(2).map(Number).filter(Boolean);
const results = [];
for (const count of counts.length ? counts : [2, 5, 10, 20]) {
  const server = await boot();
  const child = fork(fileURLToPath(import.meta.url), [String(server.port), String(count)], { execArgv: process.execArgv });
  let start = { cpu: process.cpuUsage(), bytes: 0, at: 0 };
  const client = await new Promise<object>((resolve, reject) => {
    child.on('message', (m) => {
      if (m !== 'measure') return resolve(m as object);
      stepTimes.length = 0;
      start = { cpu: process.cpuUsage(), bytes: server.bytesSent(), at: performance.now() };
    });
    child.on('exit', (c) => c && reject(new Error('The scripted players failed')));
  });
  const seconds = (performance.now() - start.at) / 1000;
  const cpu = process.cpuUsage(start.cpu);
  const steps = [...stepTimes].sort((a, b) => a - b);
  const row = {
    players: count, rooms: Math.ceil(count / MAX_PLAYERS), stepMsP95: steps[Math.floor(steps.length * 0.95)], stepMsMax: steps.at(-1),
    cpuPercentOfOneCore: ((cpu.user + cpu.system) / 1e4) / seconds, memoryMb: process.memoryUsage().rss / 1e6,
    kbPerSecondPerPlayer: (server.bytesSent() - start.bytes) / 1024 / seconds / count, ...client,
  };
  results.push(row);
  console.log(JSON.stringify(row, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  await server.close();
}
const out = fileURLToPath(new URL('../../../artifacts/load/', import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(`${out}drive-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify(results, null, 2));
process.exit(0);
