import { describe, expect, it } from 'vitest';
import { until, wait } from './support/client';
import { guest, host, roomOf, standBeside } from './support/room';

describe('with a 100 ms round trip', () => {
  it('drives smoothly, agrees with the server, and shows a friend a smooth vehicle', async () => {
    const a = await host(50);
    const b = await guest(a, 'Friend', 50);
    standBeside(a, 0, 1);
    await wait(400);
    a.press({ interact: true });
    await until('a drives', () => a.net.me.seat?.name === 'driver');
    await wait(300);
    a.worstJump = 0;
    a.press({ forward: 1 });
    const began = performance.now();
    await until('responds at once', () => a.net.me.seat!.vehicle.speed > 0.2, 1000);
    const response = performance.now() - began;
    const remote = b.net.sim.vehicles[0]!;
    let worstStep = 0;
    let last = { ...remote.body.translation() };
    for (let i = 0; i < 190; i++) {
      if (i === 90) a.press({ turn: 0.4 });
      if (i === 120) a.press({ turn: 0 });
      await wait(16);
      const t = remote.body.translation();
      worstStep = Math.max(worstStep, Math.hypot(t.x - last.x, t.z - last.z));
      last = { ...t };
    }
    const top = a.net.me.seat!.vehicle.speed;
    a.release();
    a.press({ space: true });
    await wait(2500);
    const mine = a.net.me.seat!.vehicle.body.translation();
    const truth = roomOf(a).sim.vehicles[0]!.body.translation();
    const friend = remote.body.translation();
    console.log(JSON.stringify({ response, latency: a.net.latency, corrections: a.net.corrections, worstJump: a.worstJump, worstStep, top }));
    expect(response).toBeLessThan(80);
    expect(a.net.latency).toBeGreaterThan(95);
    expect(top).toBeGreaterThan(8);
    expect(a.worstJump).toBeLessThan(0.15);
    expect(worstStep).toBeLessThan((top / 60) * 4 + 0.1);
    expect(Math.hypot(mine.x - truth.x, mine.z - truth.z)).toBeLessThan(0.1);
    expect(Math.hypot(friend.x - truth.x, friend.z - truth.z)).toBeLessThan(0.1);
  });
});
