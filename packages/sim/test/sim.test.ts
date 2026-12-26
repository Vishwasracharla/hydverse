import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, FixedStepper, MAX_CATCH_UP, ROAD_WIDTH, autopilot, nearestTrack, spawnState, stepVehicle, trackPoint,
  type VehicleState,
} from '../src';

const rest: VehicleState = { x: 0, z: 0, heading: 0, speed: 0, steer: 0 };
function run(s: VehicleState, seconds: number, input: { throttle?: number; steer?: number; handbrake?: boolean }, onRoad = true) {
  for (let i = 0; i < Math.round(seconds / FIXED_DT); i++) {
    s = stepVehicle(s, { throttle: 0, steer: 0, handbrake: false, ...input }, onRoad, FIXED_DT);
  }
  return s;
}

describe('fixed stepper', () => {
  it.each([30, 60, 144])('runs 60 steps per second at %i FPS', (fps) => {
    const stepper = new FixedStepper();
    let steps = 0;
    for (let i = 0; i < fps * 10; i++) stepper.advance(1 / fps, () => steps++);
    expect(Math.abs(steps - 600)).toBeLessThanOrEqual(1);
    expect(stepper.droppedSeconds).toBe(0);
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

describe('vehicle', () => {
  it('drives north at heading 0', () => {
    const s = run(rest, 2, { throttle: 1 });
    expect(s.z).toBeLessThan(-5);
    expect(s.x).toBeCloseTo(0);
  });
  it('turns east when steering right', () => {
    expect(run(rest, 2, { throttle: 1, steer: 1 }).x).toBeGreaterThan(1);
  });
  it('brakes, then reverses', () => {
    const fast = run(rest, 3, { throttle: 1 });
    expect(run(fast, 0.5, { throttle: -1 }).speed).toBeLessThan(fast.speed);
    expect(run(fast, 8, { throttle: -1 }).speed).toBe(-7);
  });
  it('handbrake stops without reversing', () => {
    expect(run(run(rest, 3, { throttle: 1 }), 5, { handbrake: true }).speed).toBe(0);
  });
  it('is slowed off road', () => {
    expect(run(run(rest, 5, { throttle: 1 }), 3, { throttle: 1 }, false).speed).toBeLessThan(9.5);
  });
});

describe('benchmark drive', () => {
  const drive = () => {
    let s = spawnState();
    let worst = 0;
    let rightOfCentre = 0;
    for (let i = 0; i < 105 * 60; i++) {
      s = stepVehicle(s, autopilot(s), true, FIXED_DT);
      const { index, distance } = nearestTrack(s.x, s.z);
      const p = trackPoint(index);
      worst = Math.max(worst, distance);
      if ((s.x - p.x) * -p.dz + (s.z - p.z) * p.dx > 0) rightOfCentre++;
    }
    return { s, worst, rightOfCentre };
  };
  it('stays on the road, keeps left, and repeats exactly', () => {
    const a = drive();
    expect(a.worst).toBeLessThan(ROAD_WIDTH / 2 - 1);
    expect(a.rightOfCentre).toBe(0);
    expect(a.s.speed).toBeGreaterThan(16);
    expect(drive().s).toEqual(a.s);
  });
});
