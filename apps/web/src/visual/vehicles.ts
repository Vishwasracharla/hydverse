import { SPECS, restHeight, type VehicleKind } from '@hydverse/sim';
import * as THREE from 'three';
import type { VehicleModel } from '../game/models';
import type { Library, Part, Piece } from './library';

const PAINTS = [null, '#0d3b66', '#d9dadb', '#14532d'];

/** Splits a one-piece motorcycle into frame, front wheel and rear wheel by position. */
function splitBike(part: Part): { frame: Part; wheels: { part: Part; centre: THREE.Vector3; radius: number }[] } {
  const p = part.geometry.getAttribute('position') as THREE.BufferAttribute, index = part.geometry.index!;
  const box = new THREE.Box3().setFromBufferAttribute(p);
  // Wheels touch the ground at both ends of the model.
  const guess = (front: boolean) => {
    let [far, r] = [front ? Infinity : -Infinity, 0.33];
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.25 && p.getY(i) < 0.4 && Math.abs(p.getX(i)) < 0.08) far = front ? Math.min(far, p.getZ(i)) : Math.max(far, p.getZ(i));
    let low = far;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.025 && (front ? p.getZ(i) < 0 : p.getZ(i) > 0)) low = front ? Math.max(low, p.getZ(i)) : Math.min(low, p.getZ(i));
    r = THREE.MathUtils.clamp(Math.abs(far - low), 0.27, 0.36);
    return { centre: new THREE.Vector3(0, r + box.min.y, far + (front ? r : -r)), radius: r };
  };
  const wheels = [guess(true), guess(false)];
  const lists: number[][] = [[], [], []];
  for (let i = 0; i < index.count; i += 3) {
    const id = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const on = wheels.findIndex(({ centre, radius }) => id.every((v) => Math.hypot(p.getY(v) - centre.y, p.getZ(v) - centre.z) < radius * 1.03 && Math.abs(p.getX(v)) < 0.075));
    lists[on + 1]!.push(...id);
  }
  const cut = (list: number[]): Part => {
    const g = part.geometry.clone();
    g.setIndex(list);
    return { geometry: g, material: part.material };
  };
  return { frame: cut(lists[0]!), wheels: wheels.map((w, i) => ({ part: cut(lists[i + 1]!), ...w })) };
}

/** Builds detailed vehicles from the licensed models. */
export class Garage {
  private car: Piece[] = [];
  private bike: ReturnType<typeof splitBike> | null = null;
  private made = 0;
  private readonly glass = new THREE.MeshStandardMaterial({ color: '#0b1216', transparent: true, opacity: 0.62, roughness: 0.04, metalness: 0.3, envMapIntensity: 1.6, depthWrite: false });
  private readonly blob: THREE.Texture;

  constructor() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const r = g.createRadialGradient(32, 32, 6, 32, 32, 32);
    r.addColorStop(0, 'rgba(0,0,0,0.85)');
    r.addColorStop(0.6, 'rgba(0,0,0,0.5)');
    r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    this.blob = new THREE.CanvasTexture(c);
  }

  async load(library: Library): Promise<void> {
    const [car, bike] = await Promise.all([library.model('car'), library.model('bike')]);
    this.car = car;
    const whole = bike[0]?.parts[0];
    if (whole) this.bike = splitBike(whole);
  }

  create(kind: VehicleKind): VehicleModel {
    const root = new THREE.Group(), body = new THREE.Group(), chassis = new THREE.Group();
    body.position.y = -restHeight(kind);
    body.add(chassis);
    root.add(body);
    const wheels: THREE.Object3D[] = [], front: THREE.Object3D[] = [], own: THREE.Material[] = [];
    const lamps = { head: [] as THREE.MeshStandardMaterial[], brake: [] as THREE.MeshStandardMaterial[] };
    const spec = SPECS[kind];
    const mesh = (p: Part, material: THREE.Material = p.material) => {
      const m = new THREE.Mesh(p.geometry, material);
      m.castShadow = material !== this.glass;
      m.receiveShadow = true;
      return m;
    };
    if (kind === 'car') {
      const paint = PAINTS[this.made++ % PAINTS.length];
      const dressed = (p: Part): THREE.Material => {
        const name = p.material.name;
        if (name === 'Glass') return this.glass;
        if (/^Paint 1/.test(name) && paint) {
          const m = p.material.clone();
          m.color.set(paint);
          own.push(m);
          return m;
        }
        if (name === 'Headlight' || name === 'Brakelight') {
          const m = p.material.clone();
          own.push(m);
          m.emissiveMap = null;
          m.emissive.set(name === 'Headlight' ? '#fff2d8' : '#ff1a10');
          m.emissiveIntensity = 0.3;
          lamps[name === 'Headlight' ? 'head' : 'brake'].push(m);
          return m;
        }
        return p.material;
      };
      for (const piece of this.car) {
        if (!/^(wheel|hub)/.test(piece.name)) {
          for (const p of piece.parts) chassis.add(mesh(p, dressed(p)));
          continue;
        }
        if (piece.name.startsWith('hub')) continue;
        const steer = new THREE.Group();
        steer.position.copy(piece.position).setY(spec.wheelRadius);
        body.add(steer);
        const wheel = new THREE.Group();
        for (const p of piece.parts) wheel.add(mesh(p));
        steer.add(wheel);
        for (const p of this.car.find((q) => q.name === piece.name.replace('wheel', 'hub'))?.parts ?? []) steer.add(mesh(p));
        wheels.push(wheel);
        if (piece.name.includes('Front')) front.push(steer);
      }
    } else if (this.bike) {
      chassis.add(mesh(this.bike.frame));
      this.bike.wheels.forEach((w, i) => {
        const steer = new THREE.Group();
        steer.position.copy(w.centre);
        body.add(steer);
        const m = mesh(w.part);
        m.geometry = w.part.geometry;
        m.position.copy(w.centre).negate();
        const wheel = new THREE.Group();
        wheel.add(m);
        steer.add(wheel);
        wheels.push(wheel);
        if (i === 0) front.push(steer);
      });
      const lamp = (colour: string, x: number, y: number, z: number, r: number, list: THREE.MeshStandardMaterial[]) => {
        const m = new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.3, roughness: 0.3 });
        own.push(m);
        list.push(m);
        const disc = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8).scale(1, 1, 0.35), m);
        disc.position.set(x, y, z);
        disc.name = 'own';
        chassis.add(disc);
      };
      lamp('#ff2a1a', 0, 0.74, 0.8, 0.045, lamps.brake);
    }
    // Soft contact shadow, which shadow maps are too coarse to give
    const [wide, long] = kind === 'car' ? [2.5, 4.5] : [0.9, 2.3];
    const shade = new THREE.Mesh(
      new THREE.PlaneGeometry(wide, long).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.blob, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }),
    );
    shade.position.y = 0.045;
    shade.name = 'own';
    own.push(shade.material);
    body.add(shade);

    let beam: THREE.SpotLight | null = null;
    return {
      root, body, chassis, wheels, front,
      light: (night, braking, mine) => {
        for (const m of lamps.head) m.emissiveIntensity = night ? 7 : 0.6;
        for (const m of lamps.brake) m.emissiveIntensity = braking ? 5 : night ? 1.4 : 0.15;
        if (night && mine && !beam) {
          beam = new THREE.SpotLight('#ffedcf', 260, 70, 0.5, 0.65, 1.6);
          beam.position.set(0, 0.75, -1.6);
          beam.target.position.set(0, -0.6, -16);
          body.add(beam, beam.target);
        }
        if (beam) beam.visible = night && mine;
      },
      dispose: () => {
        for (const m of own) m.dispose();
        body.traverse((o) => o.name === 'own' && o instanceof THREE.Mesh && o.geometry.dispose());
        beam?.dispose();
      },
    };
  }

  dispose(): void {
    this.glass.dispose();
    this.blob.dispose();
    this.bike?.frame.geometry.dispose();
    this.bike?.wheels.forEach((w) => w.part.geometry.dispose());
  }
}
