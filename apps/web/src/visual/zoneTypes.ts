import type { BridgeData } from './bridge';
import type { Footprint, RoofProp } from './buildings';
import type { Station } from './landmarks';
import type { Placement } from './scatter';

export interface ZoneSpec { id: string; file: string; minX: number; maxX: number; minZ: number; maxZ: number }

/** One finished zone as the map compiler writes it. */
export interface ZoneFile {
  tiles: [number, number][];
  meshes: Record<'footpath' | 'kerb' | 'paint' | 'shore' | 'grass', { p: number[]; c?: number[] }> & { wear?: { p: number[]; c?: number[] } };
  buildings: Footprint[];
  props: Record<string, Placement[]> & { wire?: [number, number, number, number, number, number][]; hedge?: [number, number, number, number, number, number][] };
  stations: Station[];
  rail: [x: number, y: number, z: number][][];
  /** Metro piers, with the direction of the track, the ground and the underside of the deck */
  piers: [x: number, z: number, dx: number, dz: number, ground: number, head: number][];
  bridge?: BridgeData;
}

/** Geometry as plain arrays, so a worker can hand it over without copying. */
export interface Packed { attributes: Record<string, { array: Float32Array; size: number }>; index: Uint32Array | null; sphere: [number, number, number, number] }
export type Surface = 'footpath' | 'kerb' | 'paint' | 'shore' | 'wall' | 'trim' | 'glass' | 'sign' | 'name' | 'fine' | 'cable' | 'glow' | 'bridgeTrim' | 'lattice' | 'hedge' | 'wear';
export interface ZoneMesh { surface: Surface; geometry: Packed; /** Tile centre, for parts that are hidden from far away */ x: number; z: number }

export interface ZoneRequest { url: string; tileSize: number; waterY: number; from: [number, number]; /** Side of the square that covers the zone, in metres */ side: number; /** Colours buildings by where their height comes from */ inspect: boolean }
export interface ZoneResult {
  tiles: [number, number][];
  meshes: ZoneMesh[];
  props: ZoneFile['props'];
  roofs: RoofProp[];
  bridgeLamps: [number, number, number, number][];
  paths: Uint8Array;
  grass: Uint8Array;
  names: ImageBitmap | null;
}
