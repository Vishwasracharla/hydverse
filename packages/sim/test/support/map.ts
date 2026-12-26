import { existsSync, readFileSync } from 'node:fs';
import { Relief, RoadIndex, SOLID_LAYERS, readLayer, type MapManifest, type RoadGraph, type TileProvider } from '../../src';

const dir = new URL('../../../../apps/web/public/maps/hyd-bridge/', import.meta.url);
export const mapBuilt = existsSync(new URL('manifest.json', dir));

export function loadMap() {
  const json = <T>(name: string) => JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as T;
  const manifest = json<MapManifest>('manifest.json');
  const s = manifest.tileSize;
  const xs = manifest.tiles.map((t) => t.x);
  const zs = manifest.tiles.map((t) => t.z);
  const relief = new Relief(manifest.terrain!, new Int16Array(new Uint8Array(readFileSync(new URL(manifest.terrain!.file, dir))).buffer));
  const provider: TileProvider & { ground(x: number, z: number): number } = {
    ground: (x, z) => relief.height(x, z),
    tileSize: s,
    bounds: { minX: Math.min(...xs) * s, maxX: (Math.max(...xs) + 1) * s, minZ: Math.min(...zs) * s, maxZ: (Math.max(...zs) + 1) * s },
    has: (tx, tz) => manifest.tiles.some((t) => t.x === tx && t.z === tz),
    solids(tx, tz) {
      const tile = manifest.tiles.find((t) => t.x === tx && t.z === tz)!;
      const buffer = new Uint8Array(readFileSync(new URL(tile.file, dir))).buffer;
      return Object.fromEntries(SOLID_LAYERS.filter((l) => tile.layers[l]).map((l) => [l, readLayer(buffer, tile.layers[l]!).positions]));
    },
  };
  return { manifest, provider, roads: new RoadIndex(json<RoadGraph>('graph.json').edges) };
}
