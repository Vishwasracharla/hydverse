import { Client } from '@colyseus/sdk';
import { ROOM_NAME } from '@hydverse/protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { BridgeRoom } from '../src/room';
import type { RunningServer } from '../src/server';
import { Bot, boot, request, wait } from './support/client';

let server: RunningServer;
beforeAll(async () => {
  server = await boot({ inviteMinutes: 0.01, maxRooms: 1 });
});
afterAll(() => server.close());

it('expires invites and limits how many rooms are open', async () => {
  const a = await Bot.join(server.port, { create: request('Host') });
  const client = new Client(`http://127.0.0.1:${server.port}`);
  await expect(client.create(ROOM_NAME, request('Second'))).rejects.toThrow(/full/);
  await wait(800);
  await expect(client.joinById(a.welcome.code, request('Late'))).rejects.toThrow(/expired/);
  expect(a.roster).toHaveLength(1);
  await a.leave();
  await wait(300);
  // Counts people in every room together.
  BridgeRoom.config.maxPlayers = 0;
  await expect(client.create(ROOM_NAME, request('Extra'))).rejects.toThrow(/full/);
  BridgeRoom.config.maxPlayers = undefined;
  await wait(100);
  const again = await Bot.join(server.port, { create: request('Next') });
  await again.leave();
});
