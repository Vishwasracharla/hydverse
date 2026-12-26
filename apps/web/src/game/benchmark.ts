import type { VehicleKind } from '@hydverse/sim';
import type { Capabilities } from './capabilities';
import { meetsTarget, summarize, type FrameSummary } from './frameStats';
import type { World } from './world';
import { STANDARD_BENCH, type BenchPlan, type GraphicsSettings } from './settings';

export interface FrameCost {
  drawCalls: number;
  triangles: number;
  activeChunks: number;
}

export interface BenchmarkResult {
  schema: 1;
  scene: World['id'];
  mapHash: string | null;
  vehicle: VehicleKind;
  build: string;
  finishedAt: string;
  plan: BenchPlan;
  capabilities: Capabilities;
  viewport: { width: number; height: number };
  internalResolution: { width: number; height: number };
  settings: GraphicsSettings;
  frames: FrameSummary;
  /** JavaScript time for simulation plus draw submission. Excludes GPU time. */
  mainThread: { medianMs: number; p95Ms: number };
  peak: FrameCost;
  simulationSecondsDropped: number;
  /** Reasons this run cannot count as laptop evidence. Empty means it counts. */
  notes: string[];
  verdict: 'pass' | 'fail' | 'not-comparable';
}

export function judge(frames: FrameSummary, notes: string[]): BenchmarkResult['verdict'] {
  if (notes.length) return 'not-comparable';
  return meetsTarget(frames) ? 'pass' : 'fail';
}

/** Collects frames after warm-up. Times are requestAnimationFrame timestamps in milliseconds. */
export class BenchmarkRun {
  private startMs: number | null = null;
  private readonly frameMs: number[] = [];
  private readonly mainMs: number[] = [];
  private readonly peak: FrameCost = { drawCalls: 0, triangles: 0, activeChunks: 0 };
  hidden = false;
  resized = false;

  constructor(readonly plan: BenchPlan) {}

  /** Returns true when the run is complete. */
  frame(nowMs: number, deltaMs: number, mainMs: number, cost: FrameCost): boolean {
    this.startMs ??= nowMs;
    const elapsed = (nowMs - this.startMs) / 1000;
    if (elapsed <= this.plan.warmupSeconds) return false;
    this.frameMs.push(deltaMs);
    this.mainMs.push(mainMs);
    this.peak.drawCalls = Math.max(this.peak.drawCalls, cost.drawCalls);
    this.peak.triangles = Math.max(this.peak.triangles, cost.triangles);
    this.peak.activeChunks = Math.max(this.peak.activeChunks, cost.activeChunks);
    return elapsed >= this.plan.warmupSeconds + this.plan.durationSeconds;
  }

  progress(nowMs: number): { phase: 'warm-up' | 'measuring'; secondsLeft: number } {
    const elapsed = this.startMs === null ? 0 : (nowMs - this.startMs) / 1000;
    const { warmupSeconds, durationSeconds } = this.plan;
    return elapsed <= warmupSeconds
      ? { phase: 'warm-up', secondsLeft: warmupSeconds - elapsed }
      : { phase: 'measuring', secondsLeft: Math.max(0, warmupSeconds + durationSeconds - elapsed) };
  }

  finish(
    env: Pick<BenchmarkResult, 'scene' | 'mapHash' | 'vehicle' | 'capabilities' | 'viewport' | 'internalResolution' | 'settings' | 'simulationSecondsDropped'>,
  ): BenchmarkResult {
    const notes: string[] = [];
    if (env.capabilities.software) notes.push('Software rendering: not a GPU measurement.');
    if (this.hidden) notes.push('The tab was hidden during the run.');
    if (this.resized) notes.push('The window was resized during the run.');
    if (this.plan.warmupSeconds < STANDARD_BENCH.warmupSeconds || this.plan.durationSeconds < STANDARD_BENCH.durationSeconds) {
      notes.push('Shorter than the standard 15 s warm-up and 90 s drive.');
    }
    const frames = summarize(this.frameMs);
    const main = summarize(this.mainMs);
    return {
      schema: 1,
      build: __BUILD_ID__,
      finishedAt: new Date().toISOString(),
      plan: this.plan,
      ...env,
      frames,
      mainThread: { medianMs: main.medianMs, p95Ms: main.p95Ms },
      peak: this.peak,
      notes,
      verdict: judge(frames, notes),
    };
  }
}
