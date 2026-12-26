import RAPIER from '@dimforge/rapier3d-compat';
import { FIXED_DT } from './fixedStep';
import type { DriveInput } from './input';

export type VehicleKind = 'car' | 'bike';
export type SeatName = 'driver' | 'passenger';

export interface VehicleSpec {
  mass: number;
  half: readonly [number, number, number];
  /** Half track and half wheelbase */
  track: number;
  axle: number;
  wheelRadius: number;
  suspension: number;
  maxSpeed: number;
  acceleration: number;
  /** Sideways acceleration the steering allows, which keeps high-speed turns stable */
  lateral: number;
  maxSteer: number;
  seats: Record<SeatName, readonly [number, number, number]>;
}

// Drivers sit on the right, as in India. Noses point to -Z.
export const SPECS: Record<VehicleKind, VehicleSpec> = {
  car: {
    mass: 950, half: [0.85, 0.38, 1.9], track: 0.74, axle: 1.2, wheelRadius: 0.33, suspension: 0.32,
    maxSpeed: 33, acceleration: 6.5, lateral: 7.5, maxSteer: 0.55,
    seats: { driver: [0.38, 0.1, 0.15], passenger: [-0.38, 0.1, 0.15] },
  },
  bike: {
    // Four close-set support points keep it upright. Leaning is visual.
    mass: 210, half: [0.2, 0.36, 0.9], track: 0.2, axle: 0.68, wheelRadius: 0.31, suspension: 0.24,
    maxSpeed: 36, acceleration: 8, lateral: 7.5, maxSteer: 0.5,
    seats: { driver: [0, 0.42, 0.1], passenger: [0, 0.5, 0.55] },
  },
};

const OFF_ROAD_SPEED = 9;
const MAX_REVERSE = 6;
/** Everything except people. Vehicles and people do not push each other. */
export const WORLD_GROUPS = 0x00010001;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Distance from the ground to the chassis centre at rest. */
export const restHeight = (kind: VehicleKind) => SPECS[kind].wheelRadius + SPECS[kind].suspension * 0.8 + 0.1;

export function headingOf(q: RAPIER.Rotation): number {
  const fx = -2 * (q.x * q.z + q.w * q.y);
  const fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
  return Math.atan2(fx, -fz);
}
export const headingQuat = (heading: number): RAPIER.Rotation => ({ x: 0, y: Math.sin(-heading / 2), z: 0, w: Math.cos(heading / 2) });

export type VehicleState = [
  x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, vx: number, vy: number, vz: number,
  wx: number, wy: number, wz: number, steer: number, lean: number, speed: number,
];

export class Vehicle {
  readonly spec: VehicleSpec;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly occupants: Record<SeatName, string | null> = { driver: null, passenger: null };
  readonly checkpoints: { x: number; y: number; z: number; heading: number }[] = [];
  steer = 0;
  /** Forward speed in metres per second, negative in reverse. */
  speed = 0;
  lean = 0;
  wheelsDown = 0;
  /** True when another machine decides where this vehicle is. */
  remote = false;
  /** Seconds spent overturned. */
  overturned = 0;

  constructor(private readonly world: RAPIER.World, readonly id: string, readonly kind: VehicleKind) {
    const spec = (this.spec = SPECS[kind]);
    const [hx, hy, hz] = spec.half;
    const m = spec.mass;
    const box = (a: number, b: number) => (m / 3) * (a * a + b * b);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setCcdEnabled(true)
        .setAngularDamping(0.6)
        .setCanSleep(false)
        // A low centre of mass stops the car tipping in corners.
        .setAdditionalMassProperties(m, { x: 0, y: -0.28, z: 0 }, { x: box(0.5, hz), y: box(Math.max(hx, 0.5), hz), z: box(Math.max(hx, 0.5), 0.5) }, { x: 0, y: 0, z: 0, w: 1 }),
    );
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(hx - 0.08, hy - 0.08, hz - 0.08, 0.08).setTranslation(0, 0.16, 0).setDensity(0).setFriction(0.15).setRestitution(0.05),
      this.body,
    );
    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    for (const z of [-spec.axle, spec.axle]) {
      for (const x of [-spec.track, spec.track]) {
        const i = this.controller.numWheels();
        this.controller.addWheel({ x, y: -0.1, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, spec.suspension, spec.wheelRadius);
        this.controller.setWheelSuspensionStiffness(i, 38);
        this.controller.setWheelSuspensionCompression(i, 5);
        this.controller.setWheelSuspensionRelaxation(i, 6);
        this.controller.setWheelMaxSuspensionTravel(i, 0.22);
        this.controller.setWheelMaxSuspensionForce(i, m * 40);
        this.controller.setWheelFrictionSlip(i, 2.2);
        this.controller.setWheelSideFrictionStiffness(i, 1);
      }
    }
  }

  get heading(): number {
    return headingOf(this.body.rotation());
  }

  /** Height of the ground contact, for road lookups. */
  get baseY(): number {
    return this.body.translation().y - restHeight(this.kind);
  }

  place(x: number, groundY: number, z: number, heading: number): void {
    this.body.setTranslation({ x, y: groundY + restHeight(this.kind) + 0.05, z }, true);
    this.body.setRotation(headingQuat(heading), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = this.speed = this.lean = this.overturned = 0;
  }

  setRemote(remote: boolean): void {
    if (this.remote === remote) return;
    this.remote = remote;
    this.body.setEnabled(true);
    this.body.setBodyType(remote ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic, true);
  }

  /** Position, rotation, velocity, spin, steering, lean and speed. */
  state(): VehicleState {
    const { x, y, z } = this.body.translation();
    const q = this.body.rotation();
    const v = this.body.linvel();
    const w = this.body.angvel();
    return [x, y, z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z, this.steer, this.lean, this.speed];
  }

  apply(s: VehicleState): void {
    this.body.setTranslation({ x: s[0], y: s[1], z: s[2] }, true);
    this.body.setRotation({ x: s[3], y: s[4], z: s[5], w: s[6] }, true);
    if (!this.remote) {
      this.body.setLinvel({ x: s[7], y: s[8], z: s[9] }, true);
      this.body.setAngvel({ x: s[10], y: s[11], z: s[12] }, true);
    }
    [this.steer, this.lean, this.speed] = [s[13], s[14], s[15]];
  }

  /** Applies controls. Call once before each world step. */
  drive(input: DriveInput | null, onRoad: boolean): void {
    const { spec, controller: c, body } = this;
    const q = body.rotation();
    const v = body.linvel();
    const heading = headingOf(q);
    this.speed = v.x * Math.sin(heading) - v.z * Math.cos(heading);
    const throttle = clamp(input?.throttle ?? 0, -1, 1);

    let force = 0;
    let brake = 0;
    const limit = onRoad ? spec.maxSpeed : OFF_ROAD_SPEED;
    if (throttle > 0) {
      if (this.speed < -0.5) brake = 11 * throttle;
      else force = spec.acceleration * throttle * Math.max(0, 1 - Math.max(0, this.speed) / limit);
    } else if (throttle < 0) {
      if (this.speed > 0.5) brake = -11 * throttle;
      else force = 4 * throttle * Math.max(0, 1 + this.speed / MAX_REVERSE);
    } else {
      brake = 1;
    }
    if (!onRoad && this.speed > OFF_ROAD_SPEED) brake = Math.max(brake, 7);
    // An empty vehicle stays parked, and a stopped one does not roll down a hill.
    if (input === null || (throttle === 0 && Math.abs(this.speed) < 0.8)) brake = 14;

    const grip = Math.atan((2 * spec.axle * spec.lateral) / Math.max(1, this.speed * this.speed));
    const target = clamp(input?.steer ?? 0, -1, 1) * Math.min(spec.maxSteer, grip);
    const rate = 2.2 * FIXED_DT;
    this.steer += clamp(target - this.steer, -rate, rate);

    for (let i = 0; i < 4; i++) {
      const rear = i >= 2;
      // Controller forward is +Z, so forces and steering are mirrored for a -Z nose.
      c.setWheelEngineForce(i, (-force * spec.mass) / 4);
      c.setWheelBrake(i, ((brake + (input?.handbrake && rear ? 22 : 0)) * spec.mass * FIXED_DT) / 4);
      c.setWheelSteering(i, rear ? 0 : -this.steer);
      c.setWheelFrictionSlip(i, input?.handbrake && rear ? 1.1 : 2.2);
    }
    c.updateVehicle(FIXED_DT, undefined, WORLD_GROUPS);
    this.wheelsDown = [0, 1, 2, 3].filter((i) => c.wheelIsInContact(i)).length;

    const up = { x: 2 * (q.x * q.y - q.w * q.z), y: 1 - 2 * (q.x * q.x + q.z * q.z), z: 2 * (q.y * q.z + q.w * q.x) };
    this.overturned = up.y < 0.35 ? this.overturned + FIXED_DT : 0;
    if (this.kind === 'bike') {
      // Turn the bike's up axis back toward the world's, but leave pitch on slopes to the suspension.
      const right = { x: Math.cos(heading), z: Math.sin(heading) };
      const roll = up.x * right.x + up.z * right.z;
      const w = body.angvel();
      const fx = Math.sin(heading);
      const fz = -Math.cos(heading);
      const rollRate = w.x * fx + w.z * fz;
      const torque = (-roll * 60 - rollRate * 9) * spec.mass * 0.35 * FIXED_DT;
      body.applyTorqueImpulse({ x: fx * torque, y: 0, z: fz * torque }, true);
    }
    const yawRate = -body.angvel().y;
    const lean = this.kind === 'bike' ? clamp(Math.atan((this.speed * yawRate) / 9.81), -0.7, 0.7) : 0;
    this.lean += (lean - this.lean) * 0.12;
  }

  dispose(): void {
    this.world.removeVehicleController(this.controller);
    this.world.removeRigidBody(this.body);
  }
}
