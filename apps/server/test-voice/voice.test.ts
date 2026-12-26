import { matchMaker } from '@colyseus/core';
import { chromium, type Browser, type Page } from '@playwright/test';
import { VoiceHouse } from '@hydverse/voice';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { simHash } from '../../../tools/build-info.mjs';
import type { BridgeRoom } from '../src/room';
import { startServer, type RunningServer } from '../src/server';
import { Bot, map, request, until, wait } from '../test/support/client';

interface Probe { state: string; mic: string; talking: boolean; speakers: string[]; audio: string; peers: { id: string; gain: number; level: number; x: number }[] }
type Debug = { hydverse: { voice(): Probe; id(): string; drop(): void } };
interface Person { page: Page; id: string; code: string }

let server: RunningServer;
let browser: Browser;
let house: VoiceHouse;
const reports: unknown[] = [];
const sim = simHash();

beforeAll(async () => {
  house = await VoiceHouse.start({ addresses: ['127.0.0.1'], port: 0 });
  server = await startServer({
    host: '127.0.0.1', port: 0, map, build: 'test', simHash: sim, maxRooms: 5, inviteMinutes: 60, voice: house, onReport: (r) => reports.push(r),
  });
  // Chromium's pretend microphone plays a beep about once a second.
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=user-gesture-required'] });
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

// Software drawing is slow, so leftover windows would starve the next test.
afterEach(() => Promise.all(browser.contexts().map((c) => c.close())));

async function enter(name: string, code?: string, allowMic = true): Promise<Person> {
  const context = await browser.newContext({ viewport: { width: 900, height: 600 }, permissions: ['microphone'] });
  const page = await context.newPage();
  // Headless Chromium never answers the permission question, so a refusal is imitated.
  if (!allowMic) await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('No', 'NotAllowedError')); });
  await page.goto(`http://127.0.0.1:${server.port}/?debug&distance=300&scale=0.5&materials=flat${code ? `&join=${code}` : ''}`);
  if (!code) await page.getByRole('button', { name: 'Play with friends' }).click({ timeout: 40_000 });
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: code ? 'Join room' : 'Create a private room' }).click();
  if (!code) {
    code = (await page.getByTestId('code').textContent({ timeout: 20_000 }))!;
    await page.getByRole('button', { name: 'Back to game' }).click();
  }
  // The single-player game keeps running until the room has loaded.
  const read = () => page.evaluate(() => (window as unknown as Debug).hydverse.id());
  await expect.poll(read, { timeout: 40_000 }).not.toBe('me');
  const id = await read();
  return { page, id, code };
}
const probe = (p: Person) => p.page.evaluate(() => (window as unknown as Debug).hydverse.voice());
const roomOf = (p: Person) => matchMaker.getLocalRoomById(p.code) as BridgeRoom;
const inspect = (listener: { id: string }, speaker: Person) => roomOf(speaker).voice!.inspect(listener.id, speaker.id);

/** Stands someone on the road, a distance from the meeting place. */
function stand(p: { id: string }, room: BridgeRoom, metres: number) {
  const [a, b] = [map.route[14]!, map.route[24]!];
  const t = metres / Math.hypot(b[0] - a[0], b[2] - a[2]);
  room.sim.players.get(p.id)!.body.setTranslation({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t + 0.95, z: a[2] + (b[2] - a[2]) * t }, true);
}
/** Loudest sound that reached this browser from a speaker, before distance is applied. */
async function loudest(p: Person, speaker: Person, ms = 2500): Promise<number> {
  let level = 0;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    level = Math.max(level, (await probe(p)).peers.find((x) => x.id === speaker.id)?.level ?? 0);
    await wait(40);
  }
  return level;
}
async function sentDuring(listener: { id: string }, speaker: Person, ms: number): Promise<{ bytes: number; packets: number }> {
  const before = await inspect(listener, speaker);
  await wait(ms);
  const after = await inspect(listener, speaker);
  return { bytes: (after?.bytes ?? 0) - (before?.bytes ?? 0), packets: (after?.packets ?? 0) - (before?.packets ?? 0) };
}
const holdTalk = (p: Person) => p.page.keyboard.down('KeyV');

it('sends speech only to people nearby, and stops when they leave, block or disconnect', async () => {
  const a = await enter('Asha');
  const [b, c] = await Promise.all([enter('Ravi', a.code), enter('Meera', a.code)]);
  const room = roomOf(a);
  // Someone in another room, standing in exactly the same place.
  const d = await enter('Other');
  stand(a, room, 0);
  stand(b, room, 5);
  stand(c, room, 40);
  stand(d, roomOf(d), 5);

  // Nothing is captured until the button is pressed.
  expect((await probe(a)).mic).toBe('off');
  await a.page.getByRole('button', { name: 'Turn on microphone' }).click();
  await a.page.getByText('Hold V to talk').waitFor({ timeout: 15_000 });
  await expect.poll(async () => (await probe(b)).peers.length, { timeout: 15_000 }).toBe(1);
  expect((await sentDuring(b, a, 600)).packets).toBe(0);

  await holdTalk(a);
  await expect.poll(async () => (await probe(a)).talking).toBe(true);
  await expect.poll(async () => (await probe(b)).speakers).toEqual([a.id]);
  expect(await loudest(b, a)).toBeGreaterThan(0.02);
  const near = await sentDuring(b, a, 1000);
  expect(near.packets).toBeGreaterThan(5);
  const heard = (await probe(b)).peers[0]!;
  expect(heard.gain).toBeGreaterThan(0.9);
  await b.page.screenshot({ path: '../../artifacts/m4-hearing.png' });

  // 40 m away: no stream was ever made, and nobody is shown as talking.
  expect(await inspect(c, a)).toBeNull();
  expect((await probe(c)).peers).toEqual([]);
  expect((await probe(c)).speakers).toEqual([]);
  // Another room at the same coordinates.
  expect((await probe(d)).peers).toEqual([]);

  // Forged requests from a member standing 40 m away.
  const forger = await Bot.join(server.port, { code: a.code, as: request('Forger', { sim }) });
  stand(forger, room, 40);
  await wait(100);
  const answers: { op: string; n?: number; ok?: boolean; data?: { routerRtpCapabilities?: unknown } }[] = [];
  forger.room.onMessage('voice', (m) => answers.push(m));
  const ask = async (n: number, message: object) => {
    forger.room.send('voice', { ...message, n });
    await until(`answer ${n}`, () => answers.some((x) => x.n === n));
    return answers.find((x) => x.n === n)!;
  };
  const started = await ask(1, { op: 'start' });
  expect((await ask(2, { op: 'caps', rtpCapabilities: started.data!.routerRtpCapabilities })).ok).toBe(true);
  for (const [n, m] of [{ op: 'consume', peer: a.id }, { op: 'listen', peers: [a.id] }, { op: 'block', peer: 'nobody', on: true }, { op: 'place', x: 0, z: 0 }].entries()) {
    expect((await ask(10 + n, m)).ok).toBe(false);
  }
  await ask(20, { op: 'ready', peer: a.id });
  expect(await inspect(forger, a)).toBeNull();
  expect(answers.some((x) => x.op === 'consumer' || x.op === 'talking')).toBe(false);
  await forger.leave();

  // Leaving earshot, measured from the move to the media server confirming the stop.
  const stops: number[] = [];
  for (let i = 0; i < 20; i++) {
    stand(b, room, 5);
    await expect.poll(async () => (await inspect(b, a))!.paused, { interval: 5, timeout: 3000 }).toBe(false);
    await wait(20 + i * 3);
    const moved = performance.now();
    stand(b, room, 21);
    while (!(await inspect(b, a))!.paused) await wait(1);
    stops.push(performance.now() - moved);
  }
  await wait(250);
  const far = await sentDuring(b, a, 1500);
  expect(far).toEqual({ bytes: 0, packets: 0 });
  expect((await probe(a)).talking).toBe(true);
  expect((await probe(b)).speakers).toEqual([]);
  // Even with local loudness turned up, there is nothing to hear.
  expect(await loudest(b, a, 1500)).toBeLessThan(0.001);
  stops.sort((x, y) => x - y);
  console.log(JSON.stringify({ stopMsMedian: stops[10], stopMsWorst: stops.at(-1), mediaServerWorst: room.voice!.slowestStopMs, near, far, heard }));
  expect(stops.at(-1)!).toBeLessThan(100);

  // The speaker's voice level decides how far it carries. A sends real audio throughout.
  const level = async (text: RegExp) => {
    for (let i = 0; i < 3 && !(await a.page.getByRole('button', { name: text }).count()); i++) { await a.page.keyboard.press('KeyB'); await wait(300); }
    await a.page.getByRole('button', { name: text }).waitFor();
  };
  await level(/^Shout/);
  stand(b, room, 34);
  await expect.poll(async () => (await sentDuring(b, a, 400)).packets, { timeout: 5000 }).toBeGreaterThan(3);
  stand(b, room, 41);
  await wait(250);
  expect((await sentDuring(b, a, 700)).packets).toBe(0);
  await level(/^Whisper/);
  stand(b, room, 6);
  await wait(250);
  expect((await sentDuring(b, a, 700)).packets).toBe(0);
  stand(b, room, 2);
  await expect.poll(async () => (await sentDuring(b, a, 400)).packets, { timeout: 5000 }).toBeGreaterThan(3);
  await level(/^Normal/);

  // Coming back works, and so does blocking someone at close range.
  stand(b, room, 10);
  await expect.poll(async () => (await sentDuring(b, a, 400)).packets, { timeout: 5000 }).toBeGreaterThan(3);
  await b.page.getByRole('button', { name: 'Room (3)' }).click();
  await b.page.getByRole('button', { name: 'Mute Asha' }).click();
  await expect.poll(async () => (await inspect(b, a))!.paused).toBe(true);
  await b.page.getByRole('button', { name: 'Unmute Asha' }).click();
  await expect.poll(async () => (await inspect(b, a))!.paused).toBe(false);
  await b.page.getByRole('button', { name: 'Block Asha' }).click();
  await expect.poll(async () => (await inspect(b, a))!.paused).toBe(true);
  await wait(200);
  expect((await sentDuring(b, a, 700)).packets).toBe(0);
  await b.page.screenshot({ path: '../../artifacts/m4-room.png' });
  await b.page.getByRole('button', { name: 'Unblock Asha' }).click();
  await expect.poll(async () => (await inspect(b, a))!.paused).toBe(false);

  // Dropping while near and returning while far away.
  await b.page.getByRole('button', { name: 'Back to game' }).click();
  await b.page.evaluate(() => (window as unknown as Debug).hydverse.drop());
  await expect.poll(() => inspect(b, a), { interval: 5 }).toBeNull();
  stand(b, room, 40);
  await expect.poll(async () => (await probe(b)).state, { timeout: 15_000 }).toBe('ready');
  await wait(500);
  expect(await inspect(b, a)).toBeNull();
  stand(b, room, 5);
  await expect.poll(async () => (await sentDuring(b, a, 400)).packets, { timeout: 10_000 }).toBeGreaterThan(3);

  // Losing window focus releases the talk key.
  await a.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(async () => (await probe(a)).talking).toBe(false);
  await wait(250);
  expect((await sentDuring(b, a, 700)).packets).toBe(0);
  await expect.poll(async () => (await probe(b)).speakers).toEqual([]);
  await a.page.keyboard.up('KeyV');

  // Reporting also blocks, and records names and a reason only.
  await b.page.getByRole('button', { name: 'Room (3)' }).click();
  await b.page.getByRole('button', { name: 'Report Asha' }).click();
  await b.page.getByRole('button', { name: 'Other', exact: true }).click();
  await b.page.getByText('Reported and blocked').waitFor();
  expect(reports).toEqual([{ room: a.code, by: 'Ravi', about: 'Asha', reason: 'Other' }]);

  await a.page.getByRole('button', { name: 'Room (3)' }).click();
  await a.page.getByRole('button', { name: 'Turn off microphone' }).click();
  await expect.poll(async () => (await probe(b)).peers.length).toBe(0);
});

it('keeps the game playable without a microphone, and stops voice if positions go stale', async () => {
  const a = await enter('Asha');
  const b = await enter('Ravi', a.code, false);
  const room = roomOf(a);
  await b.page.getByRole('button', { name: 'Turn on microphone' }).click();
  await expect.poll(async () => (await probe(b)).mic, { timeout: 10_000 }).toBe('denied');
  await b.page.getByRole('button', { name: 'Room (2)' }).click();
  await b.page.getByText('Your browser blocked the microphone').waitFor();
  await b.page.getByRole('button', { name: 'Back to game' }).click();
  await b.page.keyboard.press('KeyF');
  await until('Ravi can still get in a car', () => room.sim.players.get(b.id)!.seat?.name === 'passenger', 10_000);

  // Always-on mode, both in one car: driver to passenger.
  await a.page.keyboard.press('KeyE');
  await until('Asha drives', () => room.sim.players.get(a.id)!.seat?.name === 'driver', 10_000);
  await a.page.getByRole('button', { name: 'Room (2)' }).click();
  await a.page.getByRole('combobox', { name: 'Talk' }).selectOption('open');
  await a.page.getByRole('dialog').getByRole('button', { name: 'Turn on microphone' }).click();
  await expect.poll(async () => (await sentDuring(b, a, 400)).packets, { timeout: 15_000 }).toBeGreaterThan(3);

  // The room loop stops feeding positions.
  const { voice } = room;
  const update = voice!.update.bind(voice);
  const frozen = performance.now();
  voice!.update = () => {};
  await expect.poll(async () => (await inspect(b, a))!.paused, { interval: 5 }).toBe(true);
  const staleMs = performance.now() - frozen;
  voice!.update = update;
  await expect.poll(async () => (await inspect(b, a))!.paused).toBe(false);
  console.log(JSON.stringify({ staleMs }));
  expect(staleMs).toBeLessThan(800);

  // The media program dies. Driving carries on.
  (house as unknown as { worker: { emit(e: string, error: Error): void } }).worker.emit('died', new Error('test'));
  await expect.poll(async () => (await probe(b)).state).toBe('unavailable');
  const at = room.sim.vehicles[0]!.body.translation();
  await a.page.getByRole('button', { name: 'Back to game' }).click();
  await a.page.keyboard.down('KeyW');
  await until('still driving', () => { const t = room.sim.vehicles[0]!.body.translation(); return Math.hypot(t.x - at.x, t.z - at.z) > 3; }, 10_000);
});
