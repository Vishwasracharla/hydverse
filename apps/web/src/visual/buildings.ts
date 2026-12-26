import * as THREE from 'three';
import type { NamePlace } from './names';
import { Frame, Mesher, dice, rgb, shade, type RGB, type V3 } from './mesher';
import styles from './styles.json';

/** Buildings are generated on real footprints. Heights and looks are estimates unless a landmark model says otherwise. */
export interface Footprint {
  id: string;
  ring: [number, number][];
  courtyards?: [number, number][][];
  h: number;
  /** Height of the ground floor, and of the lowest ground at the walls */
  y: number;
  low: number;
  kind: Kind;
  tagged: boolean;
  seed: number;
  name: string | null;
  street: [number, number];
  te?: string;
  landmark?: string;
  /** Where the height comes from */
  from?: string;
  /** From maps/hyd-bridge/buildings.json */
  wall?: string;
  glass?: string;
  facade?: Facade;
}
export type Facade = 'grid' | 'fins' | 'cores' | 'ribbon' | 'sheer' | 'box';
export type Kind =
  | 'office' | 'tower' | 'campus' | 'government' | 'luxury' | 'highrise' | 'apartment' | 'house' | 'duplex' | 'traditional' | 'shopping' | 'mixed'
  | 'shop' | 'restaurant' | 'cafe' | 'hospital' | 'school' | 'hotel' | 'warehouse' | 'parking' | 'fuel' | 'worship' | 'construction';

export interface BuildingMeshes {
  wall: Mesher;
  glass: Mesher;
  trim: Mesher;
  sign: Mesher;
  /** Small parts, hidden from far away */
  fine: Mesher;
}
/** Ready-made models that belong to a building */
export type RoofProp = { kind: 'watertank' | 'moto'; x: number; y: number; z: number; turn: number; scale: number };

interface Style {
  floor: number;
  bay: number;
  window: [w: number, h: number, sill: number];
  walls: string[];
  accents: string[];
  ground: 'shops' | 'lobby' | 'parking' | 'plain';
  balconies: number;
  shade: boolean;
  bands: boolean;
  /** Glass walls: strips between solid bands, or glass from slab to slab */
  curtain?: 'ribbon' | 'grid';
  /** Open corridors along the street side */
  gallery?: boolean;
  /** Sheet metal walls and roof */
  metal?: boolean;
  /** Open parking decks */
  open?: boolean;
  /** A roof on columns, as over fuel pumps */
  canopy?: boolean;
  tanks: number;
  boundary?: boolean;
}
const STYLES = styles as unknown as Record<Kind, Style>;
/** Office glass here is mostly blue. */
const BLUE = ['#35566f', '#3f647f', '#30475a', '#426270', '#38545c', '#27424f'];
const GLASS = ['#27424f', '#1e3340', '#35525a', '#43586a', '#2b3f3a'];
const DOORS = ['#5a3a22', '#3b4a50', '#6d2e22', '#8a8f92'];

/** Where each sign sits in the sheet, from the top. */
const shopSign = (i: number): [number, number, number, number] => {
  const [x, y] = [(i % 2) / 2, (Math.floor(i / 2) * 170) / 2048];
  return [x + 0.003, y + 168 / 2048, x + 0.497, y + 0.002];
};

/** Marks a pane with one random number, which decides whether its lamp is on at night. */
const lit = (roll: () => number): [number, number, number, number] => {
  const r = roll();
  return [r, 0, r, 1];
};

function pick<T>(list: readonly T[], roll: () => number): T {
  return list[Math.floor(roll() * list.length)]!;
}

/** Walls listed so the outside is on the known side whatever the source order. */
function walls(ring: [number, number][]): Frame[] {
  let area = 0;
  ring.forEach(([x, z], i) => {
    const [a, b] = ring[(i + 1) % ring.length]!;
    area += x * b - a * z;
  });
  // Seen from above with z to the south, walk so the outward side is on the right.
  const pts = area > 0 ? [...ring].reverse() : ring;
  return pts.flatMap(([x, z], i) => {
    const [a, b] = pts[(i + 1) % pts.length]!;
    const l = Math.hypot(a - x, b - z);
    if (l < 0.05) return [];
    const d: [number, number] = [(a - x) / l, (b - z) / l];
    return [Object.assign(new Frame([x, 0, z], d, [-d[1], d[0]]), { length: l })];
  });
}
type Wall = Frame & { length: number };

export function addBuilding(b: Footprint, out: BuildingMeshes & { name: Mesher }, roofs: RoofProp[], board: NamePlace | null = null, marked: RGB | null = null): void {
  const roll = dice(b.seed);
  const s = STYLES[b.kind];
  const wallColour = marked ?? ((c) => shade(rgb(b.wall ?? c), 0.86 + roll() * 0.16))(pick(s.walls, roll));
  const accent = rgb(pick(s.accents, roll));
  const white = rgb('#e9e4da');
  const glassTone = ((c) => rgb(b.glass ?? c))(pick(s.curtain ? BLUE : GLASS, roll));
  const floors = Math.max(1, Math.round(b.h / s.floor));
  const fh = b.h / floors;
  const sides = walls(b.ring) as Wall[];
  const facing = (w: Wall) => {
    const [mx, , mz] = w.at(w.length / 2, 0, 0);
    const [tx, tz] = [b.street[0] - mx, b.street[1] - mz];
    const l = Math.hypot(tx, tz) || 1;
    return (w.n[0] * tx + w.n[1] * tz) / l;
  };
  const front = sides.reduce((a, w) => (w.length * Math.max(0, facing(w)) > a.length * Math.max(0, facing(a)) ? w : a));
  const parapet = b.kind === 'construction' ? 0 : 0.95;
  const signAt = Math.floor(roll() * 12);
  const down = b.low - b.y - 0.6; // Walls reach the ground all round on a slope.
  let shops = 0;
  if (s.canopy) return canopy(b, sides, out, accent, white);
  const area = Math.abs(b.ring.reduce((a, [x, z], i) => { const [p, q] = b.ring[(i + 1) % b.ring.length]!; return a + x * q - p * z; }, 0)) / 2;
  // How far an open ground floor can reach in without coming out at the back.
  const depth = Math.min(3.4, (area / sides.reduce((a, w) => a + w.length, 0)) * 0.95);
  const homes = ['apartment', 'mixed', 'highrise', 'luxury'].includes(b.kind);
  const look = {
    strip: homes && roll() < 0.6 ? roll() : -1, // A coloured stair column up the front
    clad: roll() < (b.kind === 'house' || homes ? 0.35 : 0.2), // Stone on the ground floor
    framed: homes && roll() < 0.4, // Balconies set in a tall frame
    glass: Math.floor(roll() * 5),
  };
  const stone = rgb(pick(['#8d7a68', '#6f6a64', '#a58a6d', '#77675a'], roll));

  for (const w of sides) {
    const L = w.length;
    const street = w === front || (facing(w) > 0.5 && L > 6);
    if (b.kind === 'construction') {
      out.wall.quad(w.at(0, down, -0.02), w.at(L, down, -0.02), w.at(L, 0, -0.02), w.at(0, 0, -0.02), rgb('#8f897f'));
      frameOnly(w, floors, fh, out, roll);
      continue;
    }
    // Plinth, wall and parapet
    const top = b.h + parapet;
    const shopping = (street && s.ground === 'shops') || (street && s.ground === 'parking' && b.kind === 'apartment' && b.seed % 3 === 0);
    const hollow = s.ground === 'parking' && !shopping && L > 5 && depth > 1.2 ? fh - 0.55 : 0;
    // The first number tells the wall material how tall the wall is, the second how high each point stands. Rain marks follow them.
    out.wall.quad(w.at(0, hollow, 0), w.at(L, hollow, 0), w.at(L, top, 0), w.at(0, top, 0), wallColour, [10 + top, hollow, 10 + top, top]);
    if (b.facade === 'box') {
      // A plain store: smooth panels, one entrance and the name
      for (let u = 3; u < L - 1; u += 3) out.fine.box(w, u, u + 0.04, 0, top, 0, 0.015, shade(wallColour, 0.6), 'btu');
      if (w === front) {
        const half = Math.min(L * 0.2, 11);
        out.trim.box(w, L / 2 - half, L / 2 + half, 0, top * 0.8, 0, 0.6, rgb('#f0b920'), 'b');
        out.glass.quad(w.at(L / 2 - half * 0.7, 0.1, 0.63), w.at(L / 2 + half * 0.7, 0.1, 0.63), w.at(L / 2 + half * 0.7, 3.6, 0.63), w.at(L / 2 - half * 0.7, 3.6, 0.63), rgb('#27424f'), [0.57, 0, 0.57, 1]);
        if (board) {
          const t = 2.2, wide = Math.min(half * 0.85, (t * board.aspect) / 2);
          out.name.quad(w.at(L / 2 - wide, 6, 0.64), w.at(L / 2 + wide, 6, 0.64), w.at(L / 2 + wide, 6 + (wide * 2) / board.aspect, 0.64), w.at(L / 2 - wide, 6 + (wide * 2) / board.aspect, 0.64), [1, 1, 1], board.uv);
        }
      }
      continue;
    }
    if (s.open) {
      decks(w, floors, fh, out, white);
      continue;
    }
    if (look.clad && !hollow && !shopping && s.ground !== 'lobby' && L > 1) out.wall.box(w, 0, L, 0, Math.min(fh - 0.3, 2.9), 0, 0.05, stone, 'bu');
    out.wall.quad(w.at(0, down, 0), w.at(L, down, 0), w.at(L, 0, 0), w.at(0, 0, 0), shade(wallColour, 0.55));
    out.wall.quad(w.at(L, b.h, -0.2), w.at(0, b.h, -0.2), w.at(0, b.h + parapet, -0.2), w.at(L, b.h + parapet, -0.2), shade(wallColour, 0.8));
    out.wall.quad(w.at(0, b.h + parapet, 0), w.at(L, b.h + parapet, 0), w.at(L, b.h + parapet, -0.2), w.at(0, b.h + parapet, -0.2), white);
    if (L > 1 && !hollow) out.wall.box(w, 0, L, 0, 0.5, 0, 0.06, shade(wallColour, 0.55), 'bu');
    if (L > 1 && s.ground !== 'shops') out.fine.box(w, 0, L, b.h + parapet - 0.12, b.h + parapet, 0, 0.09, white, 'b');

    // Shop walls away from the street get ordinary windows, so they are not blank.
    const first = s.ground === 'plain' || (s.ground === 'shops' && !street) ? 0 : 1;
    if (s.curtain && L > 3) {
      curtain(w, first, floors, fh, out, glassTone, accent, wallColour, roll, b.facade ? b.facade : s.curtain === 'grid' ? (['grid', 'sheer', 'cores', 'sheer', 'fins'] as const)[look.glass]! : (['ribbon', 'sheer', 'cores', 'ribbon', 'fins'] as const)[look.glass]!);
    } else if (s.gallery && street && L > 8) {
      gallery(w, floors, fh, out, accent, white, glassTone, roll);
    } else {
      const bays = Math.floor((L - 0.7) / s.bay);
      const step = bays ? L / bays : 0;
      // A column of balconies repeats up the building, as real plans do.
      const columns = Array.from({ length: bays }, () => roll() < s.balconies * (street ? 1.25 : 0.6));
      const stair = street && look.strip >= 0 && bays > 2 ? Math.floor(look.strip * bays) : -1;
      if (stair >= 0) stairs(w, (stair + 0.5) * step, first * fh, floors, fh, Math.min(step * 0.42, 1.5), out, accent, white, glassTone, roll);
      if (look.framed && street) columns.forEach((on, k) => {
        if (!on || k === stair) return;
        const mid = (k + 0.5) * step, half = Math.min(step * 0.49, 2.05), deep = 1.35;
        for (const u of [mid - half, mid + half - 0.14]) out.trim.box(w, u, u + 0.14, Math.max(1, first) * fh - 0.1, b.h + 0.5, 0, deep, white, 'bu');
        out.trim.box(w, mid - half, mid + half, b.h + 0.36, b.h + 0.5, 0, deep, white, 'b');
      });
      for (let f = first; f < floors; f++) {
        const y = f * fh;
        if (s.bands && L > 1.2 && f > 0) out.fine.box(w, 0, L, y - 0.14, y + 0.08, 0, 0.1, s.bands ? white : wallColour, 'b');
        for (let k = 0; k < bays; k++) {
          if (k === stair) continue;
          const mid = (k + 0.5) * step;
          if (columns[k] && f > 0) balcony(w, mid, y, step, out, b.kind, accent, white, glassTone, roll);
          else window(w, mid, y, s, fh, out, accent, white, glassTone, roll, b.kind);
        }
      }
      if (b.kind === 'apartment' && bays > 2 && roll() < 0.5) {
        // A painted service shaft with pipes
        const at = (Math.floor(roll() * bays) + 0.02) * step;
        out.fine.bar(w.at(at, 0, 0.1), w.at(at, b.h, 0.1), 0.055, 0.055, 5, rgb('#d9d5cb'));
        out.fine.bar(w.at(at + 0.2, 0, 0.1), w.at(at + 0.2, b.h, 0.1), 0.045, 0.045, 5, rgb('#6b6762'));
      }
    }
    // Ground floor
    if (shopping) {
      shops += shopfronts(w, fh, out, signAt + shops, accent, roll);
    } else if (s.ground === 'parking' && L > 5) {
      stilts(w, fh, out, wallColour, white, hollow ? depth : 0, roofs, roll);
    } else if (s.ground === 'lobby' && L > 3) {
      lobby(w, fh, out, accent, white, w === front);
    } else if (s.metal && w === front && L > 5) {
      rolling(w, L / 2, Math.min(2.4, L * 0.3), Math.min(4, fh - 0.6), out, accent);
    } else if (w === front && L > 3) {
      door(w, L * 0.5, out, rgb(pick(DOORS, roll)), white);
    }
  }
  // The outside of an inner wall faces into the courtyard.
  for (const ring of b.courtyards ?? []) {
    for (const side of walls(ring) as Wall[]) {
      const end = side.length;
      out.wall.quad(side.at(end, down, 0), side.at(0, down, 0), side.at(0, b.h, 0), side.at(end, b.h, 0), shade(wallColour, 0.76));
    }
  }
  roof(b, out, roofs, floors, fh, wallColour, white, accent, s, roll);
  if (b.kind === 'worship') spire(b, out, accent, white);
  if (s.boundary && front.length > 5 && b.kind !== 'campus') boundary(front, b, out, wallColour, accent, roll);
  if (board && front.length > 4) {
    // The mapped name: high on tall buildings, above the ground floor on low ones.
    const tall = b.h > 16, h = Math.min(tall ? 2.6 : 1.15, (front.length * 0.8) / board.aspect), half = (h * board.aspect) / 2;
    const y = tall ? b.h + parapet - h - 0.3 : Math.min(b.h + parapet - h - 0.1, fh - h * 0.35), [mid, w] = [front.length / 2, tall ? 0.45 : 0.42];
    out.trim.box(front, mid - half - 0.08, mid + half + 0.08, y - 0.08, y + h + 0.08, 0, w - 0.03, rgb('#3a3d40'), 'b');
    out.name.quad(front.at(mid - half, y, w), front.at(mid + half, y, w), front.at(mid + half, y + h, w), front.at(mid - half, y + h, w), [1, 1, 1], board.uv);
  } else if (s.curtain || b.kind === 'hotel' || b.kind === 'hospital' || b.kind === 'shopping') {
    // A lit name board. It uses the generic sheet, not a company logo.
    const L = front.length;
    if (b.kind === 'shopping' && L > 9) {
      const y = Math.min(b.h - 2.4, fh * 1.35);
      out.sign.quad(front.at(L / 2 - 4, y, 0.32), front.at(L / 2 + 4, y, 0.32), front.at(L / 2 + 4, y + 1.35, 0.32), front.at(L / 2 - 4, y + 1.35, 0.32), [1, 1, 1], shopSign((signAt + 5) % 12));
    }
  }
}

function window(w: Wall, mid: number, y: number, s: Style, fh: number, out: BuildingMeshes, accent: RGB, white: RGB, glass: RGB, roll: () => number, kind: Kind): void {
  const [ww, wh, sill] = s.window;
  const [u0, u1, y0, y1] = [mid - ww / 2, mid + ww / 2, y + sill, Math.min(y + fh - 0.25, y + sill + wh)];
  const tone = shade(glass, 0.6 + roll() * 0.8);
  out.glass.quad(w.at(u0, y0, 0.03), w.at(u1, y0, 0.03), w.at(u1, y1, 0.03), w.at(u0, y1, 0.03), tone, lit(roll));
  const frame = kind === 'traditional' ? accent : roll() < 0.12 ? rgb('#5b4632') : white;
  const t = 0.07;
  // Frame and mullions stand proud, which gives the wall its depth.
  out.trim.box(w, u0 - t, u1 + t, y1, y1 + t, 0, 0.1, frame, 'b');
  out.trim.box(w, u0 - t, u0, y0, y1, 0, 0.1, frame, 'btu');
  out.trim.box(w, u1, u1 + t, y0, y1, 0, 0.1, frame, 'btu');
  out.trim.box(w, u0 - 0.12, u1 + 0.12, y0 - 0.1, y0, 0, 0.18, frame, 'b');
  const panes = ww > 2 ? 3 : 2;
  for (let k = 1; k < panes; k++) {
    const u = u0 + ((u1 - u0) * k) / panes;
    out.fine.box(w, u - 0.025, u + 0.025, y0, y1, 0.03, 0.07, frame, 'btu');
  }
  if (s.shade) {
    // Concrete sunshade, found on almost every building in the city
    const drop = kind === 'traditional' ? 0.18 : 0;
    out.trim.box(w, u0 - 0.22, u1 + 0.22, y1 + 0.12 - drop, y1 + 0.21 - drop, 0, 0.52, white, 'b');
  }
  if (kind === 'traditional') {
    for (const [a, b] of [[u0 - 0.5, u0 - 0.08], [u1 + 0.08, u1 + 0.5]] as const) out.trim.box(w, a, b, y0, y1, 0, 0.06, accent, 'b');
  } else if (['apartment', 'house', 'shop', 'mixed', 'school'].includes(kind) && roll() < 0.34) {
    // Security grille
    for (let k = 0; k < 6; k++) {
      const u = u0 + ((k + 0.5) * (u1 - u0)) / 6;
      out.fine.box(w, u - 0.012, u + 0.012, y0, y1, 0.13, 0.155, rgb('#3a3a3a'), 'btu');
    }
    out.fine.box(w, u0, u1, (y0 + y1) / 2 - 0.015, (y0 + y1) / 2 + 0.015, 0.13, 0.16, rgb('#3a3a3a'), 'b');
  }
  if (!['office', 'tower', 'campus', 'traditional', 'warehouse', 'worship'].includes(kind) && roll() < 0.24) aircon(w, u1 + 0.55, y0 - 0.1, out);
}

/** Outdoor unit on brackets */
function aircon(w: Wall, u: number, y: number, out: BuildingMeshes): void {
  if (u + 0.45 > w.length) return;
  const body = rgb('#d9d8d2');
  out.fine.box(w, u - 0.4, u + 0.4, y, y + 0.55, 0.08, 0.4, body, 'b');
  out.fine.box(w, u - 0.28, u + 0.12, y + 0.08, y + 0.48, 0.4, 0.41, rgb('#3e4144'), 'bltru');
  out.fine.box(w, u - 0.42, u + 0.42, y - 0.05, y, 0, 0.44, rgb('#6d5a48'), 'b');
}

function balcony(w: Wall, mid: number, y: number, step: number, out: BuildingMeshes, kind: Kind, accent: RGB, white: RGB, glass: RGB, roll: () => number): void {
  const clear = kind === 'luxury' || ((kind === 'highrise' || kind === 'duplex') && glass[0] < 0.05);
  const half = Math.min(step * 0.46, 1.9), deep = clear ? 1.6 : 1.15;
  out.trim.box(w, mid - half, mid + half, y - 0.16, y + 0.02, 0, deep, white, 'b');
  // Sliding door behind
  out.glass.quad(w.at(mid - half * 0.7, y + 0.05, 0.03), w.at(mid + half * 0.7, y + 0.05, 0.03), w.at(mid + half * 0.7, y + 2.15, 0.03), w.at(mid - half * 0.7, y + 2.15, 0.03), shade(glass, 0.5 + roll() * 0.6), lit(roll));
  out.trim.box(w, mid - half * 0.7 - 0.07, mid + half * 0.7 + 0.07, y + 2.15, y + 2.24, 0, 0.1, white, 'b');
  out.fine.box(w, mid - 0.03, mid + 0.03, y + 0.05, y + 2.15, 0.03, 0.08, white, 'btu');
  const top = y + 1.05;
  if (clear) {
    out.glass.quad(w.at(mid - half, y + 0.05, deep - 0.03), w.at(mid + half, y + 0.05, deep - 0.03), w.at(mid + half, top, deep - 0.03), w.at(mid - half, top, deep - 0.03), rgb('#5f7f86'), [0.1, 0, 0.1, 1]);
    out.trim.box(w, mid - half, mid + half, top, top + 0.06, deep - 0.08, deep, rgb('#b9bcbd'));
  } else if (roll() < 0.45) {
    // Solid painted front
    out.trim.box(w, mid - half, mid + half, y, top, deep - 0.1, deep, shade(accent, 0.95), 'u');
    out.trim.box(w, mid - half, mid - half + 0.1, y, top, 0, deep - 0.1, accent, 'bfu');
    out.trim.box(w, mid + half - 0.1, mid + half, y, top, 0, deep - 0.1, accent, 'bfu');
  } else {
    const steel = rgb('#2f3336');
    out.trim.box(w, mid - half, mid + half, top - 0.04, top, deep - 0.05, deep, steel);
    out.fine.box(w, mid - half, mid - half + 0.04, top - 0.04, top, 0, deep, steel, 'b');
    out.fine.box(w, mid + half - 0.04, mid + half, top - 0.04, top, 0, deep, steel, 'b');
    const bars = Math.round((half * 2) / 0.24);
    for (let k = 0; k <= bars; k++) {
      const u = mid - half + ((half * 2 - 0.02) * k) / bars;
      out.fine.box(w, u, u + 0.02, y, top - 0.04, deep - 0.035, deep - 0.015, steel, 'btu');
    }
  }
  if (roll() < 0.16) {
    // Plants along the rail
    for (let k = 0; k < 3; k++) {
      const u = mid - half * 0.7 + k * half * 0.6, tall = 0.25 + roll() * 0.35;
      out.fine.box(w, u, u + 0.24, y + 0.02, y + 0.26, deep - 0.42, deep - 0.18, rgb('#8a4b32'), 'u');
      out.fine.box(w, u - 0.06, u + 0.3, y + 0.26, y + 0.26 + tall, deep - 0.48, deep - 0.12, rgb(pick(['#47662f', '#5b7a3a', '#3c5a30'], roll)), 'u');
    }
  } else if (roll() < 0.3) {
    // Washing on the line
    for (let k = 0; k < 3; k++) {
      const u = mid - half * 0.6 + k * half * 0.45, c = rgb(pick(['#c94f4f', '#f1f1ec', '#3d6fa5', '#e0a93c', '#5a8f5c', '#9b5fa5'], roll));
      out.fine.box(w, u, u + 0.42, y + 1.2, y + 1.85, deep - 0.3, deep - 0.28, c, 'lrtu');
    }
  }
}

/** Glass wall in one of four patterns: fins on floor bands, strips between solid panels, glass from slab to slab, or glass between solid ends. */
function curtain(w: Wall, first: number, floors: number, fh: number, out: BuildingMeshes, glass: RGB, accent: RGB, wall: RGB, roll: () => number, pattern: Exclude<Facade, 'box'>): void {
  if (pattern === 'sheer') return sheer(w, first, floors, fh, out, glass, roll);
  const L = w.length, solid = pattern === 'cores' && L > 14 ? Math.min(7, L * 0.16) : 0.5;
  const [a, b] = [solid, L - solid], n = Math.max(1, Math.round((b - a) / 1.55)), step = (b - a) / n;
  const [low, high] = [first * fh, floors * fh], steel = rgb('#aeb4b7');
  const [sill, head] = pattern === 'ribbon' ? [1.15, 0.75] : pattern === 'fins' ? [0.75, 0.1] : [0.32, 0.06];
  for (let f = first; f < floors; f++) {
    const [y0, y1] = [f * fh + sill, (f + 1) * fh - head];
    for (let k = 0; k < n; k += 2) {
      const u1 = Math.min(b, a + (k + 2) * step);
      out.glass.quad(w.at(a + k * step, y0, 0.05), w.at(u1, y0, 0.05), w.at(u1, y1, 0.05), w.at(a + k * step, y1, 0.05), shade(glass, 0.75 + roll() * 0.5), lit(roll));
    }
    const band = pattern === 'ribbon' ? shade(wall, 1.04) : pattern === 'fins' ? shade(wall, 0.92) : shade(glass, 0.55);
    out.trim.box(w, a, b, f * fh - head, y0, 0, pattern === 'ribbon' ? 0.22 : pattern === 'fins' ? 0.16 : 0.07, band, 'b');
    // Slots in the solid ends
    if (solid > 2) for (const [u0, u1] of [[1, solid - 0.8], [b + 0.8, L - 1]] as const) if ((f + (u0 > 1 ? 1 : 0)) % 2 === 0) {
      out.glass.quad(w.at(u0, y0 + 1, 0.04), w.at(u1, y0 + 1, 0.04), w.at(u1, y0 + 1.7, 0.04), w.at(u0, y0 + 1.7, 0.04), shade(glass, 0.6), lit(roll));
    }
  }
  if (pattern === 'ribbon') {
    out.trim.box(w, a, b, high - 0.75, high, 0, 0.22, shade(wall, 1.04), 'b');
    for (let k = 2; k < n; k += 2) out.fine.box(w, a + k * step - 0.04, a + k * step + 0.04, low, high, 0.04, 0.12, steel, 'btu');
    return;
  }
  for (let k = 0; k <= n; k++) {
    const u = a + k * step, big = pattern === 'fins' ? k % 4 === 0 : k === 0 || k === n;
    (big ? out.trim : out.fine).box(w, u - (big ? 0.07 : 0.03), u + (big ? 0.07 : 0.03), low, high, 0, big ? 0.38 : 0.11, big ? accent : steel, 'btu');
  }
}

/** Smooth glass from top to bottom with thin joints, the usual front on newer towers here */
function sheer(w: Wall, first: number, floors: number, fh: number, out: BuildingMeshes, glass: RGB, roll: () => number): void {
  const L = w.length, n = Math.max(1, Math.round(L / 6)), step = L / n;
  for (let f = first; f < floors; f++) {
    const y = f * fh;
    for (let k = 0; k < n; k++) {
      // These seeds stand for a room without blinds, dark or lit at night.
      const seed = roll() < 0.42 ? 0.57 : 0.055;
      out.glass.quad(w.at(k * step, y + 0.7, 0.05), w.at((k + 1) * step, y + 0.7, 0.05), w.at((k + 1) * step, y + fh, 0.05), w.at(k * step, y + fh, 0.05), shade(glass, 0.93 + roll() * 0.14), [seed, 0, seed, 1]);
    }
    out.glass.quad(w.at(0, y, 0.05), w.at(L, y, 0.05), w.at(L, y + 0.7, 0.05), w.at(0, y + 0.7, 0.05), shade(glass, 0.72), [0.055, 0.4, 0.055, 0.6]);
    out.fine.box(w, 0, L, y + 0.68, y + 0.73, 0.05, 0.08, shade(glass, 0.5), 'blr');
  }
  for (let u = 0; u <= L + 0.01; u += L / Math.max(1, Math.round(L / 1.5))) out.fine.box(w, Math.max(0, u - 0.025), Math.min(L, u + 0.025), first * fh, floors * fh, 0.05, 0.09, shade(glass, 0.5), 'btu');
}

/** The stair column many blocks of flats show to the street, with a vent on every landing */
function stairs(w: Wall, mid: number, low: number, floors: number, fh: number, half: number, out: BuildingMeshes, accent: RGB, white: RGB, glass: RGB, roll: () => number): void {
  const high = floors * fh + 2.1;
  out.wall.box(w, mid - half, mid + half, low, high, 0, 0.45, accent, 'bu');
  out.trim.box(w, mid - half - 0.08, mid + half + 0.08, high, high + 0.12, -0.3, 0.55, white, 'b');
  for (let y = low + fh * 0.75; y < floors * fh; y += fh) {
    out.glass.quad(w.at(mid - half * 0.55, y, 0.47), w.at(mid + half * 0.55, y, 0.47), w.at(mid + half * 0.55, y + 0.95, 0.47), w.at(mid - half * 0.55, y + 0.95, 0.47), shade(glass, 0.8), lit(roll));
    for (let k = 1; k < 4; k++) out.fine.box(w, mid - half * 0.55, mid + half * 0.55, y + k * 0.24, y + k * 0.24 + 0.05, 0.47, 0.53, white, 'blr');
  }
}

/** Open corridors with railings, as on schools */
function gallery(w: Wall, floors: number, fh: number, out: BuildingMeshes, accent: RGB, white: RGB, glass: RGB, roll: () => number): void {
  const L = w.length, n = Math.max(2, Math.round(L / 3.4)), step = L / n, deep = 1.9;
  for (let f = 0; f < floors; f++) {
    const y = f * fh;
    out.wall.box(w, 0, L, y + fh - 0.35, y + fh, 0, deep, white, 'b');
    if (f) {
      out.trim.box(w, 0, L, y, y + 0.5, deep - 0.1, deep, accent, 'bu');
      out.fine.box(w, 0, L, y + 0.95, y + 1, deep - 0.08, deep - 0.02, rgb('#4a4e51'));
    }
    for (let k = 0; k < n; k++) {
      const u = k * step, door = k % 3 === 0;
      if (door) out.trim.box(w, u + 0.9, u + 1.95, y + 0.05, y + 2.2, 0, 0.07, shade(accent, 0.7), 'bu');
      else out.glass.quad(w.at(u + 0.7, y + 1, 0.03), w.at(u + step - 0.5, y + 1, 0.03), w.at(u + step - 0.5, y + 2.4, 0.03), w.at(u + 0.7, y + 2.4, 0.03), shade(glass, 0.7), lit(roll));
    }
  }
  for (let k = 0; k <= n; k++) out.trim.box(w, Math.min(L - 0.35, k * step), Math.min(L, k * step + 0.35), 0, floors * fh - 0.35, deep - 0.36, deep - 0.01, white, 'tu');
}

/** Parking decks: dark open floors behind low walls */
function decks(w: Wall, floors: number, fh: number, out: BuildingMeshes, white: RGB): void {
  for (let f = 0; f < floors; f++) {
    const y = f * fh;
    out.trim.quad(w.at(0.2, y + 1, 0.03), w.at(w.length - 0.2, y + 1, 0.03), w.at(w.length - 0.2, y + fh - 0.35, 0.03), w.at(0.2, y + fh - 0.35, 0.03), [0.03, 0.03, 0.032]);
    out.trim.box(w, 0, w.length, y, y + 1, 0, 0.14, shade(white, 0.8), 'b');
  }
  for (let u = 0; u < w.length; u += 6) out.trim.box(w, u, Math.min(w.length, u + 0.4), 0, floors * fh, 0, 0.18, shade(white, 0.7), 'bu');
}

/** Roof on columns over the pumps, and a small shop behind */
function canopy(b: Footprint, sides: readonly Wall[], out: BuildingMeshes, accent: RGB, white: RGB): void {
  const top = Math.max(4.8, Math.min(b.h, 6));
  for (const w of sides) {
    out.trim.quad(w.at(0, top, 0), w.at(w.length, top, 0), w.at(w.length, top + 0.45, 0), w.at(0, top + 0.45, 0), accent);
    out.trim.quad(w.at(0, top + 0.45, 0), w.at(w.length, top + 0.45, 0), w.at(w.length, top + 0.95, 0), w.at(0, top + 0.95, 0), white);
    if (w.length > 6) for (const u of [w.length * 0.2, w.length * 0.8]) out.trim.bar(w.at(u, 0, -2.2), w.at(u, top, -2.2), 0.2, 0.2, 8, white);
  }
  const shape = b.ring.map(([x, z]) => new THREE.Vector2(x, z)), up: V3[] = [], down: V3[] = [];
  for (const f of THREE.ShapeUtils.triangulateShape(shape, [])) {
    const [p, q, r] = f.map((i) => shape[i]!) as [THREE.Vector2, THREE.Vector2, THREE.Vector2];
    const flip = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) >= 0;
    for (const v of flip ? [p, r, q] : [p, q, r]) up.push([v.x, top + 0.95, v.y]);
    for (const v of flip ? [p, q, r] : [p, r, q]) down.push([v.x, top, v.y]);
  }
  out.trim.triangles(up, white);
  out.trim.triangles(down, shade(white, 0.75), [0, -1, 0]);
}

function rolling(w: Wall, mid: number, half: number, top: number, out: BuildingMeshes, colour: RGB): void {
  for (let y = 0.05; y < top - 0.05; y += 0.3) out.trim.box(w, mid - half, mid + half, y, Math.min(top, y + 0.24), 0, 0.08, colour, 'blr');
  out.trim.box(w, mid - half - 0.2, mid + half + 0.2, top, top + 0.35, 0, 0.3, shade(colour, 0.7), 'b');
}

/** A plain dome and finial. No particular faith or real building is copied. */
function spire(b: Footprint, out: BuildingMeshes, accent: RGB, white: RGB): void {
  const cx = b.ring.reduce((a, p) => a + p[0], 0) / b.ring.length, cz = b.ring.reduce((a, p) => a + p[1], 0) / b.ring.length;
  const r = Math.min(3.2, Math.min(...b.ring.map((p, i) => { const q = b.ring[(i + 1) % b.ring.length]!; return Math.hypot((p[0] + q[0]) / 2 - cx, (p[1] + q[1]) / 2 - cz); })) * 0.6);
  if (r < 0.8) return;
  let [y, last] = [b.h, r];
  out.trim.bar([cx, y, cz], [cx, y + r * 0.5, cz], r, r, 14, white);
  y += r * 0.5;
  for (let k = 1; k <= 6; k++) {
    const next = r * Math.cos((k / 6) * 1.5), rise = r * 1.1 * (Math.sin((k / 6) * 1.5) - Math.sin(((k - 1) / 6) * 1.5));
    out.trim.bar([cx, y, cz], [cx, y + rise, cz], last, next, 14, accent);
    [y, last] = [y + rise, next];
  }
  out.trim.bar([cx, y, cz], [cx, y + r * 0.5, cz], 0.09, 0.02, 6, rgb('#c9a54a'));
}

function shopfronts(w: Wall, fh: number, out: BuildingMeshes, sign: number, accent: RGB, roll: () => number): number {
  const L = w.length, n = Math.floor(L / 3.4);
  if (!n) return 0;
  const step = L / n, top = Math.min(2.6, fh - 0.9);
  for (let k = 0; k < n; k++) {
    const [u0, u1] = [k * step + 0.2, (k + 1) * step - 0.2];
    const open = roll() < 0.66;
    if (open) {
      out.glass.quad(w.at(u0, 0.15, 0.03), w.at(u1, 0.15, 0.03), w.at(u1, top, 0.03), w.at(u0, top, 0.03), rgb('#3b3a33'), [0.95, 0, 0.95, 1]);
      out.trim.box(w, (u0 + u1) / 2 - 0.04, (u0 + u1) / 2 + 0.04, 0.15, top, 0.02, 0.09, rgb('#8d9194'), 'btu');
      out.fine.box(w, u0 + 0.1, u0 + (u1 - u0) * 0.42, 0.15, 0.95, 0.1, 0.75, rgb(pick(['#8a6a44', '#b8b3a6', '#6c3b2a'], roll)), 'b');
    } else {
      // Rolled-down shutter
      const c = shade(rgb(pick(['#9aa0a3', '#7f9aa8', '#a8a294', '#5f7c6b'], roll)), 0.95);
      for (let y = 0.1; y < top - 0.05; y += 0.22) out.trim.box(w, u0, u1, y, Math.min(top, y + 0.17), 0, 0.07, c, 'blr');
    }
    out.trim.box(w, u0 - 0.2, u0, 0, top, 0, 0.12, accent, 'b');
    out.trim.box(w, u0 - 0.2, u1 + 0.2, top, top + 0.12, 0, 1.15, rgb('#c9c3b6'), 'b');
    const i = (sign + k) % 12;
    const [y0, y1] = [top + 0.16, top + 0.16 + Math.min(0.62, fh - top - 0.2)];
    out.sign.quad(w.at(u0, y0, 0.24), w.at(u1, y0, 0.24), w.at(u1, y1, 0.24), w.at(u0, y1, 0.24), [1, 1, 1], shopSign(i));
    out.trim.box(w, u0 - 0.04, u1 + 0.04, y0 - 0.04, y1 + 0.04, 0, 0.22, rgb('#3a3a3a'), 'b');
  }
  return n;
}

/** Open parking under the flats. depth is how far one can see in, or 0 for a flat dark panel. */
function stilts(w: Wall, fh: number, out: BuildingMeshes, wall: RGB, white: RGB, depth: number, roofs: RoofProp[], roll: () => number): void {
  const n = Math.max(1, Math.round(w.length / 4)), step = w.length / n, top = fh - 0.55;
  if (depth) {
    const [a, b] = [0.02, w.length - 0.02], dim = shade(wall, 0.2);
    out.wall.quad(w.at(a, 0.04, -depth), w.at(b, 0.04, -depth), w.at(b, top, -depth), w.at(a, top, -depth), dim);
    out.wall.quad(w.at(a, 0.04, 0), w.at(b, 0.04, 0), w.at(b, 0.04, -depth), w.at(a, 0.04, -depth), [0.13, 0.12, 0.105]);
    out.wall.quad(w.at(a, top, -depth), w.at(b, top, -depth), w.at(b, top, 0), w.at(a, top, 0), shade(wall, 0.12));
  }
  for (let k = 0; k <= n; k++) {
    const u = Math.min(w.length - 0.4, k * step);
    if (!depth && k < n) out.trim.quad(w.at(u + 0.3, 0.05, 0.07), w.at(u + step - 0.2, 0.05, 0.07), w.at(u + step - 0.2, top, 0.07), w.at(u + 0.3, top, 0.07), [0.018, 0.017, 0.016]);
    out.trim.box(w, u, u + 0.4, 0, fh - 0.5, depth ? -0.4 : 0, 0.12, shade(wall, 0.92), depth ? 'tu' : 'btu');
    // Residents' motorcycles
    if (depth > 2.2 && k < n && roll() < 0.3) {
      const [x, , z] = w.at(u + step * (0.4 + roll() * 0.3), 0, -1.25);
      roofs.push({ kind: 'moto', x, y: 0.05, z, turn: Math.atan2(w.n[0], w.n[1]) + (roll() < 0.5 ? 0 : Math.PI) + (roll() - 0.5) * 0.3, scale: 1 });
    }
  }
  out.trim.box(w, 0, w.length, top, fh - 0.1, 0, 0.18, white, 'b');
}

function lobby(w: Wall, fh: number, out: BuildingMeshes, accent: RGB, white: RGB, main: boolean): void {
  const L = w.length;
  out.glass.quad(w.at(0.6, 0.3, 0.05), w.at(L - 0.6, 0.3, 0.05), w.at(L - 0.6, fh - 0.7, 0.05), w.at(0.6, fh - 0.7, 0.05), rgb('#20303a'), [0.9, 0, 0.9, 1]);
  for (let u = 0.6; u <= L - 0.6; u += 2.6) out.trim.box(w, u - 0.05, u + 0.05, 0.3, fh - 0.7, 0, 0.14, rgb('#b8bcbe'), 'btu');
  out.trim.box(w, 0, L, fh - 0.7, fh - 0.15, 0, 0.22, white, 'b');
  if (!main || L < 8) return;
  // Entrance canopy, steps and columns
  const m = L / 2;
  out.trim.box(w, m - 4, m + 4, fh - 0.75, fh - 0.35, 0, 4.2, accent, 'b');
  for (const u of [m - 3.6, m + 3.6]) out.trim.box(w, u - 0.18, u + 0.18, 0, fh - 0.75, 3.6, 3.96, white, 'tu');
  for (let k = 0; k < 3; k++) out.wall.box(w, m - 3.4 - k * 0.3, m + 3.4 + k * 0.3, 0, 0.42 - k * 0.14, 0, 1.6 + k * 0.4, rgb('#b9b0a3'), 'bu');
}

function door(w: Wall, mid: number, out: BuildingMeshes, colour: RGB, white: RGB): void {
  out.trim.box(w, mid - 0.55, mid + 0.55, 0.3, 2.4, 0, 0.09, colour, 'bu');
  out.trim.box(w, mid - 0.7, mid + 0.7, 2.4, 2.52, 0, 0.14, white, 'b');
  out.trim.box(w, mid - 1.1, mid + 1.1, 2.7, 2.82, 0, 1.1, white, 'b');
  for (let k = 0; k < 2; k++) out.wall.box(w, mid - 0.9 - k * 0.15, mid + 0.9 + k * 0.15, 0, 0.3 - k * 0.15, 0, 0.6 + k * 0.35, rgb('#a59c90'), 'bu');
}

/** Bare columns, slabs, brick panels and scaffolding */
function frameOnly(w: Wall, floors: number, fh: number, out: BuildingMeshes, roll: () => number): void {
  const L = w.length, n = Math.max(1, Math.round(L / 4)), grey = rgb('#a19c92');
  for (let f = 0; f <= floors; f++) out.wall.box(w, 0, L, f * fh - 0.25, f * fh, -0.4, 0.15, grey, '');
  for (let k = 0; k <= n; k++) out.wall.box(w, (k * L) / n - 0.2, (k * L) / n + 0.2, 0, floors * fh + 0.9, -0.4, 0, shade(grey, 0.95), 'u');
  for (let f = 0; f < floors; f++) for (let k = 0; k < n; k++) {
    if (roll() > 0.42) continue;
    out.wall.quad(w.at((k * L) / n + 0.2, f * fh, -0.1), w.at(((k + 1) * L) / n - 0.2, f * fh, -0.1), w.at(((k + 1) * L) / n - 0.2, (f + 1) * fh - 0.25, -0.1), w.at((k * L) / n + 0.2, (f + 1) * fh - 0.25, -0.1), rgb('#a4573a'));
  }
  for (let u = 1; u < L; u += 2.4) out.fine.bar(w.at(u, 0, 1.1), w.at(u, floors * fh, 1.1), 0.05, 0.05, 5, rgb('#8d6b3c'));
  for (let f = 1; f <= floors; f++) out.fine.bar(w.at(0, f * fh - 1, 1.1), w.at(L, f * fh - 1, 1.1), 0.045, 0.045, 5, rgb('#94713f'));
}

function boundary(front: Wall, b: Footprint, out: BuildingMeshes, wall: RGB, accent: RGB, roll: () => number): void {
  // Only where there is clear room between the house and the street
  const [mx, , mz] = front.at(front.length / 2, 0, 0);
  const room = Math.hypot(b.street[0] - mx, b.street[1] - mz);
  if (room < 13 || front.length < 7) return;
  const L = front.length, w = 2.6, gate = Math.min(3.2, L * 0.4), at = L * (0.25 + roll() * 0.3);
  const c = shade(wall, 0.9);
  for (const [u0, u1] of [[0, at], [at + gate, L]] as const) {
    if (u1 - u0 < 0.5) continue;
    out.wall.box(front, u0, u1, -1.2, 1.45, w, w + 0.18, c, 'u');
    out.trim.box(front, u0 - 0.04, u1 + 0.04, 1.45, 1.55, w - 0.05, w + 0.23, rgb('#d8d2c5'), 'u');
  }
  for (const u of [at, at + gate]) out.trim.box(front, u - 0.2, u + 0.2, -1.2, 1.85, w - 0.1, w + 0.28, accent, 'u');
  for (let u = at + 0.3; u < at + gate - 0.2; u += 0.16) out.fine.box(front, u, u + 0.03, 0.12, 1.5, w + 0.06, w + 0.1, rgb('#22262a'), 'btu');
  out.fine.box(front, at + 0.2, at + gate - 0.2, 1.45, 1.52, w + 0.04, w + 0.12, rgb('#22262a'));
  out.fine.box(front, at + 0.2, at + gate - 0.2, 0.1, 0.17, w + 0.04, w + 0.12, rgb('#22262a'));
}

function roof(b: Footprint, out: BuildingMeshes, roofs: RoofProp[], floors: number, fh: number, wall: RGB, white: RGB, accent: RGB, s: Style, roll: () => number): void {
  const y = b.kind === 'construction' ? floors * fh : b.h;
  const shape = b.ring.map(([x, z]) => new THREE.Vector2(x, z));
  const holes = (b.courtyards ?? []).map(ring => ring.map(([x,z]) => new THREE.Vector2(x,z)));
  const faces = THREE.ShapeUtils.triangulateShape(shape, holes);
  const vertices = shape.concat(...holes);
  const pts: V3[] = [];
  for (const f of faces) {
    const [p, q, r] = f.map((i) => vertices[i!]!) as [THREE.Vector2, THREE.Vector2, THREE.Vector2];
    const up = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) < 0;
    for (const v of up ? [p, q, r] : [p, r, q]) pts.push([v.x, y, v.y]);
  }
  out.wall.triangles(pts, rgb(pick(['#b3aca0', '#a79f93', '#bdb7ab', '#9c6f55'], roll)));
  if (b.kind === 'construction' || s.metal || b.kind === 'worship') return;

  // Rooftop rooms and tanks go where they fit inside the outline.
  const inRing = (ring: Footprint["ring"], x: number, z: number) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[i]!, [bx, bz] = ring[j]!;
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
    }
    return hit;
  };
  const inside = (x: number, z: number) =>
    inRing(b.ring, x, z) && !b.courtyards?.some(ring => inRing(ring, x, z));
  const xs = b.ring.map((p) => p[0]), zs = b.ring.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const [e0, e1] = [b.ring[0]!, b.ring[1]!];
  const turn = Math.atan2(e1[0] - e0[0], e1[1] - e0[1]);
  const spot = (r: number) => {
    for (let k = 0; k < 24; k++) {
      const [x, z] = [x0 + roll() * (x1 - x0), z0 + roll() * (z1 - z0)];
      const clear = inside(x, z) && [0, 1, 2, 3, 4, 5, 6, 7].every((a) => inside(x + Math.cos(a * 0.785) * r, z + Math.sin(a * 0.785) * r));
      if (clear) return [x, z] as const;
    }
    return null;
  };
  const room = spot(2.9);
  if (room && b.kind !== 'shop') {
    // Stair head with a water tank on top
    const f = Frame.facing(room[0], y, room[1], turn);
    out.wall.box(f, -1.8, 1.8, 0, 2.5, -1.5, 1.5, wall, 'u');
    out.trim.box(f, -2, 2, 2.5, 2.65, -1.7, 1.7, white, '');
    out.trim.box(f, -0.45, 0.45, 0, 2.05, 1.5, 1.54, rgb('#4b3826'), 'bu');
    if (s.tanks) roofs.push({ kind: 'watertank', x: room[0], y: y + 2.65, z: room[1], turn, scale: 0.95 });
  }
  for (let k = 0; k < s.tanks; k++) {
    const p = spot(1.7);
    if (p) roofs.push({ kind: 'watertank', x: p[0], y, z: p[1], turn: turn + 1.57, scale: 0.8 + roll() * 0.35 });
  }
  const big = (x1 - x0) * (z1 - z0) > 500;
  for (let k = 0; k < (big ? 6 : 1); k++) {
    const p = spot(1.6);
    if (!p) continue;
    const f = Frame.facing(p[0], y, p[1], turn);
    if (big) {
      // Cooling plant
      out.trim.box(f, -1.3, 1.3, 0.2, 1.7, -0.9, 0.9, rgb('#b5b9ba'), 'u');
      out.fine.box(f, -0.9, 0.9, 1.7, 1.75, -0.6, 0.6, rgb('#3c4043'), 'u');
    } else if (roll() < 0.6) {
      // Solar water heater
      const c = rgb('#1b2733');
      out.trim.quad(f.at(-0.9, 0.3, 0.8), f.at(0.9, 0.3, 0.8), f.at(0.9, 1.3, -0.5), f.at(-0.9, 1.3, -0.5), c);
      out.trim.bar(f.at(-1, 1.4, -0.55), f.at(1, 1.4, -0.55), 0.22, 0.22, 8, rgb('#d9dcdd'));
    }
  }
  extras(b, y, turn, big, out, spot, white, roll);
  if (big && (b.kind === 'hotel' || b.kind === 'office' || b.kind === 'tower') && accent) {
    const p = spot(1);
    if (p) out.fine.bar([p[0], y, p[1]], [p[0], y + 6, p[1]], 0.07, 0.03, 5, rgb('#b33a2e'));
  }
}

/** What people add on top: sheet roofs, solar panels, dishes, and columns left ready for another floor */
function extras(b: Footprint, y: number, turn: number, big: boolean, out: BuildingMeshes, spot: (r: number) => readonly [number, number] | null, white: RGB, roll: () => number): void {
  const homes = ['apartment', 'house', 'mixed', 'shop', 'duplex', 'traditional', 'restaurant', 'cafe'].includes(b.kind);
  if (homes && roll() < 0.24) {
    const r = 2.6 + roll() * 1.4, p = spot(r * 1.2);
    if (p) {
      const f = Frame.facing(p[0], y, p[1], turn), c = rgb(pick(['#4f7f9c', '#5f8a6a', '#9aa4a8', '#8f5a45'], roll));
      for (const [u, w] of [[-r, -r * 0.7], [r, -r * 0.7], [-r, r * 0.7], [r, r * 0.7]] as const) out.fine.bar(f.at(u * 0.95, 0, w * 0.95), f.at(u * 0.95, 2.5, w * 0.95), 0.05, 0.05, 5, rgb('#5a5f62'));
      const [a, q, d, e] = [f.at(-r, 2.45, r * 0.75), f.at(r, 2.45, r * 0.75), f.at(r, 2.9, -r * 0.75), f.at(-r, 2.9, -r * 0.75)];
      out.trim.quad(a, q, d, e, c);
      out.trim.quad(e, d, q, a, shade(c, 0.5));
    }
  }
  if (homes && b.h < 11 && roll() < 0.3) {
    // Bare column ends wait at the corners for the next storey.
    for (const [x, z] of b.ring) {
      const cx = b.ring.reduce((a, p) => a + p[0], 0) / b.ring.length, cz = b.ring.reduce((a, p) => a + p[1], 0) / b.ring.length, l = Math.hypot(cx - x, cz - z) || 1;
      const [px, pz] = [x + ((cx - x) / l) * 0.5, z + ((cz - z) / l) * 0.5];
      out.fine.box(Frame.facing(px, y, pz, turn), -0.15, 0.15, 0, 1.5, -0.15, 0.15, rgb('#a39d92'), 'u');
      for (const [i, k] of [[-0.1, -0.1], [0.1, 0.1], [-0.1, 0.1], [0.1, -0.1]] as const) out.fine.bar([px + i, y + 1.5, pz + k], [px + i, y + 2.1, pz + k], 0.012, 0.012, 3, rgb('#6d4a36'));
    }
  }
  if (big && roll() < 0.4) for (let k = 0; k < 5; k++) {
    const p = spot(2.4);
    if (!p) continue;
    const f = Frame.facing(p[0], y, p[1], 0); // Panels face south.
    out.trim.quad(f.at(-2.2, 0.35, 0.9), f.at(2.2, 0.35, 0.9), f.at(2.2, 0.95, -0.8), f.at(-2.2, 0.95, -0.8), rgb('#17263a'));
    out.fine.quad(f.at(2.2, 0.35, 0.88), f.at(-2.2, 0.35, 0.88), f.at(-2.2, 0.95, -0.82), f.at(2.2, 0.95, -0.82), rgb('#8b9093'));
    for (const u of [-2, 2]) out.fine.bar(f.at(u, 0, -0.75), f.at(u, 0.95, -0.75), 0.03, 0.03, 4, rgb('#8b9093'));
  }
  if (homes && roll() < 0.4) {
    const p = spot(0.8);
    if (p) {
      out.fine.bar([p[0], y, p[1]], [p[0], y + 0.9, p[1]], 0.03, 0.03, 4, rgb('#777c80'));
      out.fine.bar([p[0], y + 0.95, p[1]], [p[0] + 0.12, y + 1.02, p[1] + 0.16], 0.4, 0.06, 10, white);
    }
  }
}
