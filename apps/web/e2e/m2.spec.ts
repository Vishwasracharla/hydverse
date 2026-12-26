import { existsSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const speed = async (page: Page) => Number(await page.getByTestId('speed').textContent());

test('gets out, walks away and back, rides, then drives', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  await page.getByText('E  Get out').waitFor({ timeout: 20000 });
  await page.keyboard.press('KeyE');
  await expect(page.getByText('Drive car')).toBeVisible();
  await page.keyboard.down('KeyS');
  await expect.poll(() => speed(page)).toBeGreaterThan(4);
  await expect(page.getByText('Drive car')).toHaveCount(0, { timeout: 15000 });
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyW');
  await expect(page.getByText('Drive car')).toBeVisible({ timeout: 15000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyF');
  await expect(page.getByText('E  Get out')).toBeVisible();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(800);
  expect(await speed(page)).toBeLessThan(2);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyE');
  await page.getByText('Drive car').waitFor();
  await page.keyboard.press('KeyE');
  await page.keyboard.down('KeyW');
  await expect.poll(() => speed(page), { timeout: 15000 }).toBeGreaterThan(10);
});

test('remapped keys work, swap on conflict and survive a reload', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Change key for Forward/ }).click();
  await page.keyboard.press('KeyE');
  await expect(page.getByText('Drive / get out is now W.')).toBeVisible();
  await page.reload();
  await page.getByText('W  Get out').waitFor({ timeout: 20000 });
  await page.keyboard.down('KeyE');
  await expect.poll(() => speed(page), { timeout: 15000 }).toBeGreaterThan(10);
});

test('an open menu stops driving input', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  await page.getByText('Get out').waitFor({ timeout: 20000 });
  await page.keyboard.down('KeyW');
  await expect.poll(() => speed(page), { timeout: 15000 }).toBeGreaterThan(10);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  const before = await speed(page);
  await expect.poll(() => speed(page), { timeout: 15000 }).toBeLessThan(before);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0);
});

test('streaming holds a bounded amount in memory along the whole loop', async ({ page }) => {
  test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');
  test.setTimeout(90000);
  await page.goto('/?debug&quality=low&distance=300&scale=0.5&traffic=off');
  await page.getByText('Get out').waitFor({ timeout: 30000 });
  type Memory = { geometries: number; textures: number; tiles: number; colliders: number; collisionTiles: number };
  const memory = () => page.evaluate(() => (window as unknown as { hydverse: { memory(): Memory } }).hydverse.memory());
  const visit = async (metres: number) => {
    await page.evaluate((m) => (window as unknown as { hydverse: { jump(m: number): void } }).hydverse.jump(m), metres);
    await expect(page.getByText('Loading road…')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(900);
    return memory();
  };
  const stops = [0, 1700, 3400, 5000, 6800];
  const first: Memory[] = [];
  for (const m of stops) first.push(await visit(m));
  const second: Memory[] = [];
  for (const m of stops) second.push(await visit(m));
  console.log(JSON.stringify({ first, second }));
  const peak = (all: Memory[], k: keyof Memory) => Math.max(...all.map((x) => x[k]));
  for (const k of ['geometries', 'tiles', 'colliders', 'textures'] as const) expect(peak(second, k)).toBeLessThanOrEqual(peak(first, k) * 1.25 + 4);
  expect(peak(second, 'tiles')).toBeLessThan(60);
  expect(await page.getByRole('alert').filter({ hasText: 'cannot be loaded' }).count()).toBe(0);
});

test('shows the district map', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  await page.getByText('Get out').waitFor({ timeout: 20000 });
  await page.keyboard.press('KeyM');
  await expect(page.getByLabel('District map, north up')).toBeVisible();
  await page.keyboard.press('KeyM');
  await expect(page.getByLabel('Minimap, north up')).toBeVisible();
});
