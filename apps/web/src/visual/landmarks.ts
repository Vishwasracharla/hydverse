import * as THREE from 'three';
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
  const down = b.low - b.y - 0.6;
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
    out.wall.quad(f.at(0, down, 0), f.at(l, down, 0), f.at(l, top, 0), f.at(0, top, 0), shade(wall, 0.92));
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
      band(out.wall, a, z, down, 0, R - 1.8, R - 1.8, shade(WHITE, 0.6));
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

/** Inorbit Mall: a white wall sweeping round the front, a tall round tower, a blue sign mast and a plain service side. */
export function inorbitMall(b: Footprint, out: Out, mast: NamePlace | null, board: NamePlace | null): void {
  let area = 0;
  b.ring.forEach(([x, z], i) => { const [p, q] = b.ring[(i + 1) % b.ring.length]!; area += x * q - p * z; });
  const ring = area > 0 ? [...b.ring].reverse() : b.ring, n = ring.length;
  const white = rgb('#f8f6f1'), grey = rgb('#85878a'), dark = rgb('#25282c'), steel = rgb('#4f585e');
  const down = b.low - b.y - 0.6, h = b.h, top = h + 1.2;
  const tower = { x: -411, z: -184, r: 9.4 };
  const posters = ['#8f4460', '#4b7d76', '#b38a52', '#4a5a80', '#97503f', '#8d8a80'].map(rgb);
  let named = false;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % n]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 0.05) return;
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2, d: [number, number] = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], f = new Frame([p[0], 0, p[1]], d, [-d[1], d[0]]);
    const front = mz > -215, age: [number, number, number, number] = [10 + top, down, 10 + top, top];
    if (front) {
      out.wall.quad(f.at(0, down, 0), f.at(l, down, 0), f.at(l, top, 0), f.at(0, top, 0), white, age);
      out.trim.box(f, 0, l, down, 2.4, 0, 0.12, grey, 'b');
      // Panel joints
      for (let y = 5; y < top; y += 2.1) out.fine.box(f, 0, l, y, y + 0.05, 0, 0.012, shade(white, 0.55), 'btulr');
      if (Math.hypot(mx - tower.x, mz - tower.z) < tower.r + 3 || l < 5) return;
      if (board && !named && l > 14) {
        named = true;
        const half = Math.min(l * 0.42, 7), t = (half * 2) / board.aspect;
        out.trim.box(f, l / 2 - half - 0.3, l / 2 + half + 0.3, 19.2, 19.2 + t + 0.6, 0, 0.35, dark, 'b');
        out.name.quad(f.at(l / 2 - half, 19.5, 0.37), f.at(l / 2 + half, 19.5, 0.37), f.at(l / 2 + half, 19.5 + t, 0.37), f.at(l / 2 - half, 19.5 + t, 0.37), [1, 1, 1], board.uv);
      } else out.trim.box(f, 0.7, l - 0.7, 18, 22.2, 0, 0.4, i % 2 ? rgb('#a3202a') : dark, 'b');
      // Square posters in two rows. They are plain colours, not anyone's advertising.
      const k = Math.max(1, Math.floor(l / 3.6)), step = l / k;
      for (let c = 0; c < k; c++) for (let row = 0; row < 2; row++) {
        const u = c * step + 0.35, y = 7.6 + row * 4.3, tone = posters[(i * 5 + c * 2 + row * 3) % posters.length]!;
        out.trim.box(f, u, u + step - 0.7, y, y + 3.7, 0, 0.18, tone, 'b');
        out.trim.box(f, u + 0.4, u + step - 1.1, y + 0.5, y + 1.5, 0.18, 0.2, shade(tone, 1.35), 'btulr');
      }
      return;
    }
    // Service side: grey below, white above, with a ledge at every floor
    const split = 13.5;
    out.wall.quad(f.at(0, down, 0), f.at(l, down, 0), f.at(l, split, 0), f.at(0, split, 0), grey, [10 + top, down, 10 + top, split]);
    out.wall.quad(f.at(0, split, 0), f.at(l, split, 0), f.at(l, top, 0), f.at(0, top, 0), white, [10 + top, split, 10 + top, top]);
    if (l < 7) return;
    for (let y = split; y < h - 2; y += 4) {
      out.wall.box(f, 0.5, l - 0.5, y, y + 1.5, 0, 1.3, shade(white, 0.94), 'b');
      out.trim.quad(f.at(0.6, y + 1.7, 0.04), f.at(l - 0.6, y + 1.7, 0.04), f.at(l - 0.6, y + 2.5, 0.04), f.at(0.6, y + 2.5, 0.04), shade(dark, 0.7));
    }
    const count = Math.floor(l / 8);
    for (let c = 0; c < count; c++) {
      const u = (c + 0.5) * (l / count) - 1.6;
      for (const y of [6.5, 9.2]) for (let k = 0; k < 7; k++) out.fine.box(f, u, u + 3.2, y + k * 0.26, y + k * 0.26 + 0.16, 0, 0.1, shade(grey, 0.75), 'blr');
      if (c % 2 === 0) {
        // Loading bays stand on the lower ground.
        const y = down + 0.6;
        out.trim.quad(f.at(u - 1, y, 0.04), f.at(u + 4.2, y, 0.04), f.at(u + 4.2, y + 4.2, 0.04), f.at(u - 1, y + 4.2, 0.04), [0.03, 0.03, 0.03]);
        out.trim.box(f, u - 1.3, u + 4.5, y + 4.2, y + 4.7, 0, 1.6, shade(white, 0.8));
      }
    }
  });
  const sides = 36, at = (k: number, y: number, r: number): V3 => [tower.x + Math.cos((-k / sides) * Math.PI * 2) * r, y, tower.z + Math.sin((-k / sides) * Math.PI * 2) * r];
  const high = h + 6.5, gold = rgb('#c2a873');
  for (let k = 0; k < sides; k++) {
    const band = (y0: number, y1: number, r0: number, r1: number, c: RGB) => out.wall.quad(at(k, y0, r0), at(k + 1, y0, r0), at(k + 1, y1, r1), at(k, y1, r1), c, [10 + high, y0, 10 + high, y1]);
    band(down, 3.2, tower.r + 0.25, tower.r + 0.25, grey);
    band(3.2, 3.2, tower.r + 0.25, tower.r, grey);
    band(3.2, high - 2.8, tower.r, tower.r, white);
    band(high - 2.8, high - 2.4, tower.r, tower.r + 0.35, gold);
    band(high - 2.4, high, tower.r + 0.35, tower.r + 0.35, gold);
    band(high, high, tower.r + 0.35, 0, shade(gold, 0.8));
  }
  // Sign mast in front of the tower's right side
  const f = new Frame([-394, 0, -173.8], [1, 0], [0, 1]), wide = 1.9, blue = rgb('#1d418f'), end = h * 0.98;
  out.trim.box(f, -wide, wide, down, end, -0.8, 0.8, blue, '');
  if (mast) {
    const t = wide * 1.7, long = t * mast.aspect, y = Math.max(3, end - long - 1.5);
    for (const s of [1, -1]) {
      const g = new Frame([-394, 0, -173.8], [s, 0], [0, s]), w = 0.82, u = t / 2;
      out.name.quad(g.at(u, y, w), g.at(u, y + long, w), g.at(-u, y + long, w), g.at(-u, y, w), [1, 1, 1], mast.uv);
    }
  }
  // Roof, plant and the tall net round the sports court
  const shape = ring.map(([x, z]) => new THREE.Vector2(x, z)), roof: V3[] = [];
  for (const t of THREE.ShapeUtils.triangulateShape(shape, [])) {
    const [p, q, r] = t.map((i) => shape[i]!) as [THREE.Vector2, THREE.Vector2, THREE.Vector2];
    for (const v of (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) >= 0 ? [p, r, q] : [p, q, r]) roof.push([v.x, h, v.y]);
  }
  out.wall.triangles(roof, rgb('#aaa59a'));
  for (let k = 0; k < 9; k++) out.trim.box(new Frame([-372 + (k % 3) * 14, 0, -330 + Math.floor(k / 3) * 22], [1, 0], [0, 1]), 0, 6, h, h + 2.4, 0, 4, rgb('#b9bdbf'), 'u');
  const [x0, x1, z0, z1] = [-390, -348, -232, -196], net = h + 7;
  const post = (x: number, z: number) => out.trim.bar([x, h, z], [x, net, z], 0.1, 0.1, 5, steel);
  for (let x = x0; x <= x1; x += 6) { post(x, z0); post(x, z1); }
  for (let z = z0 + 6; z < z1; z += 6) { post(x0, z); post(x1, z); }
  for (const y of [h + 2.3, h + 4.6, net]) for (const [p, q] of [[[x0, z0], [x1, z0]], [[x1, z0], [x1, z1]], [[x1, z1], [x0, z1]], [[x0, z1], [x0, z0]]] as const) out.fine.bar([p[0], y, p[1]], [q[0], y, q[1]], 0.04, 0.04, 4, steel);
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
export function viaduct(line: readonly V3[], at: (x: number, z: number) => Out): void {
  const pale = rgb('#c9c7c0'), steel = rgb('#8d8f90');
  let travelled = 0, next = 12;
  for (let i = 1; i < line.length; i++) {
    const [p, q] = [line[i - 1]!, line[i]!], l = Math.hypot(q[0] - p[0], q[2] - p[2]);
    if (l < 0.05) continue;
    const d: [number, number] = [(q[0] - p[0]) / l, (q[2] - p[2]) / l], f = new Frame(p, d, [-d[1], d[0]], (q[1] - p[1]) / l), out = at(p[0], p[2]);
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

/** Flared top of a metro pier. The straight shaft comes from the map tiles. */
export function pierHead(x: number, z: number, along: readonly [number, number], under: number, out: Out): void {
  const f = new Frame([x, 0, z], along, [-along[1], along[0]]), c = rgb('#c4c1b8');
  const [y0, y1, y2] = [under - 2.6, under - 0.7, under];
  const corner = (y: number, u: number, w: number) => [f.at(-u, y, w), f.at(u, y, w), f.at(u, y, -w), f.at(-u, y, -w)] as const;
  const [a, b, d] = [corner(y0, 0.95, 0.95), corner(y1, 1.15, 1.9), corner(y2, 1.15, 1.9)];
  for (const [lo, hi] of [[a, b], [b, d]] as const) for (let k = 0; k < 4; k++) out.wall.quad(lo[k]!, lo[(k + 1) % 4]!, hi[(k + 1) % 4]!, hi[k]!, c);
}

/**
 * Elevated metro station on the mapped outline: leaning concrete walls, a ribbed underside and a thin pitched roof.
 * The shapes follow photographs of Raidurg station. Sizes are estimates.
 */
export function station(s: Station, out: Out, board: NamePlace | null): void {
  // The long side of the outline gives the direction of the track.
  const sides = s.ring.map((p, i) => { const q = s.ring[(i + 1) % s.ring.length]!; return { p, q, l: Math.hypot(q[0] - p[0], q[1] - p[1]) }; }).sort((a, b) => b.l - a.l);
  const { p, q, l: L } = sides[0]!;
  const cx = s.ring.reduce((a, r) => a + r[0], 0) / s.ring.length, cz = s.ring.reduce((a, r) => a + r[1], 0) / s.ring.length;
  const d: [number, number] = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
  const W = Math.max(...s.ring.map((r) => Math.abs((r[0] - cx) * -d[1] + (r[1] - cz) * d[0]))) * 2;
  const wall = rgb('#dcd9d0'), rib = rgb('#aaa79e'), steel = rgb('#9aa0a3'), sheet = rgb('#b4b8b8'), dark = rgb('#4a4d50');
  const e = W / 2, inner = 4.2, platform = s.y + 1.05, lip = platform + 1.3, foot = s.y - 0.9, eave = platform + 4.1, ridge = eave + 1.5;
  for (const side of [1, -1] as const) {
    const u: [number, number] = [d[0] * side, d[1] * side], f = new Frame([cx - (u[0] * L) / 2, 0, cz - (u[1] * L) / 2], u, [-u[1], u[0]]);
    // The outer wall leans out as it rises.
    out.wall.quad(f.at(0, foot, e - 0.9), f.at(L, foot, e - 0.9), f.at(L, lip, e), f.at(0, lip, e), wall);
    out.wall.quad(f.at(L, platform, e - 0.35), f.at(0, platform, e - 0.35), f.at(0, lip, e - 0.2), f.at(L, lip, e - 0.2), shade(wall, 0.85));
    out.wall.quad(f.at(0, lip, e), f.at(L, lip, e), f.at(L, lip, e - 0.2), f.at(0, lip, e - 0.2), wall);
    // Small openings along the top of the wall
    for (let x = 4; x < L - 3; x += 4.5) out.fine.box(f, x, x + 0.7, lip - 0.62, lip - 0.34, e - 0.14, e + 0.01, dark, 'b');
    // Platform, and the ribbed slab below it
    out.wall.quad(f.at(0, platform, e - 0.3), f.at(L, platform, e - 0.3), f.at(L, platform, inner), f.at(0, platform, inner), rgb('#a5a39c'));
    out.fine.box(f, 0, L, platform, platform + 0.01, inner, inner + 0.5, rgb('#d9b437'), 'bu');
    out.wall.quad(f.at(0, foot - 1.5, 1.7), f.at(L, foot - 1.5, 1.7), f.at(L, foot, e - 0.9), f.at(0, foot, e - 0.9), shade(rib, 0.8));
    for (let x = 0.4; x < L - 0.4; x += 2.6) {
      const [a, b] = [x, x + 0.45];
      out.trim.quad(f.at(a, foot - 1.95, 1.7), f.at(b, foot - 1.95, 1.7), f.at(b, foot - 0.12, e - 0.9), f.at(a, foot - 0.12, e - 0.9), rib);
      out.trim.quad(f.at(a, foot - 1.5, 1.7), f.at(a, foot - 1.95, 1.7), f.at(a, foot - 0.12, e - 0.9), f.at(a, foot, e - 0.9), rib);
      out.trim.quad(f.at(b, foot - 1.95, 1.7), f.at(b, foot - 1.5, 1.7), f.at(b, foot, e - 0.9), f.at(b, foot - 0.12, e - 0.9), rib);
    }
    // Pitched sheet roof over the platforms on steel frames
    out.trim.quad(f.at(0, eave, e + 0.9), f.at(L, eave, e + 0.9), f.at(L, ridge, 0), f.at(0, ridge, 0), sheet);
    out.trim.quad(f.at(L, eave - 0.1, e + 0.9), f.at(0, eave - 0.1, e + 0.9), f.at(0, ridge - 0.1, 0), f.at(L, ridge - 0.1, 0), shade(sheet, 0.6));
    out.trim.bar(f.at(0, eave - 0.05, e + 0.9), f.at(L, eave - 0.05, e + 0.9), 0.1, 0.1, 5, steel);
    const bays = Math.round(L / 7.5);
    for (let k = 0; k <= bays; k++) {
      const x = 0.3 + ((L - 0.6) * k) / bays;
      out.trim.bar(f.at(x, platform, e - 1.1), f.at(x, eave + 0.2, e - 1.1), 0.13, 0.13, 6, steel);
      out.trim.bar(f.at(x, eave - 0.2, e + 0.7), f.at(x, ridge - 0.25, 0), 0.09, 0.09, 5, steel);
      out.trim.bar(f.at(x, platform + 2.6, e - 1.1), f.at(x, eave - 0.05, e + 0.6), 0.06, 0.06, 4, steel);
    }
    if (board) {
      const h = 1.25, half = (h * board.aspect) / 2, y = lip - 0.1;
      for (const x of [L * 0.2, L * 0.8]) {
        out.trim.box(f, x - half - 0.06, x + half + 0.06, y - 0.06, y + h + 0.06, e - 0.02, e + 0.08, dark);
        out.name.quad(f.at(x - half, y, e + 0.1), f.at(x + half, y, e + 0.1), f.at(x + half, y + h, e + 0.1), f.at(x - half, y + h, e + 0.1), [1, 1, 1], board.uv);
      }
    }
  }
}
