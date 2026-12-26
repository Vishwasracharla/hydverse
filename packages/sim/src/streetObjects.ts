import type { MapManifest } from './mapData';

/** Where the shapes of trees, posts, rocks and parked vehicles are stored. */
export interface ObjectsEntry {
  file: string;
  bytes: number;
  /** Shapes in each tile, in the order of the manifest */
  counts: number[];
}

/** Numbers stored for each shape: x, middle height, z, turn, half width or radius, half height, half length. */
export const OBJECT_STRIDE = 7;

/** An upright cylinder when halfLength is 0, otherwise a box turned about the vertical. World metres. */
export interface StreetObject { x: number; y: number; z: number; turn: number; half: number; halfHeight: number; halfLength: number }

/** Solid street objects of the whole map, looked up by tile. */
export class StreetObjects {
  private readonly tiles = new Map<string, { x: number; z: number; from: number; count: number }>();
  private readonly data: Int16Array;

  constructor({ solids, tiles, tileSize }: Pick<MapManifest, 'solids' | 'tiles' | 'tileSize'>, file: ArrayBuffer) {
    const total = solids!.counts.reduce((a, b) => a + b, 0);
    if (file.byteLength !== solids!.bytes || total * OBJECT_STRIDE * 2 !== solids!.bytes || solids!.counts.length !== tiles.length) {
      throw new Error(`Map file ${solids!.file} is incomplete. Reload the page, or run pnpm map:build again.`);
    }
    this.data = new Int16Array(file);
    let from = 0;
    tiles.forEach((t, i) => {
      const count = solids!.counts[i]!;
      this.tiles.set(`${t.x},${t.z}`, { x: t.x * tileSize, z: t.z * tileSize, from, count });
      from += count;
    });
  }

  at(tx: number, tz: number): StreetObject[] {
    const tile = this.tiles.get(`${tx},${tz}`);
    if (!tile) return [];
    return Array.from({ length: tile.count }, (_, i) => {
      const [x, y, z, turn, half, halfHeight, halfLength] = this.data.subarray((tile.from + i) * OBJECT_STRIDE, (tile.from + i + 1) * OBJECT_STRIDE) as unknown as number[];
      return { x: tile.x + x! / 100, y: y! / 100, z: tile.z + z! / 100, turn: turn! / 1e4, half: half! / 100, halfHeight: halfHeight! / 100, halfLength: halfLength! / 100 };
    });
  }
}

const SIDES = 8;

/** Closed prisms with outward faces: eight sides for a cylinder, four for a box. */
export function objectMesh(objects: readonly StreetObject[]): { vertices: Float32Array; indices: Uint32Array } {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const { x, y, z, turn, half, halfHeight, halfLength } of objects) {
    const ring: [number, number][] = halfLength
      ? [[half, halfLength], [half, -halfLength], [-half, -halfLength], [-half, halfLength]]
      : Array.from({ length: SIDES }, (_, i) => [half * Math.cos((i * 2 * Math.PI) / SIDES), -half * Math.sin((i * 2 * Math.PI) / SIDES)]);
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const first = vertices.length / 3;
    const n = ring.length;
    for (const up of [-halfHeight, halfHeight]) for (const [u, v] of ring) vertices.push(x + u * c + v * s, y + up, z + v * c - u * s);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(first + i, first + j, first + n + j, first + i, first + n + j, first + n + i);
      if (i > 1) indices.push(first + n, first + n + i - 1, first + n + i, first, first + i, first + i - 1);
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
