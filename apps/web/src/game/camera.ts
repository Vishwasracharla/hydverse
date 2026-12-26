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
  foot: { distance: 3.8, height: 1.5, pitch: 0.18 },
  car: { distance: 7.4, height: 1.3, pitch: 0.27 },
  bike: { distance: 5.2, height: 1.3, pitch: 0.25 },
};
const RECENTRE_AFTER = 1.5;
const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Third-person camera. Free orbit on foot, and a spring that settles behind a vehicle. */
export class FollowCamera {
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.3, 1200);
  /** Clockwise from north. Walking is relative to it. */
  yaw = 0;
  private pitch = 0.2;
  private distance = 6;
  private idle = 0;
  private mode: CameraTarget['mode'] | null = null;
  private readonly focus = new THREE.Vector3();
  private readonly back = new THREE.Vector3();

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
  }

  update(t: CameraTarget, dt: number, clear: (from: THREE.Vector3, direction: THREE.Vector3, max: number) => number): void {
    if (this.mode !== t.mode) {
      this.mode = t.mode;
      this.idle = RECENTRE_AFTER;
    }
    const shape = SHAPE[t.mode];
    this.idle += dt;
    if (t.mode !== 'foot' && this.idle > RECENTRE_AFTER) {
      const ease = 1 - Math.exp(-4.5 * dt);
      this.yaw += turn(this.yaw, t.heading) * ease;
      this.pitch += (shape.pitch - this.pitch) * ease;
    }
    const wanted = shape.distance + Math.min(2, Math.abs(t.speed) * 0.05);
    this.focus.set(t.x, t.y + shape.height, t.z);
    const flat = Math.cos(this.pitch);
    this.back.set(-Math.sin(this.yaw) * flat, Math.sin(this.pitch), Math.cos(this.yaw) * flat);
    // Pull in at once when something is in the way, and ease back out.
    const free = Math.max(0.6, clear(this.focus, this.back, wanted + 0.4) - 0.4);
    const target = Math.min(wanted, free);
    this.distance = target < this.distance ? target : this.distance + (target - this.distance) * (1 - Math.exp(-3 * dt));
    this.camera.position.copy(this.focus).addScaledVector(this.back, this.distance);
    this.camera.lookAt(this.focus);
  }
}
