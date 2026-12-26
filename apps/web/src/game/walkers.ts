import * as THREE from 'three';
import { Acting, type People } from '../visual/people';

const NEAR = 16, FAR = 75, GONE = 95;
const TURNS = [0, 0.3, -0.3, 0.7, -0.7, 1.2, -1.2, 1.9, -1.9, Math.PI];

interface Walker { x: number; z: number; y: number; heading: number; wanted: number; speed: number; look: number; stay: number; scared: number; acting: Acting }

export interface Ground {
  /** Whether a place is on a footpath */
  path(x: number, z: number): boolean;
  height(x: number, z: number): number;
}

/** People on the footpaths around the player. They are only a picture: they never touch the simulation, and other players do not see the same ones. */
export class Walkers {
  private readonly list: Walker[] = [];
  private next = 0;

  constructor(private readonly people: People, private readonly ground: Ground, public count: number, private readonly random: () => number = Math.random) {}

  private spawn(x: number, z: number, near: number): void {
    for (let i = 0; i < 6; i++) {
      const a = this.random() * Math.PI * 2, r = near + this.random() * (FAR - near), px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (!this.clear(px, pz) || this.list.some((w) => Math.hypot(w.x - px, w.z - pz) < 1.2)) continue;
      const heading = this.random() * Math.PI * 2;
      const make = (at: [number, number], h: number, stay: number): Walker => ({ x: at[0], z: at[1], y: this.ground.height(...at), heading: h, wanted: h, speed: 0.95 + this.random() * 0.5, look: this.random() * 0.4, stay, scared: 0, acting: new Acting(Math.floor(this.random() * this.people.kinds), this.random() * 10) });
      const kind = this.random();
      // Some stand and talk in pairs, some wait alone, most walk.
      if (kind < 0.2) {
        const other: [number, number] = [px + Math.sin(heading) * 0.95, pz - Math.cos(heading) * 0.95];
        const stay = 20 + this.random() * 60;
        if (this.clear(...other)) this.list.push(make([px, pz], heading, stay), make(other, heading + Math.PI, stay));
      } else this.list.push(make([px, pz], heading, kind < 0.34 ? 8 + this.random() * 30 : 0));
      return;
    }
  }

  private clear(x: number, z: number): boolean {
    return this.ground.path(x, z) && this.ground.path(x + 0.45, z) && this.ground.path(x - 0.45, z) && this.ground.path(x, z + 0.45) && this.ground.path(x, z - 0.45);
  }

  /** threat is a moving vehicle people step away from. */
  update(dt: number, eye: { x: number; y: number; z: number }, centre: { x: number; z: number }, threat: { x: number; z: number; speed: number } | null): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const w = this.list[i]!;
      if (Math.hypot(w.x - centre.x, w.z - centre.z) > GONE || i >= this.count + 1) this.list.splice(i, 1);
    }
    this.next -= dt;
    if (this.next <= 0 && this.list.length < this.count) {
      this.next = 0.12;
      this.spawn(centre.x, centre.z, this.list.length < this.count / 2 ? NEAR : FAR * 0.7);
    }
    for (const w of this.list) {
      const gap = threat ? Math.hypot(w.x - threat.x, w.z - threat.z) : Infinity;
      if (threat && Math.abs(threat.speed) > 2.5 && gap < 5.5) {
        w.scared = 1.1;
        w.wanted = Math.atan2(w.x - threat.x, -(w.z - threat.z));
      }
      w.scared = Math.max(0, w.scared - dt);
      w.stay = Math.max(0, w.stay - dt);
      const going = w.scared > 0 ? 3.4 : w.stay > 0 ? 0 : w.speed;
      if (going > 0) {
        w.look -= dt;
        if (w.look <= 0 && !w.scared) {
          w.look = 0.35;
          const from = w.wanted, open = TURNS.find((t) => [0.8, 1.8].every((r) => this.clear(w.x + Math.sin(from + t) * r, w.z - Math.cos(from + t) * r)));
          if (open === undefined) w.stay = 3;
          else w.wanted = from + open + (open ? 0 : (this.random() - 0.5) * 0.12);
          if (this.random() < 0.006) w.stay = 4 + this.random() * 10;
        }
        const turn = Math.atan2(Math.sin(w.wanted - w.heading), Math.cos(w.wanted - w.heading));
        w.heading += turn * (1 - Math.exp(-6 * dt));
        const nx = w.x + Math.sin(w.heading) * going * dt, nz = w.z - Math.cos(w.heading) * going * dt;
        // Never into a wall or onto the road
        if (this.ground.path(nx, nz)) [w.x, w.z] = [nx, nz];
        else w.look = 0;
      }
      w.y += (this.ground.height(w.x, w.z) - w.y) * (1 - Math.exp(-12 * dt));
      const paired = going === 0 && this.list.some((o) => o !== w && o.stay > 0 && Math.hypot(o.x - w.x, o.z - w.z) < 1.3);
      w.acting.play(this.people, going > 2 ? 'run' : going > 0 ? 'walk' : paired ? 'talk' : 'look', dt, going);
      place.compose(at.set(w.x, w.y, w.z), turned.setFromAxisAngle(UP, -w.heading), ONE);
      this.people.add(w.acting, place, Math.hypot(w.x - eye.x, w.y - eye.y, w.z - eye.z));
    }
  }

  get active(): number { return this.list.length; }
}
const place = new THREE.Matrix4(), at = new THREE.Vector3(), turned = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1);
