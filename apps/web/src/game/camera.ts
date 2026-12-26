import * as THREE from 'three';

export interface CameraTarget {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  mode: 'foot' | 'car' | 'bike';
}

const SHAPE = {
  foot: { distance: 3.4, height: 1.5, pitch: 0.12 },
  car: { distance: 5.6, height: 1.15, pitch: 0.16 },
  bike: { distance: 4.2, height: 1.2, pitch: 0.16 },
};
/** Eye position for the inside view: right, up and forward from the vehicle's ground point */
const EYES = { foot: [0, 1.62, 0.1], car: [0.36, 1.2, -0.28], bike: [0, 1.5, 0.05] } as const;
const VIEWS = ['near', 'far', 'inside'] as const;
const RECENTRE_AFTER = 1.5;
const FOV = 58;
/** The view widens with speed, unless the player asked their system for less motion. */
const FOV_GAIN = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 15;
const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Third-person camera. Free orbit on foot, and a spring that settles behind a vehicle. */
export class FollowCamera {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.12, 9000);
  /** Clockwise from north. Walking is relative to it. */
  yaw = 0;
  private view: (typeof VIEWS)[number] = 'near';
  private pitch = 0.2;
  private distance = 6;
  private idle = 0;
  private lag = 0;
  private speed = 0;
  private mode: CameraTarget['mode'] | null = null;
  private readonly focus = new THREE.Vector3();
  private readonly back = new THREE.Vector3();

  get inside(): boolean {
    return this.view === 'inside';
  }

  /** Steps through the close, far and inside views. */
  next(): void {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]!;
    this.idle = RECENTRE_AFTER;
  }

  look(dx: number, dy: number): void {
    this.yaw += dx * 0.0025;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0025, -0.5, 1.2);
    this.idle = 0;
  }

  /** Jumps straight behind the target, for spawns and recoveries. */
  snap(t: CameraTarget): void {
    this.mode = t.mode;
    this.yaw = t.heading;
    this.pitch = SHAPE[t.mode].pitch;
    this.distance = SHAPE[t.mode].distance;
    this.idle = RECENTRE_AFTER;
    this.speed = t.speed;
    this.lag = 0;
  }

  update(t: CameraTarget, dt: number, clear: (from: THREE.Vector3, direction: THREE.Vector3, max: number) => number): void {
    if (this.mode !== t.mode) {
      this.mode = t.mode;
      this.idle = RECENTRE_AFTER;
    }
    const shape = SHAPE[t.mode], inside = this.inside;
    this.idle += dt;
    if (t.mode !== 'foot' && this.idle > RECENTRE_AFTER) {
      // Looser at low speed, so a parked car can be admired, and firmer when moving.
      const ease = 1 - Math.exp(-(inside ? 14 : 2.2 + Math.min(3, Math.abs(t.speed) * 0.25)) * dt);
      this.yaw += turn(this.yaw, t.heading) * ease;
      this.pitch += ((inside ? 0.03 : shape.pitch) - this.pitch) * ease;
    }
    // The camera falls back a little under power and closes up under braking.
    this.speed += (t.speed - this.speed) * (1 - Math.exp(-2.4 * dt));
    const pull = t.mode === 'foot' ? 0 : THREE.MathUtils.clamp((t.speed - this.speed) * 0.16, -0.7, 0.9);
    this.lag += (pull - this.lag) * (1 - Math.exp(-5 * dt));

    const fast = t.mode === 'foot' ? 0 : Math.min(1, Math.abs(t.speed) / 28);
    const fov = FOV + (inside ? 8 : 0) + FOV_GAIN * fast * fast;
    if (Math.abs(fov - this.camera.fov) > 0.02) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-4 * dt));
      this.camera.updateProjectionMatrix();
    }

    const flat = Math.cos(this.pitch);
    this.back.set(-Math.sin(this.yaw) * flat, Math.sin(this.pitch), Math.cos(this.yaw) * flat);
    if (inside) {
      const [right, up, ahead] = EYES[t.mode], [s, c] = [Math.sin(t.heading), Math.cos(t.heading)];
      this.camera.position.set(t.x + c * right + s * ahead, t.y + up, t.z + s * right - c * ahead);
      this.camera.lookAt(this.focus.copy(this.camera.position).sub(this.back));
      this.distance = shape.distance;
      return;
    }
    const wanted = shape.distance * (this.view === 'far' ? 1.65 : 1) + this.lag;
    this.focus.set(t.x, t.y + shape.height, t.z);
    // Pull in at once when something is in the way, and ease back out.
    const free = Math.max(0.6, clear(this.focus, this.back, wanted + 0.4) - 0.4);
    const target = Math.min(wanted, free);
    this.distance = free < this.distance ? Math.min(this.distance, free) : this.distance + (target - this.distance) * (1 - Math.exp(-4 * dt));
    this.camera.position.copy(this.focus).addScaledVector(this.back, this.distance);
    this.camera.lookAt(this.focus);
  }
}

/** Furthest the photo camera goes from the player, in metres */
export const PHOTO_REACH = 40;
export const PHOTO_FOV = { min: 18, max: 90 };

/** A camera the player flies by hand, near where they are. */
export class PhotoCamera {
  private yaw: number;
  private pitch: number;
  private readonly speed = new THREE.Vector3();
  private readonly step = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();

  /** Starts from what the player already sees. */
  constructor(private readonly camera: THREE.PerspectiveCamera) {
    camera.getWorldDirection(this.ahead);
    this.yaw = Math.atan2(this.ahead.x, -this.ahead.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(this.ahead.y, -1, 1));
    this.fov = camera.fov;
  }

  get fov(): number {
    return this.camera.fov;
  }
  set fov(degrees: number) {
    this.camera.fov = THREE.MathUtils.clamp(degrees, PHOTO_FOV.min, PHOTO_FOV.max);
    this.camera.updateProjectionMatrix();
  }

  look(dx: number, dy: number): void {
    // Finer when zoomed in.
    const k = 0.004 * (this.camera.fov / 58);
    this.yaw += dx * k;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * k, -1.5, 1.5);
  }

  update(
    dt: number, move: { forward: number; right: number; up: number; fast: boolean }, centre: { x: number; y: number; z: number },
    clear: (from: THREE.Vector3, direction: THREE.Vector3, max: number) => number, ground: (x: number, z: number) => number,
  ): void {
    const { camera, speed, step, ahead } = this, at = camera.position;
    const flat = Math.cos(this.pitch);
    ahead.set(Math.sin(this.yaw) * flat, Math.sin(this.pitch), -Math.cos(this.yaw) * flat);
    step.copy(ahead).multiplyScalar(move.forward);
    step.x += Math.cos(this.yaw) * move.right;
    step.z += Math.sin(this.yaw) * move.right;
    step.y += move.up;
    if (step.lengthSq() > 1) step.normalize();
    speed.lerp(step.multiplyScalar(move.fast ? 16 : 5), 1 - Math.exp(-9 * dt));

    const far = speed.length() * dt;
    if (far > 1e-5) {
      step.copy(speed).normalize();
      // Stops short of walls and road decks.
      at.addScaledVector(step, Math.max(0, Math.min(far, clear(at, step, far + 0.35) - 0.35)));
    }
    step.set(at.x - centre.x, at.y - centre.y, at.z - centre.z).clampLength(0, PHOTO_REACH);
    at.set(centre.x + step.x, centre.y + step.y, centre.z + step.z);
    // The ground does not count while the player is in an underpass, which lies below it.
    if (centre.y > ground(centre.x, centre.z) - 0.5) at.y = Math.max(at.y, ground(at.x, at.z) + 0.25);
    camera.lookAt(step.copy(at).add(ahead));
  }
}
