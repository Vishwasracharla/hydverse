// Measures the built game in installed Chrome on this machine's display.
// Usage: pnpm bench [--resolution=960x540] [--distance=300] [--quality=low] [--time=night] [--materials=basic] [--scale=0.8] [--scene=synthetic] [--start=metres] [--route=hitec] [--vehicle=bike] [--warmup=15] [--duration=90] [--traffic=normal]
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(web, '../../artifacts/bench');
const allowed = ['resolution', 'distance', 'materials', 'scale', 'warmup', 'duration', 'scene', 'start', 'route', 'vehicle', 'quality', 'time', 'traffic'];
const query = new URLSearchParams({ bench: '1' });
for (const arg of process.argv.slice(2)) {
  const [, key, value] = /^--([a-z]+)=(.+)$/.exec(arg) ?? [];
  if (!allowed.includes(key)) throw new Error(`Unknown option ${arg}`);
  query.set(key, value);
}
const seconds = Number(query.get('warmup') ?? 15) + Number(query.get('duration') ?? 90);

async function powerSource() {
  const base = '/sys/class/power_supply';
  try {
    for (const name of await readdir(base)) {
      const online = await readFile(`${base}/${name}/online`, 'utf8').catch(() => null);
      const type = await readFile(`${base}/${name}/type`, 'utf8').catch(() => '');
      if (type.trim() === 'Mains') return online?.trim() === '1' ? 'mains' : 'battery';
    }
  } catch { /* not Linux */ }
  return 'unknown';
}

const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--start-maximized'] });
  const page = await (await browser.newContext({ viewport: null })).newPage();
  const { port } = server.httpServer.address();
  const loadBefore = os.loadavg()[0];
  await page.goto(`http://127.0.0.1:${port}/?${query}`);
  // Taken during the warm-up, because a screenshot holds up the game for a moment.
  await page.getByText('Warming up').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  await mkdir(out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await page.screenshot({ path: path.join(out, `${stamp}.png`) });
  const json = page.getByTestId('result-json');
  await json.waitFor({ state: 'attached', timeout: (seconds + 60) * 1000 });
  const result = JSON.parse(await json.textContent());
  result.machine = {
    os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0]?.model, memoryGb: Math.round(os.totalmem() / 2 ** 30),
    power: await powerSource(), loadBefore, chrome: browser.version(),
  };
  const file = path.join(out, `${stamp}.json`);
  await writeFile(file, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  console.log(`Saved ${file}`);
  if (result.verdict === 'fail') process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
}
