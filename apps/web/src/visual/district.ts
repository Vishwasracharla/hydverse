import * as THREE from 'three';
import { addBuilding, type BuildingMeshes, type Footprint, type RoofProp } from './buildings';
import { buildBridge, type BridgeData } from './bridge';
import { billboardParts, lampParts, poleParts, roadSignParts, wires } from './furniture';
import type { Library, Part, Piece } from './library';
import { Grass, Mask } from './grass';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Mesher, rgb } from './mesher';
import type { Quality } from './quality';
import { Scatter, type Placement } from './scatter';
import type { SurfaceName } from './surfaces';

interface Dress {
  tiles: [number, number][];
  meshes: Record<'footpath' | 'kerb' | 'paint' | 'shore', { p: number[]; c?: number[] }> & { grass?: { p: number[] } };
  buildings: Footprint[];
  props: Record<string, Placement[]> & { wire?: [number, number, number, number][] };
  bridge: BridgeData;
}

const FINE_DISTANCE = 170;

/** The hand-finished area: street detail, buildings, planting and the bridge. Visual only. */
export class District {
  readonly root = new THREE.Group();
  readonly tiles: ReadonlySet<string>;
  readonly scatter = new Scatter();
  private readonly owned: { dispose(): void }[] = [];
  private readonly fine: { mesh: THREE.Object3D; x: number; z: number }[] = [];
  private readonly night: { glass: THREE.MeshStandardMaterial; uniform: { value: number }; glow: THREE.MeshStandardMaterial; lamp: THREE.MeshStandardMaterial; cable: THREE.MeshStandardMaterial; pools: THREE.InstancedMesh | null; sign: THREE.MeshStandardMaterial };
  private readonly paths: Mask;
  private readonly grass: Grass;

  static async load(library: Library, base: string, hash: string, tileSize: number, surfaces: Record<SurfaceName, THREE.MeshStandardMaterial>, quality: Quality, waterY: number): Promise<District | null> {
    const response = await fetch(`${base}dress.json?v=${hash.slice(0, 12)}`, { cache: 'no-cache' });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
    const data = (await response.json()) as Dress;
    const ids = ['raintree', 'jacaranda', 'palm', 'bush', 'shrubs', 'boulders', 'boulder', 'slab', 'auto', 'bike', 'traffic', 'busstop', 'foodcart', 'signal', 'utilitybox', 'trashcan', 'manhole', 'watertank'] as const;
    const [signs, ...models] = await Promise.all([library.texture('signs'), ...ids.map((id) => library.model(id))]);
    return new District(data, Object.fromEntries(ids.map((id, i) => [id, models[i]!])) as Record<(typeof ids)[number], Piece[]>, signs, tileSize, surfaces, quality, waterY);
  }

  private constructor(data: Dress, models: Record<string, Piece[]>, signs: THREE.Texture | null, private readonly tileSize: number, surfaces: Record<SurfaceName, THREE.MeshStandardMaterial>, quality: Quality, waterY: number) {
    this.tiles = new Set(data.tiles.map((t) => t.join()));
    const uniform = { value: 0 };
    const own = <T extends { dispose(): void }>(x: T): T => {
      this.owned.push(x);
      return x;
    };
    const glass = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.09, metalness: 0.55, envMapIntensity: 1.35, color: '#b8c6cc' }));
    glass.onBeforeCompile = (s) => {
      s.uniforms.uNight = uniform;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vRoom;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoom = uv.x;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vRoom; uniform float uNight;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float lampOn = step(0.52, vRoom);
          vec3 lampTone = mix(vec3(1.0, 0.62, 0.3), vec3(0.75, 0.88, 1.0), step(0.86, fract(vRoom * 37.0)));
          totalEmissiveRadiance += lampTone * lampOn * uNight * (0.35 + 0.9 * fract(vRoom * 91.0));`);
    };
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
    this.night = { glass, uniform, glow, lamp, cable, pools: null, sign };

    const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = false, receive = true) => {
      const mesh = new THREE.Mesh(own(g), m);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      mesh.matrixAutoUpdate = false;
      this.root.add(mesh);
      return mesh;
    };
    // Street surfaces
    const soup = (d: { p: number[]; c?: number[] }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(d.p, (v) => v / 100), 3));
      g.computeVertexNormals();
      if (d.c) {
        const tones = [rgb('#b5aea1'), rgb('#e0b437'), rgb('#24221f')];
        g.setAttribute('color', new THREE.Float32BufferAttribute(d.c.flatMap((c) => [...tones[c]!, ...tones[c]!, ...tones[c]!]), 3));
      }
      return g;
    };
    add(soup(data.meshes.footpath), surfaces.paving);
    add(soup(data.meshes.kerb), surfaces.kerb);
    add(soup(data.meshes.paint), surfaces.paint);
    const shore = soup(data.meshes.shore);
    shore.deleteAttribute('normal');
    const smooth = mergeVertices(shore, 0.02);
    smooth.computeVertexNormals();
    add(smooth, surfaces.bank);
    this.paths = new Mask(data.meshes.footpath.p);
    this.grass = own(new Grass(new Mask(data.meshes.grass?.p ?? []), quality.grass));
    this.root.add(this.grass.mesh);

    // Buildings, one set of meshes per tile
    const groups = new Map<string, BuildingMeshes>();
    const roofs: RoofProp[] = [];
    for (const b of data.buildings) {
      const key = `${Math.floor(b.ring[0]![0] / tileSize)},${Math.floor(b.ring[0]![1] / tileSize)}`;
      const set = groups.get(key) ?? { wall: new Mesher(), glass: new Mesher(), trim: new Mesher(), sign: new Mesher(), fine: new Mesher() };
      groups.set(key, set);
      addBuilding(b, set, roofs);
    }
    const trim = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }));
    for (const [key, set] of groups) {
      const [tx, tz] = key.split(',').map(Number) as [number, number];
      if (!set.wall.empty) add(set.wall.build(), surfaces.plaster, true);
      if (!set.trim.empty) add(set.trim.build(), trim, quality.shadow >= 2048);
      if (!set.glass.empty) add(set.glass.build(), glass);
      if (!set.sign.empty) add(set.sign.build(), sign);
      if (!set.fine.empty) this.fine.push({ mesh: add(set.fine.build(), trim), x: (tx + 0.5) * tileSize, z: (tz + 0.5) * tileSize });
    }

    // The bridge
    const bridge = buildBridge(data.bridge, waterY);
    add(bridge.meshes.concrete.build(), surfaces.plaster, true);
    add(bridge.meshes.trim.build(), surfaces.metal);
    add(bridge.meshes.cable.build(), cable, true);
    add(bridge.meshes.glow.build(), glow);

    this.plant(data, models, roofs, bridge.lamps, surfaces, sign, lamp, quality, own);
    this.root.add(this.scatter.root);
    if (data.props.wire?.length) {
      const w = wires(data.props.wire);
      this.root.add(w);
      own(w.geometry);
      own(w.material as THREE.Material);
    }
  }

  private plant(data: Dress, models: Record<string, Piece[]>, roofs: RoofProp[], bridgeLamps: [number, number, number, number][], surfaces: Record<SurfaceName, THREE.MeshStandardMaterial>, sign: THREE.MeshStandardMaterial, lamp: THREE.MeshStandardMaterial, q: Quality, own: <T extends { dispose(): void }>(x: T) => T): void {
    const { scatter } = this;
    const near = 70;
    const p = data.props;
    const parts = (id: string, name: RegExp) => (models[id] ?? []).filter((x) => name.test(x.name)).flatMap((x) => x.parts);
    for (const id of ['raintree', 'jacaranda', 'bush', 'palm', 'shrubs']) for (const piece of models[id] ?? []) for (const x of piece.parts) leafy(x.material, piece.name === 'cards' || piece.name === 'far');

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

    scatter.add(p.auto ?? [], [{ parts: parts('auto', /./), to: 230, shadow: true }]);
    scatter.add(p.moto ?? [], [{ parts: parts('bike', /./), to: near, shadow: true }]);
    const cars = models.traffic ?? [];
    cars.forEach((car, i) => scatter.add((p.traffic ?? []).filter((_, k) => k % cars.length === i), [{ parts: car.parts, to: 260, shadow: true }]));

    // The arm must reach over the road on the left-hand side, so this model is mirrored.
    const mirrored = parts('signal', /./).map((x) => ({ geometry: own(mirror(x.geometry)), material: x.material }));
    scatter.add((p.signal ?? []).map(([x, y, z, t, s]) => [x, y, z, t + Math.PI / 2, s]), [{ parts: mirrored, to: 220, shadow: true }]);
    for (const id of ['busstop', 'foodcart', 'utilitybox', 'trashcan'] as const) scatter.add(p[id] ?? [], [{ parts: parts(id, /./), to: id === 'trashcan' ? 80 : 200, shadow: true }]);
    scatter.add(p.manhole ?? [], [{ parts: parts('manhole', /./), to: 70 }]);
    scatter.add(roofs.map((r) => [r.x, r.y, r.z, r.turn, r.scale]), [{ parts: parts('watertank', /./), to: 260, shadow: true }]);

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
    r.addColorStop(0, 'rgba(255,205,140,0.85)');
    r.addColorStop(0.35, 'rgba(255,190,120,0.36)');
    r.addColorStop(1, 'rgba(255,180,110,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    const map = own(new THREE.CanvasTexture(c));
    map.colorSpace = THREE.SRGBColorSpace;
    const pools = new THREE.InstancedMesh(
      own(new THREE.PlaneGeometry(19, 19).rotateX(-Math.PI / 2)),
      own(new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })),
      lampList.length,
    );
    const at = new THREE.Object3D();
    lampList.forEach(([x, y, z, t], i) => {
      at.position.set(x + Math.sin(t) * 2.6, y > 1 ? y - 0.04 : 0.07, z + Math.cos(t) * 2.6);
      at.updateMatrix();
      pools.setMatrixAt(i, at.matrix);
    });
    pools.visible = false;
    pools.renderOrder = 2;
    this.root.add(pools);
    this.night.pools = pools;
    this.owned.push(pools);
  }

  /** How far the visible footpath stands above the ground used by the physics. */
  rise(x: number, y: number, z: number): number {
    return Math.abs(y) < 0.6 && this.paths.has(x, z) ? 0.15 : 0;
  }

  setQuality(q: Quality): void {
    this.scatter.setQuality(q.trees / 70, q.plants);
    this.grass.setReach(q.grass);
  }

  setNight(level: number): void {
    const n = this.night;
    n.uniform.value = level;
    n.lamp.emissiveIntensity = 0.1 + level * 14;
    n.sign.emissiveIntensity = 0.06 + level * 0.75;
    if (n.pools) n.pools.visible = level > 0.2;
  }

  update(x: number, z: number): void {
    this.scatter.update(x, z);
    this.grass.update(x, z);
    for (const f of this.fine) f.mesh.visible = Math.hypot(f.x - x, f.z - z) < FINE_DISTANCE + this.tileSize / 2;
  }

  dispose(): void {
    this.scatter.dispose();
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
  m.roughness = 0.9;
  m.envMapIntensity = 0.9;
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
        diffuseColor.rgb *= mix(vec3(0.8, 0.86, 0.78), vec3(1.2, 1.04, 0.86), vTree) * 1.3;`);
  };
  m.customProgramCacheKey = () => `leaf-${cards}`;
}
