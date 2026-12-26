import RAPIER from '@dimforge/rapier3d-compat';
import { FIXED_DT } from './fixedStep';
import { IDLE, type DriveInput, type PlayerInput } from './input';
import type { RoadIndex } from './roadIndex';
import { objectMesh, type StreetObject } from './streetObjects';
import { Vehicle, WORLD_GROUPS, headingQuat, restHeight, type SeatName, type VehicleKind } from './vehicle';

/** Compiled layers that vehicles and people collide with. */
export const SOLID_LAYERS = ['floor', 'deck', 'barrier', 'concrete', 'building'] as const;
export type SolidLayer = (typeof SOLID_LAYERS)[number];

/** Supplies collision geometry. A null tile exists but has not loaded yet. */
export interface TileProvider {
  readonly tileSize: number;
  /** World edges in metres */
  readonly bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  /** Whether the map holds a tile. Missing means every tile inside the bounds. */
  has?(tx: number, tz: number): boolean;
  solids(tx: number, tz: number): Partial<Record<SolidLayer, Float32Array>> | null;
  /** Trees, posts, rocks and parked vehicles standing in a tile */
  objects?(tx: number, tz: number): readonly StreetObject[];
  /** Height of the natural ground. Missing means level ground at zero. */
  ground?(x: number, z: number): number;
}

export interface Spawn { x: number; y: number; z: number; heading: number }

const RADIUS = 0.3;
const HALF_HEIGHT = 0.55;
/** Feet to capsule centre */
export const PLAYER_CENTRE = RADIUS + HALF_HEIGHT;
const NEAR = 170;
const FAR = 420;
const REACH = 1.6;
/** This far below the ground without a road nearby is the lake, not an underpass. */
const SUNK = 3;
const BOTTOM = 15;
/** Half the height of the walls at the edge of the map. The ground varies by about 100 m. */
const EDGE = 250;
const GRAVITY = 14;

/** People pass through each other and are never hit by vehicles. */
const PEOPLE_GROUPS = 0x00020000;
/** Street objects stop everything except the camera, which would jump at every lamp post. */
const OBJECT_GROUPS = 0xfffffffb;
export const CAMERA_GROUPS = 0x0004ffff;

export type PlayerState = [x: number, y: number, z: number, heading: number, fall: number, grounded: 0 | 1, speed: number];

export class Player {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  seat: { vehicle: Vehicle; name: SeatName } | null = null;
  heading = 0;
  fall = 0;
  grounded = false;
  speed = 0;
  notice: { text: string; until: number } | null = null;
  safe: Spawn;

  constructor(world: RAPIER.World, readonly id: string, at: Spawn) {
    this.safe = at;
    this.heading = at.heading;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y + PLAYER_CENTRE + 0.05, at.z));
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF_HEIGHT, RADIUS).setCollisionGroups(PEOPLE_GROUPS), this.body);
  }

  state(): PlayerState {
    const { x, y, z } = this.body.translation();
    return [x, y, z, this.heading, this.fall, this.grounded ? 1 : 0, this.speed];
  }

  apply(s: PlayerState): void {
    this.body.setTranslation({ x: s[0], y: s[1], z: s[2] }, true);
    this.heading = s[3];
    this.fall = s[4];
    this.grounded = s[5] === 1;
    this.speed = s[6];
  }
}

let engine: Promise<void> | null = null;

/** Authoritative simulation. The same code runs in the browser and on the server. */
export class GameSim {
  readonly world: RAPIER.World;
  readonly vehicles: Vehicle[] = [];
  readonly players = new Map<string, Player>();
  private readonly walker: RAPIER.KinematicCharacterController;
  private readonly tiles = new Map<string, RAPIER.Collider[]>();
  private readonly capsule = new RAPIER.Capsule(HALF_HEIGHT, RADIUS);
  private tick = 0;

  static async create(provider: TileProvider, roads: RoadIndex): Promise<GameSim> {
    // One start only. A second overlapping start swaps the engine's memory under worlds already using it.
    await (engine ??= RAPIER.init());
    return new GameSim(provider, roads);
  }

  private constructor(private readonly provider: TileProvider, readonly roads: RoadIndex) {
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = FIXED_DT;
    this.walker = this.world.createCharacterController(0.02);
    this.walker.enableAutostep(0.35, 0.2, false);
    this.walker.enableSnapToGround(0.35);
    this.walker.setMaxSlopeClimbAngle(0.85);
    this.walker.setApplyImpulsesToDynamicBodies(false);
    const { minX, maxX, minZ, maxZ } = provider.bounds;
    const wall = (x: number, z: number, hx: number, hz: number) =>
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, EDGE, hz).setTranslation(x, 0, z).setFriction(0));
    const [cx, cz, hx, hz] = [(minX + maxX) / 2, (minZ + maxZ) / 2, (maxX - minX) / 2, (maxZ - minZ) / 2];
    wall(minX - 1, cz, 1.5, hz + 3);
    wall(maxX + 1, cz, 1.5, hz + 3);
    wall(cx, minZ - 1, hx + 3, 1.5);
    wall(cx, maxZ + 1, hx + 3, 1.5);
  }

  /** Set on a client to load ground around one player only. */
  focus: string | null = null;

  get time(): number {
    return this.tick * FIXED_DT;
  }
  get loadedTiles(): number {
    return this.tiles.size;
  }

  addVehicle(id: string, kind: VehicleKind, at: Spawn): Vehicle {
    const vehicle = new Vehicle(this.world, id, kind);
    vehicle.place(at.x, at.y, at.z, at.heading);
    vehicle.checkpoints.push(at);
    this.vehicles.push(vehicle);
    return vehicle;
  }

  addPlayer(id: string, at: Spawn): Player {
    const player = new Player(this.world, id, at);
    this.players.set(id, player);
    this.syncTiles(true);
    return player;
  }

  removePlayer(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    if (p.seat) p.seat.vehicle.occupants[p.seat.name] = null;
    this.world.removeRigidBody(p.body);
    this.players.delete(id);
  }

  // ---- ground tiles ----

  private keyAt(x: number, z: number): [number, number] {
    const s = this.provider.tileSize;
    return [Math.floor(x / s), Math.floor(z / s)];
  }
  private inside(x: number, z: number): boolean {
    const b = this.provider.bounds;
    if (this.provider.has) return this.provider.has(...this.keyAt(x, z));
    return x >= b.minX && x < b.maxX && z >= b.minZ && z < b.maxZ;
  }
  /** False while the ground at a point is still loading. */
  ready(x: number, z: number): boolean {
    return !this.inside(x, z) || this.tiles.has(this.keyAt(x, z).join());
  }

  /** Adds tiles near players and drops far ones. Old ground stays until it is well out of range. */
  syncTiles(all = false): void {
    const s = this.provider.tileSize;
    const focus = [...this.players.values()].filter((p) => !this.focus || p.id === this.focus).map((p) => p.body.translation());
    const gap = (tx: number, tz: number, f: { x: number; z: number }) =>
      Math.hypot(Math.max(tx * s - f.x, 0, f.x - (tx + 1) * s), Math.max(tz * s - f.z, 0, f.z - (tz + 1) * s));
    let budget = all ? Infinity : 1;
    for (const f of focus) {
      const [x0, z0] = this.keyAt(f.x - NEAR, f.z - NEAR);
      const [x1, z1] = this.keyAt(f.x + NEAR, f.z + NEAR);
      const near: [number, number, number][] = [];
      for (let tz = z0; tz <= z1; tz++) {
        for (let tx = x0; tx <= x1; tx++) {
          const d = gap(tx, tz, f);
          if (d < NEAR && !this.tiles.has(`${tx},${tz}`) && this.inside((tx + 0.5) * s, (tz + 0.5) * s)) near.push([d, tx, tz]);
        }
      }
      for (const [, tx, tz] of near.sort((a, b) => a[0] - b[0])) {
        if (budget <= 0) break;
        const solids = this.provider.solids(tx, tz);
        if (!solids) continue;
        this.tiles.set(`${tx},${tz}`, [...this.buildTile(solids, tx * s, tz * s), ...this.buildObjects(tx, tz), ...this.edges(tx, tz)]);
        budget--;
      }
    }
    for (const [key, colliders] of this.tiles) {
      const [tx, tz] = key.split(',').map(Number) as [number, number];
      if (focus.every((f) => gap(tx, tz, f) > FAR)) {
        colliders.forEach((c) => this.world.removeCollider(c, false));
        this.tiles.delete(key);
      }
    }
  }

  /** Walls on the sides where the map stops. */
  private edges(tx: number, tz: number): RAPIER.Collider[] {
    const { has, tileSize: s } = this.provider;
    if (!has) return [];
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => !this.provider.has!(tx + dx!, tz + dz!)).map(([dx, dz]) => {
      const [hx, hz] = dx ? [1.5, s / 2 + 3] : [s / 2 + 3, 1.5];
      return this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, EDGE, hz)
        .setTranslation((tx + 0.5) * s + dx! * (s / 2 + 1), 0, (tz + 0.5) * s + dz! * (s / 2 + 1)).setFriction(0));
    });
  }

  private buildTile(solids: Partial<Record<SolidLayer, Float32Array>>, x: number, z: number): RAPIER.Collider[] {
    return SOLID_LAYERS.flatMap((layer) => {
      const positions = solids[layer];
      if (!positions?.length) return [];
      const ground = layer === 'floor' || layer === 'deck';
      const { vertices, indices } = weld(positions);
      const desc = RAPIER.ColliderDesc.trimesh(vertices, indices, ground ? RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES : undefined);
      return [this.world.createCollider(desc.setTranslation(x, 0, z).setFriction(ground ? 0.8 : 0.1))];
    });
  }

  /** One surface for all the street objects of a tile. Thousands of separate shapes would make every step slower. */
  private buildObjects(tx: number, tz: number): RAPIER.Collider[] {
    const objects = this.provider.objects?.(tx, tz);
    if (!objects?.length) return [];
    const { vertices, indices } = objectMesh(objects);
    return [this.world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.ORIENTED).setFriction(0.3).setCollisionGroups(OBJECT_GROUPS))];
  }

  // ---- stepping ----

  step(inputs: ReadonlyMap<string, PlayerInput>, autopilot?: { vehicle: Vehicle; input: DriveInput }): void {
    this.tick++;
    if (this.tick % 6 === 0) this.syncTiles();
    for (const p of this.players.values()) {
      const input = inputs.get(p.id) ?? IDLE;
      if (p.seat) {
        if (input.interact) this.exit(p);
      } else if (input.interact || input.ride) {
        const vehicle = this.vehicleInReach(p, input.interact ? 'driver' : 'passenger');
        if (vehicle) this.seat(p, vehicle, input.interact ? 'driver' : 'passenger');
      }
      if (input.recover) this.recover(p);
      if (!p.seat) this.walk(p, input);
    }
    for (const v of this.vehicles) {
      if (this.hold(v)) continue;
      const t = v.body.translation();
      const driver = v.occupants.driver ? inputs.get(v.occupants.driver) ?? IDLE : null;
      const input = autopilot?.vehicle === v ? autopilot.input : driver && { throttle: driver.forward, steer: driver.turn, handbrake: driver.space };
      const road = this.roads.nearest(t.x, v.baseY, t.z);
      v.drive(input, road?.onRoad ?? false);
      if (this.tick % 30 === 0 && road?.onRoad && v.wheelsDown === 4) this.saveCheckpoint(v, road.heading, road.edge.oneway);
      if (this.lost(t) || v.overturned > 2.5) this.recoverVehicle(v);
    }
    this.world.step();
    this.carryPassengers();
  }

  /**
   * One step of a client's copy of the world. It moves only this player or the vehicle they drive.
   * Seats, recovery and everyone else come from the server.
   */
  stepLocal(id: string, input: PlayerInput): void {
    this.tick++;
    if (this.tick % 6 === 0) this.syncTiles();
    const p = this.players.get(id)!;
    if (!p.seat) {
      this.walk(p, input);
    } else if (p.seat.name === 'driver' && !this.hold(p.seat.vehicle)) {
      const v = p.seat.vehicle;
      const t = v.body.translation();
      const onRoad = this.roads.nearest(t.x, v.baseY, t.z)?.onRoad ?? false;
      v.drive({ throttle: input.forward, steer: input.turn, handbrake: input.space }, onRoad);
    }
    this.world.step();
    this.carryPassengers();
  }

  /** Freezes a vehicle whose ground, here or just ahead, has not loaded. */
  private hold(v: Vehicle): boolean {
    const t = v.body.translation();
    const vel = v.body.linvel();
    const held = !this.ready(t.x, t.z) || !this.ready(t.x + vel.x * 0.6, t.z + vel.z * 0.6);
    if (v.body.isEnabled() === held) v.body.setEnabled(!held);
    if (held) v.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    return held;
  }

  private carryPassengers(): void {
    for (const p of this.players.values()) {
      if (!p.seat) continue;
      const { vehicle, name } = p.seat;
      p.body.setTranslation(toWorld(vehicle, vehicle.spec.seats[name]), false);
      p.heading = vehicle.heading;
      p.speed = vehicle.speed;
    }
  }

  private walk(p: Player, input: PlayerInput): void {
    const at = p.body.translation();
    if (!this.ready(at.x, at.z)) return;
    const length = Math.hypot(input.forward, input.turn);
    const pace = length > 0 ? (input.sprint ? 6 : 2.4) * Math.min(1, length) : 0;
    const angle = input.yaw + Math.atan2(input.turn, input.forward);
    if (pace > 0) p.heading += Math.atan2(Math.sin(angle - p.heading), Math.cos(angle - p.heading)) * 0.2;
    p.fall = p.grounded ? (input.space ? 5 : -1) : p.fall - GRAVITY * FIXED_DT;
    // Snapping would cancel a jump.
    if (p.fall > 0) this.walker.disableSnapToGround();
    else this.walker.enableSnapToGround(0.35);
    this.walker.computeColliderMovement(p.collider, {
      x: Math.sin(angle) * pace * FIXED_DT, y: p.fall * FIXED_DT, z: -Math.cos(angle) * pace * FIXED_DT,
    }, undefined, WORLD_GROUPS);
    p.grounded = this.walker.computedGrounded();
    const m = this.walker.computedMovement();
    p.speed = Math.hypot(m.x, m.z) / FIXED_DT;
    if (p.fall > 0 && m.y < p.fall * FIXED_DT * 0.5) p.fall = 0;
    const next = { x: at.x + m.x, y: at.y + m.y, z: at.z + m.z };
    p.body.setNextKinematicTranslation(next);
    if (p.grounded && this.tick % 60 === 0) p.safe = { x: next.x, y: next.y - PLAYER_CENTRE, z: next.z, heading: p.heading };
    if (this.lost(next)) this.recover(p);
  }

  // ---- seats ----

  /** Nearest stopped vehicle whose named seat is free and within reach, or null. */
  vehicleInReach(p: Player, name: SeatName): Vehicle | null {
    if (p.seat) return null;
    const at = p.body.translation();
    let best = REACH;
    let found: Vehicle | null = null;
    for (const v of this.vehicles) {
      if (Math.abs(v.speed) > 1.5 || v.occupants[name]) continue;
      const t = v.body.translation();
      // Distance to the bodywork, so any side of the vehicle works.
      const [dx, dz] = [at.x - t.x, at.z - t.z];
      const [sin, cos] = [Math.sin(v.heading), Math.cos(v.heading)];
      const [hx, , hz] = v.spec.half;
      const d = Math.hypot(Math.max(0, Math.abs(dx * cos + dz * sin) - hx), Math.max(0, Math.abs(dx * sin - dz * cos) - hz));
      if (d < best && Math.abs(at.y - PLAYER_CENTRE - v.baseY) < 1.2) {
        best = d;
        found = v;
      }
    }
    return found;
  }

  /** Puts a player in a seat. Returns false when it is taken. */
  seat(p: Player, vehicle: Vehicle, name: SeatName): boolean {
    if (p.seat || vehicle.occupants[name]) return false;
    vehicle.occupants[name] = p.id;
    p.seat = { vehicle, name };
    p.collider.setEnabled(false);
    p.fall = 0;
    return true;
  }

  /** Copies a seat decision made by the server. */
  setSeat(p: Player, seat: { vehicle: Vehicle; name: SeatName } | null): void {
    if (p.seat?.vehicle === seat?.vehicle && p.seat?.name === seat?.name) return;
    if (p.seat && p.seat.vehicle.occupants[p.seat.name] === p.id) p.seat.vehicle.occupants[p.seat.name] = null;
    p.seat = seat;
    p.collider.setEnabled(!seat);
    if (seat) seat.vehicle.occupants[seat.name] = p.id;
  }

  private exit(p: Player): void {
    const { vehicle, name } = p.seat!;
    if (Math.abs(vehicle.speed) > 1.5) return this.say(p, 'Stop before getting out');
    const spot = this.exitSpot(vehicle, name);
    if (!spot) return this.say(p, 'No safe place to get out here');
    vehicle.occupants[name] = null;
    p.seat = null;
    p.collider.setEnabled(true);
    p.body.setTranslation(spot, true);
    p.grounded = false;
  }

  private exitSpot(vehicle: Vehicle, name: SeatName): RAPIER.Vector | null {
    const [hx, , hz] = vehicle.spec.half;
    const side = hx + 0.75;
    // The seat's own side first. Bikes dismount on the left.
    const first = vehicle.kind === 'car' && name === 'driver' ? 1 : -1;
    const centre = vehicle.body.translation();
    for (const [x, z] of [[side * first, 0.2], [-side * first, 0.2], [0, hz + 0.9], [0, -hz - 0.9]] as const) {
      const p = toWorld(vehicle, [x, 0, z]);
      const from = { x: p.x, y: centre.y + 0.6, z: p.z };
      const hit = this.world.castRay(new RAPIER.Ray(from, { x: 0, y: -1, z: 0 }), 2.4, true, undefined, undefined, undefined, vehicle.body);
      if (!hit) continue;
      const spot = { x: p.x, y: from.y - hit.timeOfImpact + PLAYER_CENTRE + 0.06, z: p.z };
      if (Math.abs(spot.y - PLAYER_CENTRE - vehicle.baseY) > 0.7) continue;
      const reach = Math.hypot(p.x - centre.x, p.z - centre.z);
      const chest = { x: centre.x, y: vehicle.baseY + 0.6, z: centre.z };
      const way = { x: (p.x - centre.x) / reach, y: 0, z: (p.z - centre.z) / reach };
      // A barrier or wall between the seat and the spot makes it unsafe.
      if (this.world.castRay(new RAPIER.Ray(chest, way), reach + RADIUS, true, undefined, undefined, undefined, vehicle.body)) continue;
      if (this.world.intersectionWithShape(spot, { x: 0, y: 0, z: 0, w: 1 }, this.capsule, undefined, undefined, undefined, vehicle.body)) continue;
      return spot;
    }
    return null;
  }

  private say(p: Player, text: string): void {
    p.notice = { text, until: this.time + 2.5 };
  }

  // ---- recovery ----

  private saveCheckpoint(v: Vehicle, roadHeading: number, oneway: boolean): void {
    const { x, z } = v.body.translation();
    const last = v.checkpoints.at(-1);
    if (last && Math.hypot(last.x - x, last.z - z) < 8) return;
    const against = Math.cos(v.heading - roadHeading) < 0;
    const heading = against && !oneway ? roadHeading + Math.PI : roadHeading;
    v.checkpoints.push({ x, y: v.baseY, z, heading });
    if (v.checkpoints.length > 12) v.checkpoints.shift();
  }

  private lost({ x, y, z }: RAPIER.Vector): boolean {
    const depth = (this.provider.ground?.(x, z) ?? 0) - y;
    return depth > SUNK && (depth > BOTTOM || !this.roads.nearest(x, y, z));
  }

  private recover(p: Player): void {
    if (p.seat) {
      if (p.seat.name === 'driver') this.recoverVehicle(p.seat.vehicle);
      return;
    }
    p.body.setTranslation({ x: p.safe.x, y: p.safe.y + PLAYER_CENTRE + 0.1, z: p.safe.z }, true);
    p.fall = 0;
    p.grounded = false;
  }

  recoverVehicle(v: Vehicle): void {
    const at = v.body.translation();
    const slow = Math.abs(v.speed) < 2;
    const [hx, hy, hz] = v.spec.half;
    const shape = new RAPIER.Cuboid(hx, hy * 0.6, hz);
    // Going back again from a checkpoint steps to the one before it.
    while (v.checkpoints.length > 1) {
      const c = v.checkpoints.at(-1)!;
      const here = slow && Math.hypot(c.x - at.x, c.z - at.z) < 3 && Math.abs(c.y - v.baseY) < 1;
      const spot = { x: c.x, y: c.y + restHeight(v.kind) + 0.35, z: c.z };
      const blocked = this.world.intersectionWithShape(spot, headingQuat(c.heading), shape, undefined, undefined, undefined, v.body);
      if (!here && !blocked) break;
      v.checkpoints.pop();
    }
    const c = v.checkpoints.at(-1)!;
    v.place(c.x, c.y, c.z, c.heading);
  }

  /** Free distance along a ray, for keeping the camera out of walls. */
  clearDistance(from: RAPIER.Vector, direction: RAPIER.Vector, max: number, ignore?: Vehicle): number {
    const hit = this.world.castRay(new RAPIER.Ray(from, direction), max, true, RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC, CAMERA_GROUPS, undefined, ignore?.body);
    return hit ? hit.timeOfImpact : max;
  }

  dispose(): void {
    this.world.free();
  }
}

/** Vehicle-local point to world. */
export function toWorld(v: Vehicle, [x, y, z]: readonly [number, number, number]): RAPIER.Vector {
  const q = v.body.rotation();
  const t = v.body.translation();
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  return {
    x: t.x + ix * q.w - iw * q.x - iy * q.z + iz * q.y,
    y: t.y + iy * q.w - iw * q.y - iz * q.x + ix * q.z,
    z: t.z + iz * q.w - iw * q.z - ix * q.y + iy * q.x,
  };
}

/** Merges shared corners so Rapier can smooth contacts across triangle edges. */
export function weld(positions: Float32Array): { vertices: Float32Array; indices: Uint32Array } {
  const seen = new Map<string, number>();
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < positions.length; i += 9) {
    const tri = [0, 3, 6].map((k) => {
      const [x, y, z] = [positions[i + k]!, positions[i + k + 1]!, positions[i + k + 2]!];
      const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
      let index = seen.get(key);
      if (index === undefined) {
        index = vertices.length / 3;
        seen.set(key, index);
        vertices.push(x, y, z);
      }
      return index;
    });
    if (new Set(tri).size === 3) indices.push(...tri);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
