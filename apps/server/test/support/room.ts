import { matchMaker } from '@colyseus/core';
import { afterAll, beforeAll } from 'vitest';
import type { BridgeRoom } from '../../src/room';
import type { RunningServer } from '../../src/server';
import { Bot, boot, request } from './client';

export let server: RunningServer;
export const bots: Bot[] = [];
beforeAll(async () => {
  server = await boot();
});
afterAll(async () => {
  await Promise.allSettled(bots.map((b) => b.leave()));
  await server.close();
});

export const host = async (lag = 0) => track(await Bot.join(server.port, { create: request('Host') }, lag));
export const guest = async (h: Bot, name = 'Friend', lag = 0) => track(await Bot.join(server.port, { code: h.welcome.code, as: request(name) }, lag));
export const track = (b: Bot) => (bots.push(b), b);
export const roomOf = (b: Bot) => matchMaker.getLocalRoomById(b.welcome.code) as BridgeRoom;
export const onServer = (b: Bot) => roomOf(b).sim.players.get(b.id)!;
/** Stands a player beside a vehicle, on the server. */
export function standBeside(b: Bot, vehicle: number, side: number) {
  const v = roomOf(b).sim.vehicles[vehicle]!;
  const t = v.body.translation();
  const reach = v.spec.half[0] + 0.7;
  onServer(b).body.setTranslation({ x: t.x + Math.cos(v.heading) * reach * side, y: v.baseY + 0.9, z: t.z + Math.sin(v.heading) * reach * side }, true);
}
