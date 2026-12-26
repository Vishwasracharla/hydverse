import type { BuildingMeshes, Footprint } from './buildings';
import { Frame, Mesher, rgb, shade, type RGB, type V3 } from './mesher';
import type { NamePlace } from './names';

/** Landmark models. maps/hyd-bridge/landmarks.json records what each one is based on. */
export interface Station { id: string | null; name: string; te?: string; ring: [number, number][]; y: number; landmark?: string | null }
type Out = BuildingMeshes & { name: Mesher; lattice: Mesher };

const WHITE = rgb('#ece9e2');

/** Cyber Towers: a drum with two openings, a white lattice and an open ring at the roof. */
export function cyberTowers(b: Footprint, out: Out): void {
  const [cx, cz, R] = circle(b.ring);
  const wall = rgb('#a08a74'), glass = rgb('#33434b');
  const onDrum = (p: readonly [number, number]) => Math.abs(Math.hypot(p[0] - cx, p[1] - cz) - R) < R * 0.045;
  let area = 0;
  b.ring.forEach(([x, z], i) => { const [p, q] = b.ring[(i + 1) % b.ring.length]!; area += x * q - p * z; });
  // Clockwise seen from above with z to the south puts the outside on the right of each wall.
  const ring = area > 0 ? [...b.ring].reverse() : b.ring;
  const ground = 4.4, floors = 10, fh = (b.h - ground) / floors, top = b.h + 1.3;

  // Split the outline into curved runs and the straight walls of the openings.
  const n = ring.length, curved = ring.map((p, i) => onDrum(p) && onDrum(ring[(i + 1) % n]!));
  const start = curved.findIndex((c, i) => c && !curved[(i + n - 1) % n]);
  const runs: [number, number][][] = [];
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n, p = ring[i]!, q = ring[(i + 1) % n]!;
    if (curved[i]) {
      if (!curved[(i + n - 1) % n]) runs.push([p]);
      runs.at(-1)!.push(q);
      continue;
    }
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]), d: [number, number] = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    const f = new Frame([p[0], 0, p[1]], d, [-d[1], d[0]]);
    out.wall.quad(f.at(0, 0, 0), f.at(l, 0, 0), f.at(l, top, 0), f.at(0, top, 0), shade(wall, 0.92));
    for (let k = 0; k < floors; k++) if (l > 8) {
      const y = ground + k * fh + 1.5;
      out.glass.quad(f.at(l * 0.3, y, 0.04), f.at(l * 0.7, y, 0.04), f.at(l * 0.7, y + 1.5, 0.04), f.at(l * 0.3, y + 1.5, 0.04), glass, [0.3, 0, 0.3, 1]);
    }
  }
  const at = (a: number, y: number, r: number): V3 => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
  for (const run of runs) {
    const angles = run.map(([x, z]) => Math.atan2(z - cz, x - cx));
    for (let i = 1; i < angles.length; i++) while (Math.abs(angles[i]! - angles[i - 1]!) > Math.PI) angles[i]! += angles[i]! < angles[i - 1]! ? Math.PI * 2 : -Math.PI * 2;
    const [a0, a1] = [angles[0]!, angles.at(-1)!], length = Math.abs(a1 - a0) * R;
    const panels = Math.round(length / 2.1), da = (a1 - a0) / panels;
    const band = (m: Mesher, a: number, b: number, y0: number, y1: number, r0: number, r1: number, c: RGB, uv?: [number, number, number, number]) => m.quad(at(a, y0, r0), at(b, y0, r0), at(b, y1, r1), at(a, y1, r1), c, uv);
    for (let i = 0; i < panels; i++) {
      const [a, z] = [a0 + i * da, a0 + (i + 1) * da];
      // White ground floor, set back under the drum
      band(i % 4 === 1 ? out.glass : out.wall, a, z, 0, ground - 0.5, R - 1.8, R - 1.8, i % 4 === 1 ? glass : WHITE, [0.7, 0, 0.7, 1]);
      band(out.wall, a, z, ground - 0.5, ground - 0.5, R - 1.8, R, shade(WHITE, 0.6));
      band(out.wall, a, z, ground - 0.5, ground + 1.35, R, R, wall);
      for (let f = 0; f < floors; f++) {
        const y = ground + f * fh, y0 = y + 1.35, y1 = y + 1.35 + 1.45, end = f === floors - 1 ? top : y + fh + 1.35;
        band(out.glass, a, z, y0, y1, R - 0.32, R - 0.32, shade(glass, 0.75 + ((i * 7 + f * 13) % 10) / 20), [((i * 37 + f * 91) % 100) / 100, 0, ((i * 37 + f * 91) % 100) / 100, 1]);
        band(out.wall, a, z, y0, y0, R, R - 0.32, shade(wall, 0.85));
        band(out.wall, a, z, y1, y1, R - 0.32, R, shade(wall, 0.5));
        band(out.wall, a, z, y1, end, R, R, shade(wall, 0.96 + ((i + f) % 3) * 0.03));
        out.fine.bar(at(a, y0, R - 0.28), at(a, y1, R - 0.28), 0.045, 0.045, 4, rgb('#d3cfc6'));
      }
      out.wall.quad(at(a, top, R), at(z, top, R), at(z, top, R - 0.5), at(a, top, R - 0.5), WHITE);
      // Open ring at the roof
      const [y, r0, r1] = [top + 2.7, R - 0.6, R + 2.6];
      for (const [r, w] of [[r0, 0.17], [r1, 0.24]] as const) out.trim.bar(at(a, y, r), at(z, y, r), w, w, 6, WHITE);
      out.trim.bar(at(a, y, r0), at(a, y, r1), 0.11, 0.11, 4, WHITE);
      if (i % 3 === 0) out.trim.bar(at(a, top, R - 0.4), at(a, y, R - 0.4), 0.13, 0.13, 5, WHITE);
    }
    // Lattice: diamonds two floors high, standing off the wall
    const half = Math.round(length / 4.1), step = (a1 - a0) / half, r = R + 0.95;
    const y = (j: number) => ground + 0.3 + j * ((floors * fh + 0.6) / floors);
    for (let i = 0; i <= half; i++) for (let j = 0; j <= floors; j++) {
      if ((i + j) % 2) continue;
      const a = a0 + i * step, p = at(a, y(j), r);
      if (j < floors) for (const s of [-1, 1]) if (i + s >= 0 && i + s <= half) out.lattice.bar(p, at(a + s * step, y(j + 1), r), 0.17, 0.17, 5, WHITE);
      out.lattice.bar(at(a, y(j), R), p, 0.09, 0.09, 4, WHITE);
      out.lattice.bar(at(a, y(j), r - 0.12), at(a, y(j), r + 0.22), 0.36, 0.36, 4, WHITE);
    }
  }
  // Roof
  const pts: V3[] = [];
  for (const [i, p] of ring.entries()) {
    const q = ring[(i + 1) % n]!;
    // The openings point inwards, but every wall can still be seen from the centre.
    pts.push([p[0], b.h, p[1]], [cx, b.h, cz], [q[0], b.h, q[1]]);
  }
  out.wall.triangles(pts, rgb('#b9b3a6'));
}

function circle(ring: readonly [number, number][]): [number, number, number] {
  // Least squares over the points on the outside. The openings are left out on the second pass.
  let pts = [...ring], fit: [number, number, number] = [0, 0, 1];
  for (let k = 0; k < 4; k++) {
    let [sx, sz, sxx, szz, sxz, sxr, szr, sr] = [0, 0, 0, 0, 0, 0, 0, 0];
    const m = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / m, mz = pts.reduce((a, p) => a + p[1], 0) / m;
    for (const [px, pz] of pts) {
      const [x, z] = [px - mx, pz - mz], r = x * x + z * z;
      sx += x; sz += z; sxx += x * x; szz += z * z; sxz += x * z; sxr += x * r; szr += z * r; sr += r;
    }
    const D = 2 * (sxx * szz - sxz * sxz), x = (sxr * szz - szr * sxz) / D, z = (szr * sxx - sxr * sxz) / D;
    fit = [mx + x, mz + z, Math.sqrt(sr / m + x * x + z * z)];
    const far = ring.filter((p) => Math.hypot(p[0] - fit[0], p[1] - fit[1]) > fit[2] * 0.96);
    if (far.length < 6) break;
    pts = far;
  }
  return fit;
}

/** Beams, rails and overhead wires along a mapped track. The deck itself comes from the map tiles. */
export function viaduct(line: readonly [number, number][], railY: number, at: (x: number, z: number) => Out): void {
  const pale = rgb('#c9c7c0'), steel = rgb('#8d8f90');
  let travelled = 0, next = 12;
  for (let i = 1; i < line.length; i++) {
    const [p, q] = [line[i - 1]!, line[i]!], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 0.05) continue;
    const d: [number, number] = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], f = new Frame([p[0], railY, p[1]], d, [-d[1], d[0]]), out = at(...p);
    // Beam under the deck, narrower at the bottom
    const [top, low] = [-1.8, -3.1];
    for (const s of [1, -1]) {
      const [a, b] = s > 0 ? [0, l] : [l, 0];
      out.wall.quad(f.at(a, low, s * 0.9), f.at(b, low, s * 0.9), f.at(b, top, s * 1.7), f.at(a, top, s * 1.7), pale);
      out.fine.box(f, 0, l, 0.02, 0.2, s * 0.72 - 0.04, s * 0.72 + 0.04, steel, 'u');
    }
    out.wall.quad(f.at(0, low, -0.9), f.at(l, low, -0.9), f.at(l, low, 0.9), f.at(0, low, 0.9), shade(pale, 0.7));
    out.trim.bar(f.at(0, 5.6, 0), f.at(l, 5.6, 0), 0.025, 0.025, 3, rgb('#3b3d3f'));
    while (next <= travelled + l) {
      const u = next - travelled;
      out.trim.bar(f.at(u, 0, -2.1), f.at(u, 6.9, -2.1), 0.13, 0.1, 6, steel);
      out.trim.bar(f.at(u, 6.4, -2.1), f.at(u, 5.75, 0.2), 0.05, 0.05, 4, steel);
      out.trim.bar(f.at(u, 5.5, -2.1), f.at(u, 5.75, 0.2), 0.04, 0.04, 4, steel);
      next += 42;
    }
    travelled += l;
  }
}

/** A plain elevated station on the mapped outline: concourse, open platforms, curved roof and stairs. */
export function station(s: Station, out: Out, board: NamePlace | null): void {
  // The long side of the outline gives the direction of the track.
  const sides = s.ring.map((p, i) => { const q = s.ring[(i + 1) % s.ring.length]!; return { p, q, l: Math.hypot(q[0] - p[0], q[1] - p[1]) }; }).sort((a, b) => b.l - a.l);
  const { p, q, l: L } = sides[0]!;
  const cx = s.ring.reduce((a, r) => a + r[0], 0) / s.ring.length, cz = s.ring.reduce((a, r) => a + r[1], 0) / s.ring.length;
  const d: [number, number] = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
  const W = Math.max(...s.ring.map((r) => Math.abs((r[0] - cx) * -d[1] + (r[1] - cz) * d[0]))) * 2;
  const grey = rgb('#c4c6c4'), steel = rgb('#e4e7e8'), glass = rgb('#3f5a66'), blue = rgb('#2f6fa8');
  const floor = s.y - 5.5, platform = s.y + 1.05, eave = s.y + 4.6;
  for (const side of [1, -1] as const) {
    const u: [number, number] = [d[0] * side, d[1] * side], w: [number, number] = [-u[1], u[0]];
    const f = new Frame([cx - (u[0] * L) / 2, 0, cz - (u[1] * L) / 2], u, w), e = W / 2;
    out.wall.quad(f.at(0, floor, e), f.at(L, floor, e), f.at(L, floor + 1, e), f.at(0, floor + 1, e), grey);
    out.glass.quad(f.at(0, floor + 1, e - 0.05), f.at(L, floor + 1, e - 0.05), f.at(L, s.y - 0.9, e - 0.05), f.at(0, s.y - 0.9, e - 0.05), glass, [0.8, 0, 0.8, 1]);
    out.wall.quad(f.at(0, s.y - 0.9, e), f.at(L, s.y - 0.9, e), f.at(L, platform + 1.1, e), f.at(0, platform + 1.1, e), steel);
    out.trim.box(f, 0, L, s.y - 0.5, s.y - 0.05, e, e + 0.06, blue, 'b');
    out.wall.quad(f.at(0, platform, e), f.at(0, platform, e - 5), f.at(L, platform, e - 5), f.at(L, platform, e), rgb('#a5a39c'));
    out.wall.quad(f.at(0, floor, e), f.at(0, floor, -0.01), f.at(L, floor, -0.01), f.at(L, floor, e), shade(grey, 0.6));
    for (let x = 0; x <= L; x += L / Math.round(L / 3)) out.trim.box(f, x - 0.05, x + 0.05, floor + 1, s.y - 0.9, e - 0.05, e + 0.05, steel, 'b');
    const bays = Math.round(L / 9);
    for (let k = 0; k <= bays; k++) {
      const x = 0.3 + ((L - 0.6) * k) / bays;
      out.trim.bar(f.at(x, platform, e - 0.4), f.at(x, eave, e - 0.4), 0.16, 0.16, 6, steel);
      if (k % 3 === 1) out.wall.box(f, x - 0.6, x + 0.6, 0, floor, e - 1.8, e - 0.6, shade(grey, 0.9), 'tu');
    }
    // Curved roof, open above the tracks
    const curve = [0, 0.2, 0.42, 0.66, 0.88].map((t) => ({ w: e + 1.4 - t * (e + 1.4), y: eave + Math.sin((t * Math.PI) / 2) * 3 }));
    curve.slice(1).forEach((c, k) => {
      const o = curve[k]!;
      out.trim.quad(f.at(0, o.y, o.w), f.at(L, o.y, o.w), f.at(L, c.y, c.w), f.at(0, c.y, c.w), shade(steel, 0.94));
      out.trim.quad(f.at(L, o.y - 0.12, o.w), f.at(0, o.y - 0.12, o.w), f.at(0, c.y - 0.12, c.w), f.at(L, c.y - 0.12, c.w), shade(steel, 0.62));
    });
    if (board) {
      const h = 1.5, half = (h * board.aspect) / 2;
      for (const x of [L * 0.2, L * 0.8]) out.name.quad(f.at(x - half, s.y + 0.2, e + 0.14), f.at(x + half, s.y + 0.2, e + 0.14), f.at(x + half, s.y + 0.2 + h, e + 0.14), f.at(x - half, s.y + 0.2 + h, e + 0.14), [1, 1, 1], [...board.uv]);
    }
  }
  // End walls above the tracks stay open. Only the concourse is closed.
  for (const side of [1, -1] as const) {
    const u: [number, number] = [-d[1] * side, d[0] * side], w: [number, number] = [-u[1], u[0]];
    const f = new Frame([cx - (u[0] * W) / 2, 0, cz - (u[1] * W) / 2], u, w);
    out.wall.quad(f.at(0, floor, L / 2), f.at(W, floor, L / 2), f.at(W, s.y - 0.4, L / 2), f.at(0, s.y - 0.4, L / 2), grey);
  }
}
