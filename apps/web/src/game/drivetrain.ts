import type { VehicleKind } from '@hydverse/sim';

/** Speed in metres per second at the red line of each gear. Chosen to feel right, not taken from a real vehicle. */
const GEARS: Record<VehicleKind, readonly number[]> = {
  car: [9, 16, 23, 31, 41],
  bike: [10, 16, 22, 29, 36, 44],
};
export const REDLINE: Record<VehicleKind, number> = { car: 7000, bike: 10000 };
const IDLE = 0.13;
/** Seconds a gear is held before the next change */
const HOLD = 0.35;

/** Works out engine speed and gear from how fast the vehicle moves. The physics has no gearbox, so this is for the dial and the sound. */
export class Drivetrain {
  /** Engine speed from 0 to 1, where 1 is the red line */
  revs = 0;
  /** 0 is neutral, -1 is reverse */
  gear = 0;
  private held = 0;
  private kind: VehicleKind | null = null;

  update(speed: number, throttle: number, kind: VehicleKind | null, dt: number): void {
    if (kind !== this.kind) {
      this.kind = kind;
      this.gear = 0;
    }
    if (!kind) {
      this.revs += (0 - this.revs) * (1 - Math.exp(-5 * dt));
      return;
    }
    const top = GEARS[kind], v = Math.abs(speed);
    this.held += dt;
    if (speed < -0.4) this.gear = -1;
    else if (v < 0.4 && !throttle) this.gear = 0;
    else if (this.gear < 1) this.gear = 1;
    else {
      const load = v / top[this.gear - 1]!;
      const up = this.gear < top.length && load > (throttle ? 0.74 : 0.6);
      const down = this.gear > 1 && v < top[this.gear - 2]! * (throttle ? 0.5 : 0.42);
      // A recovery can change the speed at once, so only ordinary changes wait.
      if ((up || down) && (this.held > HOLD || load > 1)) {
        this.gear += up ? 1 : -1;
        this.held = 0;
      }
    }
    const load = this.gear === 0 ? 0 : v / top[Math.max(0, this.gear - 1)]!;
    // The clutch slips while pulling away, so the engine does not drop to nothing.
    const slip = throttle && this.gear === 1 ? 0.34 : IDLE;
    const wanted = Math.min(1, Math.max(slip, load) + throttle * 0.03);
    this.revs += (wanted - this.revs) * (1 - Math.exp(-9 * dt));
  }

  get label(): string {
    return this.gear < 0 ? 'R' : this.gear === 0 ? 'N' : String(this.gear);
  }
}
