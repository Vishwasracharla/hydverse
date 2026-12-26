import type { Relief, RoadGraph, RoadIndex, RoutePoint, TileProvider } from '@hydverse/sim';
import type * as THREE from 'three';
import type { Visuals } from '../visual/visuals';
import type { GraphicsSettings } from './settings';

/** Everything the game loop needs from a scene. */
export interface World {
  readonly id: 'SYNTHETIC-M0' | 'hyd-bridge';
  readonly mapHash: string | null;
  readonly root: THREE.Object3D;
  /** Collision tiles for the simulation */
  readonly provider: TileProvider;
  readonly roads: RoadIndex;
  /** Closed route for spawning and the scripted drive */
  readonly route: readonly RoutePoint[];
  readonly startIndex: number;
  readonly graph: Pick<RoadGraph, 'edges' | 'restrictions' | 'water' | 'cuts' | 'rail' | 'stations' | 'places'>;
  readonly meetingPoint: { x: number; y: number; z: number; name: string } | null;
  /** Set while map files cannot be fetched. */
  readonly problem: string | null;
  readonly loadedTiles: number;
  /** Tiles turned into meshes so far, and tiles still on their way. Only for scenes that stream. */
  readonly streaming?: { built: number; waiting: number };
  /** Resolves when the ground around a point is ready to stand on. */
  preload(x: number, z: number, onStep?: (done: number, total: number) => void): Promise<void>;
  /** Streams and shows tiles around a moving point. Returns how many are drawn. */
  update(x: number, z: number, vx: number, vz: number, distance: number): number;
  setMaterials(kind: GraphicsSettings['materials']): void;
  /** Files for the hand-finished area, where the scene has one */
  readonly finish: { base: string; hash: string; tileSize: number; waterY: number; relief: Relief | null } | null;
  /** Switches to the realistic look. */
  useVisuals(visuals: Visuals): void;
  dispose(): void;
}
