import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}
export interface Piece {
  name: string;
  position: THREE.Vector3;
  parts: Part[];
}

/** Plain float copies in model space. Compressed attributes cannot be moved or merged. */
function plain(mesh: THREE.Mesh, toPiece: THREE.Matrix4): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const from = mesh.geometry.getAttribute(name);
    if (!from) continue;
    const n = from.itemSize;
    const array = new Float32Array(from.count * n);
    for (let i = 0; i < from.count; i++) for (let k = 0; k < n; k++) array[i * n + k] = from.getComponent(i, k);
    out.setAttribute(name, new THREE.BufferAttribute(array, n));
  }
  out.setIndex(mesh.geometry.index);
  out.applyMatrix4(toPiece);
  return out;
}

/** Loads the licensed models and textures. Every failure is reported and never replaced by a stand-in. */
export class Library {
  readonly missing: string[] = [];
  private readonly ktx: KTX2Loader;
  private readonly gltf: GLTFLoader;
  private readonly owned: { dispose(): void }[] = [];

  constructor(renderer: THREE.WebGLRenderer, private readonly anisotropy: number, readonly base = `${import.meta.env.BASE_URL}assets/`) {
    this.ktx = new KTX2Loader().setTranscoderPath(`${this.base}basis/`).detectSupport(renderer);
    this.gltf = new GLTFLoader().setKTX2Loader(this.ktx).setMeshoptDecoder(MeshoptDecoder);
  }

  async texture(file: string): Promise<THREE.Texture | null> {
    try {
      const t = await this.ktx.loadAsync(`${this.base}textures/${file}.ktx2`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = this.anisotropy;
      this.owned.push(t);
      return t;
    } catch (error) {
      this.fail(file, error);
      return null;
    }
  }

  /** The named parts of a model, on the ground, in metres, facing -Z. */
  async model(id: string): Promise<Piece[]> {
    try {
      const { scene } = await this.gltf.loadAsync(`${this.base}models/${id}.glb`);
      scene.updateMatrixWorld(true);
      const pieces: Piece[] = [];
      for (const node of scene.children) {
        const parts: Part[] = [];
        // Parts with several materials load as a group. Moving parts keep their pivot.
        const pivot = /^(wheel|hub)/.test(node.name);
        const position = new THREE.Vector3();
        node.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          parts.push({ geometry: plain(o, o.matrixWorld), material: o.material as THREE.MeshStandardMaterial });
        });
        if (pivot) {
          const box = new THREE.Box3();
          for (const p of parts) box.union(new THREE.Box3().setFromBufferAttribute(p.geometry.getAttribute('position') as THREE.BufferAttribute));
          box.getCenter(position);
        }
        pieces.push({ name: node.name, position, parts });
        for (const p of parts) this.owned.push(p.geometry, p.material, ...Object.values(p.material).filter((v) => v instanceof THREE.Texture));
      }
      // A hub shares its wheel's centre, so both turn about one point.
      for (const p of pieces) {
        if (p.name.startsWith('hub')) p.position.copy(pieces.find((q) => q.name === p.name.replace('hub', 'wheel'))!.position);
      }
      for (const p of pieces) if (p.position.lengthSq()) p.parts.forEach((x) => x.geometry.translate(-p.position.x, -p.position.y, -p.position.z));
      return pieces;
    } catch (error) {
      this.fail(id, error);
      return [];
    }
  }

  private fail(id: string, error: unknown): void {
    this.missing.push(id);
    console.error(`Missing asset ${id}. Nothing is drawn in its place.`, error);
  }

  dispose(): void {
    for (const o of new Set(this.owned)) o.dispose();
    this.ktx.dispose();
  }
}
