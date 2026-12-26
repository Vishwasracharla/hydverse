import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const speed = 'speed';

test('shows the keys at the start, and all of them on request', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  const keys = page.getByRole('list', { name: 'Keys' });
  await expect(keys).toBeVisible({ timeout: 20000 });
  await expect(keys.getByText('photo mode')).toHaveCount(0);
  await expect(keys).toHaveCount(0, { timeout: 15000 });
  await page.keyboard.press('KeyH');
  await expect(keys.getByText('photo mode')).toBeVisible();
  await page.keyboard.press('KeyH');
  await expect(keys).toHaveCount(0);
});

test('photo mode hides the display, saves a picture and gives the car back', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  await page.getByText('Get out').waitFor({ timeout: 20000 });
  await page.keyboard.press('KeyP');
  await expect(page.getByRole('region', { name: 'Photo mode' })).toBeVisible();
  await expect(page.getByTestId(speed)).toHaveCount(0);
  await page.getByLabel('Field of view').fill('30');
  await expect(page.getByText('30°')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save picture' }).click();
  expect((await download).suggestedFilename()).toMatch(/^hydverse-.+\.png$/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Photo mode' })).toHaveCount(0);
  await expect(page.getByTestId(speed)).toHaveText('0');
  await page.keyboard.down('KeyW');
  await expect.poll(async () => Number(await page.getByTestId(speed).textContent()), { timeout: 15000 }).toBeGreaterThan(10);
});

test('the display can be hidden and brought back', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  await page.getByText('Get out').waitFor({ timeout: 20000 });
  await page.keyboard.press('KeyG');
  await expect(page.getByTestId(speed)).toHaveCount(0);
  await expect(page.getByText('Press G to bring the display back.')).toBeVisible();
  await page.keyboard.press('KeyG');
  await expect(page.getByTestId(speed)).toBeVisible();
});

test('measurements stay in the developer panel, and choices survive a reload', async ({ page }) => {
  await page.goto('/?scene=synthetic');
  await page.getByText('Get out').waitFor({ timeout: 20000 });
  await expect(page.getByText(/FPS/)).toHaveCount(0);
  await page.keyboard.press('F3');
  await expect(page.getByRole('complementary', { name: 'Developer panel' }).getByText('Draw calls')).toBeVisible();
  await page.keyboard.press('F3');
  await page.keyboard.press('Escape');
  await page.getByLabel('Show frames per second').check();
  await page.getByLabel('Engine').fill('0');
  await page.reload();
  await expect(page.locator('.fps')).toHaveText(/FPS/, { timeout: 20000 });
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByLabel('Engine')).toHaveValue('0');
});

test('starts at a chosen place, and the address keeps it', async ({ page }) => {
  test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');
  test.setTimeout(90000);
  await page.goto('/?distance=300&scale=0.5');
  await page.getByRole('button', { name: 'Places' }).click({ timeout: 40000 });
  await page.getByRole('radio', { name: 'Motorbike' }).check();
  await page.getByRole('button', { name: /Financial District/ }).click();
  await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeVisible();
  await expect(page.getByTestId('road')).toHaveText('ISB Road', { timeout: 40000 });
  expect(page.url()).toContain('route=financial&start=4200&vehicle=bike');
  await page.getByText('Get out').waitFor();
  await page.keyboard.press('KeyE');
  await expect(page.getByText('Drive bike')).toBeVisible();
});

for (const [width, height] of [[1366, 768], [1024, 600]] as const) {
  test(`the map credit touches nothing at ${width}x${height}`, async ({ page }) => {
    test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');
    await page.setViewportSize({ width, height });
    await page.goto('/?start=240&distance=300&scale=0.5');
    await page.getByTestId('road').waitFor({ timeout: 40000 });
    const touching = () => page.evaluate(() => {
      const c = document.querySelector('.credit')!.getBoundingClientRect();
      const parts = [...document.querySelectorAll('.map-mini, .voice, .dial, .hints, .prompts, .photo, .map-panel, .dev')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < c.right && c.left < r.right && r.top < c.bottom && c.top < r.bottom;
      });
      return [...parts.map((el) => el.className), ...(c.left < 0 || c.bottom > innerHeight ? ['screen edge'] : [])];
    });
    expect(await touching()).toEqual([]);
    for (const key of ['KeyH', 'F3', 'KeyM', 'KeyM', 'KeyP', 'KeyP', 'KeyG']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(150);
      await expect(page.locator('.credit')).toBeVisible();
      expect(await touching(), `after ${key}`).toEqual([]);
    }
  });
}
