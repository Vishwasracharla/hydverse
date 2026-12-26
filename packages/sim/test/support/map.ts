import { existsSync, readFileSync } from 'node:fs';
import { Relief, RoadIndex, SOLID_LAYERS, StreetObjects, readLayer, type MapManifest, type RoadGraph, type TileProvider } from '../../src';

const dir = new URL('../../../../apps/web/public/maps/hyd-bridge/', import.meta.url);
export const mapBuilt = existsSync(new URL('manifest.json', dir));

export function loadMap() {
  const json = <T>(name: string) => JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as T;
  const manifest = json<MapManifest>('manifest.json');
  const s = manifest.tileSize;
  const xs = manifest.tiles.map((t) => t.x);
  const zs = manifest.tiles.map((t) => t.z);
  const relief = new Relief(manifest.terrain!, new Uint8Array(readFileSync(new URL(manifest.terrain!.file, dir))).buffer);
  const objects = manifest.solids && new StreetObjects(manifest, new Uint8Array(readFileSync(new URL(manifest.solids.file, dir))).buffer);
  const provider: TileProvider & { ground(x: number, z: number): number } = {
    ground: (x, z) => relief.height(x, z),
    tileSize: s,
    objects: (tx, tz) => objects?.at(tx, tz) ?? [],
    bounds: { minX: Math.min(...xs) * s, maxX: (Math.max(...xs) + 1) * s, minZ: Math.min(...zs) * s, maxZ: (Math.max(...zs) + 1) * s },
    has: (tx, tz) => manifest.tiles.some((t) => t.x === tx && t.z === tz),
    solids(tx, tz) {
      const tile = manifest.tiles.find((t) => t.x === tx && t.z === tz)!;
      const buffer = new Uint8Array(readFileSync(new URL(tile.file, dir))).buffer;
      return Object.fromEntries(SOLID_LAYERS.filter((l) => tile.layers[l]).map((l) => [l, readLayer(buffer, tile.layers[l]!).positions]));
    },
  };
  const graph = json<RoadGraph>('graph.json');
  return { manifest, provider, graph, objects, roads: new RoadIndex(graph.edges) };
}
