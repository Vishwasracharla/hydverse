import {
  MAP_FORMAT, Relief, RoadIndex, SOLID_LAYERS, StreetObjects, readLayer, type MapManifest, type RoadGraph, type RoutePoint, type TileEntry, type TileProvider,
} from '@hydverse/sim';
import * as THREE from 'three';
import type { Visuals } from '../visual/visuals';
import type { GraphicsSettings } from './settings';
import { TileStore } from './tileStore';
import type { World } from './world';

const COLORS = {
  ground: '#b3ab88', park: '#86a368', road: '#55595e', deck: '#4b4f55', marking: '#ece8dc', concrete: '#b9b4a8',
  barrier: '#d5d1c6', water: '#5d8fa3', bank: '#8f8672', cable: '#f0eee6', building: '#ffffff',
} as const;
type LayerName = keyof typeof COLORS;
const isDrawn = (name: string): name is LayerName => name in COLORS;

/** Beyond this, tiles use plain walls and no road paint. */
const DETAIL_DISTANCE = 380;
const LOOK_AHEAD_SECONDS = 4;

export interface BridgeData {
  base: string;
  manifest: MapManifest;
  graph: RoadGraph;
  relief: Relief | null;
  /** Null for a map built before street objects were solid */
  objects: StreetObjects | null;
}

/** Returns null when the map has not been built. Throws when it is present but unusable. */
export async function loadBridge(base = `${import.meta.env.BASE_URL}maps/hyd-bridge/`): Promise<BridgeData | null> {
  const head = await fetch(`${base}manifest.json`, { cache: 'no-cache' });
  // Development servers answer unknown paths with the page itself.
  if (!head.ok || !head.headers.get('content-type')?.includes('json')) return null;
  const manifest = (await head.json()) as MapManifest;
  if (manifest.format !== MAP_FORMAT) throw new Error('The map was built by a different version. Run pnpm map:build again.');
  const version = `?v=${manifest.mapHash.slice(0, 12)}`, { terrain, solids } = manifest;
  const [response, heights, shapes] = await Promise.all([
    fetch(`${base}graph.json${version}`), terrain && fetch(`${base}${terrain.file}${version}`), solids && fetch(`${base}${solids.file}${version}`),
  ]);
  if (!response.ok) throw new Error(`Map file graph.json is missing (${response.status}).`);
  if (heights && !heights.ok) throw new Error(`Map file ${terrain!.file} is missing (${heights.status}).`);
  if (shapes && !shapes.ok) throw new Error(`Map file ${solids!.file} is missing (${shapes.status}).`);
  const graph = (await response.json()) as RoadGraph;
  return {
    base, manifest, graph, relief: heights && new Relief(terrain!, await heights.arrayBuffer()),
    objects: shapes ? new StreetObjects(manifest, await shapes.arrayBuffer()) : null,
  };
}

/** One floor of a generic facade. The bottom-left corner is plain wall, which roofs sample. */
function facadeTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#d9d6cf';
  g.fillRect(0, 0, 64, 5);
  g.fillStyle = '#6f8088';
  g.fillRect(16, 18, 32, 28);
  g.fillStyle = '#8fa0a6';
  g.fillRect(16, 18, 15, 28);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  // Wall coordinates are metres: 3.6 m bays and 3.3 m floors.
  texture.repeat.set(1 / 3.6, 1 / 3.3);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Layers that lie on the ground and take its rounded shading, so its triangles do not show. */
const LYING = new Set<LayerName>(['ground', 'park', 'road']);

function smoothNormals(p: Float32Array, x: number, z: number, relief: Relief): THREE.BufferAttribute {
  const n = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const [east, south] = relief.slope(x + p[i]!, z + p[i + 2]!), l = Math.hypot(east, 1, south);
    n[i] = -east / l;
    n[i + 1] = 1 / l;
    n[i + 2] = -south / l;
  }
  return new THREE.BufferAttribute(n, 3);
}

interface LoadedTile {
  group: THREE.Group;
  x: number;
  z: number;
  meshes: { mesh: THREE.Mesh; name: LayerName }[];
  detailed: boolean;
  key: string;
}

export class BridgeWorld implements World {
  readonly id = 'hyd-bridge';
  readonly mapHash: string;
  readonly root = new THREE.Group();
  readonly provider: TileProvider;
  readonly roads: RoadIndex;
  readonly route: readonly RoutePoint[];
  readonly startIndex: number;
  readonly graph: RoadGraph;
  readonly meetingPoint: MapManifest['meetingPoint'];
  private readonly store: TileStore;
  private readonly tiles = new Map<string, LoadedTile>();
  /** Downloaded tiles waiting for their meshes, built one per frame. */
  private readonly waiting: { tile: TileEntry; buffer: ArrayBuffer }[] = [];
  private materials = new Map<LayerName, THREE.Material>();
  private plainWalls: THREE.Material = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly facade = facadeTexture();
  private readonly halfDiagonal: number;
  private visuals: Visuals | null = null;
  private built = 0;
  readonly finish: World['finish'];

  constructor(private readonly data: BridgeData, startMetres = 0, route = 'loop') {
    const { manifest, graph } = data;
    this.mapHash = manifest.mapHash;
    this.finish = { base: data.base, hash: manifest.mapHash, tileSize: manifest.tileSize, waterY: manifest.waterY, relief: data.relief };
    this.graph = graph;
    this.meetingPoint = manifest.meetingPoint;
    this.halfDiagonal = (manifest.tileSize * Math.SQRT2) / 2;
    this.route = manifest.routes[route] ?? manifest.routes.loop!;
    this.startIndex = Math.round(startMetres / 3) % this.route.length;
    this.roads = new RoadIndex(graph.edges);
    this.store = new TileStore(
      manifest, data.base,
      (tile, buffer) => this.waiting.push({ tile, buffer }),
      (tile) => this.drop(tile),
    );
    const { relief, objects } = data;
    const s = manifest.tileSize;
    const xs = manifest.tiles.map((t) => t.x);
    const zs = manifest.tiles.map((t) => t.z);
    this.provider = {
      tileSize: s,
      bounds: { minX: Math.min(...xs) * s, maxX: (Math.max(...xs) + 1) * s, minZ: Math.min(...zs) * s, maxZ: (Math.max(...zs) + 1) * s },
      has: (tx, tz) => this.store.has(tx, tz),
      ...(relief ? { ground: (x: number, z: number) => relief.height(x, z) } : {}),
      ...(objects ? { objects: (tx: number, tz: number) => objects.at(tx, tz) } : {}),
      solids: (tx, tz) => {
        const loaded = this.store.get(tx, tz);
        if (!loaded) return null;
        return Object.fromEntries(
          SOLID_LAYERS.filter((l) => loaded.tile.layers[l]).map((l) => [l, readLayer(loaded.buffer, loaded.tile.layers[l]!).positions]),
        );
      },
    };
    this.root.add(this.meetingMarker(), this.roadEnds());
  }

  get problem(): string | null {
    return this.store.problem;
  }
  get loadedTiles(): number {
    return this.tiles.size;
  }

  /** Every named route in the map */
  get routes(): MapManifest['routes'] {
    return this.data.manifest.routes;
  }
  get streaming(): { built: number; waiting: number } {
    return { built: this.built, waiting: this.store.fetching + this.waiting.length };
  }

  async preload(x: number, z: number, onStep?: (done: number, total: number) => void): Promise<void> {
    await this.store.preload(x, z, 420, onStep);
    while (this.waiting.length) this.buildNext();
  }

  private meetingMarker(): THREE.Object3D {
    const { x, y, z } = this.data.manifest.meetingPoint;
    const [east, south] = this.data.relief?.slope(x, z) ?? [0, 0];
    const marker = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color: '#f0a04b' });
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.4, 4, 40).rotateX(-Math.PI / 2), material);
    ring.position.y = 0.1;
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-east, 1, -south).normalize());
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5, 8), material);
    post.position.y = 2.5;
    const flag = new THREE.Mesh(new THREE.OctahedronGeometry(0.7), material);
    flag.position.y = 5.6;
    marker.add(ring, post, flag);
    marker.position.set(x, y, z);
    return marker;
  }

  /** Barriers where the mapped roads leave the built area. */
  private roadEnds(): THREE.Object3D {
    const { cuts, edges } = this.graph;
    const width = new Map(edges.map((e) => [e.way, e.width]));
    const boards = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), cuts.length * 2);
    const at = new THREE.Object3D();
    cuts.forEach((c, i) => {
      for (const row of [0, 1]) {
        at.position.set(c.x + c.in[0] * 1.2, c.y + 0.55 + row * 0.5, c.z + c.in[1] * 1.2);
        at.rotation.y = Math.atan2(c.in[0], c.in[1]);
        at.scale.set(width.get(c.way) ?? 6, 0.3, 0.12);
        at.updateMatrix();
        boards.setMatrixAt(i * 2 + row, at.matrix);
        boards.setColorAt(i * 2 + row, new THREE.Color(row ? '#e0672f' : '#f3efe4'));
      }
    });
    boards.computeBoundingSphere();
    return boards;
  }

  private buildNext(): void {
    const next = this.waiting.shift();
    // It may have been evicted while it waited.
    if (!next || this.store.get(next.tile.x, next.tile.z)?.buffer !== next.buffer) return;
    const { tile, buffer } = next;
    const s = this.data.manifest.tileSize;
    const group = new THREE.Group();
    group.position.set(tile.x * s, 0, tile.z * s);
    const loaded: LoadedTile = { group, x: group.position.x + s / 2, z: group.position.z + s / 2, meshes: [], detailed: true, key: `${tile.x},${tile.z}` };
    for (const [name, entry] of Object.entries(tile.layers)) {
      if (!isDrawn(name) || !entry.vertices) continue;
      const layer = readLayer(buffer, entry);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(layer.positions, 3));
      if (layer.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(layer.uvs, 2));
      if (layer.colors) geometry.setAttribute('color', new THREE.BufferAttribute(layer.colors, 4, true));
      if (LYING.has(name) && this.data.relief) geometry.setAttribute('normal', smoothNormals(layer.positions, group.position.x, group.position.z, this.data.relief));
      else geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, this.materials.get(name));
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      loaded.meshes.push({ mesh, name });
    }
    this.root.add(group);
    this.tiles.set(loaded.key, loaded);
    this.built++;
    this.dress(loaded);
  }

  private drop(tile: TileEntry): void {
    const key = `${tile.x},${tile.z}`;
    const loaded = this.tiles.get(key);
    if (!loaded) return;
    this.root.remove(loaded.group);
    for (const { mesh } of loaded.meshes) mesh.geometry.dispose();
    this.tiles.delete(key);
    this.visuals?.far?.setNear(key, false);
  }

  update(x: number, z: number, vx: number, vz: number, distance: number): number {
    const keep = distance + this.halfDiagonal + 60;
    this.store.update([{ x, z }, { x: x + vx * LOOK_AHEAD_SECONDS, z: z + vz * LOOK_AHEAD_SECONDS }], keep, keep + 200);
    this.buildNext();
    let active = 0;
    for (const t of this.tiles.values()) {
      const d = Math.hypot(t.x - x, t.z - z);
      t.group.visible = d < distance + this.halfDiagonal;
      this.visuals?.far?.setNear(t.key, t.group.visible);
      if (t.group.visible) active++;
      const detailed = d < DETAIL_DISTANCE;
      if (detailed !== t.detailed) {
        t.detailed = detailed;
        this.dress(t);
      }
    }
    return active;
  }

  useVisuals(visuals: Visuals): void {
    this.visuals = visuals;
    if (visuals.district) visuals.district.onChange = () => { for (const t of this.tiles.values()) this.dress(t); };
    for (const t of this.tiles.values()) this.dress(t);
  }

  private dressFinished(t: LoadedTile, v: Visuals): void {
    const s = v.surfaces;
    const look: Record<LayerName, THREE.Material> = {
      ground: s.ground, park: s.park, road: s.road, deck: s.deck, marking: s.paint, concrete: s.concrete, barrier: s.barrier,
      water: v.water, bank: s.bank, cable: s.concrete, building: v.facade,
    };
    const finished = v.district?.tiles.has(t.key) ?? false;
    for (const { mesh, name } of t.meshes) {
      mesh.material = look[name];
      mesh.receiveShadow = true;
      mesh.castShadow = name === 'building' || name === 'deck' || name === 'barrier' || name === 'concrete';
      // The finished area brings its own buildings, shore and bridge towers.
      mesh.visible = !(finished && (name === 'building' || name === 'cable' || name === 'bank')) && (name !== 'marking' || t.detailed);
      if (name === 'barrier' && !finished && mesh.userData.trimmed) {
        mesh.userData.trimmed = false;
        mesh.geometry.setIndex(null);
      }
      if (finished && name === 'barrier' && !mesh.userData.trimmed) {
        mesh.userData.trimmed = true;
        const p = mesh.geometry.getAttribute('position');
        const keep: number[] = [];
        const { x, z } = t.group.position;
        // The plain bridge towers are the only tall pieces close to a tower's position.
        const tower = (i: number) => this.data.manifest.pylons.some((q) => Math.hypot(q.x - x - p.getX(i), q.z - z - p.getZ(i)) < 6)
          && Math.max(p.getY(i), p.getY(i + 1), p.getY(i + 2)) - Math.min(p.getY(i), p.getY(i + 1), p.getY(i + 2)) > 8;
        for (let i = 0; i < p.count; i += 3) if (!tower(i)) keep.push(i, i + 1, i + 2);
        mesh.geometry.setIndex(keep);
      }
    }
  }

  private dress(t: LoadedTile): void {
    if (this.visuals) return this.dressFinished(t, this.visuals);
    for (const { mesh, name } of t.meshes) {
      mesh.material = name === 'building' && !t.detailed ? this.plainWalls : this.materials.get(name)!;
      if (name === 'marking') mesh.visible = t.detailed;
    }
  }

  setMaterials(kind: GraphicsSettings['materials']): void {
    const old = this.materials;
    this.materials = new Map();
    for (const name of Object.keys(COLORS) as LayerName[]) {
      const options: THREE.MeshBasicMaterialParameters = { color: COLORS[name] };
      if (name === 'building') Object.assign(options, { vertexColors: true, map: this.facade });
      // Paint lies on the road, so pull it forward to stop it flickering at a distance.
      if (name === 'marking') Object.assign(options, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
      this.materials.set(name, kind === 'flat' ? new THREE.MeshBasicMaterial(options) : new THREE.MeshLambertMaterial(options));
    }
    this.plainWalls.dispose();
    // Slightly darker, to match the average of the windowed walls it replaces.
    const plain = { vertexColors: true, color: '#d8dadb' };
    this.plainWalls = kind === 'flat' ? new THREE.MeshBasicMaterial(plain) : new THREE.MeshLambertMaterial(plain);
    for (const t of this.tiles.values()) this.dress(t);
    old.forEach((m) => m.dispose());
  }

  dispose(): void {
    this.store.dispose();
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    this.materials.forEach((m) => m.dispose());
    this.plainWalls.dispose();
    this.facade.dispose();
  }
}
