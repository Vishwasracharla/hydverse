import {
  TRAFFIC_COUNT, Traffic, TrafficBodies, TrafficRoads, trafficObstacles, type DriveInput, type GameSim, type TrafficLevel, type Vehicle, type Viewer,
} from '@hydverse/sim';
import * as THREE from 'three';
import type { Library } from '../visual/library';
import { TrafficView } from './trafficView';
import type { World } from './world';

/** Traffic for one player alone. In rooms the server decides what is on the road, and it has no traffic yet. */
export class SoloTraffic {
  private level: TrafficLevel = 'off';
  private traffic: Traffic | null = null;
  private view: TrafficView | null = null;
  private work = Promise.resolve();
  private readonly bodies: TrafficBodies;
  private readonly look = new THREE.Vector3();
  private closed = false;

  constructor(
    private readonly world: World, private readonly sim: GameSim, private readonly scene: THREE.Scene, private readonly library: Library | null, private readonly camera: THREE.Camera,
  ) {
    this.bodies = new TrafficBodies(sim.world);
  }

  /** Nothing is loaded until traffic is wanted for the first time. */
  setLevel(level: TrafficLevel): Promise<void> {
    this.level = level;
    return (this.work = this.work.then(() => this.apply()));
  }

  private async apply(): Promise<void> {
    if (this.closed) return;
    if (!this.traffic && this.level !== 'off') await this.load();
    if (this.closed || !this.traffic) return;
    this.traffic.target = TRAFFIC_COUNT[this.level];
    if (this.level === 'off') this.empty();
    else if (!this.traffic.vehicles.length) this.reset();
  }

  private async load(): Promise<void> {
    const view = await TrafficView.load(this.library);
    if (this.closed) return view.dispose();
    this.traffic = new Traffic(new TrafficRoads(this.world.graph, this.world.provider.ground?.bind(this.world.provider) ?? null), 1);
    this.view = view;
    this.scene.add(view.root);
  }

  private viewer(heading: number): Viewer {
    const { x, z } = this.sim.players.values().next().value!.body.translation();
    return { x, z, heading };
  }

  /** Starts again around the player, who has just been moved. */
  reset(): void {
    if (!this.traffic) return;
    this.empty();
    this.traffic.target = TRAFFIC_COUNT[this.level];
    this.traffic.fill([this.viewer(this.sim.players.values().next().value!.heading)], trafficObstacles(this.sim));
    this.bodies.sync(this.traffic);
    this.view!.record(this.traffic);
  }

  private empty(): void {
    this.traffic!.clear();
    this.bodies.clear();
    this.view!.clear();
  }

  /** Call before each simulation step. */
  step(): void {
    if (!this.traffic || this.level === 'off') return;
    this.camera.getWorldDirection(this.look);
    this.traffic.step([this.viewer(Math.atan2(this.look.x, -this.look.z))], trafficObstacles(this.sim));
    this.bodies.sync(this.traffic);
    this.view!.record(this.traffic);
  }

  /** Makes a scripted driver brake for traffic ahead. */
  careful(input: DriveInput, vehicle: Vehicle): DriveInput {
    if (!this.traffic || this.level === 'off') return input;
    const { x, z } = vehicle.body.translation();
    const free = this.traffic.clearAhead(x, z, vehicle.heading, 60) - vehicle.spec.half[2];
    if (free > 3 + vehicle.speed ** 2 / 9) return input;
    return { ...input, throttle: vehicle.speed > 0.4 ? -1 : 0 };
  }

  get riders() { return this.level === 'off' ? [] : this.view?.riders ?? []; }

  /** How many are driving close enough to hear */
  near(x: number, z: number, metres: number): number {
    return this.level === 'off' ? 0 : this.traffic?.vehicles.filter((v) => v.speed > 1 && Math.hypot(v.x - x, v.z - z) < metres).length ?? 0;
  }

  show(alpha: number, dark: boolean, crowd: boolean): void {
    if (this.level !== 'off') this.view?.show(alpha, this.camera, dark, crowd);
    if (this.view) this.view.root.visible = this.level !== 'off';
  }

  /** For tests */
  list(): { id: number; model: string; x: number; y: number; z: number; heading: number; speed: number }[] {
    return this.traffic?.vehicles.map(({ id, model, x, y, z, heading, speed }) => ({ id, model: model.id, x, y, z, heading, speed })) ?? [];
  }

  dispose(): void {
    this.closed = true;
    this.view?.dispose();
  }
}
