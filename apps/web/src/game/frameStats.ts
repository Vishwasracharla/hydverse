export const HITCH_MS = 100;
export const TARGET_MEDIAN_FPS = 30;
export const TARGET_P95_MS = 50;

/** Nearest-rank percentile of an ascending array. */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

export interface FrameSummary {
  frames: number;
  medianFps: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  hitchesOver100Ms: number;
}

export function summarize(frameMs: ArrayLike<number>): FrameSummary {
  const sorted = Float64Array.from(frameMs).sort();
  const medianMs = percentile(sorted, 50);
  return {
    frames: sorted.length,
    medianFps: medianMs > 0 ? 1000 / medianMs : 0,
    medianMs,
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length ? sorted[sorted.length - 1]! : 0,
    hitchesOver100Ms: sorted.filter((ms) => ms > HITCH_MS).length,
  };
}

export const meetsTarget = (s: FrameSummary) =>
  s.frames > 0 && s.medianFps >= TARGET_MEDIAN_FPS && s.p95Ms <= TARGET_P95_MS;
