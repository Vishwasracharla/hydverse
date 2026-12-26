import { existsSync, readFileSync } from 'node:fs';
import { RoadIndex, type MapManifest, type RoadGraph } from '@hydverse/sim';
import { describe, expect, it } from 'vitest';
import { PLACES } from '../src/game/places';

const MAP = 'public/maps/hyd-bridge/';
const read = <T>(file: string) => JSON.parse(readFileSync(MAP + file, 'utf8')) as T;
/** A road or landmark that must be close to where each drive starts */
const NEAR: Record<string, { road: string; spot?: [string, number] }> = {
  'cable-bridge': { road: 'Durgam Cheruvu Bridge' },
  inorbit: { road: 'Inorbit Mall Road', spot: ['Inorbit Mall', 300] },
  'cyber-towers': { road: 'HITEC City Road' },
  raidurg: { road: 'HITEC City Road', spot: ['Raidurg', 200] },
  gachibowli: { road: 'Gachibowli Flyover', spot: ['Gachibowli Junction', 250] },
  financial: { road: 'ISB Road', spot: ['Microsoft', 600] },
  'jubilee-45': { road: 'Road Number 45' },
  'check-post': { road: 'Road No 2', spot: ['Jubilee Hills Checkpost', 320] },
  banjara: { road: 'Road No. 10' },
};

describe.skipIf(!existsSync(`${MAP}manifest.json`))('starting places', () => {
  const { routes } = read<MapManifest>('manifest.json'), graph = read<RoadGraph>('graph.json');
  const roads = new RoadIndex(graph.edges);
  it.each(PLACES)('$name stands on its road', ({ id, route, metres }) => {
    const points = routes[route]!, [x, y, z] = points[Math.round(metres / 3)]!;
    const { road, spot } = NEAR[id]!, hit = roads.nearest(x, y, z);
    expect(hit?.onRoad).toBe(true);
    expect(hit?.edge.name).toBe(road);
    if (!spot) return;
    const at = [...(graph.places ?? []), ...(graph.stations ?? [])].find((p) => p.name === spot[0])!;
    expect(Math.hypot(at.x - x, at.z - z)).toBeLessThan(spot[1]);
  });
});
