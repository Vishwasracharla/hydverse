import { describe, expect, it } from 'vitest';
import { until, wait } from './support/client';
import { guest, host, onServer } from './support/room';

describe('untrusted clients', () => {
  it('cannot move, take seats or speed up with forged messages', async () => {
    const a = await host();
    await wait(300);
    const before = { ...onServer(a).body.translation() };
    for (const [type, message] of [
      ['input', [[1e6, 0, 0, 0, 0, 500, 0, 500]]], ['input', { x: 500, z: 500 }], ['input', [[1e6, 40, 0, 0, 0]]],
      ['position', { x: 500 }], ['seat', { vehicle: 0, name: 'driver' }], ['snap', {}],
    ] as const) a.room.send(type, message);
    await wait(300);
    const after = onServer(a).body.translation();
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(0.05);
    expect(onServer(a).seat).toBeNull();

    // Five times as many forward steps as real time allows.
    let seq = 2_000_000;
    const flood = setInterval(() => a.room.send('input', Array.from({ length: 5 }, () => [++seq, 1, 0, 2, 0])), 1000 / 60);
    const start = performance.now();
    await wait(1500);
    clearInterval(flood);
    const seconds = (performance.now() - start) / 1000;
    const end = onServer(a).body.translation();
    expect(Math.hypot(end.x - after.x, end.z - after.z)).toBeLessThan(6 * seconds * 1.1 + 0.3);
  });

  it('removes a client that keeps sending rubbish', async () => {
    const a = await host();
    const b = await guest(a);
    let closed = 0;
    b.room.onLeave((code) => (closed = code));
    for (let i = 0; i < 30; i++) b.room.send('input', 'rubbish');
    await until('b removed', () => closed !== 0 && a.roster.length === 1, 5000);
  });
});
