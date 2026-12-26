import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, RoadIndex, RouteDriver, SurfaceSampler, stepVehicle,
  type MapManifest, type RoadEdge, type RoadGraph, type RoutePoint, type TileEntry,
} from '../src';

/** Floor at y 0 for x 0..8 and a deck at y 6 above it. */
function fixture() {
  const quad = (x0: number, x1: number, y: number) => [x0, y, 0, x0, y, 8, x1, y, 8, x0, y, 0, x1, y, 8, x1, y, 0];
  const tiles: TileEntry[] = [
    { x: 0, z: 0, file: '', bytes: 0, layers: { floor: { offset: 0, vertices: 6 }, deck: { offset: 72, vertices: 6 } } },
    { x: 1, z: 0, file: '', bytes: 0, layers: { floor: { offset: 0, vertices: 6 } } },
  ];
  const buffers = [new Float32Array([...quad(0, 8, 0), ...quad(2, 6, 6)]).buffer, new Float32Array(quad(0, 8, 0)).buffer];
  return new SurfaceSampler(tiles, buffers, 8);
}

describe('surface sampler', () => {
  const s = fixture();
  it('keeps stacked levels apart', () => {
    expect(s.heightAt(4, 4, 0)).toBe(0);
    expect(s.heightAt(4, 4, 6)).toBe(6);
    expect(s.heightAt(4, 4, 5.5)).toBe(6);
  });
  it('has no gap on a tile edge and none outside the map', () => {
    expect(s.heightAt(8, 4, 0)).toBe(0);
    expect(s.heightAt(16.5, 4, 0)).toBeNull();
  });
});

it('road index picks the road on the same level', () => {
  const road = (name: string, points: RoutePoint[]): RoadEdge =>
    ({ way: 1, a: '', b: '', name, class: 'secondary', width: 8, oneway: true, drivable: true, points });
  const index = new RoadIndex([road('Low', [[0, 0, -50], [0, 0, 50]]), road('High', [[-50, 7, 0], [50, 7, 0]])]);
  expect(index.nearest(0, 0, 1)?.edge.name).toBe('Low');
  expect(index.nearest(0, 7, 1)?.edge.name).toBe('High');
  expect(index.nearest(9, 0, 30)?.onRoad).toBe(false);
});

// The compiled map is generated, so these run only after `pnpm map:build`.
const dir = new URL('../../../apps/web/public/maps/hyd-bridge/', import.meta.url);
describe.skipIf(!existsSync(new URL('manifest.json', dir)))('compiled bridge map', () => {
  const json = <T>(name: string) => JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as T;
  const load = () => {
    const manifest = json<MapManifest>('manifest.json');
    const buffers = manifest.tiles.map((t) => new Uint8Array(readFileSync(new URL(t.file, dir))).buffer);
    return {
      manifest,
      surface: new SurfaceSampler(manifest.tiles, buffers, manifest.tileSize),
      roads: new RoadIndex(json<RoadGraph>('graph.json').edges),
    };
  };
  const map = load();

  it.each(Object.keys(map.manifest.routes))('drives %s without falling, jumping a seam or leaving the road', (name) => {
    const driver = new RouteDriver(map.manifest.routes[name]!, name === 'loop');
    const length = map.manifest.routes[name]!.length * 3;
    let s = driver.spawn();
    let worstStep = 0;
    let top = 0;
    let offRoad = 0;
    const names = new Set<string | null>();
    let steps = 0;
    while (!driver.done && driver.travelled < length && steps < 60 * 1200) {
      const next = stepVehicle(s, driver.drive(s), true, FIXED_DT);
      const y = map.surface.heightAt(next.x, next.z, s.y);
      expect(y, `no ground at ${next.x.toFixed(1)}, ${next.z.toFixed(1)}`).not.toBeNull();
      worstStep = Math.max(worstStep, Math.abs(y! - s.y));
      top = Math.max(top, y!);
      s = { ...next, y: y! };
      if (steps++ % 15 === 0) {
        const hit = map.roads.nearest(s.x, s.y, s.z);
        if (!hit?.onRoad) offRoad++;
        names.add(hit?.edge.name ?? null);
      }
    }
    expect(driver.done || driver.travelled >= length).toBe(true);
    expect(worstStep).toBeLessThan(0.06);
    expect(driver.worstError).toBeLessThan(3);
    expect(offRoad).toBe(0);
    expect(top).toBeGreaterThan(6);
    expect(names).toContain('Durgam Cheruvu Bridge');
  });

  it('separates the bridge from the road below and the lake', () => {
    expect(map.surface.heightAt(-189, 69, 0)).toBe(0);
    expect(map.surface.heightAt(-189, 69, 7)).toBeGreaterThan(6);
    expect(map.surface.heightAt(0, 250, 0)).toBeNull();
  });
});
