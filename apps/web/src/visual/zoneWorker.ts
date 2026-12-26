/** Builds the geometry of one zone away from the page, so driving into it does not stutter. */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBridge } from './bridge';
import { addBuilding, type BuildingMeshes, type RoofProp } from './buildings';
import { cells } from './grass';
import { cyberTowers, pierHead, station, viaduct } from './landmarks';
import { Mesher, rgb } from './mesher';
import { nameSheet } from './names';
import type { Packed, Surface, ZoneFile, ZoneMesh, ZoneRequest, ZoneResult } from './zoneTypes';

/** Developer colours. Orange marks a guess from the size of the outline. */
const SOURCES: Record<string, string> = { height: '#1f9d55', levels: '#2b6cb0', satellite: '#2aa7a7', 'satellite-min': '#7fc8c8', estimated: '#ff7a1a' };

function pack(g: THREE.BufferGeometry): Packed {
  g.computeBoundingSphere();
  const s = g.boundingSphere!;
  return {
    attributes: Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => [k, { array: a.array as Float32Array, size: a.itemSize }])),
    index: g.index ? Uint32Array.from(g.index.array) : null,
    sphere: [s.center.x, s.center.y, s.center.z, s.radius],
  };
}

function soup(d: { p: number[]; c?: number[] }): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(d.p, (v) => v / 100), 3));
  g.computeVertexNormals();
  if (d.c) {
    const tones = [rgb('#b5aea1'), rgb('#e0b437'), rgb('#24221f')];
    const c = new Float32Array(d.c.length * 9);
    d.c.forEach((t, i) => { for (let k = 0; k < 3; k++) c.set(tones[t]!, i * 9 + k * 3); });
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  return g;
}

async function build({ url, tileSize, waterY, from, side, inspect }: ZoneRequest): Promise<ZoneResult> {
  const response = await fetch(url);
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error(`${url} is missing (${response.status})`);
  const data = (await response.json()) as ZoneFile;
  const meshes: ZoneMesh[] = [];
  const put = (surface: Surface, g: THREE.BufferGeometry, x = 0, z = 0) => meshes.push({ surface, geometry: pack(g), x, z });
  for (const k of ['footpath', 'kerb', 'paint'] as const) if (data.meshes[k].p.length) put(k, soup(data.meshes[k]));
  if (data.meshes.shore.p.length) {
    const shore = soup(data.meshes.shore);
    shore.deleteAttribute('normal');
    const smooth = mergeVertices(shore, 0.02);
    smooth.computeVertexNormals();
    put('shore', smooth);
  }

  const names = nameSheet(data.buildings, data.stations);
  type Set = BuildingMeshes & { name: Mesher; lattice: Mesher };
  const groups = new Map<string, Set>();
  const at = (x: number, z: number): Set => {
    const key = `${Math.floor(x / tileSize)},${Math.floor(z / tileSize)}`;
    let set = groups.get(key);
    if (!set) groups.set(key, (set = { wall: new Mesher(), glass: new Mesher(), trim: new Mesher(), sign: new Mesher(), fine: new Mesher(), name: new Mesher(), lattice: new Mesher() }));
    return set;
  };
  const roofs: RoofProp[] = [];
  for (const b of data.buildings) {
    const set = at(b.ring[0]![0], b.ring[0]![1]), first = roofs.length;
    // Shapes are made as if the ground floor were at zero, then raised to where it is.
    for (const m of Object.values(set)) m.lift = b.y;
    if (b.landmark === 'cyber-towers') cyberTowers(b, set);
    else addBuilding(b, set, roofs, names.place(b.id), inspect ? rgb(SOURCES[b.from ?? 'estimated'] ?? '#ff7a1a') : null);
    for (const m of Object.values(set)) m.lift = 0;
    for (const r of roofs.slice(first)) r.y += b.y;
  }
  for (const s of data.stations) station(s, at(s.ring[0]![0], s.ring[0]![1]), names.place(`station:${s.name}`));
  for (const [x, z, dx, dz, , head] of data.piers) pierHead(x, z, [dx, dz], head, at(x, z));
  for (const l of data.rail) viaduct(l, at);
  for (const [key, set] of groups) {
    const [tx, tz] = key.split(',').map(Number) as [number, number];
    for (const k of ['wall', 'trim', 'glass', 'sign', 'name', 'fine', 'lattice'] as const) if (!set[k].empty) put(k, set[k].build(), (tx + 0.5) * tileSize, (tz + 0.5) * tileSize);
  }

  let bridgeLamps: ZoneResult['bridgeLamps'] = [];
  if (data.bridge) {
    const bridge = buildBridge(data.bridge, waterY);
    bridgeLamps = bridge.lamps;
    put('wall', bridge.meshes.concrete.build());
    put('bridgeTrim', bridge.meshes.trim.build());
    put('cable', bridge.meshes.cable.build());
    put('glow', bridge.meshes.glow.build());
  }
  return { tiles: data.tiles, meshes, props: data.props, roofs, bridgeLamps, paths: cells(data.meshes.footpath.p, from, side * 2), grass: cells(data.meshes.grass.p, from, side * 2), names: names.bitmap() };
}

self.onmessage = async (e: MessageEvent<ZoneRequest>) => {
  try {
    const result = await build(e.data);
    const buffers = new Set<Transferable>([result.paths.buffer, result.grass.buffer]);
    if (result.names) buffers.add(result.names);
    for (const m of result.meshes) {
      for (const a of Object.values(m.geometry.attributes)) buffers.add(a.array.buffer);
      if (m.geometry.index) buffers.add(m.geometry.index.buffer);
    }
    self.postMessage({ result }, { transfer: [...buffers] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
