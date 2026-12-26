import { describe, expect, it } from 'vitest';
import { GameSim, IDLE, RoadIndex, RouteDriver, type RoadEdge, type RoutePoint } from '../src';
import { loadMap, mapBuilt } from './support/map';

it('road index picks the road on the same level', () => {
  const road = (name: string, points: RoutePoint[]): RoadEdge =>
    ({ way: 1, a: '', b: '', name, class: 'secondary', width: 8, oneway: true, drivable: true, points });
  const index = new RoadIndex([road('Low', [[0, 0, -50], [0, 0, 50]]), road('High', [[-50, 7, 0], [50, 7, 0]])]);
  expect(index.nearest(0, 0, 1)?.edge.name).toBe('Low');
  expect(index.nearest(0, 7, 1)?.edge.name).toBe('High');
  expect(index.nearest(9, 0, 30)?.onRoad).toBe(false);
});

// The compiled map is generated, so these run only after `pnpm map:build`.
describe.skipIf(!mapBuilt)('compiled bridge map', () => {
  it.each(['leaveToMadhapur', 'joinFromMindspace'])('drives the %s slip ramp', async (name) => {
    const { manifest, provider, roads } = loadMap();
    const sim = await GameSim.create(provider, roads);
    const driver = new RouteDriver(manifest.routes[name]!, false);
    const spawn = driver.spawn();
    const v = sim.addVehicle('v', 'car', spawn);
    sim.seat(sim.addPlayer('p', spawn), v, 'driver');
    const names = new Set<string | null | undefined>();
    let top = 0;
    let steps = 0;
    while (!driver.done && steps++ < 60 * 200) {
      const t = v.body.translation();
      sim.step(new Map([['p', IDLE]]), { vehicle: v, input: driver.drive({ x: t.x, z: t.z, heading: v.heading, speed: v.speed }) });
      const hit = roads.nearest(t.x, v.baseY, t.z);
      expect(hit?.onRoad).toBe(true);
      names.add(hit?.edge.name);
      top = Math.max(top, v.baseY);
    }
    expect(driver.done).toBe(true);
    expect(driver.worstError).toBeLessThan(2.5);
    expect(top).toBeGreaterThan(6);
    expect(names).toContain('Durgam Cheruvu Bridge');
    expect(names.size).toBeGreaterThan(1);
  });

  it('pulls a car out of the lake, back to the road', async () => {
    const { manifest, provider, roads } = loadMap();
    const sim = await GameSim.create(provider, roads);
    const spawn = manifest.spawn;
    const v = sim.addVehicle('v', 'car', spawn);
    const p = sim.addPlayer('p', spawn);
    sim.seat(p, v, 'driver');
    v.body.setTranslation({ x: 0, y: 1, z: 250 }, true);
    p.body.setTranslation({ x: 0, y: 1, z: 250 }, true);
    sim.syncTiles(true);
    for (let i = 0; i < 180; i++) sim.step(new Map());
    expect(roads.nearest(v.body.translation().x, v.baseY, v.body.translation().z)?.onRoad).toBe(true);
  });
});
