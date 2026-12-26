import { FIXED_DT } from './fixedStep';
import type { RoadEdge, RoadGraph } from './mapData';

/** Other road users. Pure logic: it knows roads and moving outlines, and nothing about physics or drawing. */
export type TrafficLevel = 'off' | 'light' | 'normal';
/** Vehicles kept around the player */
export const TRAFFIC_COUNT: Record<TrafficLevel, number> = { off: 0, light: 14, normal: 30 };

export interface TrafficModel {
  id: 'compact' | 'sedan' | 'suv' | 'auto' | 'bike';
  /** Half width, half height and half length */
  half: readonly [number, number, number];
  /** Half the distance between the axles */
  axle: number;
  /** Metres per second it never exceeds */
  top: number;
  acceleration: number;
  /** Share of all traffic */
  share: number;
}
export const TRAFFIC_MODELS: readonly TrafficModel[] = [
  { id: 'compact', half: [0.8, 0.65, 1.63], axle: 1.1, top: 18, acceleration: 1.8, share: 0.26 },
  { id: 'sedan', half: [0.97, 0.67, 2.18], axle: 1.35, top: 20, acceleration: 2, share: 0.17 },
  { id: 'suv', half: [1.03, 0.86, 2.3], axle: 1.4, top: 20, acceleration: 1.9, share: 0.14 },
  { id: 'auto', half: [0.75, 0.84, 1.33], axle: 0.9, top: 11, acceleration: 1.3, share: 0.25 },
  { id: 'bike', half: [0.36, 0.75, 1.02], axle: 0.65, top: 16, acceleration: 2.4, share: 0.18 },
];

/** Usual speed in metres per second, and which road goes first at a junction. Other classes carry no traffic. */
const CLASSES: Record<string, { speed: number; rank: number; weight: number }> = {
  motorway: { speed: 17, rank: 5, weight: 6 }, trunk: { speed: 15, rank: 5, weight: 6 }, primary: { speed: 13, rank: 4, weight: 6 },
  secondary: { speed: 11.5, rank: 3, weight: 5 }, tertiary: { speed: 9.5, rank: 2, weight: 3 },
  motorway_link: { speed: 10, rank: 2, weight: 2 }, primary_link: { speed: 8, rank: 2, weight: 1.5 }, secondary_link: { speed: 8, rank: 2, weight: 1.5 }, tertiary_link: { speed: 7.5, rank: 1, weight: 1 },
  unclassified: { speed: 8, rank: 1, weight: 0.8 }, residential: { speed: 6.5, rank: 0, weight: 0.5 },
};
/** Two vehicles must be able to pass on a two-way road. */
const TWO_WAY_WIDTH = 5.5;
const LANE = 3.2;
const LANE_MOST = 3.5;
/** A sharper turn than this is a U-turn, which traffic never makes at a node. */
const U_TURN = 2.5;
const CELL = 64;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** One direction of one road */
interface Link {
  id: number;
  way: number;
  from: string;
  to: string;
  points: readonly (readonly [number, number, number])[];
  /** Distance along the road at each point */
  along: number[];
  length: number;
  width: number;
  lanes: number;
  laneWidth: number;
  oneway: boolean;
  speed: number;
  rank: number;
  weight: number;
  /** True when the road lies on the ground, so its height comes from there */
  flat: boolean;
  /** Direction of travel at both ends */
  start: number;
  end: number;
  next: Link[];
}

/** Lane centre, in metres to the left of the road's centre line. Lane 0 is beside the kerb. */
function laneOffset(l: Link, lane: number): number {
  return l.oneway ? ((l.lanes - 1) / 2 - lane) * l.laneWidth : (l.lanes - 1 - lane + 0.5) * l.laneWidth;
}

type Ground = (x: number, z: number) => number;

/** Directed roads that traffic may use, without dead ends. */
export class TrafficRoads {
  readonly links: Link[] = [];
  /** Nodes where at least three roads meet, and the width of the widest */
  readonly junctions = new Map<string, number>();
  private readonly cells = new Map<string, { link: Link; along: number }[]>();

  constructor(graph: Pick<RoadGraph, 'edges' | 'restrictions'>, readonly ground: Ground | null = null) {
    let links: Link[] = [];
    const meets = new Map<string, { roads: number; width: number }>();
    for (const e of graph.edges) {
      const kind = CLASSES[e.class];
      if (!kind || !e.drivable || e.points.length < 2 || (!e.oneway && e.width < TWO_WAY_WIDTH)) continue;
      for (const node of [e.a, e.b]) {
        const m = meets.get(node) ?? { roads: 0, width: 0 };
        meets.set(node, { roads: m.roads + 1, width: Math.max(m.width, e.width) });
      }
      links.push(this.link(e, kind, false, links.length));
      if (!e.oneway) links.push(this.link(e, kind, true, links.length));
    }
    for (const [node, { roads, width }] of meets) if (roads > 2) this.junctions.set(node, width);
    const banned = new Set(graph.restrictions?.map((r) => `${r.from},${r.via},${r.to}`));
    const from = new Map<string, Link[]>();
    for (const l of links) from.set(l.from, [...(from.get(l.from) ?? []), l]);
    for (const l of links) {
      l.next = (from.get(l.to) ?? []).filter((n) => n.to !== l.from && Math.abs(wrap(n.start - l.end)) < U_TURN && !banned.has(`${l.way},${l.to},${n.way}`));
    }
    // Dead ends and roads that leave the map are left out, so nothing ever has to turn round.
    for (;;) {
      const kept = links.filter((l) => l.next.length);
      if (kept.length === links.length) break;
      const alive = new Set(kept);
      for (const l of kept) l.next = l.next.filter((n) => alive.has(n));
      links = kept;
    }
    this.links = links;
    for (const link of links) {
      for (let along = Math.min(8, link.length / 2); along < link.length; along += CELL / 2) {
        const [x, z] = pointAt(link, along);
        const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
        const cell = this.cells.get(key);
        if (cell) cell.push({ link, along });
        else this.cells.set(key, [{ link, along }]);
      }
    }
  }

  private link(e: RoadEdge, kind: { speed: number; rank: number; weight: number }, back: boolean, id: number): Link {
    const points = back ? [...e.points].reverse() : e.points;
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![2] - points[i - 1]![2]));
    const side = e.oneway ? e.width : e.width / 2;
    const lanes = clamp(Math.floor(side / LANE), 1, 3);
    const heading = (i: number) => Math.atan2(points[i + 1]![0] - points[i]![0], -(points[i + 1]![2] - points[i]![2]));
    return {
      id, way: e.way, from: back ? e.b : e.a, to: back ? e.a : e.b, points, along, length: along.at(-1)!, width: e.width, lanes, laneWidth: Math.min(LANE_MOST, side / lanes),
      oneway: e.oneway, ...kind, flat: !!this.ground && e.points.every(([x, y, z]) => Math.abs(this.ground!(x, z) - y) < 0.1),
      start: heading(0), end: heading(points.length - 2), next: [],
    };
  }

  /** Places on roads near a point */
  near(x: number, z: number): readonly { link: Link; along: number }[] {
    return this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? [];
  }
}

/** Centre-line position and direction */
function pointAt(l: Link, along: number): [x: number, z: number, y: number, dx: number, dz: number] {
  let i = 0;
  while (i + 2 < l.points.length && l.along[i + 1]! < along) i++;
  const [a, b] = [l.points[i]!, l.points[i + 1]!];
  const d = l.along[i + 1]! - l.along[i]! || 1;
  const t = clamp((along - l.along[i]!) / d, 0, 1);
  return [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / d, (b[2] - a[2]) / d];
}

interface PathPoint { x: number; y: number; z: number; s: number; /** Speed that is safe here */ v: number }
/** A junction on the way. Vehicles wait at `stop` until they may cross. */
interface Crossing { node: string; stop: number; out: number; from: Link; to: Link; granted: boolean }
interface Stretch { link: Link; lane: number; from: number; to: number; /** Distance along the link at `from` */ along: number }

/** Anything traffic must not hit: players on foot and in vehicles */
export interface Obstacle { x: number; y: number; z: number; heading: number; speed: number; halfWidth: number; halfLength: number }
export interface Viewer { x: number; z: number; /** Where they look */ heading: number }

export class TrafficVehicle implements Obstacle {
  x = 0;
  y = 0;
  z = 0;
  heading = 0;
  /** Nose up is positive */
  pitch = 0;
  speed = 0;
  braking = false;
  readonly halfWidth: number;
  readonly halfLength: number;
  /** Seconds without moving */
  still = 0;
  /** Distance travelled along the path */
  s = 0;
  path: PathPoint[] = [];
  at = 0;
  crossings: Crossing[] = [];
  stretches: Stretch[] = [];
  /** The road after the last one planned */
  then!: Link;
  /** Metres between the mapped height and the real surface, which only the physics knows */
  lift = 0;
  /** Another vehicle it stopped waiting for, and for how much longer */
  past: { who: TrafficVehicle; for: number } | null = null;
  gap = Infinity;
  gapSpeed = 0;
  blocker: Obstacle | null = null;

  constructor(readonly id: number, readonly model: TrafficModel, /** Personal pace */ readonly pace: number) {
    [this.halfWidth, , this.halfLength] = model.half;
  }
}

/** Small repeatable random numbers */
function randoms(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAN = 75;
const LATERAL = 2.2;
const BRAKE = 2.2;
const HARD_BRAKE = 8;
const STAND_GAP = 1.8;
/** Left in front of a parked player, so there is room to steer round */
const PARKED_GAP = 6;
const HEADWAY = 1.2;
/** Vehicles look around every third step, in turns. */
const SENSE_EVERY = 3;
/** Seconds before someone at a side road is let in */
const PATIENCE = 8;

/** Appearing is allowed this far away in view, and this far away behind the viewer. */
export const SPAWN_AHEAD = 230;
export const SPAWN_BEHIND = 90;
const SPAWN_MOST = 310;
const DROP = 350;
const DROP_BEHIND = 170;

export class Traffic {
  readonly vehicles: TrafficVehicle[] = [];
  /** How many vehicles to keep around the viewers */
  target = 0;
  private readonly random: () => number;
  private tick = 0;
  private made = 0;
  private others: readonly Obstacle[] = [];

  constructor(private readonly roads: TrafficRoads, seed = 1) {
    this.random = randoms(seed);
  }

  /** Advances one fixed step. */
  step(viewers: readonly Viewer[], others: readonly Obstacle[]): void {
    this.tick++;
    this.others = others;
    if (this.tick % 15 === 0) this.populate(viewers);
    for (const v of this.vehicles) {
      if ((this.tick + v.id) % SENSE_EVERY === 0) this.look(v);
      this.move(v);
    }
  }

  /** Fills the streets at once, for a scene nobody has seen yet. */
  fill(viewers: readonly Viewer[], others: readonly Obstacle[] = []): void {
    this.others = others;
    for (let i = 0; i < 400 && this.vehicles.length < this.target; i++) this.spawn(viewers, 35);
  }

  clear(): void {
    this.vehicles.length = 0;
  }

  /** Free metres straight ahead of a scripted driver */
  clearAhead(x: number, z: number, heading: number, most: number): number {
    const [fx, fz] = [Math.sin(heading), -Math.cos(heading)];
    let best = most;
    for (const v of this.vehicles) {
      const ahead = (v.x - x) * fx + (v.z - z) * fz;
      if (ahead > 0 && Math.abs((v.z - z) * fx - (v.x - x) * fz) < v.halfWidth + 1.2) best = Math.min(best, ahead - v.halfLength);
    }
    return best;
  }

  // ---- population ----

  private hidden(viewers: readonly Viewer[], x: number, z: number, ahead: number, behind: number): boolean {
    return viewers.every((w) => {
      const d = Math.hypot(x - w.x, z - w.z);
      return d > ahead || (d > behind && Math.cos(Math.atan2(x - w.x, -(z - w.z)) - w.heading) < -0.2);
    });
  }

  private populate(viewers: readonly Viewer[]): void {
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i]!;
      const far = this.hidden(viewers, v.x, v.z, DROP, DROP_BEHIND);
      const jammed = v.still > 20 && this.hidden(viewers, v.x, v.z, SPAWN_AHEAD, SPAWN_BEHIND);
      if (far || jammed || (this.vehicles.length > this.target && this.hidden(viewers, v.x, v.z, SPAWN_AHEAD, SPAWN_BEHIND))) this.vehicles.splice(i, 1);
    }
    for (let i = 0; i < 10 && this.vehicles.length < this.target; i++) this.spawn(viewers, null);
  }

  /** Tries one random place. With `near`, being seen does not matter beyond that distance. */
  private spawn(viewers: readonly Viewer[], near: number | null): void {
    const { random } = this;
    const viewer = viewers[Math.floor(random() * viewers.length)];
    if (!viewer) return;
    // Most appear ahead, where the player is going.
    const angle = viewer.heading + (random() < 0.7 ? (random() - 0.5) * 2 : (random() - 0.5) * 2 * Math.PI);
    const distance = near === null ? SPAWN_BEHIND + random() * (SPAWN_MOST - SPAWN_BEHIND) : near + random() * (SPAWN_MOST - near);
    const places = this.roads.near(viewer.x + Math.sin(angle) * distance, viewer.z - Math.cos(angle) * distance);
    if (!places.length) return;
    let pick = random() * places.reduce((sum, p) => sum + p.link.weight, 0);
    const place = places.find((p) => (pick -= p.link.weight) <= 0) ?? places[0]!;
    const { link } = place;
    if (link.length < 10) return;
    let share = random();
    let model = TRAFFIC_MODELS.find((m) => (share -= m.share) <= 0) ?? TRAFFIC_MODELS[0]!;
    if (link.rank === 5 && model.top < 15) model = TRAFFIC_MODELS[1]!;
    const v = new TrafficVehicle(++this.made, model, 0.88 + random() * 0.24);
    const along = clamp(place.along + (random() - 0.5) * 24, 0, link.length - 4);
    const then = this.choose(link);
    this.append(v, link, this.laneFor(v, link, then, null), along);
    v.then = then;
    this.extend(v);
    v.s = v.path[0]!.s + v.halfLength;
    this.pose(v);
    const seen = near === null ? !this.hidden(viewers, v.x, v.z, SPAWN_AHEAD, SPAWN_BEHIND) : viewers.some((w) => Math.hypot(v.x - w.x, v.z - w.z) < near);
    if (seen || [...this.vehicles, ...this.others].some((o) => Math.hypot(o.x - v.x, o.z - v.z) < 14)) return;
    v.speed = this.limit(v) * 0.8;
    this.vehicles.push(v);
  }

  // ---- planning ----

  private choose(link: Link): Link {
    const weights = link.next.map((n) => {
      const turn = wrap(n.start - link.end);
      return (Math.abs(turn) < 0.5 ? 3 : turn < 0 ? 1.2 : 0.8) * n.weight;
    });
    let pick = this.random() * weights.reduce((a, b) => a + b, 0);
    return link.next[Math.max(0, weights.findIndex((w) => (pick -= w) <= 0))]!;
  }

  /** Turning vehicles take the lane on that side. Slow ones keep left. */
  private laneFor(v: TrafficVehicle, link: Link, then: Link, before: number | null): number {
    const turn = wrap(then.start - link.end);
    const most = link.lanes - 1;
    const wanted = turn < -0.5 || v.model.top < 12 ? 0 : turn > 0.5 ? most : before ?? Math.floor(this.random() * link.lanes);
    // One lane at a time
    return Math.min(most, before === null ? wanted : clamp(wanted, before - 1, before + 1));
  }

  /** Room kept free of straight driving at a node, for the curve through it */
  private trim(a: Link, b: Link): number {
    const turn = Math.abs(wrap(b.start - a.end));
    const room = turn > 0.4 ? (this.roads.junctions.get(a.to) ?? Math.max(a.width, b.width)) / 2 + 3 : 3.5;
    return Math.min(room, a.length * 0.45, b.length * 0.45);
  }

  private extend(v: TrafficVehicle): void {
    while (v.path.at(-1)!.s - v.s < PLAN) {
      const link = v.then;
      const last = v.stretches.at(-1)!;
      v.then = this.choose(link);
      const lane = this.laneFor(v, link, v.then, last.lane);
      const straight = Math.abs(wrap(link.start - last.link.end)) < 0.4;
      // Moving over takes about five metres for each metre sideways.
      const over = straight ? 5 * Math.abs(laneOffset(link, lane) - laneOffset(last.link, last.lane)) : 0;
      this.append(v, link, lane, Math.min(this.trim(last.link, link) + over, link.length * 0.6));
    }
  }

  private put(v: TrafficVehicle, x: number, z: number, y: number, flat: boolean, most: number): void {
    const last = v.path.at(-1);
    const step = last ? Math.hypot(x - last.x, z - last.z) : 0;
    if (last && step < 0.3) return;
    v.path.push({ x, z, y: flat ? this.roads.ground!(x, z) : y, s: last ? last.s + step : 0, v: most });
  }

  /**
   * Adds one road to the path, joined to what is there by a smooth curve.
   * It ends short of the next node, where the curve into the following road begins.
   */
  private append(v: TrafficVehicle, link: Link, lane: number, along: number): void {
    const { path } = v;
    const before = v.stretches.at(-1);
    const off = laneOffset(link, lane);
    const most = Math.min(link.speed * v.pace, v.model.top);
    const place = (d: number) => {
      const [x, z, y, dx, dz] = pointAt(link, d);
      return { x: x + dz * off, z: z - dx * off, y, dx, dz };
    };
    const first = Math.max(0, path.length - 2);
    const start = place(along);
    if (path.length > 1) {
      const [p, q] = [path.at(-2)!, path.at(-1)!];
      const l = Math.hypot(q.x - p.x, q.z - p.z);
      const [ux, uz] = [(q.x - p.x) / l, (q.z - p.z) / l];
      const d = Math.hypot(start.x - q.x, start.z - q.z);
      const h = d * 0.4;
      const n = clamp(Math.ceil(d / 1.6), 2, 16);
      const flat = link.flat && before!.link.flat;
      for (let i = 1; i <= n; i++) {
        const t = i / n, u = 1 - t;
        const [a, b, c, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        this.put(
          v, a * q.x + b * (q.x + ux * h) + c * (start.x - start.dx * h) + e * start.x, a * q.z + b * (q.z + uz * h) + c * (start.z - start.dz * h) + e * start.z,
          q.y + (start.y - q.y) * t, flat, Math.min(most, before!.link.speed * v.pace),
        );
      }
      if (before!.link !== link && this.roads.junctions.has(link.from)) {
        v.crossings.push({ node: link.from, stop: q.s, out: path.at(-1)!.s, from: before!.link, to: link, granted: false });
      }
    } else {
      this.put(v, start.x, start.z, start.y, link.flat, most);
    }
    const from = path.at(-1)!.s;
    // The end is trimmed by the longest curve any exit could need, because the exit is chosen later.
    const end = Math.max(along + 0.5, link.length - Math.max(...link.next.map((n) => this.trim(link, n))));
    // Points of the road itself, with extra ones between so the path follows the ground.
    const stops = link.along.filter((d) => d > along + 0.5 && d < end - 0.5);
    let d = along;
    for (const stop of [...stops, end]) {
      const n = Math.max(1, Math.ceil((stop - d) / 7));
      for (let i = 1; i <= n; i++) {
        const at = place(d + ((stop - d) * i) / n);
        // At a bend, both directions share the corner.
        if (i === n && stop !== end) {
          const after = place(stop + 0.01);
          [at.x, at.z] = [(at.x + after.x) / 2, (at.z + after.z) / 2];
        }
        this.put(v, at.x, at.z, at.y, link.flat, most);
      }
      d = stop;
    }
    v.stretches.push({ link, lane, from, to: path.at(-1)!.s, along });
    this.pacePath(path, first);
  }

  /** Slows for bends, and early enough before them. */
  private pacePath(path: PathPoint[], first: number): void {
    for (let i = Math.max(1, first); i + 1 < path.length; i++) {
      const [a, b, c] = [path[i - 1]!, path[i]!, path[i + 1]!];
      const turn = Math.abs(wrap(Math.atan2(c.x - b.x, b.z - c.z) - Math.atan2(b.x - a.x, a.z - b.z)));
      b.v = Math.min(b.v, Math.max(2.2, Math.sqrt((LATERAL * (c.s - a.s)) / 2 / Math.max(turn, 1e-4))));
    }
    for (let i = path.length - 2; i >= 0; i--) {
      const [a, b] = [path[i]!, path[i + 1]!];
      const most = Math.sqrt(b.v * b.v + 2 * BRAKE * 0.8 * (b.s - a.s));
      if (most < a.v) a.v = most;
      else if (i < first) break;
    }
  }

  // ---- driving ----

  private limit(v: TrafficVehicle): number {
    const [a, b] = [v.path[v.at]!, v.path[v.at + 1]!];
    return a.v + (b.v - a.v) * clamp((v.s - a.s) / (b.s - a.s), 0, 1);
  }

  /** Finds what is in the way, and asks to cross junctions. */
  private look(v: TrafficVehicle): void {
    v.gap = Infinity;
    v.gapSpeed = 0;
    v.blocker = null;
    const reach = 9 + v.speed * 1.6 + (v.speed * v.speed) / (2 * BRAKE);
    for (const o of this.vehicles) {
      if (o === v) continue;
      this.notice(v, o, o.x, o.z, reach, o);
      // Paths can cross away from a mapped junction. There the newer vehicle gives way.
      if (o.id < v.id && o.speed > 1 && Math.cos(o.heading - v.heading) < 0.8) this.notice(v, o, o.x + Math.sin(o.heading) * o.speed * 0.8, o.z - Math.cos(o.heading) * o.speed * 0.8, reach, o);
    }
    for (const o of this.others) {
      this.notice(v, o, o.x, o.z, reach, null);
      // Where they will be shortly, so someone crossing is not a surprise.
      if (Math.abs(o.speed) > 0.5) this.notice(v, o, o.x + Math.sin(o.heading) * o.speed * 0.7, o.z - Math.cos(o.heading) * o.speed * 0.7, reach, null);
    }
    for (const c of v.crossings) {
      const left = c.stop - v.s - v.halfLength;
      if (left > reach) break;
      if (!c.granted) c.granted = this.mayCross(v, c);
      if (c.granted) continue;
      if (left < v.gap) {
        v.gap = Math.max(0.05, left + STAND_GAP - 0.5);
        v.gapSpeed = 0;
        v.blocker = null;
      }
      break;
    }
  }

  private notice(v: TrafficVehicle, o: Obstacle, x: number, z: number, reach: number, traffic: TrafficVehicle | null): void {
    const [dx, dz] = [x - v.x, z - v.z];
    if (dx * dx + dz * dz > (reach + 5) * (reach + 5) || Math.abs(o.y - v.y) > 3) return;
    if (dx * Math.sin(v.heading) - dz * Math.cos(v.heading) < -1) return;
    for (let i = v.at; i + 1 < v.path.length; i++) {
      const [a, b] = [v.path[i]!, v.path[i + 1]!];
      if (a.s > v.s + reach) return;
      const l = b.s - a.s;
      const [ux, uz] = [(b.x - a.x) / l, (b.z - a.z) / l];
      const t = clamp((x - a.x) * ux + (z - a.z) * uz, 0, l);
      if (a.s + t < v.s - 1) continue;
      const side = Math.hypot(x - a.x - ux * t, z - a.z - uz * t);
      if (side > v.halfWidth + o.halfWidth + o.halfLength + 0.5) continue;
      const cos = Math.sin(o.heading) * ux - Math.cos(o.heading) * uz;
      const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
      // Oncoming traffic keeps to its own lane, so its length does not count on a bend.
      const wide = traffic && cos < -0.6 ? o.halfWidth - 0.1 : Math.abs(cos) * o.halfWidth + sin * o.halfLength + 0.25;
      if (side > v.halfWidth + wide) continue;
      const gap = a.s + t - v.s - v.halfLength - Math.abs(cos) * o.halfLength - sin * o.halfWidth;
      if (gap >= v.gap) return;
      if (traffic) {
        // Two that wait for each other: the older one goes.
        if (traffic.still > 3 && v.still > 3 && (cos < 0.7 || traffic.blocker === v) && v.id < traffic.id) v.past = { who: traffic, for: 4 };
        if (v.past?.who === traffic) return;
      }
      v.gap = gap;
      v.gapSpeed = Math.max(0, o.speed * cos);
      v.blocker = o;
      return;
    }
  }

  /** Simple right of way: whoever is already crossing, then the bigger road, then whoever came first. */
  private mayCross(v: TrafficVehicle, c: Crossing): boolean {
    for (const o of this.vehicles) {
      if (o === v) continue;
      const other = o.crossings.find((x) => x.node === c.node);
      if (!other || !conflict(c, other)) continue;
      if (other.granted) {
        if (o.still < 4 && o.s - o.halfLength < other.out) return false;
      } else if (other.from.rank > c.from.rank && v.still < PATIENCE && o.speed > 1 && other.stop - o.s < o.speed * 3.5 + 4) {
        return false;
      } else if (o.still > PATIENCE && v.still < 1 && other.stop - o.s < 6) {
        return false; // Lets someone in who has waited long enough.
      }
    }
    const node = c.to.points[0]!;
    for (const o of this.others) {
      if (o.halfLength < 0.5 || Math.abs(o.speed) < 2 || v.still > PATIENCE || Math.abs(o.y - v.y) > 3) continue;
      const [dx, dz] = [node[0] - o.x, node[2] - o.z];
      const toward = dx * Math.sin(o.heading) - dz * Math.cos(o.heading);
      const same = Math.cos(o.heading - c.from.end) > 0.7;
      if (!same && toward > -4 && toward < o.speed * 2.5 && Math.abs(dx * Math.cos(o.heading) + dz * Math.sin(o.heading)) < 8) return false;
    }
    return true;
  }

  private move(v: TrafficVehicle): void {
    if (v.past && (v.past.for -= FIXED_DT) <= 0) v.past = null;
    const wanted = Math.max(0.5, this.limit(v));
    const { acceleration } = v.model;
    let push = v.speed > wanted ? Math.max(-4, (wanted - v.speed) / FIXED_DT) : acceleration * (1 - (v.speed / wanted) ** 4);
    if (v.gap < Infinity) {
      const close = (this.parked(v) && v.stretches[0]!.link.lanes > 1 ? PARKED_GAP : STAND_GAP) + Math.max(0, v.speed * HEADWAY + (v.speed * (v.speed - v.gapSpeed)) / (2 * Math.sqrt(acceleration * BRAKE)));
      push = Math.min(push, v.gap < 0.4 ? -HARD_BRAKE : acceleration * (1 - (close / v.gap) ** 2));
      // Between looks, the gap changes with the difference in speed.
      v.gap = Math.max(0.01, v.gap - (v.speed - v.gapSpeed) * FIXED_DT);
    }
    push = Math.max(-HARD_BRAKE, push);
    v.braking = push < -0.8 || (v.speed < 0.2 && push <= 0);
    v.speed = Math.max(0, v.speed + push * FIXED_DT);
    v.still = v.speed < 0.15 ? v.still + FIXED_DT : 0;
    v.s += v.speed * FIXED_DT;
    if ((this.tick + v.id) % SENSE_EVERY === 0 && v.gap > 5 && v.gap < 30 && this.parked(v)) this.goRound(v);
    while (v.crossings.length && v.s - v.halfLength > v.crossings[0]!.out) v.crossings.shift();
    while (v.stretches.length > 1 && v.s > v.stretches[1]!.from) v.stretches.shift();
    if (v.path.at(-1)!.s - v.s < PLAN) this.extend(v);
    this.pose(v);
    if (v.at > 40) {
      v.path.splice(0, v.at - 8);
      v.at = 8;
    }
  }

  private parked(v: TrafficVehicle): boolean {
    return v.blocker !== null && Math.abs(v.blocker.speed) < 0.3 && this.others.includes(v.blocker);
  }

  /** Changes lane when a player has parked in the way. */
  private goRound(v: TrafficVehicle): void {
    const here = v.stretches[0]!;
    const { link } = here;
    const along = here.along + v.s - here.from;
    if (link.lanes < 2 || v.s < here.from || link.length - along < 26) return;
    for (const lane of [here.lane + 1, here.lane - 1]) {
      if (lane < 0 || lane >= link.lanes) continue;
      const off = laneOffset(link, lane);
      const free = [...this.vehicles, ...this.others].every((o) => {
        if (o === v || Math.hypot(o.x - v.x, o.z - v.z) > 40) return true;
        for (let d = -14; d <= 18; d += 2) {
          const [x, z, , dx, dz] = pointAt(link, clamp(along + d, 0, link.length));
          if (Math.hypot(x + dz * off - o.x, z - dx * off - o.z) < 1.4 + o.halfWidth) return false;
        }
        return true;
      });
      if (!free) continue;
      const next = v.stretches[1]?.link ?? v.then;
      // Keep the path up to the front of the vehicle and plan again from there.
      const cut = v.path.findIndex((p) => p.s > v.s + v.model.axle);
      v.path.length = cut + 1;
      v.stretches = [here];
      v.crossings = v.crossings.filter((c) => c.stop < v.s);
      this.append(v, link, lane, Math.min(link.length - 8, along + v.model.axle + clamp(v.gap + 2, 8, 22)));
      v.stretches.shift();
      v.then = next;
      v.gap = Infinity;
      this.extend(v);
      return;
    }
  }

  /** Places both axles on the path, so the vehicle turns the way a real one does. */
  private pose(v: TrafficVehicle): void {
    const { path } = v;
    while (v.at + 2 < path.length && path[v.at + 1]!.s < v.s) v.at++;
    const at = (s: number) => {
      let i = v.at;
      while (i > 0 && path[i]!.s > s) i--;
      while (i + 2 < path.length && path[i + 1]!.s < s) i++;
      const [a, b] = [path[i]!, path[i + 1]!];
      const t = (s - a.s) / (b.s - a.s);
      return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t] as const;
    };
    const [f, r] = [at(v.s + v.model.axle), at(v.s - v.model.axle)];
    v.x = (f[0] + r[0]) / 2;
    v.y = (f[1] + r[1]) / 2 + v.lift;
    v.z = (f[2] + r[2]) / 2;
    v.heading = Math.atan2(f[0] - r[0], r[2] - f[2]);
    v.pitch = Math.atan2(f[1] - r[1], Math.hypot(f[0] - r[0], f[2] - r[2]));
  }
}

/** Whether two ways through one node cross or join. */
function conflict(a: Crossing, b: Crossing): boolean {
  if (a.from === b.from) return false;
  if (a.to === b.to) return true;
  const [turnA, turnB] = [wrap(a.to.start - a.from.end), wrap(b.to.start - b.from.end)];
  if (Math.cos(a.from.end - b.from.end) < -0.7) return turnA > 0.5 || turnB > 0.5;
  return turnA > -0.5 && turnB > -0.5;
}
