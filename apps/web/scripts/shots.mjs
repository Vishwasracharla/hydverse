// Street-level pictures of the compiled map in installed Chrome, saved to artifacts/map.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(web, '../../artifacts/map');
// Usage: node scripts/shots.mjs [--route=hitec] [metres along the route ...]
const route = process.argv.find((a) => a.startsWith('--route='))?.slice(8) ?? 'loop';
const stops = process.argv.slice(2).filter((a) => !a.startsWith('--')).map(Number);
const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await mkdir(out, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const { port } = server.httpServer.address();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (const start of stops.length ? stops : [30, 330, 520, 2900]) {
    await page.goto(`http://127.0.0.1:${port}/?traffic=off&route=${route}&start=${start}`);
    await page.getByTestId('road').waitFor();
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(out, `${route === 'loop' ? 'street' : route}-${start}.png`) });
    console.log(start, await page.getByTestId('speed').textContent(), await page.getByTestId('road').textContent());
  }
  if (route === 'loop') {
    await page.goto(`http://127.0.0.1:${port}/?traffic=off&start=330&vehicle=bike`);
    await page.getByTestId('road').waitFor();
    const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(2500);
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(350);
    await shot('bike');
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    await page.goto(`http://127.0.0.1:${port}/?traffic=off&start=30`);
    await page.getByText('Get out').waitFor();
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(500);
    await shot('on-foot');
    await page.keyboard.press('KeyM');
    await page.waitForTimeout(400);
    await shot('map');
    await page.keyboard.press('KeyM');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await shot('settings');
  }
} finally {
  await browser?.close();
  await server.close();
}
