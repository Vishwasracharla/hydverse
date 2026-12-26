import { Frame, Mesher, rgb, type RGB, type V3 } from './mesher';

type Edge = [number, number, number][];
export interface BridgeData {
  chains: Record<string, { left: Edge; right: Edge; /** Height above the ground */ lift: number[] }>;
  pylons: { x: number; z: number; topY: number; deckY: number }[];
  cablesPerSide: number;
  mainSpan: number;
}
export interface BridgeMeshes { concrete: Mesher; trim: Mesher; cable: Mesher; glow: Mesher }

const PALE: RGB = rgb('#d9d6cd');
const STEEL: RGB = rgb('#3d4a52');
/** Night colours climb each fan, as on the real bridge. */
const FESTIVE = ['#ff7a1a', '#ffffff', '#1fae5a', '#3aa0ff', '#c04cff'].map(rgb);

/**
 * Original model of the Durgam Cheruvu Cable Bridge: single shafts with a wider lit crown, one central fan of cables,
 * footways outside the crash barriers and a hooped railing. Shapes follow published photos. Sizes other than the main span are estimates.
 */
export function buildBridge(b: BridgeData, waterY: number): { meshes: BridgeMeshes; lamps: [number, number, number, number][] } {
  const m: BridgeMeshes = { concrete: new Mesher(), trim: new Mesher(), cable: new Mesher(), glow: new Mesher() };
  const lamps: [number, number, number, number][] = [];
  const east = b.chains['cable-bridge-east'], west = b.chains['cable-bridge-west'];
  if (!east || !west) return { meshes: m, lamps };
  const ramps = Object.entries(b.chains).filter(([id]) => !id.startsWith('cable-bridge')).flatMap(([, c]) => [...c.left, ...c.right]);

  // Each carriageway's outer edge is the one farther from the other carriageway.
  const middle = (e: Edge) => e[Math.floor(e.length * 0.16)]!;
  const outer = (own: { left: Edge; right: Edge }, other: { left: Edge; right: Edge }) => {
    const near = (p: V3) => Math.min(...other.left.concat(other.right).map((q) => Math.hypot(p[0] - q[0], p[2] - q[2])));
    return near(middle(own.left)) > near(middle(own.right)) ? { edge: own.left, inner: own.right } : { edge: own.right, inner: own.left };
  };
  const zone = (p: V3) => Math.abs(p[0]) < 530 && Math.abs(p[2]) < 530;
  for (const [own, other] of [[east, west], [west, east]] as const) {
    const { edge, inner } = outer(own, other);
    const clear = edge.map((p, i) => own.lift[i]! > 2.6 && zone(p) && !ramps.some((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 5));
    let run = 0, lamp = 0;
    for (let i = 0; i + 1 < edge.length; i++) {
      if (!clear[i] || !clear[i + 1]) continue;
      const [p, q, r] = [edge[i]!, edge[i + 1]!, inner[i]!];
      const l = Math.hypot(q[0] - p[0], q[2] - p[2]);
      if (l < 0.2) continue;
      const side = Math.hypot(p[0] - r[0], p[2] - r[2]);
      const n: [number, number] = [(p[0] - r[0]) / side, (p[2] - r[2]) / side];
      let d: [number, number] = [(q[0] - p[0]) / l, (q[2] - p[2]) / l];
      let [from, to] = [p, q];
      // Keep the frame right-handed on both carriageways.
      if (-d[1] * n[0] + d[0] * n[1] < 0) {
        d = [-d[0], -d[1]];
        [from, to] = [q, p];
      }
      const w: [number, number] = [-d[1], d[0]];
      const f = new Frame([from[0], from[1], from[2]], d, w);
      const rise = to[1] - from[1];
      const at = (u: number, y: number, out: number): V3 => { const v = f.at(u, y + (rise * u) / l, out); return v; };
      const slab = (u0: number, u1: number, y0: number, y1: number, w0: number, w1: number, colour: RGB, to3 = m.concrete) => {
        const [a, c, e, g] = [at(u0, y0, w1), at(u1, y0, w1), at(u1, y1, w1), at(u0, y1, w1)];
        const [h, j, k, o] = [at(u0, y0, w0), at(u1, y0, w0), at(u1, y1, w0), at(u0, y1, w0)];
        to3.quad(a, c, e, g, colour);
        to3.quad(j, h, o, k, colour);
        to3.quad(g, e, k, o, colour);
        to3.quad(h, j, c, a, colour);
      };
      const x = l + 0.02;
      // Footway, edge beam and box girder side
      slab(0, x, -0.35, 0.12, 0, 1.75, rgb('#bdb6a8'));
      slab(0, x, -0.75, 0.3, 1.75, 2.0, PALE);
      m.concrete.quad(at(0, -2.4, -2.2), at(x, -2.4, -2.2), at(x, -0.35, 1.2), at(0, -0.35, 1.2), rgb('#a8a297'));
      m.concrete.quad(at(x, -2.4, -2.2), at(0, -2.4, -2.2), at(0, -2.4, -side - 0.4), at(x, -2.4, -side - 0.4), rgb('#8f897f'));
      if (i % 2 === 0) slab(0, 0.3, -1.6, -0.35, -0.6, 1.75, rgb('#b3ada1'));
      // Railing: posts, two rails and the hooped pattern
      slab(0, x, 1.28, 1.36, 1.84, 1.92, STEEL, m.trim);
      slab(0, x, 0.42, 0.47, 1.85, 1.91, STEEL, m.trim);
      const panels = Math.max(1, Math.round(l / 1.6)), step = l / panels;
      for (let k = 0; k < panels; k++) {
        const u = k * step;
        m.trim.bar(at(u, 0.3, 1.88), at(u, 1.36, 1.88), 0.035, 0.035, 5, STEEL);
        for (const s of [-1, 1]) {
          const h = (t: number): V3 => at(u + t * step, 0.87 + s * 0.4 * Math.sin(t * Math.PI), 1.88);
          for (let j = 0; j < 4; j++) m.trim.bar(h(j / 4), h((j + 1) / 4), 0.02, 0.02, 3, rgb('#6f7f88'));
        }
        m.glow.quad(at(u + 0.1, 0.32, 1.83), at(u + step - 0.1, 0.32, 1.83), at(u + step - 0.1, 0.38, 1.83), at(u + 0.1, 0.38, 1.83), FESTIVE[Math.floor(run / 14 + k * 0.2) % 5]!);
      }
      // Reflectors on the crash barrier, and lamps
      if (i % 2 === 0) slab(0, 0.12, 0.55, 0.68, -0.3, -0.27, rgb('#ffb21a'), m.trim);
      run += l;
      if (run - lamp > 28) {
        lamp = run;
        const v = at(0, 0.12, 0.45);
        lamps.push([v[0], v[1], v[2], Math.atan2(-w[0], -w[1])]);
      }
    }
  }

  // Pylons and cables on the midline
  const mid = east.right.map((p, i) => {
    const q = west.right.concat(west.left).reduce((a, c) => (Math.hypot(a[0] - p[0], a[2] - p[2]) < Math.hypot(c[0] - p[0], c[2] - p[2]) ? a : c));
    return i % 1 === 0 ? ([p[0], Math.max(p[1], q[1]), p[2]] as const) : p;
  });
  const s: number[] = [0];
  for (let i = 1; i < mid.length; i++) s.push(s[i - 1]! + Math.hypot(mid[i]![0] - mid[i - 1]![0], mid[i]![2] - mid[i - 1]![2]));
  const along = (v: number): V3 => {
    let i = s.findIndex((q) => q > v);
    if (i < 1) i = s.length - 1;
    const t = (v - s[i - 1]!) / (s[i]! - s[i - 1]!);
    return [0, 1, 2].map((k) => mid[i - 1]![k]! + (mid[i]![k]! - mid[i - 1]![k]!) * t) as unknown as V3;
  };
  b.pylons.forEach((p) => {
    const at = s[mid.reduce((best, q, i) => (Math.hypot(q[0] - p.x, q[2] - p.z) < Math.hypot(mid[best]![0] - p.x, mid[best]![2] - p.z) ? i : best), 0)]!;
    const [a, c] = [along(at - 2), along(at + 2)];
    const turn = Math.atan2(c[0] - a[0], c[2] - a[2]);
    const f = Frame.facing(p.x, 0, p.z, turn); // w runs along the road, u across it
    const H = p.topY - p.deckY;
    const ring = (y: number, across: number, length: number): V3[] => [f.at(-across, y, length), f.at(across, y, length), f.at(across, y, -length), f.at(-across, y, -length)];
    const loft = (to: Mesher, lower: V3[], upper: V3[], colour: RGB) => {
      for (let k = 0; k < 4; k++) to.quad(lower[k]!, lower[(k + 1) % 4]!, upper[(k + 1) % 4]!, upper[k]!, colour);
    };
    // Pier and pile cap under the deck
    loft(m.concrete, ring(waterY - 1.5, 5.5, 4.2), ring(waterY + 1.1, 5.5, 4.2), rgb('#a59f94'));
    m.concrete.quad(...(ring(waterY + 1.1, 5.5, 4.2) as [V3, V3, V3, V3]), rgb('#b1aba0'));
    loft(m.concrete, ring(waterY + 1.1, 3.4, 2.0), ring(p.deckY - 1.2, 4.6, 2.3), rgb('#b4aea2'));
    // Shaft, neck and crown
    const [neck, crown] = [p.deckY + H * 0.62, p.topY];
    loft(m.concrete, ring(p.deckY - 0.5, 1.15, 2.5), ring(neck, 0.95, 1.75), rgb('#e4e0d6'));
    loft(m.concrete, ring(neck, 0.95, 1.75), ring(neck + 3.2, 1.35, 2.3), rgb('#e4e0d6'));
    loft(m.concrete, ring(neck + 3.2, 1.35, 2.3), ring(crown, 1.05, 1.95), rgb('#e9e5dc'));
    m.concrete.quad(...(ring(crown, 1.05, 1.95) as [V3, V3, V3, V3]), rgb('#cfcabf'));
    // Lattice and light panels on the crown
    const tall = crown - neck - 3.6;
    for (let k = 0; k < 7; k++) {
      const y = neck + 3.5 + (tall * k) / 7, t = k / 7;
      const [cu, cw] = [1.35 - 0.3 * t + 0.05, 2.3 - 0.35 * t + 0.05];
      m.trim.box(f, -cu - 0.05, cu + 0.05, y, y + 0.14, -cw - 0.05, cw + 0.05, rgb('#8d979c'));
      const glow = FESTIVE[Math.min(4, Math.floor((k / 7) * 5))]!;
      for (const sgn of [-1, 1]) {
        const o = Frame.facing(p.x, 0, p.z, turn + (sgn > 0 ? 0 : Math.PI));
        m.glow.quad(o.at(-cu + 0.2, y + 0.25, cw), o.at(cu - 0.2, y + 0.25, cw), o.at(cu - 0.25, y + tall / 7 - 0.1, cw - 0.03), o.at(-cu + 0.25, y + tall / 7 - 0.1, cw - 0.03), glow);
        const e = Frame.facing(p.x, 0, p.z, turn + (sgn * Math.PI) / 2);
        m.glow.quad(e.at(-cw + 0.3, y + 0.25, cu), e.at(cw - 0.3, y + 0.25, cu), e.at(cw - 0.35, y + tall / 7 - 0.1, cu - 0.03), e.at(-cw + 0.35, y + tall / 7 - 0.1, cu - 0.03), glow);
      }
    }
    // One fan of stays each way
    const n = b.cablesPerSide;
    for (const way of [-1, 1]) for (let i = 0; i < n; i++) {
      const reach = 13 + (i * (b.mainSpan / 2 - 20)) / (n - 1);
      const foot = along(at + way * reach);
      const y = p.deckY + H * (0.2 + (0.42 * i) / (n - 1));
      const top = f.at(0, y, 0), end: V3 = [foot[0], foot[1] + 0.55, foot[2]];
      const colour = FESTIVE[Math.min(4, Math.floor(((n - 1 - i) / n) * 5))]!;
      m.cable.bar(end, top, 0.06, 0.06, 6, colour);
      m.trim.bar([foot[0], foot[1] - 0.1, foot[2]], [end[0] + (top[0] - end[0]) * 0.03, end[1] + (top[1] - end[1]) * 0.03, end[2] + (top[2] - end[2]) * 0.03], 0.12, 0.09, 7, rgb('#50585c'));
    }
  });
  return { meshes: m, lamps };
}
