import { describe, expect, it } from 'vitest';
import {
  GameSim, IDLE, OBJECT_STRIDE, RoadIndex, StreetObjects, objectMesh, type MapManifest, type PlayerInput, type StreetObject, type TileProvider,
} from '../src';
import { loadMap, mapBuilt } from './support/map';

const TREE: StreetObject = { x: 0, y: 1.5, z: -60, turn: 0, half: 0.18, halfHeight: 1.65, halfLength: 0 };
const POST: StreetObject = { ...TREE, half: 0.06 };
const ROCK: StreetObject = { x: 0.4, y: 0.6, z: -60, turn: 0.7, half: 1.4, halfHeight: 0.9, halfLength: 1.1 };

const S = 256;
const floor = new Float32Array([0, 0, 0, 0, 0, S, S, 0, S, 0, 0, 0, S, 0, S, S, 0, 0]);
const flat = (objects: StreetObject[]): TileProvider => ({
  tileSize: S, bounds: { minX: -S, minZ: -S, maxX: S, maxZ: S }, solids: () => ({ floor }),
  objects: (tx, tz) => objects.filter((o) => Math.floor(o.x / S) === tx && Math.floor(o.z / S) === tz),
});
const road = new RoadIndex([{ way: 1, a: 'a', b: 'b', name: null, class: 'primary', width: 12, oneway: false, drivable: true, points: [[0, 0, 200], [0, 0, -200]] }]);

async function run(object: StreetObject, kind: 'car' | 'bike' = 'car') {
  const sim = await GameSim.create(flat([object]), road);
  const at = { x: 0, y: 0, z: 0, heading: 0 };
  const v = sim.addVehicle('v', kind, at);
  const p = sim.addPlayer('p', at);
  sim.seat(p, v, 'driver');
  const step = (seconds: number, input: Partial<PlayerInput> = {}) => {
    for (let i = 0; i < seconds * 60; i++) sim.step(new Map([['p', { ...IDLE, ...input, recover: i === 0 && !!input.recover }]]));
  };
  return { sim, v, p, step };
}

it('reads stored shapes by tile and refuses a damaged file', () => {
  const data = new Int16Array([100, 200, 300, 15708, 50, 60, 70, 1, 2, 3, 0, 5, 6, 0]);
  const manifest = {
    tileSize: 256, tiles: [{ x: 4, z: 4 }, { x: -1, z: 2 }], solids: { file: 'solids.bin', bytes: data.byteLength, counts: [0, 2] },
  } as unknown as MapManifest;
  const objects = new StreetObjects(manifest, data.buffer);
  expect(objects.at(4, 4)).toEqual([]);
  expect(objects.at(9, 9)).toEqual([]);
  expect(objects.at(-1, 2)[0]).toEqual({ x: -255, y: 2, z: 515, turn: 1.5708, half: 0.5, halfHeight: 0.6, halfLength: 0.7 });
  expect(objects.at(-1, 2)[1]!.halfLength).toBe(0);
  expect(() => new StreetObjects(manifest, data.buffer.slice(0, OBJECT_STRIDE * 2))).toThrow(/incomplete/);
});

it('closes every shape, with faces pointing outward', () => {
  for (const o of [TREE, ROCK]) {
    const { vertices: v, indices } = objectMesh([o]);
    const edges = new Map<string, number>();
    let volume = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => { const n = indices[i + k]! * 3; return [v[n]! - o.x, v[n + 1]! - o.y, v[n + 2]! - o.z]; }) as [number[], number[], number[]];
      volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
      for (const [p, q] of [[0, 1], [1, 2], [2, 0]] as const) {
        const [m, n] = [indices[i + p]!, indices[i + q]!];
        edges.set(`${Math.min(m, n)},${Math.max(m, n)}`, (edges.get(`${Math.min(m, n)},${Math.max(m, n)}`) ?? 0) + (m < n ? 1 : -1));
      }
    }
    expect([...edges.values()].every((n) => n === 0)).toBe(true);
    const solid = o.halfLength ? 8 * o.half * o.halfHeight * o.halfLength : 2 * o.halfHeight * o.half ** 2 * 8 * Math.SQRT1_2 / 2;
    expect(volume).toBeCloseTo(solid, 3);
  }
});

describe('hitting street objects', () => {
  it.each([['tree', TREE, 'car'], ['thin post', POST, 'car'], ['rock', ROCK, 'car'], ['tree', TREE, 'bike'], ['thin post', POST, 'bike'], ['rock', ROCK, 'bike']] as const)(
    'a %s stops a full-speed %s', async (_, object, kind) => {
      const { sim, v, step } = await run(object, kind);
      v.body.setLinvel({ x: 0, y: 0, z: -34 }, true);
      let through = 0;
      for (let i = 0; i < 60 * 6; i++) {
        step(1 / 60, { forward: 1 });
        const t = v.body.translation();
        expect(Math.abs(t.y)).toBeLessThan(4);
        // The middle of the vehicle must never be inside the object.
        if (Math.hypot(t.x - object.x, t.z - object.z) < object.half) through++;
      }
      expect(through).toBe(0);
      sim.dispose();
    });

  it('lets a stuck car return to the road with one key', async () => {
    const { sim, v, step } = await run(TREE);
    step(1);
    v.place(0, 0, -57.9, 0);
    step(2, { forward: 1 });
    const stuck = v.body.translation();
    expect(stuck.z).toBeGreaterThan(-58.6);
    step(1, { recover: true });
    const back = v.body.translation();
    expect(Math.hypot(back.x - stuck.x, back.z - stuck.z)).toBeGreaterThan(3);
    const from = back.z;
    expect(v.wheelsDown).toBe(4);
    step(2, { forward: 1 });
    expect(Math.abs(v.body.translation().z - from)).toBeGreaterThan(4);
    sim.dispose();
  });

  it('a person walks around it, and it leaves the camera free', async () => {
    const { sim, p, v } = await run(TREE);
    sim.setSeat(p, null);
    p.body.setTranslation({ x: 0, y: 0.9, z: -57 }, true);
    let closest = Infinity;
    for (let i = 0; i < 180; i++) {
      sim.step(new Map([['p', { ...IDLE, forward: 1 }]]));
      const t = p.body.translation();
      closest = Math.min(closest, Math.hypot(t.x - TREE.x, t.z - TREE.z));
    }
    // Reaches the trunk, then slides around it.
    expect(closest).toBeLessThan(0.6);
    expect(closest).toBeGreaterThan(TREE.half + 0.27);
    expect(sim.clearDistance({ x: 0, y: 1, z: -55 }, { x: 0, y: 0, z: -1 }, 9, v)).toBe(9);
    sim.dispose();
  });

  it('drops the shapes with their tile', async () => {
    const { sim, p } = await run(TREE);
    const before = sim.world.colliders.len();
    sim.setSeat(p, null);
    p.body.setTranslation({ x: 5000, y: 5, z: 5000 }, true);
    sim.syncTiles(true);
    // Four tiles of floor and one of objects
    expect(sim.world.colliders.len()).toBe(before - 5);
    sim.dispose();
  });
});

describe.skipIf(!mapBuilt)('street objects of the compiled map', { timeout: 60_000 }, () => {
  const map = mapBuilt ? loadMap() : null!;
  /** Distance from a flat line piece to the outline of a shape, and whether their heights meet. */
  const meets = (o: StreetObject, y: number) => o.y + o.halfHeight > y - 1 && o.y - o.halfHeight < y + 4;
  const distance = (o: StreetObject, a: readonly number[], b: readonly number[]) => {
    const [c, s] = [Math.cos(o.turn), Math.sin(o.turn)];
    const local = (p: readonly number[]) => { const [x, z] = [p[0]! - o.x, p[2]! - o.z]; return [x * c - z * s, x * s + z * c] as const; };
    const [p, q] = [local(a), local(b)];
    const [hx, hz] = o.halfLength ? [o.half, o.halfLength] : [0, 0];
    let best = Infinity;
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.25));
    for (let i = 0; i <= n; i++) {
      const [x, z] = [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n];
      best = Math.min(best, Math.hypot(Math.max(0, Math.abs(x) - hx), Math.max(0, Math.abs(z) - hz)));
    }
    return best - (o.halfLength ? 0 : o.half);
  };
  const all = () => map.manifest.tiles.flatMap((t) => map.objects!.at(t.x, t.z));
  /** Objects near each piece of a line, by a coarse grid */
  const grid = (list: StreetObject[]) => {
    const cells = new Map<string, StreetObject[]>();
    for (const o of list) {
      const key = `${Math.floor(o.x / 32)},${Math.floor(o.z / 32)}`;
      cells.set(key, [...(cells.get(key) ?? []), o]);
    }
    return (a: readonly number[], b: readonly number[], reach: number) => {
      const out: StreetObject[] = [];
      const c = (v: number) => Math.floor(v / 32);
      for (let x = c(Math.min(a[0]!, b[0]!) - reach); x <= c(Math.max(a[0]!, b[0]!) + reach); x++) {
        for (let z = c(Math.min(a[2]!, b[2]!) - reach); z <= c(Math.max(a[2]!, b[2]!) + reach); z++) out.push(...(cells.get(`${x},${z}`) ?? []));
      }
      return out;
    };
  };

  it('has shapes, and stores each in its own tile', () => {
    const { manifest, objects } = map;
    expect(all().length).toBeGreaterThan(20_000);
    for (const t of manifest.tiles) for (const o of objects!.at(t.x, t.z)) {
      expect(Math.max(Math.abs(o.x - (t.x + 0.5) * 256), Math.abs(o.z - (t.z + 0.5) * 256))).toBeLessThan(128.01);
    }
  });

  it('keeps every named route clear', () => {
    const near = grid(all());
    const blocked: string[] = [];
    for (const [name, line] of Object.entries(map.manifest.routes)) {
      for (let i = 0; i + 1 < line.length; i++) {
        for (const o of near(line[i]!, line[i + 1]!, 6)) {
          // Half a car and half a metre to spare
          if (meets(o, line[i]![1]) && distance(o, line[i]!, line[i + 1]!) < 1.4) blocked.push(`${name} ${o.x.toFixed(1)} ${o.z.toFixed(1)}`);
        }
      }
    }
    expect(blocked).toEqual([]);
  });

  it('keeps every drivable road clear across its whole width', () => {
    const near = grid(all());
    const blocked: string[] = [];
    let pieces = 0;
    for (const e of map.graph.edges.filter((x) => x.drivable)) {
      for (let i = 0; i + 1 < e.points.length; i++) {
        const [a, b] = [e.points[i]!, e.points[i + 1]!];
        pieces++;
        for (const o of near(a, b, e.width / 2 + 4)) {
          const l = (b[0] - a[0]) ** 2 + (b[2] - a[2]) ** 2 || 1;
          const t = ((o.x - a[0]) * (b[0] - a[0]) + (o.z - a[2]) * (b[2] - a[2])) / l;
          // Past the end of a road the surface stops square, so only compare beside it.
          if (t < 0 || t > 1) continue;
          const [x, z] = [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t];
          const edge = map.provider.ground(x, z);
          const onGround = Math.abs(a[1] - map.provider.ground(a[0], a[2])) < 0.1 && Math.abs(b[1] - map.provider.ground(b[0], b[2])) < 0.1;
          const y = onGround ? edge : a[1] + (b[1] - a[1]) * t;
          if (meets(o, y) && distance(o, a, b) < e.width / 2) blocked.push(`${e.class} ${e.way} ${o.x.toFixed(1)} ${o.z.toFixed(1)} ${distance(o, a, b).toFixed(2)} of ${e.width / 2}`);
        }
      }
    }
    expect(pieces).toBeGreaterThan(10_000);
    expect(blocked).toEqual([]);
  });
});
