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
describe.skipIf(!mapBuilt)('compiled bridge map', { timeout: 60_000 }, () => {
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

  it.each([
    ['bridgeToHitec', 6, 0], ['bioDiversityLevel1', 6, -6], ['bioDiversityLevel2', 12, -6],
    ['bridgeToFinancial', 6, 0], ['ringToShilpa', 12, 0], ['shilpaToRing', 12, 0], ['pjrToRing', 19, 0], ['babukhanBridges', 6, 0],
  ])('drives %s on the right levels', async (name, high, low) => {
    const { manifest, provider, roads } = loadMap();
    const sim = await GameSim.create(provider, roads);
    const driver = new RouteDriver(manifest.routes[name]!, false);
    const spawn = driver.spawn();
    const v = sim.addVehicle('v', 'car', spawn);
    sim.seat(sim.addPlayer('p', spawn), v, 'driver');
    let [top, bottom, steps, lost] = [0, 0, 0, 0];
    while (!driver.done && steps++ < 60 * 500) {
      const t = v.body.translation();
      sim.step(new Map([['p', IDLE]]), { vehicle: v, input: driver.drive({ x: t.x, z: t.z, heading: v.heading, speed: v.speed }) });
      if (!roads.nearest(t.x, v.baseY, t.z)?.onRoad) lost++;
      top = Math.max(top, v.baseY);
      bottom = Math.min(bottom, v.baseY);
    }
    expect(driver.done).toBe(true);
    expect(lost).toBe(0);
    expect(driver.worstError).toBeLessThan(2.5);
    expect(top).toBeGreaterThan(high);
    expect(bottom).toBeLessThanOrEqual(low);
    sim.dispose();
  }, 60_000);

  it('keeps a car in an underpass, and on the road above it', async () => {
    const { manifest, provider, roads } = loadMap();
    const deep = manifest.routes.hitec!.find((p) => p[1] < -6.3)!;
    const sim = await GameSim.create(provider, roads);
    const at = { x: deep[0], y: deep[1], z: deep[2], heading: 0 };
    const below = sim.addVehicle('below', 'car', at);
    sim.addPlayer('p', at);
    for (let i = 0; i < 120; i++) sim.step(new Map());
    expect(below.baseY).toBeCloseTo(deep[1], 0);
    // A crossing road carries on over the covered part.
    const over = roads.nearest(-1355, 0, -900)!;
    expect(over.edge.points.every((p) => p[1] === 0)).toBe(true);
    const above = sim.addVehicle('above', 'car', { x: -1355, y: 0, z: -900, heading: 1.5 });
    for (let i = 0; i < 60; i++) sim.step(new Map());
    expect(above.baseY).toBeGreaterThan(-0.2);
    sim.dispose();
  });

  it('stops a car at an inner corner of the map', async () => {
    const { manifest, provider, roads } = loadMap();
    const size = manifest.tileSize;
    // The Financial District block starts further south than the HITEC City block beside it.
    const held = new Set(manifest.tiles.map((t) => `${t.x},${t.z}`));
    const tile = manifest.tiles.find((t) => t.x === -10 && !held.has(`${t.x},${t.z - 1}`))!;
    const at = { x: (tile.x + 0.5) * size, y: 0, z: tile.z * size + 20, heading: 0 };
    const sim = await GameSim.create(provider, roads);
    const p = sim.addPlayer('p', at);
    for (let i = 0; i < 600; i++) sim.step(new Map([['p', { ...IDLE, forward: 1, sprint: true, yaw: 0 }]]));
    expect(p.body.translation().z).toBeGreaterThan(tile.z * size - 1);
    expect(p.body.translation().y).toBeGreaterThan(0);
    sim.dispose();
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
