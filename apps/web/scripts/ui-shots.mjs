// Pictures of every part of the interface, and a check that the map credit overlaps nothing.
// Usage: vite build, then node scripts/ui-shots.mjs [folder name] [--only=drive,map] [--size=1024x600]
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (key) => args.find((f) => f.startsWith(`--${key}=`))?.slice(key.length + 3);
const name = args.find((a) => !a.startsWith('--')) ?? 'now', only = flag('only')?.split(',');
const sizes = (flag('size') ?? '1366x768,1024x600').split(',').map((s) => s.split('x').map(Number));
const out = path.resolve(web, '../../artifacts/ui', name);
await mkdir(out, { recursive: true });
const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist', '--enable-gpu'] });

/** Names of display parts that touch each other. */
const overlaps = (page) => page.evaluate(() => {
  const boxes = ['.credit', '.top-left > *', '.top-right > *', '.top-middle > *', '.map-mini', '.voice', '.dial', '.hints', '.prompts > *', '.photo', '.map-panel']
    .flatMap((q) => [...document.querySelectorAll(q)].map((el) => ({ q, r: el.getBoundingClientRect() }))).filter((b) => b.r.width);
  const bad = [];
  for (const { q, r } of boxes) if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) bad.push(`${q} leaves the screen`);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom) bad.push(`${a.q} touches ${b.q}`);
  }));
  return bad;
});

try {
  const { port } = server.httpServer.address();
  for (const [width, height] of sizes) {
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !m.text().includes('ReadPixels') && console.log(m.type(), m.text().slice(0, 400)));
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    const shot = async (key) => {
      if (only && !only.includes(key)) return;
      await page.screenshot({ path: path.join(out, `${key}-${width}.png`) });
      console.log(width, key, (await overlaps(page)).join('; ') || 'nothing overlaps');
    };
    await page.goto(`http://127.0.0.1:${port}/?start=240`);
    await page.waitForTimeout(1200);
    await shot('loading');
    await page.getByTestId('road').waitFor({ timeout: 90_000 });
    await page.waitForTimeout(1200);
    await shot('start');
    await page.keyboard.press('KeyH');
    await shot('keys');
    await page.keyboard.press('KeyH');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(4500);
    await shot('drive');
    await page.keyboard.up('KeyW');
    await page.keyboard.press('KeyM');
    await page.waitForTimeout(500);
    const map = page.getByLabel('District map, north up'), box = await map.boundingBox();
    await map.click({ position: { x: box.width * 0.6, y: box.height * 0.45 } });
    await page.waitForTimeout(500);
    await shot('map');
    await page.keyboard.press('KeyM');
    await page.keyboard.down('Space');
    await page.waitForTimeout(4000);
    await page.keyboard.up('Space');
    await page.keyboard.press('F3');
    await page.waitForTimeout(800);
    await shot('panel');
    await page.keyboard.press('F3');
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(1200);
    await shot('foot');
    await page.keyboard.press('KeyP');
    await page.keyboard.down('KeyE');
    await page.waitForTimeout(1200);
    await page.keyboard.up('KeyE');
    await shot('photo');
    if (!only || only.includes('photo')) {
      const saved = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Save picture' }).click();
      await (await saved).saveAs(path.join(out, `saved-${width}.png`));
    }
    await page.keyboard.press('KeyP');
    await page.keyboard.press('KeyG');
    await page.waitForTimeout(400);
    await shot('hidden');
    await page.keyboard.press('KeyG');
    for (const [key, button] of [['settings', 'Settings'], ['places', 'Places'], ['friends', 'Play with friends']]) {
      await page.getByRole('button', { name: button }).click();
      await page.waitForTimeout(500);
      await shot(key);
      await page.keyboard.press('Escape');
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
