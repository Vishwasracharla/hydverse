/**
 * World axes: X east, Y up, Z south, in metres.
 * Heading is clockwise from north in radians and is never wrapped, so it interpolates safely.
 */
export interface VehicleState {
  x: number;
  z: number;
  heading: number;
  /** Metres per second. Negative in reverse. */
  speed: number;
  /** Front wheel angle in radians. Positive turns right. */
  steer: number;
}

export interface DriveInput {
  /** -1 brake or reverse, 1 accelerate */
  throttle: number;
  /** -1 left, 1 right */
  steer: number;
  handbrake: boolean;
}

const WHEELBASE = 2.5;
const MAX_SPEED = 33;
const MAX_REVERSE = 7;
const MAX_STEER = 0.55;
const MAX_LATERAL_ACCEL = 8;
const OFF_ROAD_SPEED = 9;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const toward = (v: number, target: number, amount: number) =>
  v < target ? Math.min(target, v + amount) : Math.max(target, v - amount);

/** Placeholder arcade car for M0. No collision; the physics engine arrives with M2. */
export function stepVehicle(s: VehicleState, input: DriveInput, onRoad: boolean, dt: number): VehicleState {
  const throttle = clamp(input.throttle, -1, 1);
  let speed = s.speed;
  if (throttle > 0) {
    speed += speed < 0 ? 12 * throttle * dt : 7 * throttle * (1 - speed / MAX_SPEED) * dt;
  } else if (throttle < 0) {
    speed += (speed > 0 ? 12 : 4) * throttle * dt;
  } else {
    speed = toward(speed, 0, 1.2 * dt);
  }
  if (input.handbrake) speed = toward(speed, 0, 16 * dt);
  if (!onRoad && Math.abs(speed) > OFF_ROAD_SPEED) {
    speed = toward(speed, Math.sign(speed) * OFF_ROAD_SPEED, 14 * dt);
  }
  speed = clamp(speed, -MAX_REVERSE, MAX_SPEED);

  const gripLimit = Math.atan((WHEELBASE * MAX_LATERAL_ACCEL) / Math.max(speed * speed, 1));
  const target = clamp(input.steer, -1, 1) * Math.min(MAX_STEER, gripLimit);
  const steer = toward(s.steer, target, 1.8 * dt);
  const heading = s.heading + ((speed * Math.tan(steer)) / WHEELBASE) * dt;
  return {
    x: s.x + Math.sin(heading) * speed * dt,
    z: s.z - Math.cos(heading) * speed * dt,
    heading,
    speed,
    steer,
  };
}
