import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const SERVER = 'http://127.0.0.1:4175';
test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');

// Pages opened here keep drawing the city until they are closed, which slows the tests that follow.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

test('the host sets a ride, then removes someone', async ({ browser }) => {
  test.setTimeout(120000);
  const open = async (path: string) => {
    const page = await (await browser.newContext({ baseURL: SERVER, viewport: { width: 960, height: 600 } })).newPage();
    page.on('pageerror', (e) => { throw e; });
    await page.goto(path);
    return page;
  };
  const a = await open('/?debug&quality=low&distance=300&scale=0.5&traffic=off');
  await a.getByRole('button', { name: 'Play with friends' }).click({ timeout: 40000 });
  await a.getByLabel('Your name').fill('Asha');
  await a.getByRole('button', { name: 'Create a private room' }).click();
  const code = await a.getByTestId('code').textContent({ timeout: 20000 });
  const b = await open(`/?debug&quality=low&distance=300&scale=0.5&traffic=off&join=${code}`);
  await b.getByLabel('Your name').fill('Ravi');
  await b.getByRole('button', { name: 'Join room' }).click();
  await expect(a.getByRole('listitem').filter({ hasText: 'Ravi' })).toBeVisible({ timeout: 40000 });

  await a.getByRole('button', { name: 'Back to game' }).click();
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await a.keyboard.press('KeyM');
  const map = a.getByLabel('District map, north up');
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width * 0.6, y: box.height * 0.5 } });
  await expect(a.getByText(/^Ride to .+/).first()).toBeVisible();
  await expect(b.getByText(/0 of 2 there/)).toBeVisible();
  await a.screenshot({ path: '../../artifacts/m5-ride-map.png' });
  await a.keyboard.press('KeyM');
  await b.screenshot({ path: '../../artifacts/m5-ride.png' });

  await a.getByRole('button', { name: 'Room (2)' }).click();
  await a.screenshot({ path: '../../artifacts/m5-room.png' });
  await a.getByRole('button', { name: 'Remove Ravi' }).click();
  await expect(b.getByRole('dialog').getByRole('alert')).toContainText('The host removed you');
  await expect(a.getByRole('checkbox', { name: /Let new people join/ })).not.toBeChecked();
  await b.getByRole('button', { name: 'Join room' }).click();
  await expect(b.getByRole('dialog').getByRole('alert')).toContainText('closed this room', { timeout: 15000 });

  await a.getByRole('button', { name: 'Leave room' }).click();
  await expect(a.getByRole('button', { name: /^Room \(/ })).toHaveCount(0);
  await a.waitForTimeout(500);
});

test('the privacy page opens', async ({ page }) => {
  await page.goto(`${SERVER}/privacy.html`);
  await expect(page.getByRole('heading', { name: 'Privacy and credits' })).toBeVisible();
});
