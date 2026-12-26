import type { Relief } from '@hydverse/sim';
import * as THREE from 'three';
import type { RoofProp } from './buildings';
import { billboardParts, lampParts, poleParts, roadSignParts, wires } from './furniture';
import { Grass, Mask } from './grass';
import type { Library, Part, Piece } from './library';
import type { Quality } from './quality';
import { Scatter, tilt, type Placement } from './scatter';
import type { SurfaceName } from './surfaces';
import type { Packed, Surface, ZoneFile, ZoneRequest, ZoneResult, ZoneSpec } from './zoneTypes';

const FINE_DISTANCE = 170;
const LATTICE_DISTANCE = 330;
/** A zone is dropped this much further out than it loads, so turning round does not load it again. */
const DROP_MARGIN = 190;
/** Zones prepared at the same time. More would take processor time from the game. */
const PARALLEL = 2;
const MODELS = ['raintree', 'jacaranda', 'palm', 'bush', 'shrubs', 'boulders', 'boulder', 'slab', 'auto', 'bike', 'traffic', 'busstop', 'foodcart', 'signal', 'utilitybox', 'trashcan', 'manhole', 'watertank'] as const;
type Own = <T extends { dispose(): void }>(x: T) => T;

interface Shared {
  surfaces: Record<SurfaceName, THREE.MeshStandardMaterial>;
  models: Record<string, Piece[]>;
  sign: THREE.MeshStandardMaterial;
  lamp: THREE.MeshStandardMaterial;
  relief: Relief | null;
  by: Record<Exclude<Surface, 'name'>, THREE.Material>;
}

function unpack(p: Packed): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(p.attributes)) g.setAttribute(k, new THREE.BufferAttribute(a.array, a.size));
  if (p.index) g.setIndex(new THREE.BufferAttribute(p.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(p.sphere[0], p.sphere[1], p.sphere[2]), p.sphere[3]);
  return g;
}

/** Street detail, buildings and planting of one loaded zone. */
class Zone {
  readonly root = new THREE.Group();
  readonly scatter = new Scatter();
  private readonly owned: { dispose(): void }[] = [];
  private readonly near: { mesh: THREE.Object3D; x: number; z: number; to: number }[] = [];
  private readonly waiting: (() => void)[] = [];
  private pools: THREE.InstancedMesh | null = null;
  private halos: THREE.Points | null = null;
  private name: THREE.MeshStandardMaterial | null = null;
  private readonly own: Own = (x) => {
    this.owned.push(x);
    return x;
  };

  constructor(readonly spec: ZoneSpec, data: ZoneResult, private readonly shared: Shared, quality: Quality, private night: number) {
    if (data.names) {
      const t = this.own(new THREE.Texture(data.names));
      t.flipY = false;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = quality.anisotropy;
      t.generateMipmaps = true;
      t.needsUpdate = true;
      this.name = this.own(new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.06 }));
    }
    const casts: Partial<Record<Surface, boolean>> = { wall: true, cable: true, lattice: true, trim: quality.shadow >= 2048 };
    for (const m of data.meshes) this.waiting.push(() => {
      const mesh = new THREE.Mesh(this.own(unpack(m.geometry)), m.surface === 'name' ? this.name! : shared.by[m.surface]);
      mesh.castShadow = casts[m.surface] ?? false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.root.add(mesh);
      if (m.surface === 'fine' || m.surface === 'lattice') this.near.push({ mesh, x: m.x, z: m.z, to: m.surface === 'fine' ? FINE_DISTANCE : LATTICE_DISTANCE });
    });
    this.waiting.push(() => {
      this.plant(data.props, data.roofs, data.bridgeLamps, quality);
      this.scatter.setQuality(quality.trees / 70, quality.plants);
      this.root.add(this.scatter.root);
      if (data.props.wire?.length) {
        const w = wires(data.props.wire);
        this.root.add(w);
        this.own(w.geometry);
        this.own(w.material as THREE.Material);
      }
      this.setNight(this.night);
    });
  }

  /** Uploads one part per call. Returns true once everything is in place. */
  step(): boolean {
    this.waiting.shift()?.();
    return !this.waiting.length;
  }

  private plant(p: ZoneFile['props'], roofs: RoofProp[], bridgeLamps: [number, number, number, number][], q: Quality): void {
    const { own } = this;
    const { models, surfaces, sign, lamp, relief } = this.shared;
    const { scatter } = this;
    const near = 70;
    const parts = (id: string, name: RegExp) => (models[id] ?? []).filter((x) => name.test(x.name)).flatMap((x) => x.parts);

    for (const id of ['raintree', 'jacaranda']) {
      scatter.add(p[id] ?? [], [
        { parts: parts(id, /^(body|cards)$/), to: near, shadow: true },
        { parts: parts(id, /^far$/), to: near * 9 },
      ]);
    }
    scatter.add(p.palm ?? [], [{ parts: parts('palm', /./), to: near * 1.7, shadow: true }]);
    scatter.add(p.bush ?? [], [{ parts: parts('bush', /^cards$/), to: near * 0.8, shadow: q.shadow >= 2048 }, { parts: parts('bush', /^far$/), to: near * 3.2 }], true);
    scatter.add(p.shrubs ?? [], [{ parts: parts('shrubs', /./), to: near * 0.75 }], true);
    for (const id of ['boulders', 'boulder', 'slab']) scatter.add(p[id] ?? [], [{ parts: parts(id, /./), to: near * 4, shadow: true }]);

    scatter.add(p.auto ?? [], [{ parts: parts('auto', /./), to: 230, shadow: true }], false, relief);
    scatter.add(p.moto ?? [], [{ parts: parts('bike', /./), to: near, shadow: true }], false, relief);
    scatter.add(roofs.filter((r) => r.kind === 'moto').map((r) => [r.x, r.y, r.z, r.turn, r.scale]), [{ parts: parts('bike', /./), to: near * 0.6 }]);
    const cars = models.traffic ?? [];
    cars.forEach((car, i) => scatter.add((p.traffic ?? []).filter((_, k) => k % cars.length === i), [{ parts: car.parts, to: 260, shadow: true }], false, relief));

    // The arm must reach over the road on the left-hand side, so this model is mirrored.
    const mirrored = parts('signal', /./).map((x) => ({ geometry: own(mirror(x.geometry)), material: x.material }));
    scatter.add((p.signal ?? []).map(([x, y, z, t, s]) => [x, y, z, t + Math.PI / 2, s]), [{ parts: mirrored, to: 220, shadow: true }]);
    for (const id of ['busstop', 'foodcart', 'utilitybox', 'trashcan'] as const) scatter.add(p[id] ?? [], [{ parts: parts(id, /./), to: id === 'trashcan' ? 80 : 200, shadow: true }]);
    scatter.add(p.manhole ?? [], [{ parts: parts('manhole', /./), to: 70 }], false, relief);
    scatter.add(roofs.filter((r) => r.kind === 'watertank').map((r) => [r.x, r.y, r.z, r.turn, r.scale]), [{ parts: parts('watertank', /./), to: 260, shadow: true }]);

    const made = (list: Part[]) => {
      list.forEach((x) => own(x.geometry));
      return list;
    };
    const lampList: Placement[] = [...(p.lamp ?? []), ...bridgeLamps.map(([x, y, z, t]) => [x, y, z, t, 1] as const)];
    scatter.add(lampList, [{ parts: made(lampParts(surfaces.metal, lamp)), to: 420, shadow: true }]);
    scatter.add(p.pole ?? [], [{ parts: made(poleParts(surfaces.metal)), to: 300, shadow: true }]);
    // Boards face the traffic that passes them.
    const facing = (list: Placement[] | undefined, i: number): Placement[] => (list ?? []).filter((_, k) => k % 4 === i).map(([x, y, z, t, s]) => [x, y, z, t - Math.PI / 2, s]);
    for (let i = 0; i < 4; i++) {
      scatter.add(facing(p.sign, i), [{ parts: made(roadSignParts(i, surfaces.metal, sign)), to: 260, shadow: true }]);
      scatter.add(facing(p.billboard, i), [{ parts: made(billboardParts(i, surfaces.metal, sign)), to: 420, shadow: true }]);
    }

    // Pools of lamplight on the ground after dark. Real lights for every lamp would be too slow.
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const r = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,214,160,0.8)');
    r.addColorStop(0.25, 'rgba(255,206,148,0.56)');
    r.addColorStop(0.55, 'rgba(255,198,136,0.2)');
    r.addColorStop(1, 'rgba(255,180,110,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    const map = own(new THREE.CanvasTexture(c));
    map.colorSpace = THREE.SRGBColorSpace;
    const pools = new THREE.InstancedMesh(
      own(new THREE.PlaneGeometry(34, 34).rotateX(-Math.PI / 2)),
      own(new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.62, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })),
      lampList.length,
    );
    const at = new THREE.Object3D();
    lampList.forEach(([x, y, z, t], i) => {
      const [px, pz] = [x + Math.sin(t) * 2.6, z + Math.cos(t) * 2.6];
      const onBridge = i >= (p.lamp?.length ?? 0);
      at.position.set(px, onBridge ? y - 0.04 : (relief?.height(px, pz) ?? 0) + 0.07, pz);
      at.quaternion.identity();
      if (!onBridge && relief) at.quaternion.copy(tilt(relief, px, pz));
      at.updateMatrix();
      pools.setMatrixAt(i, at.matrix);
    });
    // A soft halo at each lamp head
    const heads = new Float32Array(lampList.length * 3);
    lampList.forEach(([x, y, z, t, k], i) => heads.set([x + Math.sin(t) * 2.2 * k, y + 8.8 * k, z + Math.cos(t) * 2.2 * k], i * 3));
    const halo = own(new THREE.BufferGeometry());
    halo.setAttribute('position', new THREE.BufferAttribute(heads, 3));
    this.halos = new THREE.Points(halo, own(new THREE.PointsMaterial({ map, size: 2.6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })));
    this.halos.visible = false;
    this.root.add(this.halos);
    pools.visible = false;
    pools.renderOrder = 2;
    this.root.add(pools);
    this.pools = own(pools);
  }

  setNight(level: number): void {
    this.night = level;
    if (this.pools) this.pools.visible = level > 0.2;
    if (this.halos) this.halos.visible = level > 0.2;
    if (this.name) this.name.emissiveIntensity = 0.06 + level * 0.75;
  }

  update(x: number, z: number, tileSize: number): void {
    this.scatter.update(x, z);
    for (const f of this.near) f.mesh.visible = Math.hypot(f.x - x, f.z - z) < f.to + tileSize / 2;
  }

  dispose(): void {
    this.scatter.dispose();
    for (const o of this.owned) o.dispose();
  }
}

/** The hand-finished zones. They load near the player and are dropped behind. Visual only. */
export class District {
  readonly root = new THREE.Group();
  /** Tiles whose finished version is on screen */
  readonly tiles = new Set<string>();
  /** Called after the set of finished tiles changes. */
  onChange: () => void = () => {};
  problem: string | null = null;
  private readonly zones = new Map<string, { zone: Zone; ready: boolean; tiles: string[] }>();
  private readonly asked = new Set<string>();
  private readonly owned: { dispose(): void }[] = [];
  private readonly night: { glass: THREE.MeshStandardMaterial; uniform: { value: number }; glow: THREE.MeshStandardMaterial; lamp: THREE.MeshStandardMaterial; cable: THREE.MeshStandardMaterial; sign: THREE.MeshStandardMaterial };
  private readonly shared: Shared;
  private readonly paths = new Mask();
  private readonly lawns = new Mask();
  private readonly grass: Grass;
  private level = 0;
  private closed = false;
  private busy = 0;

  static async load(library: Library, base: string, hash: string, tileSize: number, surfaces: Record<SurfaceName, THREE.MeshStandardMaterial>, quality: Quality, waterY: number, relief: Relief | null): Promise<District | null> {
    const response = await fetch(`${base}dress.json?v=${hash.slice(0, 12)}`, { cache: 'no-cache' });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
    const { zones } = (await response.json()) as { zones?: ZoneSpec[] };
    if (!zones?.length) return null;
    const [signs, ...models] = await Promise.all([library.texture('signs'), ...MODELS.map((id) => library.model(id))]);
    // The SUV was modelled facing the other way. It is loaded for this district alone, so it can be turned in place.
    for (const m of models[MODELS.indexOf('traffic')] ?? []) if (m.name === 'suv') for (const p of m.parts) p.geometry.rotateY(Math.PI);
    return new District(zones, `${base}`, hash, Object.fromEntries(MODELS.map((id, i) => [id, models[i]!])), signs, tileSize, surfaces, quality, waterY, relief);
  }

  private constructor(private readonly specs: readonly ZoneSpec[], private readonly base: string, private readonly hash: string, models: Record<string, Piece[]>, signs: THREE.Texture | null, private readonly tileSize: number, surfaces: Record<SurfaceName, THREE.MeshStandardMaterial>, private quality: Quality, private readonly waterY: number, private readonly relief: Relief | null) {
    const uniform = { value: 0 };
    const own: Own = (x) => {
      this.owned.push(x);
      return x;
    };
    const glass = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.09, metalness: 0.55, envMapIntensity: 1.35, color: '#b8c6cc' }));
    applyWindowDepth(glass, uniform);
    const sign = own(new THREE.MeshStandardMaterial({ map: signs, vertexColors: true, roughness: 0.5, emissive: '#ffffff', emissiveMap: signs, emissiveIntensity: 0.06 }));
    const glow = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, color: '#dfe5e6', emissive: '#ffffff', emissiveIntensity: 0 }));
    const cable = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0 }));
    // Coloured light comes from the vertex colour at night. By day the same parts are plain white.
    for (const m of [glow, cable]) {
      m.onBeforeCompile = (s) => {
        s.uniforms.uNight = uniform;
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;')
          .replace('#include <color_fragment>', 'vec3 festive = vColor.rgb;\ndiffuseColor.rgb = mix(vec3(0.82, 0.83, 0.82), vec3(0.05), uNight);')
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = festive * uNight * 1.7;');
      };
    }
    const lamp = own(new THREE.MeshStandardMaterial({ color: '#fff8e8', vertexColors: true, emissive: '#ffd9a0', emissiveIntensity: 0.1 }));
    this.night = { glass, uniform, glow, lamp, cable, sign };

    for (const id of ['raintree', 'jacaranda', 'bush', 'palm', 'shrubs']) for (const piece of models[id] ?? []) for (const x of piece.parts) leafy(x.material, piece.name === 'cards' || piece.name === 'far');
    const trim = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }));
    this.shared = {
      surfaces, models, sign, lamp, relief,
      by: { footpath: surfaces.paving, kerb: surfaces.kerb, hedge: surfaces.hedge, paint: surfaces.paint, wear: surfaces.wear, shore: surfaces.bank, wall: surfaces.plaster, trim, fine: trim, lattice: trim, glass, sign, cable, glow, bridgeTrim: surfaces.metal },
    };
    this.grass = own(new Grass(this.lawns, quality.grass, relief));
    this.root.add(this.grass.mesh);
  }

  private distance(s: ZoneSpec, x: number, z: number): number {
    const t = this.tileSize;
    return Math.hypot(Math.max(s.minX * t - x, 0, x - (s.maxX + 1) * t), Math.max(s.minZ * t - z, 0, z - (s.maxZ + 1) * t));
  }

  /** Waits for the zones around a starting place. */
  async preload(x: number, z: number): Promise<void> {
    await Promise.all(this.specs.filter((s) => this.distance(s, x, z) < this.quality.finish).map((s) => this.fetch(s)));
    while (this.build());
  }

  private async fetch(spec: ZoneSpec): Promise<void> {
    if (this.asked.has(spec.id)) return;
    this.asked.add(spec.id);
    this.busy++;
    const side = Math.max(spec.maxX - spec.minX, spec.maxZ - spec.minZ) + 1;
    const from: [number, number] = [spec.minX * this.tileSize, spec.minZ * this.tileSize];
    const worker = new Worker(new URL('./zoneWorker.ts', import.meta.url), { type: 'module' });
    try {
      const result = await new Promise<ZoneResult>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<{ result?: ZoneResult; error?: string }>) => (e.data.result ? resolve(e.data.result) : reject(new Error(e.data.error)));
        worker.onerror = (e) => reject(new Error(e.message || 'The zone builder did not start'));
        worker.postMessage({ url: new URL(`${this.base}${spec.file}?v=${this.hash.slice(0, 12)}`, location.href).href, tileSize: this.tileSize, waterY: this.waterY, from, side: side * this.tileSize, inspect: new URLSearchParams(location.search).has('inspect') } satisfies ZoneRequest);
      });
      if (this.closed || !this.asked.has(spec.id)) return void result.names?.close();
      this.paths.add(spec.id, from, result.paths);
      this.lawns.add(spec.id, from, result.grass);
      this.zones.set(spec.id, { zone: new Zone(spec, result, this.shared, this.quality, this.level), ready: false, tiles: result.tiles.map((t) => t.join()) });
      this.problem = null;
    } catch (error) {
      this.problem = `Street detail could not load (${error instanceof Error ? error.message : error}).`;
      console.error(this.problem);
    } finally {
      worker.terminate();
      this.busy--;
    }
  }

  /** Adds one part of a zone that has arrived. The plain version stays until the finished one is whole. */
  private build(): boolean {
    for (const z of this.zones.values()) {
      if (z.ready) continue;
      if (z.zone.step()) {
        z.ready = true;
        this.root.add(z.zone.root);
        z.tiles.forEach((t) => this.tiles.add(t));
        this.setQuality(this.quality);
        this.onChange();
      }
      return true;
    }
    return false;
  }

  private drop(id: string): void {
    this.asked.delete(id);
    const z = this.zones.get(id);
    if (!z) return;
    this.zones.delete(id);
    this.root.remove(z.zone.root);
    z.zone.dispose();
    this.paths.remove(id);
    this.lawns.remove(id);
    z.tiles.forEach((t) => this.tiles.delete(t));
    this.onChange();
  }

  /** For the developer panel: zones on screen, zones still being prepared, and zones whose parts are being added. */
  get counts(): { ready: number; preparing: number; adding: number } {
    let ready = 0;
    for (const z of this.zones.values()) if (z.ready) ready++;
    const adding = this.zones.size - ready;
    return { ready, preparing: this.busy + adding, adding };
  }

  /** How far the visible footpath stands above the ground used by the physics. */
  /** Whether a place on the ground is a footpath */
  footpath(x: number, z: number): boolean {
    return this.paths.has(x, z);
  }

  rise(x: number, y: number, z: number): number {
    return Math.abs(y - (this.relief?.height(x, z) ?? 0)) < 0.6 && this.paths.has(x, z) ? 0.15 : 0;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    for (const { zone } of this.zones.values()) zone.scatter.setQuality(q.trees / 70, q.plants);
    this.grass.setReach(q.grass);
  }

  setNight(level: number): void {
    const n = this.night;
    this.level = level;
    n.uniform.value = level;
    n.lamp.emissiveIntensity = 0.1 + level * 14;
    n.sign.emissiveIntensity = 0.06 + level * 0.75;
    for (const { zone } of this.zones.values()) zone.setNight(level);
  }

  update(x: number, z: number, ahead: readonly [number, number] = [x, z]): void {
    let best = Infinity, next: ZoneSpec | null = null;
    for (const s of this.specs) {
      const d = Math.min(this.distance(s, x, z), this.distance(s, ...ahead));
      if (d < this.quality.finish) {
        if (!this.asked.has(s.id) && d < best) [best, next] = [d, s];
      } else if (d > this.quality.finish + DROP_MARGIN && this.asked.has(s.id)) this.drop(s.id);
    }
    if (next && this.busy < PARALLEL) void this.fetch(next);
    this.build();
    for (const { zone, ready } of this.zones.values()) if (ready) zone.update(x, z, this.tileSize);
    this.grass.update(x, z);
  }

  dispose(): void {
    this.closed = true;
    for (const id of [...this.zones.keys()]) this.drop(id);
    for (const o of this.owned) o.dispose();
  }
}

function mirror(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.clone();
  // Find the pole from its foot, and stand the model on it.
  const p = out.getAttribute('position');
  let [z, n] = [0, 0];
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.6) { z += p.getZ(i); n++; }
  out.translate(0, 0, n ? -z / n : 0);
  out.scale(-1, 1, 1);
  const index = Array.from(out.index!.array);
  for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2]!, index[i + 1]!];
  out.setIndex(index);
  return out;
}

const patched = new WeakSet<THREE.Material>();
/** Soft light through leaves, a little colour variety and a slight sway. */
function leafy(m: THREE.MeshStandardMaterial, cards: boolean): void {
  if (patched.has(m) || (!cards && !m.alphaTest)) return;
  patched.add(m);
  m.side = THREE.DoubleSide;
  m.roughness = 1;
  m.envMapIntensity = 0.75;
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vTree;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vTree = fract(sin(dot(instanceMatrix[3].xz, vec2(12.98, 78.23))) * 43758.5);
        #else
          vTree = 0.5;
        #endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vTree;')
      // Leaves light by the shape of the crown, whichever side is seen.
      .replace('#include <normal_fragment_begin>', cards ? 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;' : '#include <normal_fragment_begin>')
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb *= mix(vec3(0.8, 0.86, 0.78), vec3(1.12, 1.02, 0.8), vTree) * 0.82;`);
  };
  m.customProgramCacheKey = () => `leaf-${cards}`;
}


/** One pass for daylight reflections, recessed blinds and individual lamps.
 * Pane U stores a stable random seed and V runs from the sill to the lintel. */
export function applyWindowDepth(glass: THREE.MeshStandardMaterial, uniform: { value: number }): void {
  glass.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPane;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPane = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPane; uniform float uNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float roomSeed = vPane.x;
        float lampOn = step(0.52, roomSeed);
        float facingGlass = max(0.0, dot(normalize(vViewPosition), normal));
        float shift = 0.09 * vViewPosition.y / max(0.5, dot(vViewPosition, normal));
        float interiorY = clamp(vPane.y + shift, 0.0, 1.0);
        float blindBottom = mix(0.26, 1.13, fract(roomSeed * 17.3));
        float blind = smoothstep(blindBottom - 0.015, blindBottom + 0.015, interiorY);
        float slats = 1.0 - 0.14 * (1.0 - smoothstep(0.012,0.04,fwidth(interiorY)))
                          * cos(interiorY * 150.8);
        float recess = 0.65 + 0.35 * smoothstep(0.0, 0.15, min(vPane.y,1.0-vPane.y));
        vec3 lampTone = mix(vec3(1.0,0.62,0.3), vec3(0.75,0.88,1.0), step(0.86,fract(roomSeed*37.0)));
        totalEmissiveRadiance += recess * facingGlass * (
          vec3(0.16,0.155,0.135) * blind * slats * (1.0 - uNight) +
          lampTone * lampOn * uNight * (0.35 + 0.9 * fract(roomSeed*91.0)) * mix(1.0,0.4*slats,blind));`);
  };
}
