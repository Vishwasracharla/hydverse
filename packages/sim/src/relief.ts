/** Where the ground height file is and how to read it. */
export interface ReliefEntry {
  file: string;
  /** World position of the first grid point */
  x: number;
  z: number;
  step: number;
  cols: number;
  rows: number;
  /** Metres per stored unit */
  scale: number;
  /** Real height of y = 0, in metres above sea level (EGM2008) */
  datum: number;
  source: string;
  license: string;
  attribution: string;
}

/** Ground height anywhere on the map. Each grid cell is two flat triangles, exactly as the map compiler cuts the ground. */
export class Relief {
  private readonly heights: Int16Array;

  constructor(private readonly at: ReliefEntry, file: ArrayBuffer) {
    if (file.byteLength !== at.cols * at.rows * 2) throw new Error(`Map file ${at.file} is incomplete. Reload the page, or run pnpm map:build again.`);
    this.heights = new Int16Array(file);
  }

  height(x: number, z: number): number {
    const { at, heights: h } = this;
    const u = (x - at.x) / at.step, v = (z - at.z) / at.step;
    const i = Math.min(at.cols - 2, Math.max(0, Math.floor(u))), j = Math.min(at.rows - 2, Math.max(0, Math.floor(v)));
    const a = Math.min(1, Math.max(0, u - i)), b = Math.min(1, Math.max(0, v - j));
    const k = j * at.cols + i;
    const side = a >= b ? h[k + 1]! : h[k + at.cols]!;
    return ((1 - Math.max(a, b)) * h[k]! + Math.abs(a - b) * side + Math.min(a, b) * h[k + at.cols + 1]!) * at.scale;
  }

  /** Rise per metre to the east and to the south, smoothed across triangles. */
  slope(x: number, z: number): [number, number] {
    const d = this.at.step / 2;
    return [(this.height(x + d, z) - this.height(x - d, z)) / (2 * d), (this.height(x, z + d) - this.height(x, z - d)) / (2 * d)];
  }
}
