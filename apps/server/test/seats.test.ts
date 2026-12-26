import { describe, expect, it } from 'vitest';
import { until, wait } from './support/client';
import { guest, host, onServer, roomOf, standBeside } from './support/room';

describe('seats', () => {
  it('gives the driver seat to one of two players who press together', async () => {
    const a = await host();
    const b = await guest(a);
    standBeside(a, 0, 1);
    standBeside(b, 0, -1);
    await wait(200);
    a.press({ interact: true });
    b.press({ interact: true });
    await until('someone is driving', () => roomOf(a).sim.vehicles[0]!.occupants.driver !== null);
    await wait(300);
    const seats = [onServer(a).seat?.name ?? null, onServer(b).seat?.name ?? null].sort();
    expect(seats).toEqual(['driver', null].sort());
  });

  it('carries a passenger and shows both players the same place', async () => {
    const a = await host();
    const b = await guest(a);
    standBeside(a, 0, 1);
    standBeside(b, 0, -1);
    await wait(200);
    a.press({ interact: true });
    await until('a drives', () => a.net.me.seat?.name === 'driver');
    b.press({ ride: true });
    await until('b rides', () => b.net.me.seat?.name === 'passenger');
    const start = { ...b.at };
    a.press({ forward: 1 });
    await wait(2500);
    expect(Math.hypot(b.at.x - start.x, b.at.z - start.z)).toBeGreaterThan(8);
    a.release();
    a.press({ space: true });
    await wait(2500);
    expect(Math.hypot(a.at.x - b.at.x, a.at.z - b.at.z)).toBeLessThan(1.2);
    b.press({ interact: true });
    await until('b gets out', () => b.net.me.seat === null);
    expect(a.net.me.seat?.name).toBe('driver');
  });
});
