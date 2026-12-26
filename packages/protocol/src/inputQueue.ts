import { IDLE, type PlayerInput } from '@hydverse/sim';
import { unpackInput, type InputFrame } from './messages';

/** Steps to hold back so ordinary network jitter does not leave a gap. */
const TARGET = 2;
const MOST = 9;
/** Look at the shortest the queue has been over this many steps. */
const REVIEW_STEPS = 60;
/** Repeat the last keys for this long when input is late, then let go. */
const COAST_STEPS = 15;
const REFILL_PER_STEP = 1.25;
const BURST = 90;

/** One player's inputs. The server uses exactly one per step, so sending faster gains nothing. */
export class InputQueue {
  private frames: InputFrame[] = [];
  private newest = 0;
  private last: PlayerInput = IDLE;
  private dry = COAST_STEPS;
  private filling = true;
  private shortest = Infinity;
  private reviewed = 0;
  private allowance = BURST;
  ack = 0;
  dropped = 0;

  push(frames: readonly InputFrame[]): void {
    for (const f of frames) {
      if (f[0] <= this.newest) continue;
      this.newest = f[0];
      if (this.allowance < 1) {
        this.dropped++;
        continue;
      }
      this.allowance--;
      this.frames.push(f);
    }
  }

  /** The input for this step. */
  next(): PlayerInput {
    this.allowance = Math.min(BURST, this.allowance + REFILL_PER_STEP);
    if (this.filling && this.frames.length < TARGET) return this.late();
    this.filling = false;
    let once = 0;
    // Too far behind: skip ahead, but keep single presses.
    if (this.frames.length > MOST) {
      while (this.frames.length > TARGET) {
        once |= this.frames.shift()![3] & 0b11100;
        this.dropped++;
      }
    }
    // A queue that never empties is only adding delay, so use up one extra input a second.
    this.shortest = Math.min(this.shortest, this.frames.length);
    if (++this.reviewed >= REVIEW_STEPS) {
      if (this.shortest > TARGET) once |= this.frames.shift()![3] & 0b11100;
      this.shortest = Infinity;
      this.reviewed = 0;
    }
    const frame = this.frames.shift();
    if (!frame) {
      this.filling = true;
      return this.late();
    }
    this.dry = 0;
    this.ack = frame[0];
    const input = unpackInput([frame[0], frame[1], frame[2], frame[3] | once, frame[4]]);
    this.last = { ...input, interact: false, ride: false, recover: false };
    return input;
  }

  private late(): PlayerInput {
    return this.dry++ < COAST_STEPS ? this.last : { ...IDLE, yaw: this.last.yaw };
  }

  /** Starts again after a reconnection, when the client counts from 1. */
  reset(): void {
    Object.assign(this, new InputQueue());
  }
}
