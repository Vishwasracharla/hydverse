import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('drives, brakes and clears held keys on blur', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?scene=synthetic');
  await expect(page.getByText('This is not Hyderabad')).toBeVisible();
  const speed = page.getByTestId('speed');
  const read = async () => Number(await speed.textContent());
  await page.keyboard.down('KeyW');
  await expect.poll(read, { timeout: 15000 }).toBeGreaterThan(20);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const released = await read();
  await expect.poll(read, { timeout: 15000 }).toBeLessThan(released);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyR');
  await expect.poll(read).toBe(0);
  await page.screenshot({ path: '../../artifacts/e2e-scene.png' });
  expect(errors).toEqual([]);
});

test('runs a short benchmark and exports it', async ({ page }) => {
  await page.goto('/?scene=synthetic&warmup=1&duration=2');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Run benchmark/ }).click();
  await expect(page.getByRole('button', { name: 'Cancel benchmark' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Not a valid laptop result' })).toBeVisible({ timeout: 25000 });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export result' }).click();
  const result = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(result.scene).toBe('SYNTHETIC-M0');
  expect(result.frames.frames).toBeGreaterThan(0);
  expect(result.peak.drawCalls).toBeGreaterThan(0);
});

test('graphics options change the drawing buffer and tiles', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  const size = () => page.getByLabel('Game view').evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`);
  await expect.poll(size).toBe('1280x720');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Max resolution').selectOption('960x540');
  await expect.poll(size).toBe('960x540');
  // Measurements live in the developer panel, which also opens over a menu.
  await page.keyboard.press('F3');
  const chunks = async () => Number(await page.locator('dl div', { hasText: 'Active chunks' }).locator('dd').textContent());
  await expect.poll(chunks).toBeGreaterThan(0);
  const before = await chunks();
  await page.getByLabel('Draw distance').selectOption('300');
  await expect.poll(chunks).toBeLessThan(before);
});

test('explains missing WebGL 2', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'HYDverse needs WebGL 2' })).toBeVisible();
});
