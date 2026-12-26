import { afterAll, beforeAll, expect, it } from 'vitest';
import { roomCount } from '../src/room';
import type { RunningServer } from '../src/server';
import { Bot, boot, request, until } from './support/client';

let server: RunningServer;
beforeAll(async () => {
  server = await boot({ reconnectSeconds: 0.6 });
});
afterAll(() => server.close());

it('closes a room cleanly after everyone drops, and keeps other rooms running', async () => {
  const other = await Bot.join(server.port, { create: request('Other') });
  for (let i = 0; i < 3; i++) {
    const a = await Bot.join(server.port, { create: request('A') });
    const b = await Bot.join(server.port, { code: a.welcome.code, as: request('B') });
    a.drop();
    b.drop();
  }
  await until('empty rooms closed', () => roomCount() === 1, 8000);
  const seen = other.snaps.at(-1)!.tick;
  await until('other room still runs', () => other.snaps.at(-1)!.tick > seen + 30);
  expect(other.roster).toHaveLength(1);
  await other.leave();
  await until('all closed', () => roomCount() === 0);
});
