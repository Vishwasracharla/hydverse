import { ROAD_WIDTH, RoadIndex, TRACK, nearestTrack, syntheticRoute, trackPoint, type RoadEdge, type RoutePoint, type TileProvider } from '@hydverse/sim';
import * as THREE from 'three';
import type { GraphicsSettings } from './settings';
import type { World } from './world';

/** SYNTHETIC TEST SCENE. Invented blocks around an invented loop, only for measuring rendering. */
const TILE = 256;
const HALF_WORLD = 512;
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

  readonly route = syntheticRoute();
  readonly startIndex = 0;
  readonly meetingPoint = null;
  readonly problem = null;
  readonly graph: { edges: RoadEdge[]; water: []; cuts: [] } = {
    edges: [{
      way: 0, a: 'loop', b: 'loop', name: 'Test loop', class: 'primary', width: ROAD_WIDTH, oneway: false, drivable: true,
      points: [...TRACK, TRACK[0]!].map((p): RoutePoint => [p.x, 0, p.z]),
    }],
    water: [], cuts: [],
  };
  readonly roads = new RoadIndex(this.graph.edges);
  readonly provider: TileProvider = {
    tileSize: TILE,
    bounds: { minX: -HALF_WORLD, maxX: HALF_WORLD, minZ: -HALF_WORLD, maxZ: HALF_WORLD },
    solids: (tx, tz) => {
      const floor = new Float32Array([0, 0, 0, 0, 0, TILE, TILE, 0, TILE, 0, 0, 0, TILE, 0, TILE, TILE, 0, 0]);
      const chunk = this.chunkAt((tx + 0.5) * TILE, (tz + 0.5) * TILE);
      const box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed().getAttribute('position');
      const v = new THREE.Vector3();
      const building = new Float32Array(chunk.buildings.length * box.count * 3);
      chunk.buildings.forEach((b, i) => {
        for (let k = 0; k < box.count; k++) {
          v.fromBufferAttribute(box, k).applyMatrix4(b.matrix);
          v.x -= tx * TILE;
          v.z -= tz * TILE;
          v.toArray(building, (i * box.count + k) * 3);
        }
      });
      return { floor, building };
    },
  };

  get loadedTiles(): number {
    return this.chunks.length;
  }
  async preload(): Promise<void> {}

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
      quad(chunk.roads, i, ROAD_WIDTH / 2, 0.04);
      if (i % 4 < 2) quad(chunk.dashes, i, 0.12, 0.08);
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

  readonly finish = null;
  useVisuals(): void {}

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

  update(x: number, z: number, _vx: number, _vz: number, distance: number): number {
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

