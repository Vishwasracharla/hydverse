import { existsSync, readFileSync } from 'node:fs';
import {
  MAP_FORMAT, Relief, RoadIndex, SOLID_LAYERS, StreetObjects, readLayer, type MapManifest, type RoadGraph, type RoutePoint, type TileProvider,
} from '@hydverse/sim';

export interface ServerMap {
  hash: string;
  route: readonly RoutePoint[];
  provider: TileProvider;
  roads: RoadIndex;
}

const MAP_DIR = new URL('../../web/public/maps/hyd-bridge/', import.meta.url);
export const mapBuilt = () => existsSync(new URL('manifest.json', MAP_DIR));

/** Reads the compiled map once. Every room shares it. */
export function loadServerMap(dir = MAP_DIR): ServerMap {
  if (!existsSync(new URL('manifest.json', dir))) throw new Error('The map is not built. Run pnpm map:build first.');
  const json = <T>(name: string) => JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as T;
  const manifest = json<MapManifest>('manifest.json');
  if (manifest.format !== MAP_FORMAT) throw new Error('The map was built by a different version. Run pnpm map:build again.');
  const s = manifest.tileSize;
  const t = manifest.terrain;
  const relief = t && new Relief(t, new Uint8Array(readFileSync(new URL(t.file, dir))).buffer);
  const o = manifest.solids;
  const objects = o && new StreetObjects(manifest, new Uint8Array(readFileSync(new URL(o.file, dir))).buffer);
  const tiles = new Map(manifest.tiles.map((t) => {
    const buffer = new Uint8Array(readFileSync(new URL(t.file, dir))).buffer;
    const solids = Object.fromEntries(SOLID_LAYERS.filter((l) => t.layers[l]).map((l) => [l, readLayer(buffer, t.layers[l]!).positions]));
    return [`${t.x},${t.z}`, solids] as const;
  }));
  const xs = manifest.tiles.map((t) => t.x);
  const zs = manifest.tiles.map((t) => t.z);
  return {
    hash: manifest.mapHash,
    route: manifest.routes.loop!,
    roads: new RoadIndex(json<RoadGraph>('graph.json').edges),
    provider: {
      tileSize: s,
      bounds: { minX: Math.min(...xs) * s, maxX: (Math.max(...xs) + 1) * s, minZ: Math.min(...zs) * s, maxZ: (Math.max(...zs) + 1) * s },
      has: (tx, tz) => tiles.has(`${tx},${tz}`),
      solids: (tx, tz) => tiles.get(`${tx},${tz}`) ?? null,
      ...(objects ? { objects: (tx: number, tz: number) => objects.at(tx, tz) } : {}),
      ...(relief ? { ground: (x: number, z: number) => relief.height(x, z) } : {}),
    },
  };
}
