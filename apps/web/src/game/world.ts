import type { DriveInput, VehicleState } from '@hydverse/sim';
import type * as THREE from 'three';
import type { GraphicsSettings } from './settings';

export type GroundedState = VehicleState & { y: number };

export interface Place {
  road: string;
  /** Set near the edge of the built area. */
  roadEnds: boolean;
}

/** Everything the game loop needs from a scene. */
export interface World {
  readonly id: 'SYNTHETIC-M0' | 'hyd-bridge';
  readonly mapHash: string | null;
  readonly root: THREE.Object3D;
  /** Restarts the scripted drive and returns its first state. */
  spawn(): GroundedState;
  autopilot(state: GroundedState): DriveInput;
  /** Ground height at a point reachable from height y, or null where the car cannot go. */
  heightAt(x: number, z: number, y: number): number | null;
  onRoad(state: GroundedState): boolean;
  place(state: GroundedState): Place | null;
  setMaterials(kind: GraphicsSettings['materials']): void;
  updateVisible(x: number, z: number, distance: number): number;
  dispose(): void;
}
