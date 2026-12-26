import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, FixedStepper, GameSim, IDLE, MAX_CATCH_UP, PLAYER_CENTRE, RoadIndex, RouteDriver, syntheticRoute, weld,
  type PlayerInput, type RoadEdge, type SolidLayer, type TileProvider,
} from '../src';

const quad = (x0: number, x1: number, z0: number, z1: number, y: number) =>
  [x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0];
const wallX = (x: number, z0: number, z1: number, y0: number, y1: number) =>
  [x, y0, z0, x, y0, z1, x, y1, z1, x, y0, z0, x, y1, z1, x, y1, z0];

/** Four 100 m tiles. Each has a floor; tile 0,0 also holds the given extras. */
function flat(extra: Partial<Record<SolidLayer, number[]>> = {}, missing = new Set<string>()): TileProvider {
  return {
    tileSize: 100,
    bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    solids(tx, tz) {
      if (missing.has(`${tx},${tz}`)) return null;
      const layers: Partial<Record<SolidLayer, Float32Array>> = { floor: new Float32Array(quad(0, 100, 0, 100, 0)) };
      if (tx === 0 && tz === 0) for (const [k, v] of Object.entries(extra)) layers[k as SolidLayer] = new Float32Array(v);
      return layers;
    },
  };
}
const road: RoadEdge = { way: 1, a: '', b: '', name: 'Test', class: 'primary', width: 400, oneway: false, drivable: true, points: [[50, 0, 100], [50, 0, -100]] };
const roads = new RoadIndex([road]);
const at = (x: number, z: number, heading = 0, y = 0) => ({ x, y, z, heading });

async function scene(provider = flat(), start = at(50, 50)) {
  const sim = await GameSim.create(provider, roads);
  const player = sim.addPlayer('p', start);
  const run = (seconds: number, input: Partial<PlayerInput> = {}) => {
    for (let i = 0; i < Math.round(seconds / FIXED_DT); i++) {
      sim.step(new Map([['p', { ...IDLE, ...input, interact: i === 0 && !!input.interact, recover: i === 0 && !!input.recover }]]));
    }
  };
  return { sim, player, run };
}

describe('fixed stepper', () => {
  it.each([30, 60, 144])('runs 60 steps per second at %i FPS', (fps) => {
    const stepper = new FixedStepper();
    let steps = 0;
    for (let i = 0; i < fps * 10; i++) stepper.advance(1 / fps, () => steps++);
    expect(Math.abs(steps - 600)).toBeLessThanOrEqual(1);
  });
  it('clamps catch-up after a background tab', () => {
    const stepper = new FixedStepper();
    let steps = 0;
    stepper.advance(60, () => steps++);
    expect(steps).toBe(Math.round(MAX_CATCH_UP / FIXED_DT));
    expect(stepper.droppedSeconds).toBeCloseTo(60 - MAX_CATCH_UP);
  });
  it('returns the interpolation fraction', () => {
    expect(new FixedStepper().advance(FIXED_DT * 1.5, () => {})).toBeCloseTo(0.5);
  });
});

describe.each(['car', 'bike'] as const)('%s', (kind) => {
  const seated = async (provider?: TileProvider, start = at(50, 90)) => {
    const s = await scene(provider, start);
    const v = s.sim.addVehicle('v', kind, start);
    s.sim.seat(s.player, v, 'driver');
    s.run(0.5);
    return { ...s, v };
  };

  it('drives north, brakes, then reverses', async () => {
    const { v, run } = await seated();
    run(3, { forward: 1 });
    expect(v.speed).toBeGreaterThan(10);
    expect(v.body.translation().z).toBeLessThan(80);
    expect(v.body.translation().x).toBeCloseTo(50, 0);
    run(4, { forward: -1 });
    expect(v.speed).toBeLessThan(-2);
    expect(v.speed).toBeGreaterThan(-7);
  });
  it('turns right toward the east and stays upright at speed', async () => {
    const { v, run } = await seated(undefined, at(-60, 90));
    run(3.5, { forward: 1 });
    run(1.5, { forward: 1, turn: 1 });
    expect(v.heading).toBeGreaterThan(0.3);
    expect(v.wheelsDown).toBeGreaterThanOrEqual(3);
    expect(v.overturned).toBe(0);
    if (kind === 'bike') expect(v.lean).toBeGreaterThan(0.15);
  });
  it('stops on the handbrake', async () => {
    const { v, run } = await seated();
    run(2, { forward: 1 });
    run(3, { space: true });
    expect(Math.abs(v.speed)).toBeLessThan(0.3);
  });
  it('does not pass through a thin barrier at top speed', async () => {
    const barrier = wallX(80, 0, 100, 0, 0.9);
    const { v, run } = await seated(flat({ barrier }), at(20, 50, Math.PI / 2));
    v.body.setLinvel({ x: 36, y: 0, z: 0 }, true);
    let furthest = 0;
    for (let i = 0; i < 180; i++) {
      run(FIXED_DT, { forward: 1 });
      furthest = Math.max(furthest, v.body.translation().x);
    }
    expect(furthest).toBeGreaterThan(75);
    expect(furthest).toBeLessThan(80);
  });
  it('waits at ground that has not loaded', async () => {
    const missing = new Set(['0,-1', '-1,-1']);
    const { v, run } = await seated(flat({}, missing), at(50, 60));
    run(6, { forward: 1 });
    expect(v.body.translation().z).toBeGreaterThan(-0.1);
    expect(v.body.translation().y).toBeGreaterThan(0.3);
    missing.clear();
    run(4, { forward: 1 });
    expect(v.body.translation().z).toBeLessThan(-5);
  });
  it('returns to the last road checkpoint, then the one before', async () => {
    const { v, run } = await seated();
    run(5, { forward: 1 });
    run(3, { space: true });
    const stopped = v.body.translation().z;
    v.body.setTranslation({ x: 50, y: 0.7, z: stopped - 20 }, true);
    run(0.2, { recover: true });
    const first = v.body.translation().z;
    expect(first).toBeGreaterThan(stopped - 5);
    run(0.2, { recover: true });
    expect(v.body.translation().z).toBeGreaterThan(first + 5);
    expect(v.wheelsDown).toBe(4);
  });
  it('rights itself after rolling over', async () => {
    const { v, run } = await seated();
    v.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
    run(6);
    expect(v.overturned).toBe(0);
    expect(v.wheelsDown).toBe(4);
  });
});

describe('seats', () => {
  it('gives each seat to one player', async () => {
    const { sim, player } = await scene();
    const v = sim.addVehicle('v', 'car', at(52, 50));
    const other = sim.addPlayer('q', at(54, 50));
    expect(sim.seat(player, v, 'driver')).toBe(true);
    expect(sim.seat(other, v, 'driver')).toBe(false);
    expect(sim.seat(other, v, 'passenger')).toBe(true);
    sim.removePlayer('p');
    expect(v.occupants).toEqual({ driver: null, passenger: 'q' });
  });
  it('drives from either side and rides on request', async () => {
    const { sim, player, run } = await scene(undefined, at(48.2, 50));
    const v = sim.addVehicle('v', 'car', at(50, 50));
    run(0.3);
    expect(sim.vehicleInReach(player, 'driver')).toBe(v);
    sim.step(new Map([['p', { ...IDLE, ride: true }]]));
    expect(player.seat?.name).toBe('passenger');
    run(0.5, { interact: true });
    expect(player.seat).toBeNull();
    player.body.setTranslation({ x: 40, y: PLAYER_CENTRE, z: 50 }, true);
    expect(sim.vehicleInReach(player, 'driver')).toBeNull();
  });
  it('gets in, refuses to get out while moving, then gets out on the ground', async () => {
    const { sim, player, run } = await scene(undefined, at(51.8, 90));
    const v = sim.addVehicle('v', 'car', at(50, 90));
    run(0.3);
    run(0.1, { interact: true });
    expect(player.seat?.name).toBe('driver');
    run(2, { forward: 1 });
    run(0.05, { interact: true, forward: 1 });
    expect(player.seat).not.toBeNull();
    expect(player.notice?.text).toContain('Stop');
    run(3, { space: true });
    run(0.5, { interact: true });
    expect(player.seat).toBeNull();
    const p = player.body.translation();
    expect(p.y).toBeCloseTo(PLAYER_CENTRE, 1);
    expect(p.x).toBeGreaterThan(v.body.translation().x + 1);
  });
  it('gets out on the other side of a wall, and stays in when boxed in', async () => {
    const right = wallX(51.3, 0, 100, 0, 3);
    const a = await scene(flat({ building: right }));
    const car = a.sim.addVehicle('v', 'car', at(50, 50));
    a.sim.seat(a.player, car, 'driver');
    a.run(0.5);
    a.run(0.3, { interact: true });
    expect(a.player.seat).toBeNull();
    expect(a.player.body.translation().x).toBeLessThan(49);

    const wallZ = (z: number) => [48, 0, z, 52, 0, z, 52, 3, z, 48, 0, z, 52, 3, z, 48, 3, z];
    const box = [...right, ...wallX(48.7, 0, 100, 0, 3), ...wallZ(47.6), ...wallZ(52.4)];
    const b = await scene(flat({ building: box }));
    b.sim.seat(b.player, b.sim.addVehicle('v', 'car', at(50, 50)), 'driver');
    b.run(0.5);
    b.run(0.3, { interact: true });
    expect(b.player.seat).not.toBeNull();
    expect(b.player.notice?.text).toContain('No safe place');
  });
});

describe('walking', () => {
  it('walks, sprints and follows the camera heading', async () => {
    const a = await scene();
    a.run(1);
    a.run(2, { forward: 1, yaw: Math.PI / 2 });
    expect(a.player.body.translation().x).toBeCloseTo(54.8, 0);
    expect(a.player.body.translation().z).toBeCloseTo(50, 1);
    a.run(1, { forward: 1, sprint: true });
    expect(a.player.speed).toBeCloseTo(6, 0);
  });
  it('jumps and lands', async () => {
    const { player, run } = await scene();
    run(1);
    run(0.3, { space: true });
    expect(player.body.translation().y).toBeGreaterThan(PLAYER_CENTRE + 0.4);
    run(1.5);
    expect(player.grounded).toBe(true);
    expect(player.body.translation().y).toBeCloseTo(PLAYER_CENTRE, 1);
  });
  it('is stopped by walls and the map edge', async () => {
    const { player, run } = await scene(flat({ building: wallX(53, 0, 100, 0, 3) }));
    run(0.5);
    run(3, { forward: 1, sprint: true, yaw: Math.PI / 2 });
    expect(player.body.translation().x).toBeLessThan(53);
    run(20, { forward: 1, sprint: true, yaw: Math.PI });
    expect(player.body.translation().z).toBeLessThan(100);
  });
});

it('keeps old ground until it is far away', async () => {
  const wide: TileProvider = { ...flat(), bounds: { minX: 0, maxX: 2000, minZ: 0, maxZ: 100 }, solids: () => ({ floor: new Float32Array(quad(0, 100, 0, 100, 0)) }) };
  const { sim, player, run } = await scene(wide, at(50, 50));
  expect(sim.ready(50, 50)).toBe(true);
  player.body.setTranslation({ x: 350, y: PLAYER_CENTRE, z: 50 }, true);
  run(2);
  expect(sim.ready(50, 50)).toBe(true);
  player.body.setTranslation({ x: 1500, y: PLAYER_CENTRE, z: 50 }, true);
  run(2);
  expect(sim.ready(50, 50)).toBe(false);
  expect(sim.loadedTiles).toBeLessThan(8);
});

it('welds shared corners and drops slivers', () => {
  const { vertices, indices } = weld(new Float32Array([...quad(0, 1, 0, 1, 0), 0, 0, 0, 0, 0, 0, 1, 0, 0]));
  expect(vertices.length / 3).toBe(4);
  expect(indices.length / 3).toBe(2);
});

it('spaces the synthetic route evenly', () => {
  const r = syntheticRoute();
  for (let i = 1; i < r.length; i++) expect(Math.hypot(r[i]![0] - r[i - 1]![0], r[i]![2] - r[i - 1]![2])).toBeCloseTo(3, 1);
  expect(new RouteDriver(r, true).spawn().heading).toBeTypeOf('number');
});
