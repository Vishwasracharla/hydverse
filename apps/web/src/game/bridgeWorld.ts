import {
  MAP_FORMAT, RoadIndex, RouteDriver, SurfaceSampler, readLayer, type MapManifest, type RoadGraph,
} from '@hydverse/sim';
import * as THREE from 'three';
import type { GraphicsSettings } from './settings';
import type { GroundedState, Place, World } from './world';

const COLORS = {
  ground: '#b3ab88', park: '#86a368', road: '#55595e', deck: '#4b4f55', marking: '#ece8dc', concrete: '#b9b4a8',
  barrier: '#d5d1c6', water: '#5d8fa3', bank: '#8f8672', cable: '#f0eee6', building: '#ffffff',
} as const;
type LayerName = keyof typeof COLORS;
const isDrawn = (name: string): name is LayerName => name in COLORS;

export interface BridgeData {
  manifest: MapManifest;
  graph: RoadGraph;
  buffers: ArrayBuffer[];
}

/** Returns null when the map has not been built. Throws when it is present but unusable. */
export async function loadBridge(base = `${import.meta.env.BASE_URL}maps/hyd-bridge/`): Promise<BridgeData | null> {
  const get = async (name: string) => {
    const response = await fetch(base + name);
    if (!response.ok) throw new Error(`Map file ${name} is missing (${response.status}).`);
    return response;
  };
  const head = await fetch(`${base}manifest.json`, { cache: 'no-cache' });
  // Development servers answer unknown paths with the page itself.
  if (!head.ok || !head.headers.get('content-type')?.includes('json')) return null;
  const manifest = (await head.json()) as MapManifest;
  if (manifest.format !== MAP_FORMAT) throw new Error('The map was built by a different version. Run pnpm map:build again.');
  const version = `?v=${manifest.mapHash.slice(0, 12)}`;
  const [graph, ...buffers] = await Promise.all([
    get(`graph.json${version}`).then((r) => r.json() as Promise<RoadGraph>),
    ...manifest.tiles.map((t) => get(t.file + version).then((r) => r.arrayBuffer())),
  ]);
  manifest.tiles.forEach((t, i) => {
    if (buffers[i]!.byteLength !== t.bytes) throw new Error(`Map file ${t.file} is incomplete. Reload the page.`);
  });
  return { manifest, graph, buffers };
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

export class BridgeWorld implements World {
  readonly id = 'hyd-bridge';
  readonly mapHash: string;
  readonly root = new THREE.Group();
  private readonly tiles: { group: THREE.Group; x: number; z: number }[] = [];
  private readonly meshes: { mesh: THREE.Mesh; name: LayerName }[] = [];
  private materials = new Map<LayerName, THREE.Material>();
  private readonly facade = facadeTexture();
  private readonly surface: SurfaceSampler;
  private readonly roads: RoadIndex;
  private readonly driver: RouteDriver;
  private readonly startIndex: number;
  private readonly halfDiagonal: number;

  constructor(private readonly data: BridgeData, startMetres = 0) {
    const { manifest, graph, buffers } = data;
    this.mapHash = manifest.mapHash;
    this.halfDiagonal = (manifest.tileSize * Math.SQRT2) / 2;
    const loop = manifest.routes.loop!;
    this.startIndex = Math.round(startMetres / 3) % loop.length;
    this.driver = new RouteDriver(loop, true);
    this.surface = new SurfaceSampler(manifest.tiles, buffers, manifest.tileSize);
    this.roads = new RoadIndex(graph.edges);
    manifest.tiles.forEach((tile, i) => {
      const group = new THREE.Group();
      group.position.set(tile.x * manifest.tileSize, 0, tile.z * manifest.tileSize);
      for (const [name, entry] of Object.entries(tile.layers)) {
        if (!isDrawn(name) || !entry.vertices) continue;
        const layer = readLayer(buffers[i]!, entry);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(layer.positions, 3));
        if (layer.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(layer.uvs, 2));
        if (layer.colors) geometry.setAttribute('color', new THREE.BufferAttribute(layer.colors, 4, true));
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry);
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
        this.meshes.push({ mesh, name });
      }
      this.root.add(group);
      this.tiles.push({ group, x: group.position.x + manifest.tileSize / 2, z: group.position.z + manifest.tileSize / 2 });
    });
    this.root.add(this.meetingMarker());
  }

  private meetingMarker(): THREE.Object3D {
    const { x, z } = this.data.manifest.meetingPoint;
    const marker = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color: '#f0a04b' });
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.4, 4, 40).rotateX(-Math.PI / 2), material);
    ring.position.y = 0.06;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5, 8), material);
    post.position.y = 2.5;
    const flag = new THREE.Mesh(new THREE.OctahedronGeometry(0.7), material);
    flag.position.y = 5.6;
    marker.add(ring, post, flag);
    marker.position.set(x, 0, z);
    return marker;
  }

  spawn(): GroundedState {
    return this.driver.spawn(this.startIndex);
  }

  autopilot(state: GroundedState) {
    return this.driver.drive(state);
  }

  heightAt(x: number, z: number, y: number): number | null {
    const height = this.surface.heightAt(x, z, y);
    // Until M2 adds collision, a deck edge stops the car instead of dropping it.
    return height !== null && y - height > 0.9 ? null : height;
  }

  onRoad(s: GroundedState): boolean {
    return this.roads.nearest(s.x, s.y, s.z)?.onRoad ?? false;
  }

  place(s: GroundedState): Place | null {
    const hit = this.roads.nearest(s.x, s.y, s.z);
    if (!hit?.onRoad) return { road: 'Off road', roadEnds: false };
    return {
      road: hit.edge.name ?? 'Unnamed road',
      roadEnds: this.data.graph.cuts.some((c) => c.way === hit.edge.way && Math.hypot(c.x - s.x, c.z - s.z) < 90),
    };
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
    for (const { mesh, name } of this.meshes) mesh.material = this.materials.get(name)!;
    old.forEach((m) => m.dispose());
  }

  updateVisible(x: number, z: number, distance: number): number {
    let active = 0;
    for (const t of this.tiles) {
      t.group.visible = Math.hypot(t.x - x, t.z - z) < distance + this.halfDiagonal;
      if (t.group.visible) active++;
    }
    return active;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
    this.materials.forEach((m) => m.dispose());
    this.facade.dispose();
  }
}
