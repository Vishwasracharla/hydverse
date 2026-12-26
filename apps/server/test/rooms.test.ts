import { Client } from '@colyseus/sdk';
import { ROOM_NAME } from '@hydverse/protocol';
import { describe, expect, it } from 'vitest';
import { map, request, until, wait } from './support/client';
import { guest, host, server } from './support/room';

describe('private rooms', () => {
  it('two players see each other move', async () => {
    const a = await host();
    const b = await guest(a);
    await until('both listed', () => a.roster.length === 2 && b.roster.length === 2);
    expect(b.roster.map((r) => [r.name, r.host])).toEqual([['Host', true], ['Friend', false]]);
    await until('b sees a', () => b.net.sim.players.has(a.id));
    const before = { ...b.net.sim.players.get(a.id)!.body.translation() };
    a.press({ forward: 1, yaw: 1 });
    await wait(1200);
    a.release();
    await wait(600);
    const seen = b.net.sim.players.get(a.id)!.body.translation();
    expect(Math.hypot(seen.x - before.x, seen.z - before.z)).toBeGreaterThan(1.5);
    expect(Math.hypot(seen.x - a.at.x, seen.z - a.at.z)).toBeLessThan(0.1);
  });

  it('refuses a wrong code, version or map with a readable reason', async () => {
    const a = await host();
    const client = new Client(`http://127.0.0.1:${server.port}`);
    await expect(client.joinById('ABCDEFGH', request('X'))).rejects.toThrow();
    for (const patch of [{ sim: 'old' }, { mapHash: 'old' }, { protocol: 99 }]) {
      await expect(client.joinById(a.welcome.code, request('X', patch))).rejects.toThrow(/Refresh the page/);
    }
    await expect(client.create(ROOM_NAME, request('X', { sim: 'old' }))).rejects.toThrow(/Refresh the page/);
  });

  it('keeps two rooms apart', async () => {
    const a = await host();
    const b = await guest(a);
    const other = await host();
    expect(other.welcome.code).not.toBe(a.welcome.code);
    a.press({ forward: 1 });
    await wait(700);
    a.release();
    expect(other.roster).toHaveLength(1);
    expect([...other.net.sim.players.keys()]).toEqual([other.id]);
    const ids = new Set(other.snaps.flatMap((s) => s.players.map((p) => p[0])));
    expect(ids).toEqual(new Set([other.id]));
    expect(ids.has(a.id) || ids.has(b.id)).toBe(false);
  });

  it('is not listed for strangers', async () => {
    await host();
    const client = new Client(`http://127.0.0.1:${server.port}`);
    await expect(client.join(ROOM_NAME, request('Stranger'))).rejects.toThrow();
  });
});

it('serves only files inside the web folder', async () => {
  const get = (p: string) => fetch(`http://127.0.0.1:${server.port}${p}`).then((r) => r.status);
  expect(await get('/%2e%2e/package.json')).toBe(404);
  expect(await get('/..%2f..%2fserver%2fpackage.json')).toBe(404);
  expect(await get('/health')).toBe(200);
  expect(map.hash).toHaveLength(64);
});
