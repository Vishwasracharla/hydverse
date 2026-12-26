import type { Relief } from '@hydverse/sim';
import * as THREE from 'three';

const CELL = 0.5;

/** Marks half-metre squares covered by triangles given in centimetres. One bit each. */
export function cells(p: readonly number[], from: readonly [number, number], ACROSS: number): Uint8Array {
  const g = new OffscreenCanvas(ACROSS, ACROSS).getContext('2d', { willReadFrequently: true })!;
  g.beginPath();
  for (let i = 0; i < p.length; i += 9) {
    for (const k of [0, 3, 6]) g[k ? 'lineTo' : 'moveTo']((p[i + k]! / 100 - from[0]) / CELL, (p[i + k + 2]! / 100 - from[1]) / CELL);
    g.closePath();
  }
  g.fill();
  const data = g.getImageData(0, 0, ACROSS, ACROSS).data, out = new Uint8Array((ACROSS * ACROSS) / 8);
  for (let i = 0; i < ACROSS * ACROSS; i++) if (data[i * 4 + 3]! > 120) out[i >> 3]! |= 1 << (i & 7);
  return out;
}

/** Says which ground in the loaded zones is of one kind. */
export class Mask {
  private readonly parts = new Map<string, { x: number; z: number; across: number; cells: Uint8Array }>();

  add(id: string, from: readonly [number, number], marked: Uint8Array): void {
    this.parts.set(id, { x: from[0], z: from[1], across: Math.round(Math.sqrt(marked.length * 8)), cells: marked });
  }
  remove(id: string): void {
    this.parts.delete(id);
  }
  has(x: number, z: number): boolean {
    for (const p of this.parts.values()) {
      const i = Math.floor((x - p.x) / CELL), j = Math.floor((z - p.z) / CELL);
      if (i >= 0 && j >= 0 && i < p.across && j < p.across && ((p.cells[(j * p.across + i) >> 3]! >> (i & 7)) & 1) === 1) return true;
    }
    return false;
  }
}

const MOST = 9000;
const SPACING = 0.75;
const hash = (i: number, j: number, k: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Same soft patches as the ground material, roughly */
const patch = (x: number, z: number) => {
  const at = (a: number, b: number) => hash(a, b, 9);
  const [u, v] = [x / 17, z / 17], [i, j] = [Math.floor(u), Math.floor(v)];
  const s = (t: number) => t * t * (3 - 2 * t), [f, g] = [s(u - i), s(v - j)];
  return (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g;
};

/** Tufts of dry and green grass near the viewer. The same spot always grows the same tuft. */
export class Grass {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly last = new THREE.Vector2(Infinity, Infinity);
  private readonly reaching = { value: 30 };

  constructor(private readonly mask: Mask, reach: number, private readonly relief: Relief | null) {
    const geometry = new THREE.BufferGeometry();
    const p: number[] = [], uv: number[] = [], n: number[] = [], index: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3, [c, s] = [Math.cos(a) * 0.5, Math.sin(a) * 0.5], b = k * 4;
      // Leaning outward a little gives the tuft body from above.
      const [lx, lz] = [-s * 0.3, c * 0.3];
      p.push(-c, 0, -s, c, 0, s, c + lx, 0.46, s + lz, -c + lx, 0.46, -s + lz);
      uv.push((k % 2) / 2, 0, (k % 2) / 2 + 0.5, 0, (k % 2) / 2 + 0.5, 1, (k % 2) / 2, 1);
      for (let i = 0; i < 4; i++) n.push(0, 1, 0);
      index.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(index);
    const material = new THREE.MeshStandardMaterial({ map: blades(), alphaTest: 0.38, side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.7 });
    material.onBeforeCompile = (s) => {
      s.uniforms.uReach = this.reaching;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uReach;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float away = distance(instanceMatrix[3].xz, cameraPosition.xz);
          transformed.y *= 1.0 - smoothstep(uReach * 0.6, uReach, away);`);
      s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    };
    this.mesh = new THREE.InstancedMesh(geometry, material, MOST);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.setReach(reach);
  }

  setReach(reach: number): void {
    this.reaching.value = reach;
    this.last.set(Infinity, Infinity);
  }

  update(x: number, z: number): void {
    if (Math.hypot(x - this.last.x, z - this.last.y) < 3) return;
    this.last.set(x, z);
    const reach = this.reaching.value + 3, m = this.mesh.instanceMatrix.array as Float32Array, c = this.mesh.instanceColor!.array as Float32Array;
    let n = 0;
    const [i0, i1, j0, j1] = [x - reach, x + reach, z - reach, z + reach].map((v) => Math.floor(v / SPACING)) as [number, number, number, number];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1 && n < MOST; i++) {
      const [px, pz] = [(i + hash(i, j, 1)) * SPACING, (j + hash(i, j, 2)) * SPACING];
      if ((px - x) ** 2 + (pz - z) ** 2 > reach * reach || !this.mask.has(px, pz)) continue;
      const lush = patch(px, pz), pick = hash(i, j, 3);
      if (pick > 0.35 + lush * 0.75) continue;
      const size = (0.55 + hash(i, j, 4) * 0.75) * (0.7 + lush * 0.6), a = hash(i, j, 5) * 6.283, [cos, sin] = [Math.cos(a) * size, Math.sin(a) * size];
      const o = n * 16, [east, south] = this.relief?.slope(px, pz) ?? [0, 0];
      m[o] = cos; m[o + 1] = east * cos - south * sin; m[o + 2] = -sin; m[o + 3] = 0;
      m[o + 4] = 0; m[o + 5] = size * (0.7 + hash(i, j, 6) * 0.5); m[o + 6] = 0; m[o + 7] = 0;
      m[o + 8] = sin; m[o + 9] = east * sin + south * cos; m[o + 10] = cos; m[o + 11] = 0;
      m[o + 12] = px; m[o + 13] = (this.relief?.height(px, pz) ?? 0) - 0.02; m[o + 14] = pz; m[o + 15] = 1;
      const dry = Math.min(1, Math.max(0, 1.15 - lush * 1.3 + (hash(i, j, 7) - 0.5) * 0.5));
      c[n * 3] = 0.42 + dry * 0.6; c[n * 3 + 1] = 0.6 + dry * 0.2; c[n * 3 + 2] = 0.24 + dry * 0.12;
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

/** Two pictures of fine blades, darker at the root */
function blades(): THREE.Texture {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  let s = 7;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 2; k++) for (let i = 0; i < 74; i++) {
    const x = k * 256 + 40 + r() * 176, h = H * (0.35 + r() * 0.6), lean = (r() - 0.5) * 110, w = 2.4 + r() * 3;
    const tip = Math.min(k * 256 + 250, Math.max(k * 256 + 6, x + lean));
    const shade = 150 + r() * 95, q = g.createLinearGradient(0, H, 0, H - h);
    q.addColorStop(0, `rgb(${shade * 0.3},${shade * 0.3},${shade * 0.25})`);
    q.addColorStop(0.5, `rgb(${shade * 0.75},${shade * 0.75},${shade * 0.7})`);
    q.addColorStop(1, `rgb(${shade},${shade},${shade * 0.95})`);
    g.fillStyle = q;
    g.beginPath();
    g.moveTo(x - w, H);
    g.quadraticCurveTo(x - w * 0.6, H - h * 0.6, tip, H - h);
    g.quadraticCurveTo(x + w * 0.9, H - h * 0.55, x + w, H);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
