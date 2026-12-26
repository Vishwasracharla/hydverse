import { ROAD_WIDTH, TRACK, autopilot, nearestTrack, spawnState, trackPoint } from '@hydverse/sim';
import * as THREE from 'three';
import type { GraphicsSettings } from './settings';
import type { GroundedState, World } from './world';

/** SYNTHETIC TEST SCENE. Invented blocks around an invented loop, only for measuring rendering. */
const TILE = 256;
const HALF_WORLD = 512;
const WORLD_LIMIT = 500;
const HALF_TILE_DIAGONAL = (TILE * Math.SQRT2) / 2;

function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Chunk {
  group: THREE.Group;
  x: number;
  z: number;
  roads: number[];
  dashes: number[];
  buildings: { matrix: THREE.Matrix4; color: THREE.Color }[];
  trunks: THREE.Matrix4[];
  crowns: THREE.Matrix4[];
  lamps: THREE.Matrix4[];
}

const PALETTE = ['#d9c7a7', '#c9b8a3', '#b9c4c2', '#d3a98a', '#a9b7a0', '#cfd0cb'];
type MaterialName = 'ground' | 'road' | 'dash' | 'building' | 'trunk' | 'crown' | 'lamp';
const COLORS: Record<MaterialName, string> = {
  ground: '#8d9a6d', road: '#4a4d52', dash: '#eeeae0', building: '#ffffff', trunk: '#6b4f3a', crown: '#4f7a45', lamp: '#6d7378',
};

export class SyntheticScene implements World {
  readonly id = 'SYNTHETIC-M0';
  readonly mapHash = null;
  readonly root = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private readonly meshes: { mesh: THREE.Mesh; name: MaterialName }[] = [];
  private materials = new Map<MaterialName, THREE.Material>();

  constructor() {
    for (let z = -HALF_WORLD; z < HALF_WORLD; z += TILE) {
      for (let x = -HALF_WORLD; x < HALF_WORLD; x += TILE) {
        const group = new THREE.Group();
        this.root.add(group);
        this.chunks.push({
          group, x: x + TILE / 2, z: z + TILE / 2,
          roads: [], dashes: [], buildings: [], trunks: [], crowns: [], lamps: [],
        });
      }
    }
    this.layRoad();
    this.scatter();
    const ground = new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2);
    this.addMesh(this.root, new THREE.Mesh(ground), 'ground');
    this.buildMeshes();
  }

  spawn(): GroundedState {
    return { ...spawnState(), y: 0.05 };
  }

  autopilot = autopilot;

  heightAt(x: number, z: number): number | null {
    return Math.max(Math.abs(x), Math.abs(z)) < WORLD_LIMIT ? 0.05 : null;
  }

  onRoad(s: GroundedState): boolean {
    return nearestTrack(s.x, s.z).distance < ROAD_WIDTH / 2;
  }

  place(): null {
    return null;
  }

  private chunkAt(x: number, z: number): Chunk {
    const side = (HALF_WORLD * 2) / TILE;
    const cell = (v: number) => Math.min(side - 1, Math.max(0, Math.floor((v + HALF_WORLD) / TILE)));
    return this.chunks[cell(z) * side + cell(x)]!;
  }

  private layRoad(): void {
    const quad = (out: number[], i: number, half: number, y: number) => {
      const a = trackPoint(i);
      const b = trackPoint(i + 1);
      // right = (-dz, dx)
      const al = [a.x + a.dz * half, y, a.z - a.dx * half];
      const ar = [a.x - a.dz * half, y, a.z + a.dx * half];
      const bl = [b.x + b.dz * half, y, b.z - b.dx * half];
      const br = [b.x - b.dz * half, y, b.z + b.dx * half];
      out.push(...al, ...ar, ...br, ...al, ...br, ...bl);
    };
    TRACK.forEach((p, i) => {
      const chunk = this.chunkAt(p.x, p.z);
      quad(chunk.roads, i, ROAD_WIDTH / 2, 0.05);
      if (i % 4 < 2) quad(chunk.dashes, i, 0.12, 0.1);
      if (i % 12 === 0) {
        const off = ROAD_WIDTH / 2 + 1.5;
        chunk.lamps.push(new THREE.Matrix4().makeTranslation(p.x + p.dz * off, 3.5, p.z - p.dx * off));
      }
    });
  }

  private scatter(): void {
    const random = seededRandom(500081);
    const color = new THREE.Color();
    for (let gz = -HALF_WORLD + 16; gz < HALF_WORLD; gz += 32) {
      for (let gx = -HALF_WORLD + 16; gx < HALF_WORLD; gx += 32) {
        const x = gx + (random() - 0.5) * 8;
        const z = gz + (random() - 0.5) * 8;
        const w = 12 + random() * 10;
        const d = 12 + random() * 10;
        const h = 6 + random() ** 3 * 50;
        const tint = PALETTE[Math.floor(random() * PALETTE.length)]!;
        const chunk = this.chunkAt(x, z);
        const roadDistance = nearestTrack(x, z).distance;
        if (roadDistance > ROAD_WIDTH / 2 + Math.hypot(w, d) / 2 + 3) {
          chunk.buildings.push({
            matrix: new THREE.Matrix4().makeScale(w, h, d).setPosition(x, h / 2, z),
            color: color.set(tint).clone(),
          });
        } else if (roadDistance > ROAD_WIDTH / 2 + 4) {
          const s = 0.8 + random() * 0.6;
          chunk.trunks.push(new THREE.Matrix4().makeScale(s, s, s).setPosition(x, 1.5 * s, z));
          chunk.crowns.push(new THREE.Matrix4().makeScale(s, s, s).setPosition(x, 4.4 * s, z));
        }
      }
    }
  }

  private buildMeshes(): void {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const trunk = new THREE.CylinderGeometry(0.25, 0.35, 3, 6);
    const crown = new THREE.IcosahedronGeometry(2.2, 1);
    const lamp = new THREE.CylinderGeometry(0.08, 0.12, 7, 6);
    const strip = (positions: number[]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.computeVertexNormals();
      return g;
    };
    const instanced = (c: Chunk, g: THREE.BufferGeometry, matrices: THREE.Matrix4[], name: MaterialName) => {
      if (!matrices.length) return null;
      const mesh = new THREE.InstancedMesh(g, undefined, matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      this.addMesh(c.group, mesh, name);
      return mesh;
    };
    for (const c of this.chunks) {
      if (c.roads.length) this.addMesh(c.group, new THREE.Mesh(strip(c.roads)), 'road');
      if (c.dashes.length) this.addMesh(c.group, new THREE.Mesh(strip(c.dashes)), 'dash');
      const buildings = instanced(c, box, c.buildings.map((b) => b.matrix), 'building');
      c.buildings.forEach((b, i) => buildings?.setColorAt(i, b.color));
      instanced(c, trunk, c.trunks, 'trunk');
      instanced(c, crown, c.crowns, 'crown');
      instanced(c, lamp, c.lamps, 'lamp');
    }
  }

  private addMesh(parent: THREE.Object3D, mesh: THREE.Mesh, name: MaterialName): void {
    mesh.matrixAutoUpdate = false;
    parent.add(mesh);
    this.meshes.push({ mesh, name });
  }

  setMaterials(kind: GraphicsSettings['materials']): void {
    const old = this.materials;
    this.materials = new Map();
    for (const name of Object.keys(COLORS) as MaterialName[]) {
      const color = COLORS[name];
      this.materials.set(name, kind === 'flat' ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshLambertMaterial({ color }));
    }
    for (const { mesh, name } of this.meshes) mesh.material = this.materials.get(name)!;
    old.forEach((m) => m.dispose());
  }

  /** Shows tiles near the car and returns how many are active. */
  updateVisible(x: number, z: number, distance: number): number {
    let active = 0;
    for (const c of this.chunks) {
      c.group.visible = Math.hypot(c.x - x, c.z - z) < distance + HALF_TILE_DIAGONAL;
      if (c.group.visible) active++;
    }
    return active;
  }

  dispose(): void {
    for (const { mesh } of this.meshes) {
      mesh.geometry.dispose();
      if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
    }
    this.materials.forEach((m) => m.dispose());
  }
}

/** Original placeholder car. Its nose points to -Z, which is north at heading 0. */
export function createCar(): THREE.Group {
  const car = new THREE.Group();
  const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color }));
    mesh.position.set(x, y, z);
    car.add(mesh);
  };
  add(new THREE.BoxGeometry(1.7, 0.6, 3.8), '#e0672f', 0, 0.65, 0);
  add(new THREE.BoxGeometry(1.45, 0.55, 1.9), '#26343d', 0, 1.2, 0.25);
  add(new THREE.BoxGeometry(1.5, 0.08, 1.7), '#e0672f', 0, 1.5, 0.25);
  add(new THREE.BoxGeometry(1.5, 0.14, 0.06), '#d8322c', 0, 0.75, 1.92);
  add(new THREE.BoxGeometry(1.5, 0.14, 0.06), '#fff4cf', 0, 0.7, -1.92);
  const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12).rotateZ(Math.PI / 2);
  for (const x of [-0.8, 0.8]) for (const z of [-1.2, 1.2]) add(wheel, '#1d1f21', x, 0.34, z);
  return car;
}
