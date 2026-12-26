import { matchMaker } from '@colyseus/core';
import { Client } from '@colyseus/sdk';
import type { RoomState } from '@hydverse/protocol';
import { afterEach, expect, it } from 'vitest';
import type { BridgeRoom } from '../src/room';
import type { RunningServer } from '../src/server';
import { Bot, boot, map, request, until, wait } from './support/client';

let server: RunningServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});
const pair = async () => {
  const a = await Bot.join(server!.port, { create: request('Host') });
  const b = await Bot.join(server!.port, { code: a.welcome.code, as: request('Friend') });
  const room = matchMaker.getLocalRoomById(a.welcome.code) as BridgeRoom;
  const states: RoomState[] = [];
  b.room.onMessage('state', (s: RoomState) => states.push(s));
  a.room.onMessage('state', () => {});
  return { a, b, room, states };
};

it('lets only the host remove people, who cannot come back', async () => {
  server = await boot();
  const { a, b } = await pair();
  let code = 0;
  b.room.onLeave((c) => (code = c));
  b.room.send('kick', a.id);
  await wait(200);
  expect(a.room.connection.isOpen).toBe(true);
  const token = b.room.reconnectionToken;
  a.room.send('kick', b.id);
  await until('removed', () => code === 4401 && a.roster.length === 1);
  const client = new Client(`http://127.0.0.1:${server.port}`);
  await expect(client.reconnect(token)).rejects.toThrow();
  await expect(client.joinById(a.welcome.code, request('Friend'))).rejects.toThrow(/closed this room/);
  a.room.send('open', true);
  await wait(100);
  const back = await Bot.join(server.port, { code: a.welcome.code, as: request('Friend') });
  await until('back', () => a.roster.length === 2);
  await back.leave();
});

it('runs a group ride set by the host', async () => {
  server = await boot();
  const { a, b, room, states } = await pair();
  const stop = map.route[60]!;
  b.room.send('ride', { x: stop[0], z: stop[2] });
  for (const bad of [{ x: 'here', z: 0 }, { x: 1e9, z: 0 }, 7, { x: NaN, z: 1 }]) a.room.send('ride', bad);
  await wait(200);
  expect(states).toEqual([]);
  a.room.send('ride', { x: stop[0] + 4, z: stop[2] });
  await until('set', () => states.length === 1);
  const ride = states[0]!.ride!;
  expect(Math.hypot(ride.x - stop[0], ride.z - stop[2])).toBeLessThan(8);
  expect(ride.arrived).toEqual([]);
  for (const who of [b, a]) {
    room.sim.players.get(who.id)!.body.setTranslation({ x: ride.x, y: ride.y + 0.95, z: ride.z }, true);
    await until('arrived', () => states.at(-1)!.ride!.arrived.includes(who.id));
  }
  expect(states.at(-1)!.ride!.arrived).toEqual([b.id, a.id]);
  a.room.send('ride', null);
  await until('ended', () => states.at(-1)!.ride === null);
});

it('closes one broken room and keeps the others', async () => {
  const errors: string[] = [];
  server = await boot({ onError: (where, e) => errors.push(`${where}: ${e.message}`) });
  const broken = await pair();
  const fine = await pair();
  let closed = false;
  broken.a.room.onLeave(() => (closed = true));
  broken.room.sim.step = () => { throw new Error('test fault'); };
  await until('closed', () => closed);
  await until('other room started', () => fine.a.snaps.length > 0);
  const tick = fine.a.snaps.at(-1)!.tick;
  await until('other room runs', () => fine.a.snaps.at(-1)!.tick > tick + 30);
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain('test fault');
});

it('warns everyone, refuses new rooms and then stops', async () => {
  server = await boot();
  const { a, b } = await pair();
  let code = 0;
  b.room.onLeave((c) => (code = c));
  const { port } = server;
  const stopping = server.close(1);
  server = null;
  await until('warned', () => b.notices.some((n) => n.includes('restarts')));
  expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(503);
  await expect(new Client(`http://127.0.0.1:${port}`).create('bridge', request('New'))).rejects.toThrow(/restarting/);
  expect(a.room.connection.isOpen).toBe(true);
  await stopping;
  await until('closed', () => code === 4001);
});

it('refuses other sites and repeated attempts, and cleans crash notes', async () => {
  const notes: unknown[] = [];
  server = await boot({ origin: 'https://ride.example.com', joinsPerMinute: 2, proxied: true, onClientError: (n) => notes.push(n) });
  const url = `http://127.0.0.1:${server.port}`;
  const join = (from: string, origin = 'https://ride.example.com') =>
    fetch(`${url}/matchmake/joinById/ABCDEFGH`, { method: 'POST', body: '{}', headers: { origin, 'content-type': 'application/json', 'x-forwarded-for': `9.9.9.9, ${from}` } }).then((r) => r.status);
  expect(await join('1.1.1.1', 'https://evil.example')).toBe(403);
  expect([await join('1.1.1.1'), await join('1.1.1.1'), await join('1.1.1.1')].at(-1)).toBe(429);
  expect(await join('2.2.2.2')).not.toBe(429);
  const note = { message: 'Broke at https://ride.example.com/?join=ABCDEFGH', stack: 'at f (https://ride.example.com/a.js?join=ABCDEFGH:1:2)', build: 'x' };
  expect((await fetch(`${url}/error`, { method: 'POST', body: JSON.stringify(note) })).status).toBe(204);
  expect(JSON.stringify(notes)).toContain('Broke at');
  expect(JSON.stringify(notes)).not.toContain('ABCDEFGH');
  const page = await fetch(`${url}/health`);
  expect(await page.json()).toEqual({ ok: true, build: 'test', voice: false });
});

it('gives everyone the time and weather the host chose, and nobody else can change it', async () => {
  server = await boot();
  const { a, b, states } = await pair();
  b.room.send('sky', { time: 'night', weather: 'rain' });
  for (const bad of [null, 'rain', { time: 'night' }, { time: 'noon', weather: 'snow' }, { time: 'toString', weather: 'clear' }]) a.room.send('sky', bad);
  await wait(200);
  expect(states).toEqual([]);
  a.room.send('sky', { time: 'dusk', weather: 'storm', extra: 1 });
  await until('chosen', () => states.length === 1);
  expect(states[0]!.sky).toEqual({ time: 'dusk', weather: 'storm' });
});
