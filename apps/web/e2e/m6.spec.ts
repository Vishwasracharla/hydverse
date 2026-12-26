import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');

test('a car stands on the top flyover at Gachibowli', async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
  await page.goto('/?route=pjrToRing&start=630&distance=300&scale=0.5&traffic=off');
  await expect(page.getByTestId('road')).toHaveText('PJR Flyover', { timeout: 40000 });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('road')).toHaveText('PJR Flyover');
});

test('a car stays in the underpass and the map shows the whole district', async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
  await page.goto('/?route=hitec&start=1800&distance=300&scale=0.5&traffic=off');
  await expect(page.getByTestId('road')).toHaveText('Mindspace Underpass', { timeout: 40000 });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('road')).toHaveText('Mindspace Underpass');
  await page.keyboard.press('KeyM');
  await expect(page.getByLabel('District map, north up')).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: '../../artifacts/m6-map.png' });
});
