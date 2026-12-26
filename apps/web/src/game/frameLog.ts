import { percentile } from './frameStats';

const KEEP = 600;
const KEEP_LONG = 30;
export const LONG_MS = 50;

/** Running totals of work that can hold up a frame. Only their changes matter. */
export interface Work {
  /** Map tiles turned into meshes */
  tiles: number;
  /** Street zones on screen */
  zones: number;
  /** 1 while parts of a zone are being added */
  adding: number;
  programs: number;
  /** Changes of the drawing size */
  sizes: number;
  shadow: number;
}

export interface LongFrame {
  /** performance.now() when it ended */
  at: number;
  ms: number;
  cause: string;
}

/** The most likely reason for a long frame, from what the game did just before it. */
export function likelyCause(ms: number, mainMs: number, before: Work, after: Work): string {
  const out: string[] = [];
  const programs = after.programs - before.programs;
  if (programs > 0) out.push(`${programs} graphics program${programs > 1 ? 's' : ''} compiled`);
  if (after.sizes !== before.sizes) out.push('drawing size changed');
  if (after.shadow !== before.shadow) out.push('shadow size changed');
  if (after.zones > before.zones) out.push('street zone added');
  else if (after.adding) out.push('part of a street zone added');
  if (after.zones < before.zones) out.push('street zone dropped');
  if (after.tiles > before.tiles) out.push('map tile built');
  if (out.length) return out.join(', ');
  return mainMs > ms * 0.6 ? 'game code' : 'graphics card or browser';
}

/** Remembers recent frame times. Costs a few number copies a frame. */
export class FrameLog {
  private readonly ring = new Float32Array(KEEP);
  private next = 0;
  private count = 0;
  private work: Work = { tiles: 0, zones: 0, adding: 0, programs: 0, sizes: 0, shadow: 0 };
  readonly long: LongFrame[] = [];

  /** Starts again, after loading. */
  reset(work: Work): void {
    this.next = this.count = 0;
    this.long.length = 0;
    Object.assign(this.work, work);
  }

  /** The time covers the frame before this one, so the work given is that frame's too. */
  add(now: number, ms: number, mainMs: number, work: Work): void {
    this.ring[this.next] = ms;
    this.next = (this.next + 1) % KEEP;
    this.count = Math.min(KEEP, this.count + 1);
    if (ms > LONG_MS) {
      this.long.unshift({ at: now, ms, cause: likelyCause(ms, mainMs, this.work, work) });
      if (this.long.length > KEEP_LONG) this.long.pop();
    }
    Object.assign(this.work, work);
  }

  /** Oldest first */
  times(): number[] {
    const out: number[] = [];
    for (let i = this.count; i > 0; i--) out.push(this.ring[(this.next - i + KEEP) % KEEP]!);
    return out;
  }

  summary(): { fps: number; medianFps: number; lowFps: number; frames: number } {
    const all = this.times(), last = all.slice(-20), sorted = [...all].sort((a, b) => a - b);
    const mean = last.reduce((n, x) => n + x, 0) / Math.max(1, last.length);
    const fps = (ms: number) => (ms > 0 ? 1000 / ms : 0);
    return { fps: fps(mean), medianFps: fps(percentile(sorted, 50)), lowFps: fps(percentile(sorted, 99)), frames: all.length };
  }
}
