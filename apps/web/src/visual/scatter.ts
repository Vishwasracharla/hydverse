import * as THREE from 'three';
import type { Relief } from '@hydverse/sim';
import type { Part } from './library';

export type Placement = readonly [x: number, y: number, z: number, turn: number, scale: number];

/** Turns something upright to stand square on the ground. */
export function tilt(relief: Relief, x: number, z: number): THREE.Quaternion {
  const [east, south] = relief.slope(x, z);
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-east, 1, -south).normalize());
}

interface Layer { meshes: THREE.InstancedMesh[]; from: number; to: number }
interface Kind { x: Float32Array; z: Float32Array; matrices: Float32Array; layers: Layer[]; count: number; thin: boolean }

/** Draws many copies of a model, choosing a detailed or a simple version by distance. */
export class Scatter {
  readonly root = new THREE.Group();
  private readonly kinds: Kind[] = [];
  private readonly last = new THREE.Vector2(Infinity, Infinity);

  private reach = 1;
  private share = 1;

  /** Stretches every distance and thins out small plants. */
  setQuality(reach: number, share: number): void {
    this.reach = reach;
    this.share = share;
    this.last.set(Infinity, Infinity);
  }

  /** Versions are listed nearest first, with the distance each one is drawn to. With lie, items tilt with the ground. */
  add(items: readonly Placement[], versions: { parts: Part[]; to: number; shadow?: boolean }[], thin = false, lie: Relief | null = null): void {
    if (!items.length || !versions.some((v) => v.parts.length)) return;
    const at = new THREE.Object3D();
    const kind: Kind = { x: new Float32Array(items.length), z: new Float32Array(items.length), matrices: new Float32Array(items.length * 16), layers: [], count: items.length, thin };
    items.forEach(([x, y, z, turn, scale], i) => {
      at.position.set(x, y, z);
      at.rotation.set(0, turn, 0);
      if (lie) at.quaternion.premultiply(tilt(lie, x, z));
      at.scale.setScalar(scale);
      at.updateMatrix();
      at.matrix.toArray(kind.matrices, i * 16);
      kind.x[i] = x;
      kind.z[i] = z;
    });
    let from = 0;
    for (const v of versions) {
      const meshes = v.parts.map((p) => {
        const mesh = new THREE.InstancedMesh(p.geometry, p.material, items.length);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.castShadow = v.shadow ?? false;
        mesh.receiveShadow = true;
        this.root.add(mesh);
        return mesh;
      });
      kind.layers.push({ meshes, from, to: v.to });
      from = v.to;
    }
    this.kinds.push(kind);
  }

  /** Refills the lists after the viewer has moved a few metres. */
  update(x: number, z: number): void {
    if (Math.hypot(x - this.last.x, z - this.last.y) < 4) return;
    this.last.set(x, z);
    for (const k of this.kinds) {
      const counts = k.layers.map(() => 0);
      for (let i = 0; i < k.count; i++) {
        if (k.thin && (i * 0.618034) % 1 > this.share) continue;
        const d = Math.hypot(k.x[i]! - x, k.z[i]! - z) / this.reach;
        const l = k.layers.findIndex((q) => d >= q.from && d < q.to);
        if (l < 0) continue;
        const source = k.matrices.subarray(i * 16, i * 16 + 16);
        for (const mesh of k.layers[l]!.meshes) (mesh.instanceMatrix.array as Float32Array).set(source, counts[l]! * 16);
        counts[l]!++;
      }
      k.layers.forEach((l, i) => l.meshes.forEach((mesh) => {
        mesh.count = counts[i]!;
        mesh.visible = counts[i]! > 0;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, counts[i]! * 16);
        mesh.instanceMatrix.needsUpdate = true;
      }));
    }
  }

  dispose(): void {
    for (const k of this.kinds) for (const l of k.layers) for (const m of l.meshes) m.dispose();
    this.root.clear();
  }
}
