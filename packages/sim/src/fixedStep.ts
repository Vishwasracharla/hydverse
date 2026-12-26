export const FIXED_DT = 1 / 60;
/** Longest real time simulated in one frame. Anything beyond it is dropped (background tab, long hitch). */
export const MAX_CATCH_UP = 0.25;

export class FixedStepper {
  private accumulator = 0;
  /** Seconds of real time discarded by the catch-up clamp. */
  droppedSeconds = 0;

  /** Runs whole steps and returns the 0..1 blend between the last two states. */
  advance(elapsedSeconds: number, step: () => void): number {
    const elapsed = Math.max(0, elapsedSeconds);
    const used = Math.min(elapsed, MAX_CATCH_UP);
    this.droppedSeconds += elapsed - used;
    this.accumulator += used;
    // The epsilon stops float error from deferring a step that is exactly due.
    while (this.accumulator >= FIXED_DT - 1e-9) {
      step();
      this.accumulator -= FIXED_DT;
    }
    this.accumulator = Math.max(0, this.accumulator);
    return Math.min(1, this.accumulator / FIXED_DT);
  }

  reset(): void {
    this.accumulator = 0;
    this.droppedSeconds = 0;
  }
}
