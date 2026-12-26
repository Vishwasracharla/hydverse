// Street-level pictures of the compiled map in installed Chrome, saved to artifacts/map.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(web, '../../artifacts/map');
const stops = process.argv.slice(2).map(Number);
const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await mkdir(out, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const { port } = server.httpServer.address();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (const start of stops.length ? stops : [30, 330, 520, 2900]) {
    await page.goto(`http://127.0.0.1:${port}/?start=${start}`);
    await page.getByTestId('road').waitFor();
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(out, `street-${start}.png`) });
    console.log(start, await page.getByTestId('road').textContent());
  }
} finally {
  await browser?.close();
  await server.close();
}
