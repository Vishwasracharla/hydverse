import * as THREE from 'three';

export type V3 = readonly [number, number, number];
export type RGB = readonly [number, number, number];

export const rgb = (hex: string): RGB => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
export const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

/** Small repeatable random numbers. */
export function dice(seed: number): () => number {
  let s = (seed % 2147483646) + 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Collects quads into one indexed mesh. */
export class Mesher {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly c: number[] = [];
  private readonly t: number[] = [];
  private readonly i: number[] = [];
  /** Added to every height */
  lift = 0;

  get empty(): boolean {
    return !this.i.length;
  }

  /** Corners run anticlockwise seen from outside. */
  quad(a: V3, b: V3, c: V3, d: V3, colour: RGB, uv: readonly [number, number, number, number] = [0, 0, 1, 1]): void {
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const k = this.p.length / 3;
    for (const q of [a, b, c, d]) this.p.push(q[0], q[1] + this.lift, q[2]);
    for (let j = 0; j < 4; j++) {
      this.n.push(nx, ny, nz);
      this.c.push(...colour);
    }
    this.t.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]);
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }

  triangles(points: readonly V3[], colour: RGB, normal: V3 = [0, 1, 0]): void {
    for (const q of points) {
      this.i.push(this.p.length / 3);
      this.p.push(q[0], q[1] + this.lift, q[2]);
      this.n.push(...normal);
      this.c.push(...colour);
      this.t.push(0, 0);
    }
  }

  /** A box between two corners of a frame. Faces that are never seen can be left out. */
  box(f: Frame, u0: number, u1: number, y0: number, y1: number, w0: number, w1: number, colour: RGB, skip = ''): void {
    const at = f.at;
    const [a, b, c, d] = [at(u0, y0, w1), at(u1, y0, w1), at(u1, y1, w1), at(u0, y1, w1)];
    const [e, g, h, k] = [at(u0, y0, w0), at(u1, y0, w0), at(u1, y1, w0), at(u0, y1, w0)];
    if (!skip.includes('f')) this.quad(a, b, c, d, colour);
    if (!skip.includes('b')) this.quad(g, e, k, h, colour);
    if (!skip.includes('l')) this.quad(e, a, d, k, colour);
    if (!skip.includes('r')) this.quad(b, g, h, c, colour);
    if (!skip.includes('t')) this.quad(d, c, h, k, colour);
    if (!skip.includes('u')) this.quad(e, g, b, a, colour);
  }

  /** Round bar */
  bar(a: V3, b: V3, ra: number, rb: number, sides: number, colour: RGB): void {
    const axis = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const side = new THREE.Vector3().crossVectors(axis, Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(axis, side);
    const k = this.p.length / 3;
    for (let j = 0; j <= sides; j++) {
      const t = (j / sides) * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(t)).addScaledVector(up, Math.sin(t));
      for (const [q, r] of [[a, ra], [b, rb]] as const) {
        this.p.push(q[0] + n.x * r, q[1] + n.y * r + this.lift, q[2] + n.z * r);
        this.n.push(n.x, n.y, n.z);
        this.c.push(...colour);
        this.t.push(j / sides, 0);
      }
      if (j < sides) this.i.push(k + j * 2, k + j * 2 + 2, k + j * 2 + 1, k + j * 2 + 1, k + j * 2 + 2, k + j * 2 + 3);
    }
  }

  build(origin: V3 = [0, 0, 0]): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(this.p);
    for (let j = 0; j < p.length; j += 3) {
      p[j]! -= origin[0];
      p[j + 1]! -= origin[1];
      p[j + 2]! -= origin[2];
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    g.setIndex(this.i);
    return g;
  }
}

/** Local axes on a wall: along it, up, and outward. climb is the rise per metre along it. */
export class Frame {
  constructor(readonly o: V3, readonly d: readonly [number, number], readonly n: readonly [number, number], readonly climb = 0) {}
  readonly at = (u: number, y: number, w: number): V3 => [this.o[0] + this.d[0] * u + this.n[0] * w, this.o[1] + y + this.climb * u, this.o[2] + this.d[1] * u + this.n[1] * w];
  static facing(x: number, y: number, z: number, turn: number): Frame {
    // turn is the angle of the outward side, as in atan2(x, z)
    const n: [number, number] = [Math.sin(turn), Math.cos(turn)];
    return new Frame([x, y, z], [n[1], -n[0]], n);
  }
}
