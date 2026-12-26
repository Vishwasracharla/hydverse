import * as THREE from 'three';
import type { Part } from './library';
import { Frame, Mesher, rgb } from './mesher';

/** Original street furniture for which no suitable licensed model was found. Faces +Z. */
const F = Frame.facing(0, 0, 0, 0);
const GALVANISED = rgb('#9aa1a4');

/** Tall steel pole with a curved arm and LED head, as used along the city's main roads */
export function lampParts(metal: THREE.MeshStandardMaterial, glow: THREE.MeshStandardMaterial): Part[] {
  const m = new Mesher(), g = new Mesher();
  m.box(F, -0.2, 0.2, 0, 0.35, -0.2, 0.2, rgb('#7e8486'));
  m.bar([0, 0, 0], [0, 8.2, 0], 0.11, 0.07, 8, GALVANISED);
  const arc = (t: number) => [0, 8.2 + Math.sin(t * 1.45) * 0.75, 1.9 * (1 - Math.cos(t * 1.5)) * 1.08] as const;
  for (let k = 0; k < 6; k++) m.bar(arc(k / 6), arc((k + 1) / 6), 0.055, 0.05, 6, GALVANISED);
  m.box(F, -0.16, 0.16, 8.88, 9.0, 1.75, 2.55, rgb('#6c7376'));
  g.quad([-0.12, 8.87, 1.85], [-0.12, 8.87, 2.5], [0.12, 8.87, 2.5], [0.12, 8.87, 1.85], [1, 1, 1]);
  g.quad([-0.12, 8.868, 1.85], [0.12, 8.868, 1.85], [0.12, 8.868, 2.5], [-0.12, 8.868, 2.5], [1, 1, 1]);
  return [{ geometry: m.build(), material: metal }, { geometry: g.build(), material: glow }];
}

/** Concrete pole with cross-arms, insulators and a transformer box */
export function poleParts(metal: THREE.MeshStandardMaterial): Part[] {
  const m = new Mesher();
  m.bar([0, 0, 0], [0, 8.4, 0], 0.15, 0.1, 6, rgb('#a7a196'));
  for (const y of [7.4, 8.1]) {
    m.box(F, -0.95, 0.95, y, y + 0.09, -0.05, 0.05, rgb('#5d5148'));
    for (const u of [-0.85, 0, 0.85]) m.bar([u, y + 0.09, 0], [u, y + 0.3, 0], 0.045, 0.03, 6, rgb('#7a3b26'));
  }
  m.box(F, -0.22, 0.22, 1.5, 2.1, 0.12, 0.32, rgb('#8d969a'));
  return [{ geometry: m.build(), material: metal }];
}

const road = (i: number): [number, number, number, number] => [(i % 2) / 2, (1280 + Math.floor(i / 2) * 256 - 2) / 2048, (i % 2) / 2 + 0.5, (1026 + Math.floor(i / 2) * 256) / 2048];
const advert = (i: number): [number, number, number, number] => [(i % 2) / 2, (1792 + Math.floor(i / 2) * 256 - 2) / 2048, (i % 2) / 2 + 0.5, (1538 + Math.floor(i / 2) * 256) / 2048];

export function roadSignParts(i: number, metal: THREE.MeshStandardMaterial, sheet: THREE.MeshStandardMaterial): Part[] {
  const m = new Mesher(), s = new Mesher();
  for (const u of [-1.2, 1.2]) m.bar([u, 0, -0.06], [u, 3.3, -0.06], 0.05, 0.05, 7, GALVANISED);
  m.box(F, -1.7, 1.7, 2.3, 3.25, -0.05, 0, rgb('#787f82'));
  s.quad([-1.68, 2.32, 0.01], [1.68, 2.32, 0.01], [1.68, 3.23, 0.01], [-1.68, 3.23, 0.01], [1, 1, 1], road(i));
  return [{ geometry: m.build(), material: metal }, { geometry: s.build(), material: sheet }];
}

export function billboardParts(i: number, metal: THREE.MeshStandardMaterial, sheet: THREE.MeshStandardMaterial): Part[] {
  const m = new Mesher(), s = new Mesher(), dark = rgb('#4b4f50');
  for (const u of [-2.6, 2.6]) m.bar([u, 0, -0.3], [u, 7.4, -0.3], 0.14, 0.12, 8, dark);
  for (let u = -4.4; u <= 4.4; u += 1.1) m.bar([u, 4.6, -0.15], [u, 7.6, -0.15], 0.04, 0.04, 4, dark);
  m.box(F, -4.9, 4.9, 4.4, 4.5, -0.3, 0.7, rgb('#5b5f61'));
  m.box(F, -4.85, 4.85, 4.95, 7.45, -0.08, 0, rgb('#777c7e'));
  s.quad([-4.8, 5, 0.01], [4.8, 5, 0.01], [4.8, 7.4, 0.01], [-4.8, 7.4, 0.01], [1, 1, 1], advert(i));
  return [{ geometry: m.build(), material: metal }, { geometry: s.build(), material: sheet }];
}

/** Sagging cables between poles */
export function wires(spans: readonly (readonly [number, number, number, number, number, number])[]): THREE.LineSegments {
  const p: number[] = [];
  for (const [ax, ay, az, bx, by, bz] of spans) {
    const l = Math.hypot(bx - ax, bz - az), [nx, nz] = [-(bz - az) / l, (bx - ax) / l];
    for (const [off, y] of [[-0.85, 8.4], [0, 8.4], [0.85, 8.4], [-0.6, 7.7], [0.6, 7.7]] as const) {
      const at = (t: number) => [ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + y - Math.sin(t * Math.PI) * (0.55 + (off + 1) * 0.12), az + (bz - az) * t + nz * off];
      for (let k = 0; k < 8; k++) p.push(...at(k / 8), ...at((k + 1) / 8));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#17191a', transparent: true, opacity: 0.75 }));
}
