import { TRAFFIC_MODELS, trafficQuat, type Traffic, type TrafficModel, type TrafficVehicle } from '@hydverse/sim';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Library, Part } from '../visual/library';
import { createAvatar, disposeModel } from './models';

/** Most copies of one model at once */
const MOST = 32;
/** Metres to which each model is drawn. The motorbike has many triangles. */
const REACH: Record<TrafficModel['id'], number> = { compact: 260, sedan: 260, suv: 260, auto: 230, bike: 150 };
/** Where the driver sits, for vehicles in which one can be seen */
const DRIVERS: Partial<Record<TrafficModel['id'], readonly [number, number, number]>> = { bike: [0, 0.16, 0.22], auto: [0, -0.42, -0.05] };
/** Where the feet of a seated person would be, so that the hips meet the saddle */
const SEATS: Partial<Record<TrafficModel['id'], readonly [number, number, number]>> = { bike: [0, 0.34, 0.24], auto: [0, -0.02, 0] };
/** This one was modelled the other way round. */
const BACKWARD: TrafficModel['id'] = 'suv';
/** Parts large enough to matter in the shadow */
const CASTS = /^(Body|Wheel|Whee|body$|Canopy|Tyres|Material|Plain|Driver)/;

interface Pose { p: THREE.Vector3; q: THREE.Quaternion }
interface Set { meshes: THREE.InstancedMesh[]; reach: number; lamps: Lamp[] }

/** One seated figure as a single shape, coloured by corner */
function driver([x, y, z]: readonly [number, number, number]): THREE.BufferGeometry {
  const { root, pose } = createAvatar('#7d8f9c');
  pose('sit', 0, 0);
  root.position.set(x, y, z);
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
    const { r, g: green, b } = (o.material as THREE.MeshLambertMaterial).color;
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [r, green, b][i % 3]!), 3));
    g.deleteAttribute('uv');
    parts.push(g);
  });
  const whole = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  disposeModel(root);
  return whole;
}

/** Where lamps go: half their distance apart and their height, at the front and at the back */
const LAMPS: Record<TrafficModel['id'], { front: readonly [number, number]; back: readonly [number, number]; wide: number }> = {
  compact: { front: [0.5, 0.64], back: [0.52, 0.68], wide: 0.2 },
  sedan: { front: [0.55, 0.62], back: [0.52, 0.7], wide: 0.24 },
  suv: { front: [0.68, 0.95], back: [0.66, 0.9], wide: 0.2 },
  auto: { front: [0, 0.74], back: [0.5, 0.6], wide: 0.13 },
  bike: { front: [0, 0.86], back: [0, 0.7], wide: 0.12 },
};
const [HEAD, TAIL, BRAKE] = [new THREE.Color('#fff3d6'), new THREE.Color('#a5140c'), new THREE.Color('#ff2a1a')];

interface Lamp { place: THREE.Matrix4; front: boolean }

/** Sets lamps flat on the bodywork, found by looking at the model from ahead and from behind. */
function lampsOn(id: TrafficModel['id'], half: readonly [number, number, number], shapes: readonly THREE.BufferGeometry[]): Lamp[] {
  const { front, back, wide } = LAMPS[id];
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const body = shapes.map((g) => new THREE.Mesh(g, material));
  const ray = new THREE.Raycaster();
  const lamps = ([[true, front], [false, back]] as const).flatMap(([ahead, [apart, y]]) => (apart ? [-apart, apart] : [0]).map((x) => {
    const out = new THREE.Vector3(0, 0, ahead ? -1 : 1);
    ray.set(new THREE.Vector3(x, y, out.z * 5), out.clone().negate());
    const hit = ray.intersectObjects(body)[0];
    const at = hit?.point ?? new THREE.Vector3(x, y, out.z * half[2]);
    if (hit?.normal) {
      const facing = hit.normal.clone().multiplyScalar(Math.sign(hit.normal.z * out.z) || 1);
      // Steep surfaces would turn the lamp edge-on.
      if (facing.dot(out) > 0.5) out.copy(facing);
    }
    const place = new THREE.Matrix4().lookAt(out, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).scale(new THREE.Vector3(wide, 0.09, 1));
    return { place: place.setPosition(at.addScaledVector(out, 0.025)), front: ahead };
  }));
  material.dispose();
  return lamps;
}

/** Draws all traffic with a few instanced meshes. Positions are blended between fixed steps. */
export class TrafficView {
  readonly root = new THREE.Group();
  private readonly sets = new Map<TrafficModel['id'], Set>();
  private readonly lights: THREE.InstancedMesh;
  private readonly shade: THREE.InstancedMesh;
  private readonly owned: { dispose(): void }[] = [];
  private poses = new Map<TrafficVehicle, { before: Pose; after: Pose }>();
  private readonly at = new THREE.Matrix4();
  private readonly fitted = new THREE.Matrix4();
  private readonly look = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly size = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);

  /** Uses the licensed models, or plain boxes when the scene is drawn plainly. */
  static async load(library: Library | null): Promise<TrafficView> {
    if (!library) return new TrafficView(null);
    const [cars, auto, bike] = await Promise.all(['traffic', 'auto', 'bike'].map((id) => library.model(id)));
    const parts = new Map<TrafficModel['id'], Part[]>();
    for (const { id } of TRAFFIC_MODELS) {
      parts.set(id, id === 'auto' ? auto!.flatMap((x) => x.parts) : id === 'bike' ? bike!.flatMap((x) => x.parts) : cars!.find((c) => c.name === id)?.parts ?? []);
      // This copy was loaded for traffic alone, so it can be turned in place.
      if (id === BACKWARD) for (const p of parts.get(id)!) p.geometry.rotateY(Math.PI);
    }
    return new TrafficView(parts);
  }

  private constructor(models: Map<TrafficModel['id'], Part[]> | null) {
    const own = <T extends { dispose(): void }>(x: T): T => {
      this.owned.push(x);
      return x;
    };
    const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, most = MOST) => {
      const mesh = own(new THREE.InstancedMesh(geometry, material, most));
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      return mesh;
    };
    const Plain = models ? THREE.MeshStandardMaterial : THREE.MeshLambertMaterial;
    const person = own(new Plain({ vertexColors: true, name: 'Driver' }));
    for (const { id, half: [hx, hy, hz] } of TRAFFIC_MODELS) {
      const parts: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = models?.get(id) ?? [{
        geometry: own(new THREE.BoxGeometry(hx * 2, hy * 2 - 0.2, hz * 2).translate(0, hy + 0.15, 0)),
        material: own(new Plain({ color: { compact: '#d9dadb', sedan: '#8d989e', suv: '#3f5564', auto: '#e3b321', bike: '#5b2a2a' }[id], name: 'Plain' })),
      }];
      const meshes = parts.map((p) => instanced(p.geometry, p.material));
      const seat = DRIVERS[id];
      if (seat && parts.length) meshes.push(instanced(own(driver(seat)), person));
      for (const m of meshes) {
        m.castShadow = CASTS.test((m.material as THREE.Material).name);
        m.receiveShadow = true;
      }
      this.sets.set(id, { meshes, reach: REACH[id], lamps: lampsOn(id, [hx, hy, hz], parts.map((p) => p.geometry)) });
    }
    this.lights = instanced(own(new THREE.PlaneGeometry(1, 1)), own(new THREE.MeshBasicMaterial()), MOST * 4);
    this.lights.setColorAt(0, HEAD);
    // Soft contact shadow
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const r = g.createRadialGradient(32, 32, 6, 32, 32, 32);
    r.addColorStop(0, 'rgba(0,0,0,0.8)');
    r.addColorStop(0.6, 'rgba(0,0,0,0.45)');
    r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    this.shade = instanced(
      own(new THREE.PlaneGeometry(2.9, 2.4).rotateX(-Math.PI / 2).translate(0, 0.05, 0)),
      own(new THREE.MeshBasicMaterial({ map: own(new THREE.CanvasTexture(c)), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 })), MOST * 2,
    );
  }

  /** Call after every simulation step. */
  record(traffic: Traffic): void {
    const next: typeof this.poses = new Map();
    for (const v of traffic.vehicles) {
      const old = this.poses.get(v);
      const { x, y, z, w } = trafficQuat(v.heading, v.pitch);
      const after = old?.before ?? { p: new THREE.Vector3(), q: new THREE.Quaternion() };
      after.p.set(v.x, v.y, v.z);
      after.q.set(x, y, z, w);
      next.set(v, { before: old?.after ?? { p: after.p.clone(), q: after.q.clone() }, after });
    }
    this.poses = next;
  }

  /** Drivers in view, for the crowd to draw. The simple figure is used when nobody takes them. */
  readonly riders: { id: number; seat: THREE.Matrix4; sits: 'ride' | 'drive'; away: number }[] = [];

  show(alpha: number, camera: THREE.Camera, dark: boolean, crowd: boolean): void {
    this.riders.length = 0;
    const { at, fitted, p, q, size, look } = this;
    camera.getWorldDirection(look);
    for (const { meshes } of this.sets.values()) for (const m of meshes) m.count = 0;
    this.lights.count = this.shade.count = 0;
    const put = (mesh: THREE.InstancedMesh, matrix: THREE.Matrix4) => {
      if (mesh.count < mesh.instanceMatrix.count) mesh.setMatrixAt(mesh.count++, matrix);
    };
    for (const [v, { before, after }] of this.poses) {
      const { meshes, reach, lamps } = this.sets.get(v.model.id)!;
      p.lerpVectors(before.p, after.p, alpha);
      const [dx, dy, dz] = [p.x - camera.position.x, p.y - camera.position.y, p.z - camera.position.z];
      // Those well behind the camera are left out.
      if (dx * dx + dz * dz > reach * reach || dx * look.x + dy * look.y + dz * look.z < -25) continue;
      q.slerpQuaternions(before.q, after.q, alpha);
      at.compose(p, q, this.one);
      const seat = crowd ? SEATS[v.model.id] : undefined, away = Math.hypot(dx, dy, dz);
      for (const m of meshes) if (!(seat && (m.material as THREE.Material).name === 'Driver')) put(m, at);
      if (seat && away < 90) this.riders.push({ id: v.id, seat: at.clone().multiply(fitted.makeTranslation(...seat)), sits: v.model.id === 'bike' ? 'ride' : 'drive', away });
      fitted.compose(p, q, size.set(...v.model.half));
      put(this.shade, fitted);
      for (const { place, front } of lamps) {
        // By day only brake lamps show.
        if (!(dark || (v.braking && !front))) continue;
        this.lights.setColorAt(Math.min(this.lights.count, MOST * 4 - 1), front ? HEAD : v.braking ? BRAKE : TAIL);
        put(this.lights, fitted.multiplyMatrices(at, place));
      }
    }
    if (this.lights.instanceColor) this.lights.instanceColor.needsUpdate = true;
    const sent = [this.lights, this.shade, ...[...this.sets.values()].flatMap((s) => s.meshes)];
    for (const m of sent) {
      m.visible = m.count > 0;
      if (!m.visible) continue;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, m.count * 16);
      m.instanceMatrix.needsUpdate = true;
    }
  }

  clear(): void {
    this.poses.clear();
  }

  /** The models belong to the library. */
  dispose(): void {
    this.root.removeFromParent();
    for (const o of this.owned) o.dispose();
  }
}
