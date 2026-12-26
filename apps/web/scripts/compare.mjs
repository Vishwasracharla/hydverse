// Pictures from fixed cameras on the Durgam Cheruvu test stretch, for before-and-after comparison.
// Usage: node scripts/compare.mjs <folder name> [--only=bridge,street] [--query=quality=high] [--views=other-views.json]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

// Heights are above the ground at each place, or above the map's zero where a view says fixed.
const VIEWS = {
  street: { from: [-352, 1.7, -40], at: [-250, 5, 50] },
  drive: { start: 300 },
  building: { from: [-262, 1.7, -88], at: [-300, 9, -150] },
  junction: { from: [-222, 6, -62], at: [-185, 0, 30] },
  bridge: { from: [-150, 8, 190], at: [0, 25, 20], fixed: true },
  deck: { from: [-190, 25.5, 73], at: [-60, 30, 40], fixed: true },
  lake: { from: [-128, 6.1, 5], at: [60, 11, 60], fixed: true },
  towers: { from: [-985, 1.8, -2146], at: [-918, 17, -2060], route: 'corridor', start: 60 },
  towersAir: { from: [-820, 62, -2190], at: [-918, 14, -2060], route: 'corridor', start: 60 },
  crossing: { from: [-868, 8.6, -2222], at: [-935, 4, -2110], route: 'corridor', start: 60 },
  board: { from: [-1318, 14, -1190], at: [-1341, 13.5, -1184], route: 'corridor', start: 960 },
  names: { from: [-900, 25, -2010], at: [-850, 16, -1980], route: 'corridor', start: 60 },
  metroRoad: { start: 420, route: 'corridor' },
  raidurg: { from: [-1316, 1.8, -1262], at: [-1350, 11, -1160], route: 'corridor', start: 960 },
  raidurgAir: { from: [-1262, 55, -1290], at: [-1352, 8, -1130], route: 'corridor', start: 960 },
  mindspace: { start: 1010, route: 'corridor' },
  sunset: { from: [-150, 8, 190], at: [0, 25, 20], fixed: true, query: 'time=sunset' },
  night: { from: [-150, 8, 190], at: [0, 25, 20], fixed: true, query: 'time=night' },
};
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [name = 'now', ...flags] = process.argv.slice(2);
const flag = (key) => flags.find((f) => f.startsWith(`--${key}=`))?.slice(key.length + 3);
const views = flag('views') ? JSON.parse(await readFile(flag('views'), 'utf8')) : VIEWS;
const only = flag('only')?.split(',');
const out = path.resolve(web, '../../artifacts', flag('out') ?? 'visual', name);
await mkdir(out, { recursive: true });
const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist', '--enable-gpu'] });
const stats = {};
try {
  const { port } = server.httpServer.address();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !m.text().includes('ReadPixels') && console.log(m.type(), m.text().slice(0, 900)));
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  let loaded = null, styled = null;
  for (const [key, view] of Object.entries(views)) {
    if (only && !only.includes(key)) continue;
    const query = [`debug&start=${view.start ?? 300}`, view.route && `route=${view.route}`, view.query, flag('query'), 'traffic=off'].filter(Boolean).join('&');
    if (query !== loaded || !view.from) {
      await page.goto(`http://127.0.0.1:${port}/?${query}`);
      await page.getByTestId('road').waitFor({ timeout: 60000 });
      await page.waitForTimeout(2500);
      [loaded, styled] = [query, null];
    }
    await page.evaluate((v) => {
      const lift = (p) => (p && !v.fixed ? [p[0], p[1] + window.hydverse.ground(p[0], p[2]), p[2]] : p);
      window.hydverse.look(lift(v.from) ?? null, lift(v.at));
    }, view);
    await page.waitForTimeout(1400);
    if (query !== styled) { styled = query; await page.addStyleTag({ content: 'body * { visibility: hidden } canvas.view { visibility: visible }' }); }
    await page.screenshot({ path: path.join(out, `${key}.png`) });
    stats[key] = await page.locator('.fps').textContent();
    for (const m of await page.locator('[role=alert]').allTextContents()) console.log(key, m);
  }
  await writeFile(path.join(out, 'fps.json'), JSON.stringify(stats, null, 2));
  console.log(stats);
} finally {
  await browser.close();
  await server.close();
}
