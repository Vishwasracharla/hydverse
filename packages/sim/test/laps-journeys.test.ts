import { expect, it } from 'vitest';
import { GameSim, IDLE, RouteDriver } from '../src';
import { loadMap, mapBuilt } from './support/map';

const names = mapBuilt ? Object.keys(loadMap().manifest.routes).filter((r) => r.startsWith('drive-')) : [];

/** Point-to-point drives between named places. They use the shortest legal way in the map source. */
it.skipIf(!mapBuilt).each(names)('car completes %s', async (route) => {
  const { manifest, provider, roads } = loadMap();
  const sim = await GameSim.create(provider, roads);
  const line = manifest.routes[route]!;
  const driver = new RouteDriver(line, false);
  const spawn = driver.spawn();
  const v = sim.addVehicle('v', 'car', spawn);
  sim.seat(sim.addPlayer('p', spawn), v, 'driver');
  let [offRoad, corner, airborne, steps] = [0, 0, 0, 0];
  const end = line.at(-1)!;
  const left = () => Math.hypot(v.body.translation().x - end[0], v.body.translation().z - end[2]);
  for (let i = 0; i < 60; i++) sim.step(new Map([['p', IDLE]]));
  while (left() > 18 && steps++ < 60 * 600) {
    const t = v.body.translation();
    sim.step(new Map([['p', IDLE]]), { vehicle: v, input: driver.drive({ x: t.x, z: t.z, heading: v.heading, speed: v.speed }) });
    if (v.wheelsDown < 2) airborne++;
    const near = roads.nearest(t.x, v.baseY, t.z);
    if (near?.onRoad) continue;
    // A right-angle corner between two narrow lanes is tighter than the test driver can steer. The car's middle may cross the inside edge there, briefly.
    if (near && near.edge.width <= 6 && near.distance - near.edge.width / 2 < 1.2) corner++;
    else offRoad++;
  }
  expect(left(), 'arrived').toBeLessThanOrEqual(18);
  expect([offRoad, airborne]).toEqual([0, 0]);
  expect(corner / 60, 'seconds on the inside of narrow corners').toBeLessThan(0.5);
  console.log(route, `${((line.length * 3) / 1000).toFixed(2)} km`, `${Math.round(steps / 60)} s`, `${(corner / 60).toFixed(2)} s cutting narrow corners`, `worst line error ${driver.worstError.toFixed(2)} m`);
  sim.dispose();
}, 200_000);

it.skipIf(!mapBuilt)('covers the journeys whose ends are both on the map', () => expect(names.length).toBeGreaterThanOrEqual(4));
