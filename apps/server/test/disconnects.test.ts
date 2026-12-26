import { Client } from '@colyseus/sdk';
import { describe, expect, it } from 'vitest';
import { Bot, until, wait } from './support/client';
import { guest, host, onServer, roomOf, server, standBeside, track } from './support/room';

describe('disconnects', () => {
  it('brakes and keeps the seat, then lets the driver return', async () => {
    const a = await host();
    const b = await guest(a);
    standBeside(b, 0, 1);
    await wait(150);
    b.press({ interact: true });
    await until('b drives', () => b.net.me.seat?.name === 'driver');
    b.press({ forward: 1 });
    await wait(1200);
    const token = b.room.reconnectionToken;
    b.drop();
    await until('a sees b away', () => a.roster.some((r) => r.name === 'Friend' && r.away));
    expect(onServer(b).seat?.name).toBe('driver');
    const back = track(await Bot.join(server.port, { token }));
    expect(back.id).toBe(b.id);
    await until('seat restored', () => back.net.me.seat?.name === 'driver');
    await until('a sees b back', () => a.roster.every((r) => !r.away));
    back.press({ forward: 1 });
    const speed = () => onServer(back).seat!.vehicle.speed;
    await until('drives again', () => speed() > 3);
  });

  it('frees the seat and refuses the old token after the grace period', async () => {
    const a = await host();
    const b = await guest(a);
    standBeside(b, 0, 1);
    await wait(150);
    b.press({ interact: true });
    await until('b drives', () => b.net.me.seat?.name === 'driver');
    const token = b.room.reconnectionToken;
    b.drop();
    await until('b removed', () => a.roster.length === 1, 5000);
    expect(roomOf(a).sim.vehicles[0]!.occupants.driver).toBeNull();
    await until('a no longer shows b', () => !a.net.sim.players.has(b.id));
    await expect(new Client(`http://127.0.0.1:${server.port}`).reconnect(token)).rejects.toThrow();
  });

  it('hands the room to someone else when the host leaves', async () => {
    const a = await host();
    const b = await guest(a);
    await a.leave();
    await until('b is host', () => b.roster.length === 1 && b.roster[0]!.host);
  });
});
