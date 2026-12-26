import type { RoadEdge } from './mapData';

const CELL = 32;
const REACH = 12;

export interface RoadHit { edge: RoadEdge; distance: number; onRoad: boolean; /** Mapped direction of travel */ heading: number }

/** Finds the road under or beside a point, on the same level. */
export class RoadIndex {
  private readonly cells = new Map<string, { edge: RoadEdge; i: number }[]>();

  constructor(edges: readonly RoadEdge[]) {
    for (const edge of edges) {
      for (let i = 0; i + 1 < edge.points.length; i++) {
        const [ax, , az] = edge.points[i]!;
        const [bx, , bz] = edge.points[i + 1]!;
        const c = (v: number) => Math.floor(v / CELL);
        for (let x = c(Math.min(ax, bx) - REACH); x <= c(Math.max(ax, bx) + REACH); x++) {
          for (let z = c(Math.min(az, bz) - REACH); z <= c(Math.max(az, bz) + REACH); z++) {
            const key = `${x},${z}`;
            const cell = this.cells.get(key);
            if (cell) cell.push({ edge, i });
            else this.cells.set(key, [{ edge, i }]);
          }
        }
      }
    }
  }

  /** Closest point on any road within reach, whatever its height. For choosing places on a flat map. */
  snap(x: number, z: number, reach: number): { x: number; y: number; z: number; name: string | null } | null {
    let best: { x: number; y: number; z: number; name: string | null } | null = null;
    let least = reach;
    const near = new Set<{ edge: RoadEdge; i: number }>();
    const c = (v: number) => Math.floor(v / CELL);
    for (let cx = c(x - reach); cx <= c(x + reach); cx++) {
      for (let cz = c(z - reach); cz <= c(z + reach); cz++) for (const s of this.cells.get(`${cx},${cz}`) ?? []) near.add(s);
    }
    for (const { edge, i } of near) {
      const [ax, ay, az] = edge.points[i]!;
      const [bx, by, bz] = edge.points[i + 1]!;
      const [dx, dz] = [bx - ax, bz - az];
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const at = { x: ax + dx * t, y: ay + (by - ay) * t, z: az + dz * t };
      const d = Math.hypot(x - at.x, z - at.z);
      if (d < least) [least, best] = [d, { ...at, name: edge.name ?? null }];
    }
    return best;
  }

  nearest(x: number, y: number, z: number): RoadHit | null {
    let best: RoadHit | null = null;
    let bestOutside = Infinity;
    for (const { edge, i } of this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const [ax, ay, az] = edge.points[i]!;
      const [bx, by, bz] = edge.points[i + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.abs(ay + (by - ay) * t - y) > 2.5) continue;
      const distance = Math.hypot(x - ax - dx * t, z - az - dz * t);
      // Relative to the kerb, so a wide road wins over a narrow one beside it.
      const outside = distance - edge.width / 2;
      if (outside < bestOutside) {
        bestOutside = outside;
        best = { edge, distance, onRoad: outside < 0.8, heading: Math.atan2(dx, -dz) };
      }
    }
    return best;
  }
}
