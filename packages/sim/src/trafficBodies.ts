import RAPIER from '@dimforge/rapier3d-compat';
import { CAMERA_GROUPS, type GameSim } from './gameSim';
import type { Obstacle, Traffic, TrafficVehicle } from './traffic';

/** Turn and slope of a traffic vehicle. Noses point to -Z. */
export function trafficQuat(heading: number, pitch: number): RAPIER.Rotation {
  const [sy, cy, sx, cx] = [Math.sin(-heading / 2), Math.cos(heading / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)];
  return { x: cy * sx, y: sy * cx, z: -sy * sx, w: cy * cx };
}

/** Everything in the simulation that traffic must stop for */
export function trafficObstacles(sim: GameSim): Obstacle[] {
  const out: Obstacle[] = sim.vehicles.map((v) => {
    const { x, z } = v.body.translation();
    return { x, y: v.baseY, z, heading: v.heading, speed: v.speed, halfWidth: v.spec.half[0], halfLength: v.spec.half[2] };
  });
  for (const p of sim.players.values()) {
    if (p.seat) continue;
    const { x, y, z } = p.body.translation();
    out.push({ x, y: y - 0.85, z, heading: p.heading, speed: p.speed, halfWidth: 0.45, halfLength: 0.45 });
  }
  return out;
}

/** Gives each traffic vehicle a solid body that players can hit and cannot push. */
export class TrafficBodies {
  private readonly bodies = new Map<TrafficVehicle, RAPIER.RigidBody>();

  private tick = 0;

  constructor(private readonly world: RAPIER.World) {}

  get size(): number {
    return this.bodies.size;
  }

  /** Call after each traffic step and before the physics step. */
  sync(traffic: Traffic): void {
    const now = new Set(traffic.vehicles);
    for (const [v, body] of this.bodies) {
      if (now.has(v)) continue;
      this.world.removeRigidBody(body);
      this.bodies.delete(v);
    }
    this.tick++;
    for (const v of traffic.vehicles) {
      if ((this.tick + v.id) % 6 === 0) this.settle(v);
      const [hx, hy, hz] = v.model.half;
      const at = { x: v.x, y: v.y + hy + 0.12, z: v.z };
      const turn = trafficQuat(v.heading, v.pitch);
      const body = this.bodies.get(v);
      if (body) {
        body.setNextKinematicTranslation(at);
        body.setNextKinematicRotation(turn);
      } else {
        const made = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y, at.z).setRotation(turn));
        this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.2), made);
        this.bodies.set(v, made);
      }
    }
  }

  /** Mapped heights are straight between points, and decks are not. Finds the surface under a vehicle where it is loaded. */
  private settle(v: TrafficVehicle): void {
    const down = new RAPIER.Ray({ x: v.x, y: v.y + 1.9, z: v.z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(down, 3.4, true, RAPIER.QueryFilterFlags.ONLY_FIXED, CAMERA_GROUPS);
    if (hit) v.lift += (1.9 - hit.timeOfImpact) * 0.6;
  }

  clear(): void {
    for (const body of this.bodies.values()) this.world.removeRigidBody(body);
    this.bodies.clear();
  }
}
