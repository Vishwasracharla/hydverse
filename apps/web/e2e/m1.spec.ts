import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('falls back to the labelled test scene when the map is not built', async ({ page }) => {
  await page.route('**/maps/**', (route) => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.getByText('This is not Hyderabad. Run pnpm map:build')).toBeVisible();
});

test('reports a damaged map instead of starting on it', async ({ page }) => {
  test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');
  await page.route('**/maps/**/*.bin*', (route) => route.fulfill({ body: 'x' }));
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'incomplete' })).toBeVisible();
});

test('drives onto the bridge with attribution and road names', async ({ page }) => {
  test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?start=330&distance=300&traffic=off');
  await expect(page.getByTestId('road')).toHaveText('Durgam Cheruvu Bridge', { timeout: 20000 });
  await expect(page.getByRole('link', { name: '© OpenStreetMap contributors' })).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  await expect(page.getByText('This is not Hyderabad')).toHaveCount(0);
  // toBeVisible ignores stacking, so check that the label is really on top of the canvas.
  const onTop = await page.getByTestId('road').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  expect(onTop).toBe(true);
  await page.keyboard.down('KeyW');
  await expect.poll(async () => Number(await page.getByTestId('speed').textContent()), { timeout: 20000 }).toBeGreaterThan(15);
  await page.keyboard.up('KeyW');
  expect(errors).toEqual([]);
});
