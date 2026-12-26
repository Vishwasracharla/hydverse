import type { RoutePoint } from './mapData';
import type { DriveInput } from './input';

/** The part of a vehicle the driver looks at. */
export interface Drivable { x: number; z: number; heading: number; speed: number }

const CRUISE = 18;
const LATERAL = 3;
const BRAKING = 3.5;

/** Deterministic driver for a compiled route. Slows for corners and brakes ahead of them. */
export class RouteDriver {
  private readonly limits: number[];
  private readonly spacing: number;
  private index = 0;
  /** Largest distance from the route so far, in metres. */
  worstError = 0;
  travelled = 0;

  constructor(private readonly points: readonly RoutePoint[], private readonly closed: boolean) {
    const n = points.length;
    this.spacing = Math.hypot(points[1]![0] - points[0]![0], points[1]![2] - points[0]![2]);
    this.limits = points.map((_, i) => {
      const [ax, , az] = this.at(i - 2);
      const [bx, , bz] = this.at(i);
      const [cx, , cz] = this.at(i + 2);
      const turn = Math.atan2(cx - bx, -(cz - bz)) - Math.atan2(bx - ax, -(bz - az));
      const angle = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
      const length = Math.max(1, Math.hypot(cx - ax, cz - az) / 2);
      return Math.min(CRUISE, Math.max(3, Math.sqrt((LATERAL * length) / Math.max(angle, 1e-4))));
    });
    for (let k = 2 * n - 1; k >= 0; k--) {
      if (!this.closed && k >= n - 1) continue;
      const next = this.limits[(k + 1) % n]!;
      this.limits[k % n] = Math.min(this.limits[k % n]!, Math.sqrt(next * next + 2 * BRAKING * this.spacing));
    }
  }

  /** Finds the route again after a recovery moved the vehicle back. */
  resume(x: number, z: number): void {
    const gap = (i: number) => Math.hypot(this.at(i)[0] - x, this.at(i)[2] - z);
    let best = this.index;
    for (let i = this.index - 40; i <= this.index + 10; i++) if (gap(i) < gap(best)) best = i;
    this.travelled += (best - this.index) * this.spacing;
    this.index = best;
  }

  private at(i: number): RoutePoint {
    const n = this.points.length;
    return this.points[this.closed ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i))]!;
  }

  get done(): boolean {
    return !this.closed && this.index >= this.points.length - 3;
  }

  reset(index = 0): void {
    this.index = index;
    this.worstError = 0;
    this.travelled = 0;
  }

  spawn(index = 0): { x: number; y: number; z: number; heading: number } {
    this.reset(index);
    const [x, y, z] = this.at(index);
    const [bx, , bz] = this.at(index + 1);
    return { x, y, z, heading: Math.atan2(bx - x, -(bz - z)) };
  }

  drive(s: Drivable): DriveInput {
    const distance = (i: number) => Math.hypot(this.at(i)[0] - s.x, this.at(i)[2] - s.z);
    // Only search ahead, so a route that passes over itself cannot jump levels.
    let ahead = 0;
    for (let k = 1; k <= 6; k++) if (distance(this.index + k) < distance(this.index + ahead)) ahead = k;
    this.index += ahead;
    this.travelled += ahead * this.spacing;
    this.worstError = Math.max(this.worstError, distance(this.index) - this.spacing / 2);
    const look = this.index + Math.max(2, Math.round((3 + Math.abs(s.speed) * 0.55) / this.spacing));
    const [tx, , tz] = this.at(look);
    const wanted = Math.atan2(tx - s.x, -(tz - s.z));
    const error = Math.atan2(Math.sin(wanted - s.heading), Math.cos(wanted - s.heading));
    const n = this.points.length;
    const limit = this.limits[this.closed ? this.index % n : Math.min(n - 1, this.index)]!;
    return {
      throttle: Math.min(1, Math.max(-1, (limit - s.speed) * 0.5)),
      steer: Math.min(1, Math.max(-1, error * 3)),
      handbrake: false,
    };
  }
}
