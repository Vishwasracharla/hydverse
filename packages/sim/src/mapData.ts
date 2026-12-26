import type { ReliefEntry } from './relief';
import type { ObjectsEntry } from './streetObjects';

/** Compiled map format, shared by the client and the server. */
export const MAP_FORMAT = 2;

export interface LayerEntry { offset: number; vertices: number; surface?: true }
export interface TileEntry { x: number; z: number; file: string; bytes: number; layers: Record<string, LayerEntry> }
export type RoutePoint = readonly [x: number, y: number, z: number];

export interface MapManifest {
  format: number;
  id: string;
  mapHash: string;
  tileSize: number;
  /** Height of the lake at the cable bridge */
  waterY: number;
  /** Null when the ground is flat */
  terrain: ReliefEntry | null;
  /** Solid street objects. Missing in maps built before they were added. */
  solids?: ObjectsEntry;
  triangles: number;
  source: { attribution: string; licenseUrl: string; snapshot: string };
  knownGaps: string[];
  checks: { passed: boolean };
  spawn: { x: number; y: number; z: number; heading: number };
  meetingPoint: { x: number; y: number; z: number; name: string };
  pylons: { x: number; z: number }[];
  routes: Record<string, RoutePoint[]>;
  tiles: TileEntry[];
}

export interface RoadEdge {
  way: number; a: string; b: string; name: string | null; class: string;
  width: number; oneway: boolean; drivable: boolean; points: RoutePoint[];
}
export interface RoadGraph {
  edges: RoadEdge[];
  /** Turns that are not allowed, by way and node */
  restrictions?: { from: number; via: string; to: number }[];
  /** Lake outlines as x, z pairs */
  water: [number, number][][];
  /** Where roads leave the built area. */
  cuts: { way: number; x: number; z: number; y: number; /** Unit direction back into the map */ in: [x: number, z: number] }[];
  /** Metro tracks as x, z pairs */
  rail?: [number, number][][];
  /** Landmarks named on the big map */
  places?: { name: string; x: number; z: number }[];
  stations?: { name: string; x: number; z: number }[];
}

export interface TileLayer {
  /** Tile-local xyz, three vertices per triangle. */
  positions: Float32Array;
  uvs?: Float32Array;
  colors?: Uint8Array;
}

export function readLayer(buffer: ArrayBuffer, entry: LayerEntry): TileLayer {
  const { offset, vertices } = entry;
  const positions = new Float32Array(buffer, offset, vertices * 3);
  if (!entry.surface) return { positions };
  return {
    positions,
    uvs: new Float32Array(buffer, offset + vertices * 12, vertices * 2),
    colors: new Uint8Array(buffer, offset + vertices * 20, vertices * 4),
  };
}
