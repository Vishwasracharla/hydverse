import { readLayer, type TileEntry } from './mapData';

const CELL = 16;
/** Layers a vehicle can stand on. Water is left out, so a lake reads as no ground. */
export const SURFACE_LAYERS = ['floor', 'deck'] as const;
export const STEP_UP = 0.9;

/** Height queries over compiled triangles. Stacked roads are told apart by the current height. */
export class SurfaceSampler {
  private readonly cells = new Map<number, number[]>();
  private readonly triangles: number[] = [];

  constructor(tiles: readonly TileEntry[], buffers: readonly ArrayBuffer[], tileSize: number) {
    tiles.forEach((tile, i) => {
      for (const name of SURFACE_LAYERS) {
        const entry = tile.layers[name];
        if (!entry) continue;
        const p = readLayer(buffers[i]!, entry).positions;
        for (let k = 0; k < p.length; k += 9) this.add(p, k, tile.x * tileSize, tile.z * tileSize);
      }
    });
  }

  private static key(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + cz + 32768;
  }

  private add(p: Float32Array, k: number, ox: number, oz: number): void {
    const index = this.triangles.length;
    const xs = [p[k]! + ox, p[k + 3]! + ox, p[k + 6]! + ox] as const;
    const zs = [p[k + 2]! + oz, p[k + 5]! + oz, p[k + 8]! + oz] as const;
    this.triangles.push(xs[0], p[k + 1]!, zs[0], xs[1], p[k + 4]!, zs[1], xs[2], p[k + 7]!, zs[2]);
    // The margin means a point on a cell edge finds the triangles on both sides.
    const lo = (v: readonly number[]) => Math.floor((Math.min(...v) - 0.01) / CELL);
    const hi = (v: readonly number[]) => Math.floor((Math.max(...v) + 0.01) / CELL);
    for (let cz = lo(zs); cz <= hi(zs); cz++) {
      for (let cx = lo(xs); cx <= hi(xs); cx++) {
        const key = SurfaceSampler.key(cx, cz);
        const cell = this.cells.get(key);
        if (cell) cell.push(index);
        else this.cells.set(key, [index]);
      }
    }
  }

  /** Highest surface no more than one step above y, or null over water and outside the map. */
  heightAt(x: number, z: number, y: number): number | null {
    let best: number | null = null;
    const t = this.triangles;
    for (const i of this.cells.get(SurfaceSampler.key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      const ax = t[i]!, az = t[i + 2]!, bx = t[i + 3]!, bz = t[i + 5]!, cx = t[i + 6]!, cz = t[i + 8]!;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      // Tolerates millimetre rounding on shared edges.
      if (u < -1e-3 || v < -1e-3 || u + v > 1.001) continue;
      const h = u * t[i + 1]! + v * t[i + 4]! + (1 - u - v) * t[i + 7]!;
      if (h <= y + STEP_UP && (best === null || h > best)) best = h;
    }
    return best;
  }
}
