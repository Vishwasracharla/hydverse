import * as THREE from 'three';
import type { NamePlace } from './names';
import { Frame, Mesher, dice, rgb, shade, type RGB, type V3 } from './mesher';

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
}
export type Kind =
  | 'office' | 'apartment' | 'house' | 'shopping' | 'shop' | 'restaurant' | 'luxury' | 'construction' | 'hospital' | 'hotel' | 'traditional' | 'campus';

export interface BuildingMeshes {
  wall: Mesher;
  glass: Mesher;
  trim: Mesher;
  sign: Mesher;
  /** Small parts, hidden from far away */
  fine: Mesher;
}
export type RoofProp = { kind: 'watertank'; x: number; y: number; z: number; turn: number; scale: number };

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
  curtain?: boolean;
  tanks: number;
  boundary?: boolean;
}
const STYLES: Record<Kind, Style> = {
  office: { floor: 3.9, bay: 1.5, window: [1.4, 2.9, 0.7], walls: ['#c9ccd0', '#aab3ba', '#d8d3c8', '#8f9aa3'], accents: ['#e8e8e6', '#39424a'], ground: 'lobby', balconies: 0, shade: false, bands: true, curtain: true, tanks: 1 },
  campus: { floor: 4.1, bay: 3, window: [2.7, 2.1, 1], walls: ['#e2dccd', '#d2d6d8', '#c4b49c'], accents: ['#7b8a92', '#b5573a'], ground: 'lobby', balconies: 0, shade: true, bands: true, tanks: 1, boundary: true },
  luxury: { floor: 3.4, bay: 4.2, window: [2.6, 2.3, 0.3], walls: ['#efe7da', '#e6d8c4', '#dfe1df'], accents: ['#8a5a3c', '#5b6970', '#b08d62'], ground: 'lobby', balconies: 0.62, shade: false, bands: true, tanks: 2, boundary: true },
  apartment: { floor: 3.1, bay: 3.5, window: [1.5, 1.35, 0.95], walls: ['#ecd9b4', '#e9c9a8', '#d7dfcf', '#f0e3cf', '#d9b9a0', '#c9d6dc', '#eec6b0', '#e4d596'], accents: ['#9c4a32', '#7f6a55', '#ffffff', '#5d7d78', '#b3803e'], ground: 'parking', balconies: 0.45, shade: true, bands: true, tanks: 2, boundary: true },
  house: { floor: 3.1, bay: 3.3, window: [1.4, 1.35, 0.9], walls: ['#f2d8a7', '#e8b9a0', '#cfe0d2', '#f3ead6', '#c9cfe6', '#f0c987', '#e2a48b'], accents: ['#a6402f', '#ffffff', '#6d4c33', '#3f7470'], ground: 'plain', balconies: 0.4, shade: true, bands: true, tanks: 1, boundary: true },
  traditional: { floor: 3.4, bay: 3.1, window: [1.05, 1.75, 0.7], walls: ['#efe4cb', '#d9c39b', '#e7cfae', '#cdd3bd'], accents: ['#2f6b5a', '#6d3b22', '#28577a'], ground: 'plain', balconies: 0.2, shade: true, bands: false, tanks: 1, boundary: true },
  shopping: { floor: 4.2, bay: 4.4, window: [3.6, 2.6, 0.6], walls: ['#d8d2c6', '#c5cad0', '#e4dccb'], accents: ['#c0392b', '#1f5f8b', '#c78a1c'], ground: 'shops', balconies: 0, shade: false, bands: true, tanks: 1 },
  shop: { floor: 3.4, bay: 3.2, window: [1.4, 1.2, 1], walls: ['#e6d3b1', '#cfd8c8', '#e2bfa5', '#d6dbe0'], accents: ['#8c2f1c', '#22577a', '#3f6b35'], ground: 'shops', balconies: 0, shade: true, bands: false, tanks: 1 },
  restaurant: { floor: 3.5, bay: 3.6, window: [2.6, 1.8, 0.6], walls: ['#d9b38c', '#c98f65', '#e7d9c1'], accents: ['#7a1f1f', '#274b38'], ground: 'shops', balconies: 0.3, shade: true, bands: true, tanks: 1 },
  hospital: { floor: 3.7, bay: 3.2, window: [2.2, 1.6, 0.9], walls: ['#f1f3f3', '#dfeaec'], accents: ['#1a8f8f', '#c62828'], ground: 'lobby', balconies: 0, shade: true, bands: true, tanks: 2 },
  hotel: { floor: 3.4, bay: 3.6, window: [2.1, 1.9, 0.5], walls: ['#d8c3a0', '#cbb191', '#e9e0d0'], accents: ['#6a2f1b', '#8d6a3b'], ground: 'lobby', balconies: 0.25, shade: false, bands: true, tanks: 2 },
  construction: { floor: 3.3, bay: 4.5, window: [0, 0, 0], walls: ['#b0aba2', '#a9a397'], accents: ['#8f6a3a'], ground: 'plain', balconies: 0, shade: false, bands: false, tanks: 0 },
};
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
  const wallColour = marked ?? shade(rgb(pick(s.walls, roll)), 0.86 + roll() * 0.16);
  const accent = rgb(pick(s.accents, roll));
  const white = rgb('#e9e4da');
  const glassTone = rgb(pick(GLASS, roll));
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

  for (const w of sides) {
    const L = w.length;
    const street = w === front || (facing(w) > 0.5 && L > 6);
    if (b.kind === 'construction') {
      out.wall.quad(w.at(0, down, -0.02), w.at(L, down, -0.02), w.at(L, 0, -0.02), w.at(0, 0, -0.02), rgb('#8f897f'));
      frameOnly(w, floors, fh, out, roll);
      continue;
    }
    // Plinth, wall and parapet
    out.wall.quad(w.at(0, 0, 0), w.at(L, 0, 0), w.at(L, b.h + parapet, 0), w.at(0, b.h + parapet, 0), wallColour);
    out.wall.quad(w.at(0, down, 0), w.at(L, down, 0), w.at(L, 0, 0), w.at(0, 0, 0), shade(wallColour, 0.55));
    out.wall.quad(w.at(L, b.h, -0.2), w.at(0, b.h, -0.2), w.at(0, b.h + parapet, -0.2), w.at(L, b.h + parapet, -0.2), shade(wallColour, 0.8));
    out.wall.quad(w.at(0, b.h + parapet, 0), w.at(L, b.h + parapet, 0), w.at(L, b.h + parapet, -0.2), w.at(0, b.h + parapet, -0.2), white);
    if (L > 1) out.wall.box(w, 0, L, 0, 0.5, 0, 0.06, shade(wallColour, 0.55), 'bu');
    if (L > 1 && s.ground !== 'shops') out.fine.box(w, 0, L, b.h + parapet - 0.12, b.h + parapet, 0, 0.09, white, 'b');

    // Shop walls away from the street get ordinary windows, so they are not blank.
    const first = s.ground === 'plain' || (s.ground === 'shops' && !street) ? 0 : 1;
    if (s.curtain && L > 3) {
      curtain(w, first, floors, fh, out, glassTone, accent, wallColour, roll);
    } else {
      const bays = Math.floor((L - 0.7) / s.bay);
      const step = bays ? L / bays : 0;
      // A column of balconies repeats up the building, as real plans do.
      const columns = Array.from({ length: bays }, () => roll() < s.balconies * (street ? 1.25 : 0.6));
      for (let f = first; f < floors; f++) {
        const y = f * fh;
        if (s.bands && L > 1.2 && f > 0) out.fine.box(w, 0, L, y - 0.14, y + 0.08, 0, 0.1, s.bands ? white : wallColour, 'b');
        for (let k = 0; k < bays; k++) {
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
    if ((street && s.ground === 'shops') || (street && s.ground === 'parking' && b.kind === 'apartment' && b.seed % 3 === 0)) {
      shops += shopfronts(w, fh, out, signAt + shops, accent, roll);
    } else if (s.ground === 'parking' && L > 5) {
      stilts(w, fh, out, wallColour, white);
    } else if (s.ground === 'lobby' && L > 3) {
      lobby(w, fh, out, accent, white, w === front);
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
  } else if ((kind === 'apartment' || kind === 'house' || kind === 'shop') && roll() < 0.34) {
    // Security grille
    for (let k = 0; k < 6; k++) {
      const u = u0 + ((k + 0.5) * (u1 - u0)) / 6;
      out.fine.box(w, u - 0.012, u + 0.012, y0, y1, 0.13, 0.155, rgb('#3a3a3a'), 'btu');
    }
    out.fine.box(w, u0, u1, (y0 + y1) / 2 - 0.015, (y0 + y1) / 2 + 0.015, 0.13, 0.16, rgb('#3a3a3a'), 'b');
  }
  if (kind !== 'office' && kind !== 'campus' && kind !== 'traditional' && roll() < 0.24) aircon(w, u1 + 0.55, y0 - 0.1, out);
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
  const half = Math.min(step * 0.46, 1.9), deep = kind === 'luxury' ? 1.6 : 1.15;
  out.trim.box(w, mid - half, mid + half, y - 0.16, y + 0.02, 0, deep, white, 'b');
  // Sliding door behind
  out.glass.quad(w.at(mid - half * 0.7, y + 0.05, 0.03), w.at(mid + half * 0.7, y + 0.05, 0.03), w.at(mid + half * 0.7, y + 2.15, 0.03), w.at(mid - half * 0.7, y + 2.15, 0.03), shade(glass, 0.5 + roll() * 0.6), lit(roll));
  out.trim.box(w, mid - half * 0.7 - 0.07, mid + half * 0.7 + 0.07, y + 2.15, y + 2.24, 0, 0.1, white, 'b');
  out.fine.box(w, mid - 0.03, mid + 0.03, y + 0.05, y + 2.15, 0.03, 0.08, white, 'btu');
  const top = y + 1.05;
  if (kind === 'luxury') {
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
  if (roll() < 0.3) {
    // Washing on the line
    for (let k = 0; k < 3; k++) {
      const u = mid - half * 0.6 + k * half * 0.45, c = rgb(pick(['#c94f4f', '#f1f1ec', '#3d6fa5', '#e0a93c', '#5a8f5c', '#9b5fa5'], roll));
      out.fine.box(w, u, u + 0.42, y + 1.2, y + 1.85, deep - 0.3, deep - 0.28, c, 'lrtu');
    }
  }
}

/** Glass wall with fins and floor bands */
function curtain(w: Wall, first: number, floors: number, fh: number, out: BuildingMeshes, glass: RGB, accent: RGB, wall: RGB, roll: () => number): void {
  const L = w.length, [a, b] = [0.5, L - 0.5];
  const n = Math.max(1, Math.round((b - a) / 1.55)), step = (b - a) / n;
  for (let f = first; f < floors; f++) {
    const [y0, y1] = [f * fh + 0.75, (f + 1) * fh - 0.1];
    for (let k = 0; k < n; k += 2) {
      const u1 = Math.min(b, a + (k + 2) * step);
      out.glass.quad(w.at(a + k * step, y0, 0.05), w.at(u1, y0, 0.05), w.at(u1, y1, 0.05), w.at(a + k * step, y1, 0.05), shade(glass, 0.75 + roll() * 0.5), lit(roll));
    }
    out.trim.box(w, a, b, f * fh - 0.1, y0, 0, 0.16, shade(wall, 0.92), 'b');
  }
  const [low, high] = [first * fh, floors * fh];
  for (let k = 0; k <= n; k++) {
    const u = a + k * step, big = k % 4 === 0;
    (big ? out.trim : out.fine).box(w, u - (big ? 0.07 : 0.03), u + (big ? 0.07 : 0.03), low, high, 0, big ? 0.38 : 0.13, big ? accent : rgb('#aeb4b7'), 'btu');
  }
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

/** Open parking under the flats */
function stilts(w: Wall, fh: number, out: BuildingMeshes, wall: RGB, white: RGB): void {
  const n = Math.max(1, Math.round(w.length / 4)), step = w.length / n;
  for (let k = 0; k < n; k++) {
    const [u0, u1] = [k * step + 0.25, (k + 1) * step - 0.25];
    out.trim.quad(w.at(u0, 0.05, 0.07), w.at(u1, 0.05, 0.07), w.at(u1, fh - 0.55, 0.07), w.at(u0, fh - 0.55, 0.07), [0.018, 0.017, 0.016]);
    out.trim.box(w, u0 - 0.5, u0, 0, fh - 0.5, 0, 0.18, shade(wall, 0.92), 'b');
  }
  out.trim.box(w, 0, w.length, fh - 0.55, fh - 0.1, 0, 0.18, white, 'b');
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
  if (b.kind === 'construction') return;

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
  if (big && (b.kind === 'hotel' || b.kind === 'office') && accent) {
    const p = spot(1);
    if (p) out.fine.bar([p[0], y, p[1]], [p[0], y + 6, p[1]], 0.07, 0.03, 5, rgb('#b33a2e'));
  }
}
