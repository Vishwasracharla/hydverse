import { existsSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';

const SERVER = 'http://127.0.0.1:4175';
test.skip(!existsSync('public/maps/hyd-bridge/manifest.json'), 'needs pnpm map:build');

interface Place { x: number; z: number; seat: string | null; vehicle: string | null; others: { name: string; x: number; z: number }[] }
type Probe = { hydverse: { place(): Place; drop(): void } };
const place = (page: Page) => page.evaluate(() => (window as unknown as Probe).hydverse.place());

// Pages opened here keep drawing the city until they are closed, which slows the tests that follow.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

async function open(browser: Browser, path: string): Promise<Page> {
  // Separate contexts share no storage, like two people's browsers.
  const page = await (await browser.newContext({ baseURL: SERVER, viewport: { width: 960, height: 540 } })).newPage();
  await page.goto(path);
  return page;
}
async function host(browser: Browser, name: string): Promise<{ page: Page; code: string }> {
  const page = await open(browser, '/?debug&quality=low&distance=300&scale=0.5&traffic=off');
  await page.getByRole('button', { name: 'Play with friends' }).click({ timeout: 40000 });
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Create a private room' }).click();
  const code = (await page.getByTestId('code').textContent({ timeout: 20000 }))!;
  await expect(page.getByTestId('road')).toBeVisible({ timeout: 40000 });
  return { page, code };
}
async function join(browser: Browser, code: string, name: string): Promise<Page> {
  const page = await open(browser, `/?debug&quality=low&distance=300&scale=0.5&traffic=off&join=${code}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join room' }).click();
  await expect(page.getByRole('button', { name: 'Room (2)' })).toBeEnabled({ timeout: 40000 });
  await expect(page.getByTestId('road')).toBeVisible({ timeout: 40000 });
  return page;
}

test('two friends share a vehicle while a third room sees nothing', async ({ browser }) => {
  test.setTimeout(150000);
  const { page: a, code } = await host(browser, 'Asha');
  await expect(a.getByLabel('Invite link')).toHaveValue(`${SERVER}/?join=${code}`);
  const b = await join(browser, code, 'Ravi');
  await expect(a.getByText('Ravi')).toBeVisible();
  await a.screenshot({ path: '../../artifacts/m3-room.png' });
  await a.getByRole('button', { name: 'Back to game' }).click();
  await expect.poll(async () => (await place(b)).others.map((o) => o.name)).toEqual(['Asha']);
  await b.screenshot({ path: '../../artifacts/m3-meet.png' });

  await a.getByText('Drive car').waitFor();
  await a.keyboard.press('KeyE');
  await expect.poll(async () => (await place(a)).seat).toBe('driver');
  // The driver seat is taken, so only the passenger seat is offered.
  await expect(b.getByText('Ride as passenger')).toBeVisible();
  await b.keyboard.press('KeyF');
  await expect.poll(async () => (await place(b)).seat).toBe('passenger');
  expect((await place(b)).vehicle).toBe((await place(a)).vehicle);

  const from = await place(b);
  await a.keyboard.down('KeyW');
  await expect.poll(async () => { const p = await place(b); return Math.hypot(p.x - from.x, p.z - from.z); }, { timeout: 20000 }).toBeGreaterThan(8);
  await b.screenshot({ path: '../../artifacts/m3-ride.png' });
  await a.keyboard.up('KeyW');
  await a.keyboard.down('Space');
  await expect.poll(async () => Number(await a.getByTestId('speed').textContent()), { timeout: 15000 }).toBe(0);
  await a.waitForTimeout(500);
  const [pa, pb] = [await place(a), await place(b)];
  expect(Math.hypot(pa.x - pb.x, pa.z - pb.z)).toBeLessThan(0.3);

  const { page: c, code: other } = await host(browser, 'Meera');
  expect(other).not.toBe(code);
  await expect(c.getByRole('listitem').filter({ hasText: 'Meera (you)' })).toBeVisible();
  await expect(c.getByText(/Asha|Ravi/)).toHaveCount(0);
  expect((await place(c)).others).toEqual([]);
});

test('a dropped connection and a reload both return to the same place', async ({ browser }) => {
  test.setTimeout(120000);
  const { page: a, code } = await host(browser, 'Asha');
  const b = await join(browser, code, 'Ravi');
  await a.getByRole('button', { name: 'Back to game' }).click();
  await a.getByText('Drive car').waitFor();
  await a.keyboard.press('KeyE');
  await expect.poll(async () => (await place(a)).seat).toBe('driver');
  await a.evaluate(() => (window as unknown as Probe).hydverse.drop());
  await expect(a.getByText('Reconnecting…')).toBeVisible();
  await expect(a.getByText('Reconnecting…')).toHaveCount(0, { timeout: 15000 });
  expect((await place(a)).seat).toBe('driver');

  await a.reload();
  await expect(a.getByRole('button', { name: 'Room (2)' })).toBeEnabled({ timeout: 40000 });
  await expect.poll(async () => (await place(a)).seat, { timeout: 20000 }).toBe('driver');
  await b.getByRole('button', { name: 'Room (2)' }).click();
  await expect(b.getByRole('listitem')).toHaveCount(2);

  await b.getByRole('button', { name: 'Leave room' }).click();
  await expect(b.getByRole('button', { name: 'Play with friends' })).toBeEnabled({ timeout: 40000 });
  expect(b.url()).not.toContain('join=');
  await expect(a.getByRole('button', { name: 'Room (1)' })).toBeVisible();
});

test('explains a bad code and an offline server, and still works alone', async ({ browser, page }) => {
  test.setTimeout(90000);
  const b = await open(browser, '/?debug&quality=low&distance=300&scale=0.5&join=ABCDEFGH');
  await b.getByRole('button', { name: 'Join room' }).click();
  await expect(b.getByRole('dialog').getByRole('alert')).toContainText('No open room has that code', { timeout: 15000 });
  await b.getByLabel('Invite code or link').fill('nope');
  await b.getByRole('button', { name: 'Join room' }).click();
  await expect(b.getByText('Enter the 8-letter code')).toBeVisible();

  // This address has the game but no room server.
  await page.goto('/?debug&quality=low&distance=300&scale=0.5&traffic=off');
  await page.getByRole('button', { name: 'Play with friends' }).click({ timeout: 40000 });
  await page.getByRole('button', { name: 'Create a private room' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Could not reach the game server', { timeout: 15000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.down('KeyW');
  await expect.poll(async () => Number(await page.getByTestId('speed').textContent()), { timeout: 15000 }).toBeGreaterThan(5);
});
