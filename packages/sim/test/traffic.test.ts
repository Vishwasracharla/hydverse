import { describe, expect, it } from 'vitest';
import {
  GameSim, IDLE, RoadIndex, SPAWN_AHEAD, SPAWN_BEHIND, TRAFFIC_COUNT, Traffic, TrafficBodies, TrafficRoads, trafficObstacles,
  type Obstacle, type RoadEdge, type RoutePoint, type TileProvider, type TrafficVehicle, type Viewer,
} from '../src';
import { loadMap, mapBuilt } from './support/map';

const road = (way: number, a: string, b: string, points: RoutePoint[], more: Partial<RoadEdge> = {}): RoadEdge =>
  ({ way, a, b, name: null, class: 'tertiary', width: 8, oneway: false, drivable: true, points, ...more });

/** Streets every 150 m, with a wide one-way avenue across the middle and a dead end outside */
function town(): RoadEdge[] {
  const n = 5, gap = 150, edges: RoadEdge[] = [];
  let way = 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const [x, z] = [i * gap, j * gap];
      const avenue = j === 2 ? { class: 'primary', width: 10.5, oneway: true } : {};
      if (i + 1 < n) edges.push(road(way++, `${i},${j}`, `${i + 1},${j}`, [[x, 0, z], [x + gap, 0, z]], avenue));
      if (j + 1 < n) edges.push(road(way++, `${i},${j}`, `${i},${j + 1}`, [[x, 0, z], [x, 0, z + gap]]));
    }
  }
  edges.push(road(way, '0,0', 'end', [[0, 0, 0], [-200, 0, 0]]));
  return edges;
}
const ring = (width: number, more: Partial<RoadEdge> = {}): RoadEdge[] => {
  const p: RoutePoint[] = [[0, 0, 0], [400, 0, 0], [400, 0, 400], [0, 0, 400]];
  return p.map((a, i) => road(i + 1, `${i}`, `${(i + 1) % 4}`, [a, p[(i + 1) % 4]!], { width, oneway: true, class: 'primary', ...more }));
};
const middle: Viewer = { x: 300, z: 300, heading: 0 };
const roadsOf = (edges: RoadEdge[], restrictions?: { from: number; via: string; to: number }[]) => new TrafficRoads({ edges, ...(restrictions ? { restrictions } : {}) });

function touching(a: TrafficVehicle, b: TrafficVehicle): boolean {
  if (Math.hypot(a.x - b.x, a.z - b.z) > 6) return false;
  const circles = (v: TrafficVehicle) => [-1, 0, 1].map((k) => {
    const d = k * (v.halfLength - v.halfWidth);
    return [v.x + Math.sin(v.heading) * d, v.z - Math.cos(v.heading) * d] as const;
  });
  return circles(a).some(([x, z]) => circles(b).some(([u, w]) => Math.hypot(x - u, z - w) < a.halfWidth + b.halfWidth - 0.15));
}
/** Runs traffic and calls back ten times a second. */
function run(t: Traffic, seconds: number, each: () => void, viewers: Viewer[] = [middle], others: Obstacle[] = []): void {
  for (let i = 0; i < seconds * 60; i++) {
    t.step(viewers, others);
    if (i % 6 === 0) each();
  }
}

it('keeps left, stays on the road and follows one-way streets', () => {
  const edges = town();
  const index = new RoadIndex(edges);
  const t = new Traffic(roadsOf(edges), 3);
  t.target = 30;
  t.fill([middle]);
  expect(t.vehicles.length).toBeGreaterThan(20);
  let checked = 0;
  run(t, 120, () => {
    for (const v of t.vehicles) {
      const hit = index.nearest(v.x, 0, v.z)!;
      expect(hit.distance).toBeLessThan(hit.edge.width / 2);
      expect(v.x).toBeGreaterThan(-10); // Never into the dead end
      expect(v.speed).toBeLessThan(13 * 1.13);
      // Between junctions, look at the side of the road and the direction.
      const [i, j] = [((v.x % 150) + 150) % 150, ((v.z % 150) + 150) % 150];
      if (![i, j].some((d) => d > 25 && d < 125)) continue;
      const along = Math.cos(v.heading - hit.heading);
      expect(Math.abs(along)).toBeGreaterThan(0.9);
      const [a] = hit.edge.points as [RoutePoint, RoutePoint];
      const left = (v.x - a[0]) * -Math.cos(v.heading) + (v.z - a[2]) * -Math.sin(v.heading);
      if (hit.edge.oneway) expect(along).toBeGreaterThan(0);
      else expect(left).toBeGreaterThan(0.5);
      checked++;
    }
  });
  expect(checked).toBeGreaterThan(5000);
}, 30000);

it('gives the same result every time', () => {
  const play = () => {
    const t = new Traffic(roadsOf(town()), 11);
    t.target = 20;
    t.fill([middle]);
    run(t, 40, () => {});
    return t.vehicles.map((v) => [v.id, v.x, v.z, v.speed]);
  };
  expect(play()).toEqual(play());
});

it('keeps apart, keeps moving and slows for turns', () => {
  const t = new Traffic(roadsOf(town()), 5);
  t.target = 30;
  t.fill([middle]);
  let [touches, samples, worstTurn, longest] = [0, 0, 0, 0];
  const headings = new Map<number, number>();
  run(t, 240, () => {
    t.vehicles.forEach((v, i) => {
      samples++;
      longest = Math.max(longest, v.still);
      const before = headings.get(v.id);
      if (before !== undefined) worstTurn = Math.max(worstTurn, Math.abs(Math.sin(v.heading - before)) * 10 * v.speed);
      headings.set(v.id, v.heading);
      for (const o of t.vehicles.slice(i + 1)) if (touching(v, o)) touches++;
    });
  });
  expect(samples).toBeGreaterThan(40_000);
  // Rare brushes at junctions are allowed. Lasting overlaps are not.
  expect(touches / samples).toBeLessThan(0.002);
  expect(worstTurn).toBeLessThan(4.5);
  expect(longest).toBeLessThan(45);
});

describe('someone in the way', () => {
  const alone = (width: number, others: Obstacle[], seconds = 40) => {
    const t = new Traffic(roadsOf(ring(width)), 2);
    t.target = 1;
    // Start far from the obstacle, on the first side of the ring.
    const viewer = { x: 0, z: 200, heading: 0 };
    for (let i = 0; i < 400 && !t.vehicles.some((v) => v.z < 5 && v.x < 150 && v.x > 0); i++) {
      t.clear();
      t.fill([viewer]);
    }
    const v = t.vehicles[0]!;
    t.target = 0;
    let closest = Infinity;
    const at = { x: v.x, z: v.z, heading: 0 };
    for (let i = 0; i < seconds * 60; i++) {
      t.step([at], others);
      for (const o of others) closest = Math.min(closest, Math.hypot(v.x - o.x, v.z - o.z));
    }
    return { v, t, closest, at };
  };
  const person: Obstacle = { x: 200, y: 0, z: 0, heading: 0, speed: 0, halfWidth: 0.45, halfLength: 0.45 };
  const parked: Obstacle = { x: 200, y: 0, z: 0, heading: Math.PI / 2, speed: 0, halfWidth: 0.85, halfLength: 1.9 };

  it('stops for a person on a single lane, and drives on afterwards', () => {
    const { v, t, closest, at } = alone(4.5, [person]);
    expect(v.speed).toBe(0);
    expect(v.x).toBeLessThan(200 - v.halfLength - 0.45);
    expect(v.x).toBeGreaterThan(185);
    expect(closest).toBeGreaterThan(v.halfLength + 0.9);
    for (let i = 0; i < 300; i++) t.step([at], []);
    expect(v.x).toBeGreaterThan(205);
  });

  it('stops for someone about to step in front', () => {
    // Walking toward the lane, still half a metre outside it
    const walker = { ...person, x: 200, z: 2.8, heading: 0, speed: 2.4 };
    const t = alone(4.5, [walker], 20);
    expect(t.v.x).toBeLessThan(199);
  });

  it('changes lane round a parked player on a wide road', () => {
    // Blocks whichever lane is used
    for (const z of [-3.5, 0, 3.5]) {
      const { v, closest } = alone(10.5, [{ ...parked, z }], 45);
      expect(v.x > 215 || v.z > 5).toBe(true);
      expect(closest).toBeGreaterThan(1.7);
    }
  });
});

it('obeys turn restrictions', () => {
  const edges = [
    ...ring(7), road(9, '1', 'x', [[400, 0, 0], [700, 0, 0]], { oneway: true }), road(10, 'x', '2', [[700, 0, 0], [700, 0, 400], [400, 0, 400]], { oneway: true }),
  ];
  const visits = (roads: TrafficRoads) => {
    const t = new Traffic(roads, 4);
    t.target = 12;
    // Starts are kept to the left half, so the far road is only reached by turning into it.
    let seen = 0;
    const from: Viewer = { x: 150, z: 200, heading: -Math.PI / 2 };
    for (let i = 0; i < 40 && t.vehicles.length < 12; i++) {
      t.fill([from]);
      for (let k = t.vehicles.length - 1; k >= 0; k--) if (t.vehicles[k]!.x > 390) t.vehicles.splice(k, 1);
    }
    t.target = 0;
    run(t, 60, () => { if (t.vehicles.some((v) => v.x > 450)) seen++; }, [{ x: 400, z: 200, heading: 0 }]);
    return seen;
  };
  expect(visits(roadsOf(edges))).toBeGreaterThan(0);
  expect(visits(roadsOf(edges, [{ from: 1, via: '1', to: 9 }]))).toBe(0);
});

it('appears and leaves out of sight, and keeps to the wanted number', () => {
  const t = new Traffic(roadsOf(town()), 8);
  const at: Viewer = { x: 0, z: 300, heading: Math.PI / 2 };
  const seen = (v: TrafficVehicle) => {
    const d = Math.hypot(v.x - at.x, v.z - at.z);
    const front = Math.cos(Math.atan2(v.x - at.x, at.z - v.z) - at.heading) >= -0.2;
    return d < SPAWN_BEHIND - 1 || (front && d < SPAWN_AHEAD - 1);
  };
  let known = new Map<number, TrafficVehicle>();
  let [came, went] = [0, 0];
  for (const target of [TRAFFIC_COUNT.normal, TRAFFIC_COUNT.light, 0]) {
    t.target = target;
    for (let i = 0; i < 60 * 80; i++) {
      at.x = (at.x + 0.15) % 600;
      if (at.x < 0.15) known = new Map(t.vehicles.map((v) => [v.id, v]));
      t.step([at], []);
      const now = new Map(t.vehicles.map((v) => [v.id, v]));
      if (at.x > 1) {
        for (const [id, v] of now) if (!known.has(id)) { came++; expect(seen(v)).toBe(false); }
        for (const [id, v] of known) if (!now.has(id)) { went++; expect(seen(v)).toBe(false); }
      }
      known = now;
      expect(t.vehicles.length).toBeLessThanOrEqual(TRAFFIC_COUNT.normal);
    }
    if (target) expect(t.vehicles.length).toBeGreaterThan(target * 0.5);
  }
  expect(came).toBeGreaterThan(20);
  expect(went).toBeGreaterThan(20);
  expect(t.vehicles.length).toBeLessThan(5);
});

it('is solid to players, and its bodies go when it does', async () => {
  const floor = new Float32Array([-600, 0, -600, -600, 0, 600, 600, 0, 600, -600, 0, -600, 600, 0, 600, 600, 0, -600]);
  const ground: TileProvider = { tileSize: 1200, bounds: { minX: -1200, minZ: -1200, maxX: 1200, maxZ: 1200 }, solids: (x, z) => (x === 0 && z === 0 ? { floor: floor.map((v, i) => (i % 3 === 1 ? 0 : v * 3)) } : {}) };
  const edges = ring(4.5); // One lane, so it cannot drive round
  const sim = await GameSim.create(ground, new RoadIndex(edges));
  const t = new Traffic(roadsOf(edges), 2);
  const bodies = new TrafficBodies(sim.world);
  t.target = 1;
  t.fill([{ x: 150, z: 100, heading: 0 }]);
  const v = t.vehicles[0]!;
  const empty = sim.world.bodies.len();
  // A car driven straight at the vehicle, which stops for it
  const back = { x: v.x + Math.sin(v.heading) * 30, y: 0, z: v.z - Math.cos(v.heading) * 30, heading: v.heading + Math.PI };
  const car = sim.addVehicle('c', 'car', back);
  sim.seat(sim.addPlayer('p', back), car, 'driver');
  let closest = Infinity;
  for (let i = 0; i < 60 * 6; i++) {
    t.step([{ x: 0, z: 0, heading: 0 }], trafficObstacles(sim));
    bodies.sync(t);
    sim.step(new Map([['p', { ...IDLE, forward: 1 }]]));
    const p = car.body.translation();
    closest = Math.min(closest, Math.hypot(p.x - v.x, p.z - v.z));
    expect(Math.abs(p.y)).toBeLessThan(3);
  }
  expect(v.speed).toBe(0);
  expect(closest).toBeLessThan(v.halfLength + 2.6);
  expect(closest).toBeGreaterThan(v.halfLength + 1.2);
  expect(bodies.size).toBe(1);
  expect(t.clearAhead(v.x - Math.sin(v.heading) * 20, v.z + Math.cos(v.heading) * 20, v.heading, 50)).toBeCloseTo(20 - v.halfLength, 1);
  t.clear();
  bodies.sync(t);
  expect(sim.world.bodies.len()).toBe(empty + 2);
  sim.dispose();
});

it.skipIf(!mapBuilt)('drives the real roads on their surface at a small cost', async () => {
  const { manifest, provider, roads, graph } = loadMap();
  const net = new TrafficRoads(graph, provider.ground);
  const line = manifest.routes.hitec!;
  const sim = await GameSim.create(provider, roads);
  const player = sim.addPlayer('p', { x: line[0]![0], y: line[0]![1], z: line[0]![2], heading: 0 });
  const t = new Traffic(net, 9);
  const bodies = new TrafficBodies(sim.world);
  t.target = TRAFFIC_COUNT.normal;
  const cost: number[] = [];
  let [off, samples, high, near, touches, sum, most] = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 60 * 150; i++) {
    const k = Math.floor(i / 16);
    const [a, b] = [line[k]!, line[k + 1]!];
    const f = (i % 16) / 16;
    const at = { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, z: a[2] + (b[2] - a[2]) * f };
    const viewer = { x: at.x, z: at.z, heading: Math.atan2(b[0] - a[0], a[2] - b[2]) };
    player.body.setTranslation({ ...at, y: at.y + 0.9 }, true);
    if (i % 6 === 0) sim.syncTiles(i === 0);
    const me: Obstacle = { ...at, heading: viewer.heading, speed: 11, halfWidth: 0.85, halfLength: 1.9 };
    if (i === 0) t.fill([viewer], [me]);
    const started = performance.now();
    t.step([viewer], [me]);
    bodies.sync(t);
    cost.push(performance.now() - started);
    sim.world.step();
    if (i % 30 || i < 60) continue;
    sum += t.vehicles.length;
    most = Math.max(most, t.vehicles.length);
    t.vehicles.forEach((v, n) => {
      samples++;
      const hit = roads.nearest(v.x, v.y - v.lift, v.z);
      if (!hit || hit.distance > hit.edge.width / 2) off++;
      for (const o of t.vehicles.slice(n + 1)) if (Math.abs(o.y - v.y) < 2 && touching(v, o)) touches++;
      if (Math.hypot(v.x - at.x, v.z - at.z) > 100) return;
      near++;
      if (Math.abs(sim.clearDistance({ x: v.x, y: v.y + 1.5, z: v.z }, { x: 0, y: -1, z: 0 }, 5) - 1.5) > 0.3) high++;
    });
  }
  cost.sort((a, b) => a - b);
  console.log(`traffic: ${net.links.length} roads, ${(sum / 298).toFixed(1)} vehicles on average, step median ${cost[cost.length >> 1]!.toFixed(3)} ms, p95 ${cost[Math.floor(cost.length * 0.95)]!.toFixed(3)} ms, touching ${touches} of ${samples}`);
  expect(most).toBe(TRAFFIC_COUNT.normal);
  expect(samples).toBeGreaterThan(4000);
  expect(off / samples).toBeLessThan(0.005);
  expect(touches / samples).toBeLessThan(0.005);
  expect(near).toBeGreaterThan(500);
  expect(high / near).toBeLessThan(0.01);
  // A shared machine can be slow, so this is the whole budget and not the usual cost.
  expect(cost[cost.length >> 1]).toBeLessThan(0.5);
  sim.dispose();
}, 60_000);
