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
      top = Math.max(top, v.baseY - provider.ground(t.x, t.z));
    }
    expect(driver.done).toBe(true);
    expect(driver.worstError).toBeLessThan(2.5);
    expect(top).toBeGreaterThan(5);
    expect(names).toContain('Durgam Cheruvu Bridge');
    expect(names.size).toBeGreaterThan(1);
  });

  // Heights above the natural ground.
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
      const above = v.baseY - provider.ground(t.x, t.z);
      top = Math.max(top, above);
      bottom = Math.min(bottom, above);
    }
    expect(driver.done).toBe(true);
    expect(lost).toBe(0);
    expect(driver.worstError).toBeLessThan(2.5);
    expect(top).toBeGreaterThan(high);
    expect(bottom).toBeLessThanOrEqual(low + 0.3);
    sim.dispose();
  }, 60_000);

  it('keeps a car in an underpass, and on the road above it', async () => {
    const { manifest, provider, roads } = loadMap();
    const deep = manifest.routes.hitec!.find((p) => p[1] - provider.ground(p[0], p[2]) < -6.2)!;
    const sim = await GameSim.create(provider, roads);
    const at = { x: deep[0], y: deep[1], z: deep[2], heading: 0 };
    const below = sim.addVehicle('below', 'car', at);
    sim.addPlayer('p', at);
    for (let i = 0; i < 120; i++) sim.step(new Map());
    expect(below.baseY).toBeCloseTo(deep[1], 0);
    // A crossing road carries on over the covered part.
    const over = roads.nearest(-1355, provider.ground(-1355, -900), -900)!;
    expect(over.edge.points.every((p) => Math.abs(p[1] - provider.ground(p[0], p[2])) < 0.05)).toBe(true);
    const above = sim.addVehicle('above', 'car', { x: -1355, y: provider.ground(-1355, -900), z: -900, heading: 1.5 });
    for (let i = 0; i < 60; i++) sim.step(new Map());
    expect(above.baseY).toBeGreaterThan(provider.ground(-1355, -900) - 0.3);
    sim.dispose();
  });

  it('stops a car at an inner corner of the map', async () => {
    const { manifest, provider, roads } = loadMap();
    const size = manifest.tileSize;
    // The Financial District block starts further south than the HITEC City block beside it.
    const held = new Set(manifest.tiles.map((t) => `${t.x},${t.z}`));
    const tile = manifest.tiles.find((t) => t.x === -10 && !held.has(`${t.x},${t.z - 1}`))!;
    const [ax, az] = [(tile.x + 0.5) * size, tile.z * size + 20];
    const at = { x: ax, y: provider.ground(ax, az), z: az, heading: 0 };
    const sim = await GameSim.create(provider, roads);
    const p = sim.addPlayer('p', at);
    for (let i = 0; i < 600; i++) sim.step(new Map([['p', { ...IDLE, forward: 1, sprint: true, yaw: 0 }]]));
    expect(p.body.translation().z).toBeGreaterThan(tile.z * size - 1);
    const end = p.body.translation();
    expect(end.y).toBeGreaterThan(provider.ground(end.x, end.z));
    sim.dispose();
  });

  it('stores the same ground that vehicles drive on', () => {
    const { manifest, provider } = loadMap();
    let [worst, seen, low, high] = [0, 0, 0, 0];
    for (const t of manifest.tiles.filter((_, i) => i % 40 === 0)) {
      const p = provider.solids(t.x, t.z)!.floor!;
      for (let i = 0; i < p.length; i += 9) {
        // The middle of each triangle, where a different split of the grid would show.
        const mid = (k: number) => (p[i + k]! + p[i + 3 + k]! + p[i + 6 + k]!) / 3;
        const at = provider.ground(mid(0) + t.x * manifest.tileSize, mid(2) + t.z * manifest.tileSize);
        worst = Math.max(worst, Math.abs(at - mid(1)));
        [low, high] = [Math.min(low, at), Math.max(high, at)];
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(5000);
    expect(worst).toBeLessThan(0.01);
    expect(high - low).toBeGreaterThan(40);
  });

  it('holds a parked car on the steepest main road, and lets it climb', async () => {
    const { manifest, provider, roads } = loadMap();
    const line = manifest.routes.loop!;
    const lift = (p: readonly number[]) => p[1]! - provider.ground(p[0]!, p[2]!);
    let best = 0;
    for (let i = 0; i + 14 < line.length; i++) {
      if (Math.abs(lift(line[i]!)) < 0.2 && Math.abs(lift(line[i + 14]!)) < 0.2 && line[i + 14]![1] - line[i]![1] > line[best + 14]![1] - line[best]![1]) best = i;
    }
    const [a, b] = [line[best]!, line[best + 1]!];
    expect((line[best + 14]![1] - a[1]) / 42).toBeGreaterThan(0.03);
    const sim = await GameSim.create(provider, roads);
    const at = { x: a[0], y: a[1], z: a[2], heading: Math.atan2(b[0] - a[0], -(b[2] - a[2])) };
    const v = sim.addVehicle('v', 'car', at);
    sim.seat(sim.addPlayer('p', at), v, 'driver');
    for (let i = 0; i < 120; i++) sim.step(new Map([['p', IDLE]]));
    const still = v.body.translation();
    for (let i = 0; i < 600; i++) sim.step(new Map([['p', IDLE]]));
    const after = v.body.translation();
    expect(Math.hypot(after.x - still.x, after.z - still.z)).toBeLessThan(0.3);
    for (let i = 0; i < 180; i++) sim.step(new Map([['p', { ...IDLE, forward: 1 }]]));
    expect(v.speed).toBeGreaterThan(7);
    sim.dispose();
  });

  it('pulls a car out of the lake, back to the road', async () => {
    const { manifest, provider, roads } = loadMap();
    const sim = await GameSim.create(provider, roads);
    const spawn = manifest.spawn;
    const v = sim.addVehicle('v', 'car', spawn);
    const p = sim.addPlayer('p', spawn);
    sim.seat(p, v, 'driver');
    v.body.setTranslation({ x: 0, y: provider.ground(0, 250) + 1, z: 250 }, true);
    p.body.setTranslation({ x: 0, y: provider.ground(0, 250) + 1, z: 250 }, true);
    sim.syncTiles(true);
    for (let i = 0; i < 180; i++) sim.step(new Map());
    expect(roads.nearest(v.body.translation().x, v.baseY, v.body.translation().z)?.onRoad).toBe(true);
  });
});
