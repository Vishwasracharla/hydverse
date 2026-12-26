import { describe, expect, it, vi } from 'vitest';
import { BenchmarkRun } from '../src/game/benchmark';
import { isSoftwareRenderer } from '../src/game/capabilities';
import { meetsTarget, percentile, summarize } from '../src/game/frameStats';
import { LOW_PRESET, STANDARD_BENCH, internalSize, parseUrl } from '../src/game/settings';

vi.stubGlobal('__BUILD_ID__', 'test');

describe('frame statistics', () => {
  it('uses nearest-rank percentiles', () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile([], 95)).toBe(0);
  });
  it('counts only frames over 100 ms as hitches', () => {
    expect(summarize([16, 100, 101, 250]).hitchesOver100Ms).toBe(2);
  });
  it('applies both targets', () => {
    expect(meetsTarget(summarize(Array(100).fill(33)))).toBe(true);
    expect(meetsTarget(summarize(Array(100).fill(34)))).toBe(false);
    expect(meetsTarget(summarize([...Array(90).fill(16), ...Array(10).fill(51)]))).toBe(false);
    expect(meetsTarget(summarize([]))).toBe(false);
  });
});

describe('graphics settings', () => {
  it('never exceeds 1280x720 or pixel ratio 1 on the low preset', () => {
    expect(internalSize(1920, 1080, 2, LOW_PRESET)).toEqual({ width: 1280, height: 720 });
    expect(internalSize(1000, 500, 2, LOW_PRESET)).toEqual({ width: 1000, height: 500 });
    const wide = internalSize(3440, 1440, 1, LOW_PRESET);
    expect(wide.width).toBeLessThanOrEqual(1280);
    expect(wide.width / wide.height).toBeCloseTo(3440 / 1440, 1);
  });
  it('applies render scale', () => {
    expect(internalSize(1920, 1080, 1, { ...LOW_PRESET, renderScale: 0.5 })).toEqual({ width: 640, height: 360 });
  });
  it('ignores invalid URL options', () => {
    expect(parseUrl('?scale=9&duration=-1&warmup=x&distance=5')).toEqual({ settings: LOW_PRESET, scene: 'bridge', startMetres: 0, autoBench: false, plan: STANDARD_BENCH });
  });
});

it('recognises software renderers', () => {
  expect(isSoftwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))')).toBe(true);
  expect(isSoftwareRenderer('llvmpipe (LLVM 15)')).toBe(true);
  expect(isSoftwareRenderer('ANGLE (Intel, Mesa Intel(R) Xe Graphics (TGL GT2))')).toBe(false);
});

describe('benchmark run', () => {
  const cost = { drawCalls: 1, triangles: 2, activeChunks: 3 };
  const go = (plan: typeof STANDARD_BENCH, software = false, mark?: (r: BenchmarkRun) => void) => {
    const run = new BenchmarkRun(plan);
    mark?.(run);
    let now = 5000;
    // Warm-up frames are slow so leakage into the sample would show.
    const total = plan.warmupSeconds * 1000 + 5000;
    for (;;) {
      const delta = now < total ? 200 : 20;
      now += delta;
      if (run.frame(now, delta, 2, cost)) break;
    }
    return run.finish({
      scene: 'SYNTHETIC-M0', mapHash: null,
      capabilities: { webgl2: true, renderer: 'x', software, browser: 'x', devicePixelRatio: 1 },
      viewport: { width: 1, height: 1 }, internalResolution: { width: 1, height: 1 }, settings: LOW_PRESET, simulationSecondsDropped: 0,
    });
  };
  it('excludes warm-up and passes a fast full run', () => {
    const r = go(STANDARD_BENCH);
    expect(r.frames.frames).toBeGreaterThanOrEqual(4490);
    expect(r.frames.medianMs).toBe(20);
    expect(r.frames.hitchesOver100Ms).toBeLessThanOrEqual(1);
    expect(r.verdict).toBe('pass');
  });
  it('refuses to pass short, software or hidden runs', () => {
    expect(go({ warmupSeconds: 1, durationSeconds: 2 }).verdict).toBe('not-comparable');
    expect(go(STANDARD_BENCH, true).verdict).toBe('not-comparable');
    expect(go(STANDARD_BENCH, false, (r) => { r.hidden = true; }).verdict).toBe('not-comparable');
  });
});
