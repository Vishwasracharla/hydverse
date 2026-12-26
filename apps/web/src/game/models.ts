import { SPECS, restHeight, type VehicleKind } from '@hydverse/sim';
import * as THREE from 'three';

/** Original placeholder models. Noses point to -Z and the origin is on the ground. */
const lambert = (color: string) => new THREE.MeshLambertMaterial({ color });

function part(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

export interface VehicleModel {
  root: THREE.Group;
  /** Tilts around the ground line. */
  body: THREE.Group;
  /** Rocks on the suspension. Wheels stay on the ground. */
  chassis: THREE.Object3D;
  wheels: THREE.Object3D[];
  front: THREE.Object3D[];
  light(night: boolean, braking: boolean, mine: boolean): void;
  dispose(): void;
}

/** Plain vehicles for tests and machines without a graphics card. */
function buildCar(body: THREE.Group): Pick<VehicleModel, 'wheels' | 'front'> {
  const paint = lambert('#e0672f');
  const glass = lambert('#26343d');
  part(body, new THREE.BoxGeometry(1.7, 0.55, 3.8), paint, 0, 0.66, 0);
  part(body, new THREE.BoxGeometry(1.45, 0.55, 1.9), glass, 0, 1.2, 0.25);
  part(body, new THREE.BoxGeometry(1.5, 0.08, 1.7), paint, 0, 1.5, 0.25);
  part(body, new THREE.BoxGeometry(1.5, 0.14, 0.06), lambert('#d8322c'), 0, 0.75, 1.91);
  part(body, new THREE.BoxGeometry(1.5, 0.14, 0.06), lambert('#fff4cf'), 0, 0.7, -1.91);
  const { track, axle, wheelRadius } = SPECS.car;
  const tyre = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.22, 14).rotateZ(Math.PI / 2);
  const hub = new THREE.BoxGeometry(0.24, 0.34, 0.1);
  const rubber = lambert('#1d1f21');
  const metal = lambert('#a9adb0');
  const wheels: THREE.Object3D[] = [];
  const front: THREE.Object3D[] = [];
  for (const z of [-axle, axle]) {
    for (const x of [-track - 0.06, track + 0.06]) {
      const steer = new THREE.Group();
      steer.position.set(x, wheelRadius, z);
      body.add(steer);
      const wheel = part(steer, tyre, rubber, 0, 0, 0);
      part(wheel, hub, metal, 0, 0, 0);
      wheels.push(wheel);
      if (z < 0) front.push(steer);
    }
  }
  return { wheels, front };
}

function buildBike(body: THREE.Group): Pick<VehicleModel, 'wheels' | 'front'> {
  const paint = lambert('#1f7a8c');
  const dark = lambert('#22262a');
  const metal = lambert('#a9adb0');
  part(body, new THREE.BoxGeometry(0.26, 0.3, 0.55), paint, 0, 0.88, -0.18);
  part(body, new THREE.BoxGeometry(0.24, 0.1, 0.85), dark, 0, 0.86, 0.42);
  part(body, new THREE.BoxGeometry(0.26, 0.34, 0.42), metal, 0, 0.5, 0);
  part(body, new THREE.BoxGeometry(0.2, 0.16, 0.08), lambert('#d8322c'), 0, 0.82, 0.88);
  const { axle, wheelRadius } = SPECS.bike;
  const tyre = new THREE.TorusGeometry(wheelRadius - 0.05, 0.05, 6, 18).rotateY(Math.PI / 2);
  const spoke = new THREE.BoxGeometry(0.03, wheelRadius * 1.8, 0.05);
  const wheels: THREE.Object3D[] = [];
  const front: THREE.Object3D[] = [];
  for (const z of [-axle, axle]) {
    const steer = new THREE.Group();
    steer.position.set(0, wheelRadius, z);
    body.add(steer);
    const wheel = part(steer, tyre, dark, 0, 0, 0);
    part(wheel, spoke, metal, 0, 0, 0);
    wheels.push(wheel);
    if (z < 0) {
      front.push(steer);
      const fork = part(steer, new THREE.BoxGeometry(0.1, 0.8, 0.06), metal, 0, 0.38, 0.1);
      fork.rotation.x = 0.3;
      part(steer, new THREE.BoxGeometry(0.7, 0.05, 0.05), dark, 0, 0.8, 0.22);
      part(steer, new THREE.BoxGeometry(0.18, 0.18, 0.12), lambert('#fff4cf'), 0, 0.62, 0.08);
    }
  }
  return { wheels, front };
}

export function createVehicleModel(kind: VehicleKind): VehicleModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = -restHeight(kind);
  root.add(body);
  return { root, body, chassis: new THREE.Group(), light: () => {}, dispose: () => disposeModel(root), ...(kind === 'car' ? buildCar(body) : buildBike(body)) };
}

export interface AvatarModel {
  root: THREE.Group;
  pose(mode: 'walk' | 'sit', phase: number, stride: number): void;
}

/** An original jointed figure. No suitable licensed walking person was found, which VISUAL_OVERHAUL.md records. */
export function createAvatar(shirtColor = '#e8e2d4', realistic = false): AvatarModel {
  const root = new THREE.Group();
  const cloth = (color: string, roughness = 0.9) => (realistic ? new THREE.MeshStandardMaterial({ color, roughness }) : lambert(color));
  const skin = cloth('#9a6645', 0.6), shirt = cloth(shirtColor), trousers = cloth('#2c3a4a'), shoe = cloth('#231d1a', 0.5), hair = cloth('#17120f', 0.7);
  const torso = new THREE.Group();
  root.add(torso);
  const round = (points: [number, number][], material: THREE.Material, squash: number) => {
    const m = part(torso, new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 18).scale(1, 1, squash), material, 0, 0, 0);
    return m;
  };
  round([[0, 0.8], [0.165, 0.82], [0.175, 0.92], [0.168, 0.99]], trousers, 0.72);
  round([[0.18, 0.88], [0.175, 1], [0.185, 1.15], [0.215, 1.3], [0.205, 1.39], [0.12, 1.45], [0.06, 1.475]], shirt, 0.62);
  round([[0.052, 1.43], [0.05, 1.54]], skin, 1);
  part(torso, new THREE.SphereGeometry(0.1, 18, 14).scale(0.86, 1.18, 1), skin, 0, 1.625, 0);
  part(torso, new THREE.SphereGeometry(0.108, 18, 10, 0, Math.PI * 2, 0, 1.75).scale(0.9, 1.12, 1.02), hair, 0, 1.65, 0.014);
  const limb = (x: number, y: number, upper: [number, number, number], lower: [number, number, number], top: THREE.Material, low: THREE.Material) => {
    const pivot = new THREE.Group(), joint = new THREE.Group();
    pivot.position.set(x, y, 0);
    const tube = (parent: THREE.Object3D, [length, a, b]: [number, number, number], material: THREE.Material) => {
      part(parent, new THREE.CylinderGeometry(a, b, length, 12), material, 0, -length / 2, 0);
      part(parent, new THREE.SphereGeometry(a, 12, 8), material, 0, 0, 0);
    };
    tube(pivot, upper, top);
    joint.position.y = -upper[0];
    pivot.add(joint);
    tube(joint, lower, low);
    root.add(pivot);
    return { pivot, joint, length: lower[0] };
  };
  const legs = [-1, 1].map((s) => {
    const l = limb(s * 0.095, 0.86, [0.42, 0.088, 0.065], [0.39, 0.063, 0.048], trousers, trousers);
    part(l.joint, new THREE.CapsuleGeometry(0.045, 0.15, 4, 10).rotateX(Math.PI / 2), shoe, 0, -0.41, -0.05);
    return l;
  });
  const arms = [-1, 1].map((s) => {
    const l = limb(s * 0.232, 1.38, [0.27, 0.056, 0.047], [0.25, 0.04, 0.032], shirt, skin);
    part(l.joint, new THREE.SphereGeometry(0.042, 10, 8).scale(0.7, 1.35, 1), skin, 0, -0.29, 0);
    l.pivot.rotation.z = s * 0.09;
    return l;
  });
  if (realistic) root.traverse((o) => (o.castShadow = true));
  return {
    root,
    pose(mode, phase, stride) {
      for (const [i, side] of [1, -1].entries()) {
        const swing = Math.sin(phase) * side * stride, lift = Math.max(0, Math.cos(phase) * side) * stride;
        const [leg, arm] = [legs[i]!, arms[i]!];
        leg.pivot.rotation.x = mode === 'sit' ? 1.35 : swing;
        leg.joint.rotation.x = mode === 'sit' ? -1.2 : -lift * 1.3 - 0.04;
        arm.pivot.rotation.x = mode === 'sit' ? 0.95 : -swing * 0.8;
        arm.joint.rotation.x = mode === 'sit' ? 0.35 : 0.2 + stride * 0.6;
      }
      torso.position.y = mode === 'sit' ? 0 : Math.abs(Math.cos(phase)) * stride * 0.04;
    },
  };
}

/** A tall column of light over the next stop, visible over buildings. */
export function createBeacon(): THREE.Mesh {
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(1.6, 1.6, 90, 12, 1, true).translate(0, 45, 0),
    new THREE.MeshBasicMaterial({ color: '#f0a04b', transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, fog: false }),
  );
  beacon.visible = false;
  return beacon;
}

/** A name that stays the same size on screen, so friends can be found from far away. */
export function createNameTag(name: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d')!;
  const font = '600 30px system-ui, sans-serif';
  g.font = font;
  canvas.width = Math.ceil(g.measureText(name).width) + 28;
  canvas.height = 48;
  g.font = font;
  g.fillStyle = 'rgb(20 27 31 / 0.8)';
  g.beginPath();
  g.roundRect(0, 0, canvas.width, canvas.height, 10);
  g.fill();
  g.fillStyle = '#ffffff';
  g.textBaseline = 'middle';
  g.fillText(name, 14, 25);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map, sizeAttenuation: false, depthTest: false, fog: false }));
  const height = 0.045;
  tag.scale.set((height * canvas.width) / canvas.height, height, 1);
  tag.center.set(0.5, 0);
  tag.renderOrder = 10;
  return tag;
}

export function disposeNameTag(tag: THREE.Sprite): void {
  tag.material.map?.dispose();
  tag.material.dispose();
  tag.removeFromParent();
}

export function disposeModel(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
}
