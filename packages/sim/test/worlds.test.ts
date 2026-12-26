import { expect, it } from 'vitest';
import { GameSim, IDLE, ROOM_VEHICLES, arrival, parkedVehicle } from '../src';
import { loadMap, mapBuilt } from './support/map';

it.skipIf(!mapBuilt)('worlds created together stay separate, and closing one leaves the rest intact', async () => {
  const map = loadMap();
  const make = async () => {
    const sim = await GameSim.create(map.provider, map.roads);
    ROOM_VEHICLES.forEach((k, i) => sim.addVehicle(`${k}-${i}`, k, parkedVehicle(map.manifest.routes.loop!, i)));
    for (const id of ['a', 'b']) sim.addPlayer(id, arrival(map.manifest.routes.loop!, id === 'a' ? 0 : 1));
    return sim;
  };
  const inputs = new Map([['a', { ...IDLE, forward: 1 }], ['b', { ...IDLE }]]);
  // Two rooms can open at the same moment on a server that has just started.
  const [keep, twin] = await Promise.all([make(), make()]);
  keep.players.get('a')!.body.setTranslation({ x: 0, y: 500, z: 0 }, true);
  expect(twin.players.get('a')!.body.translation().y).toBeLessThan(100);
  keep.players.get('a')!.apply(twin.players.get('a')!.state());
  twin.dispose();
  for (let i = 0; i < 6; i++) {
    const other = await make();
    for (let k = 0; k < 120; k++) { other.step(inputs); keep.step(inputs); }
    other.removePlayer('a');
    other.step(inputs);
    other.removePlayer('b');
    other.dispose();
    (globalThis as { gc?: () => void }).gc?.();
    await new Promise((r) => setTimeout(r, 20));
    for (let k = 0; k < 60; k++) keep.step(inputs);
  }
  expect(keep.players.get('a')!.grounded).toBe(true);
  keep.dispose();
}, 30_000);
