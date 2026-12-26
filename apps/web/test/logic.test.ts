import { describe, expect, it, vi } from 'vitest';
import type { MapManifest, TileEntry } from '@hydverse/sim';
import { DEFAULT_BINDINGS, keyLabel, parseBindings, rebind } from '../src/game/input';
import { TileStore } from '../src/game/tileStore';
import { BenchmarkRun } from '../src/game/benchmark';
import { isSoftwareRenderer } from '../src/game/capabilities';
import { meetsTarget, percentile, summarize } from '../src/game/frameStats';
import { PRESETS, STANDARD_BENCH, internalSize, parseUrl } from '../src/game/settings';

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
    expect(internalSize(1920, 1080, 2, PRESETS.medium)).toEqual({ width: 1280, height: 720 });
    expect(internalSize(1000, 500, 2, PRESETS.medium)).toEqual({ width: 1000, height: 500 });
    const wide = internalSize(3440, 1440, 1, PRESETS.medium);
    expect(wide.width).toBeLessThanOrEqual(1280);
    expect(wide.width / wide.height).toBeCloseTo(3440 / 1440, 1);
  });
  it('applies render scale', () => {
    expect(internalSize(1920, 1080, 1, { ...PRESETS.medium, renderScale: 0.5 })).toEqual({ width: 640, height: 360 });
  });
  it('ignores invalid URL options', () => {
    expect(parseUrl('?scale=9&duration=-1&warmup=x&distance=5')).toEqual({ settings: PRESETS.medium, scene: 'bridge', startMetres: 0, route: 'loop', vehicle: 'car', join: null, debug: false, autoBench: false, plan: STANDARD_BENCH });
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
      scene: 'SYNTHETIC-M0', mapHash: null, vehicle: 'car',
      capabilities: { webgl2: true, renderer: 'x', software, browser: 'x', devicePixelRatio: 1 },
      viewport: { width: 1, height: 1 }, internalResolution: { width: 1, height: 1 }, settings: PRESETS.medium, simulationSecondsDropped: 0,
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

describe('key bindings', () => {
  it('swaps a key that is already used', () => {
    const next = rebind(DEFAULT_BINDINGS, 'forward', 'KeyE')!;
    expect(next.forward).toBe('KeyE');
    expect(next.interact).toBe('KeyW');
  });
  it('refuses reserved keys and repairs bad saved data', () => {
    expect(rebind(DEFAULT_BINDINGS, 'map', 'Escape')).toBeNull();
    for (const bad of [null, 'nonsense', '{"forward":"KeyS"}', '{"forward":5}', '{"map":"Escape"}']) expect(parseBindings(bad)).toEqual(DEFAULT_BINDINGS);
    expect(parseBindings('{"forward":"KeyI"}').forward).toBe('KeyI');
  });
  it('names keys', () => {
    expect(['KeyW', 'ShiftLeft', 'Digit4', 'Space'].map(keyLabel)).toEqual(['W', 'Left Shift', '4', 'Space']);
  });
});

describe('tile store', () => {
  const tiles: TileEntry[] = Array.from({ length: 20 }, (_, x) => ({ x, z: 0, file: `${x}.bin`, bytes: 4, layers: {} }));
  const manifest = { tileSize: 100, mapHash: 'abcdefabcdefabcdef', tiles } as unknown as MapManifest;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const make = (respond: (url: string) => Response) => {
    const log: string[] = [];
    const store = new TileStore(manifest, '/', (t) => log.push(`+${t.x}`), (t) => log.push(`-${t.x}`), async (url) => respond(url));
    return { store, log };
  };
  it('loads nearest first, looks ahead, and evicts only far tiles', async () => {
    const { store, log } = make(() => new Response(new Uint8Array(4)));
    store.update([{ x: 50, z: 50 }, { x: 350, z: 50 }], 160, 400);
    await settle();
    expect(log.sort()).toEqual(['+0', '+1', '+2', '+3', '+4']);
    log.length = 0;
    store.update([{ x: 450, z: 50 }], 50, 400);
    expect(log).toEqual([]);
    store.update([{ x: 1550, z: 50 }], 50, 400);
    expect(log.sort()).toEqual(['-0', '-1', '-2', '-3', '-4']);
  });
  it('retries later, reports repeated failure, and recovers', async () => {
    let broken = true;
    const { store } = make(() => (broken ? new Response('', { status: 500 }) : new Response(new Uint8Array(4))));
    store.update([{ x: 150, z: 50 }], 120, 400);
    await settle();
    expect(store.problem).toContain('cannot be loaded');
    broken = false;
    store.update([{ x: 150, z: 50 }], 120, 400);
    await settle();
    expect(store.size).toBe(0);
    store.update([{ x: 150, z: 50 }], 120, 400, performance.now() + 5000);
    await settle();
    expect(store.size).toBe(3);
    expect(store.problem).toBeNull();
  });
  it('rejects a damaged file', async () => {
    await expect(make(() => new Response('x')).store.preload(50, 50, 80)).rejects.toThrow('incomplete');
  });
});
