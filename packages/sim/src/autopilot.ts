import { leftLane, nearestTrack } from './syntheticTrack';
import type { DriveInput, VehicleState } from './vehicle';

const CRUISE_SPEED = 18;
const LOOKAHEAD_SAMPLES = 7;

export function spawnState(): VehicleState {
  return { ...leftLane(0), speed: 0, steer: 0 };
}

/** Deterministic: with fixed steps from spawnState it repeats the same drive every time. */
export function autopilot(s: VehicleState): DriveInput {
  const target = leftLane(nearestTrack(s.x, s.z).index + LOOKAHEAD_SAMPLES);
  const wanted = Math.atan2(target.x - s.x, -(target.z - s.z));
  const error = Math.atan2(Math.sin(wanted - s.heading), Math.cos(wanted - s.heading));
  return {
    throttle: Math.min(1, Math.max(-1, (CRUISE_SPEED - s.speed) * 0.5)),
    steer: Math.min(1, Math.max(-1, error * 4)),
    handbrake: false,
  };
}
