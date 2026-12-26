import type { Relief } from '@hydverse/sim';
import * as THREE from 'three';

interface FarFile {
  unit: number;
  /** Tile, then first vertex and count of the tall buildings and of the low ones */
  tiles: [x: number, z: number, a: number, n: number, b: number, m: number][];
  ground: { file: string; x0: number; z0: number; x1: number; z1: number };
}
const ROW = 14; // Bytes per stored vertex
const CELLS = 8;
/** Tiles of plain land drawn beyond the map, so its edge does not hang in the air. */
const OUTSIDE = 20;
/** Low buildings are not drawn further out than this. */
const LOW_DISTANCE = 1900;

interface FarTile { x: number; z: number; tall: number; low: number; ground: number; near: boolean }

/** The city beyond the loaded tiles: simple blocks and a picture of the ground. A tile shows here only while its full version does not. */
export class Far {
  readonly root = new THREE.Group();
  private readonly tiles = new Map<string, FarTile>();
  private readonly buildings: THREE.BatchedMesh;
  private readonly ground: THREE.BatchedMesh;
  private readonly outside: THREE.Mesh;
  private readonly soil: THREE.MeshStandardMaterial;
  private readonly last = new THREE.Vector2(Infinity, Infinity);

  static async load(base: string, hash: string, size: number, relief: Relief | null, facade: THREE.Material): Promise<Far | null> {
    const version = `?v=${hash.slice(0, 12)}`;
    const head = await fetch(`${base}skyline.json${version}`);
    if (!relief || !head.ok || !head.headers.get('content-type')?.includes('json')) return null;
    const file = (await head.json()) as FarFile;
    const [data, picture] = await Promise.all([
      fetch(`${base}skyline.bin${version}`).then((r) => r.arrayBuffer()),
      new THREE.TextureLoader().loadAsync(`${base}${file.ground.file}${version}`),
    ]);
    return new Far(file, data, picture, size, relief, facade);
  }

  private constructor(file: FarFile, data: ArrayBuffer, picture: THREE.Texture, private readonly size: number, relief: Relief, facade: THREE.Material) {
    picture.colorSpace = THREE.SRGBColorSpace;
    picture.wrapS = picture.wrapT = THREE.MirroredRepeatWrapping;
    picture.anisotropy = 4;
    this.soil = new THREE.MeshStandardMaterial({ map: picture, roughness: 1, envMapIntensity: 0.8 });
    const g = file.ground, count = data.byteLength / ROW;
    const uv = (x: number, z: number): [number, number] => [(x - g.x0) / (g.x1 - g.x0), 1 - (z - g.z0) / (g.z1 - g.z0)];

    this.buildings = new THREE.BatchedMesh(file.tiles.length * 2, count, 0, facade);
    this.ground = new THREE.BatchedMesh(file.tiles.length, file.tiles.length * CELLS * CELLS * 6, 0, this.soil);
    const at = new THREE.Matrix4(), view = new DataView(data);
    for (const [x, z, a, n, b, m] of file.tiles) {
      at.makeTranslation(x * size, 0, z * size);
      const put = (first: number, length: number) => {
        if (!length) return -1;
        const id = this.buildings.addInstance(this.buildings.addGeometry(blocks(view, first, length, file.unit)));
        this.buildings.setMatrixAt(id, at);
        return id;
      };
      const land = this.ground.addInstance(this.ground.addGeometry(sheet(x * size, z * size, size, CELLS, relief, uv, -0.7)));
      this.ground.setMatrixAt(land, at);
      this.tiles.set(`${x},${z}`, { x: (x + 0.5) * size, z: (z + 0.5) * size, tall: put(a, n), low: put(b, m), ground: land, near: false });
    }
    // Land around the map. It has no detail, because nothing is mapped there.
    const xs = file.tiles.map((t) => t[0]), zs = file.tiles.map((t) => t[1]), around: THREE.BufferGeometry[] = [];
    for (let z = Math.min(...zs) - OUTSIDE; z <= Math.max(...zs) + OUTSIDE; z++) for (let x = Math.min(...xs) - OUTSIDE; x <= Math.max(...xs) + OUTSIDE; x++) {
      if (!this.tiles.has(`${x},${z}`)) around.push(sheet(x * size, z * size, size, 1, relief, uv, -4).translate(x * size, 0, z * size));
    }
    this.outside = new THREE.Mesh(join(around), this.soil);
    this.outside.matrixAutoUpdate = false;
    this.root.add(this.ground, this.outside, this.buildings);
  }

  /** Hides a tile here while its full version is on screen. */
  setNear(key: string, near: boolean): void {
    const t = this.tiles.get(key);
    if (!t || t.near === near) return;
    t.near = near;
    this.show(t);
  }

  private show(t: FarTile): void {
    this.ground.setVisibleAt(t.ground, !t.near);
    if (t.tall >= 0) this.buildings.setVisibleAt(t.tall, !t.near);
    if (t.low >= 0) this.buildings.setVisibleAt(t.low, !t.near && Math.hypot(t.x - this.last.x, t.z - this.last.y) < LOW_DISTANCE);
  }

  update(x: number, z: number): void {
    if (Math.hypot(x - this.last.x, z - this.last.y) < this.size / 4) return;
    this.last.set(x, z);
    for (const t of this.tiles.values()) this.show(t);
  }

  dispose(): void {
    this.buildings.dispose();
    this.ground.dispose();
    this.outside.geometry.dispose();
    this.soil.map?.dispose();
    this.soil.dispose();
  }
}

function blocks(view: DataView, first: number, n: number, unit: number): THREE.BufferGeometry {
  const p = new Float32Array(n * 3), uv = new Float32Array(n * 2), c = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const o = (first + i) * ROW;
    for (let k = 0; k < 3; k++) p[i * 3 + k] = view.getInt16(o + k * 2, true) * unit;
    for (let k = 0; k < 2; k++) uv[i * 2 + k] = view.getInt16(o + 6 + k * 2, true) / 10;
    for (let k = 0; k < 4; k++) c[i * 4 + k] = view.getUint8(o + 10 + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(c, 4, true));
  g.computeVertexNormals();
  return g;
}

/** Square of ground in tile coordinates. */
function sheet(x0: number, z0: number, size: number, cells: number, relief: Relief, uv: (x: number, z: number) => [number, number], drop: number): THREE.BufferGeometry {
  const p: number[] = [], t: number[] = [], n: number[] = [], s = size / cells;
  const put = (i: number, j: number) => {
    const [x, z] = [i * s, j * s], [east, south] = relief.slope(x0 + x, z0 + z), l = Math.hypot(east, 1, south);
    p.push(x, relief.height(x0 + x, z0 + z) + drop, z);
    n.push(-east / l, 1 / l, -south / l);
    t.push(...uv(x0 + x, z0 + z));
  };
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) for (const [a, b] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const) put(i + a, j + b);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
  return g;
}

function join(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const arrays = list.map((x) => x.getAttribute(name).array as Float32Array);
    const all = new Float32Array(arrays.reduce((a, x) => a + x.length, 0));
    let o = 0;
    for (const a of arrays) { all.set(a, o); o += a.length; }
    g.setAttribute(name, new THREE.BufferAttribute(all, name === 'uv' ? 2 : 3));
  }
  return g;
}
