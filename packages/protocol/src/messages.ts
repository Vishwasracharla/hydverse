import type { SkyChoice } from './sky';
import type { PlayerInput, PlayerState, VehicleKind, VehicleState } from '@hydverse/sim';

export const PROTOCOL_VERSION = 1;
export const ROOM_NAME = 'bridge';
export const TICK_RATE = 60;
/** The server sends a snapshot every third step, 20 times a second. */
export const SNAPSHOT_EVERY = 3;
export const MAX_PLAYERS = 8;
/** How long a seat and avatar are kept for someone who lost their connection. */
export const RECONNECT_SECONDS = 20;
export const NAME_LENGTH = 20;

/** Server refusals. Codes are sent to the client with a readable message. */
export const REFUSED = { version: 4501, invite: 4502, busy: 4503 } as const;
/** Close codes that end a visit for good */
export const CLOSED = { rubbish: 4400, removed: 4401, restart: 4001 } as const;

/** The people a player can look like, in the order of the character file */
export const LOOKS = ['Shirt and cap', 'Hoodie', 'Office wear', 'Blue shirt', 'Kurta', 'Cardigan', 'Headscarf', 'Abaya'] as const;
export const cleanLook = (look: unknown): number => (Number.isInteger(look) && (look as number) >= 0 && (look as number) < LOOKS.length ? (look as number) : 0);

export interface JoinRequest {
  name: string;
  look?: number;
  protocol: number;
  /** Hash of the shared simulation and protocol source. Prediction needs both sides to match. */
  sim: string;
  mapHash: string;
}

/** seq, forward, turn, button bits, camera heading */
export type InputFrame = [seq: number, forward: number, turn: number, buttons: number, yaw: number];
export const MAX_FRAMES_PER_MESSAGE = 12;

const BUTTONS = ['space', 'sprint', 'interact', 'ride', 'recover'] as const;

export function packInput(seq: number, i: PlayerInput): InputFrame {
  return [seq, i.forward, i.turn, BUTTONS.reduce((bits, b, k) => bits | (i[b] ? 1 << k : 0), 0), Math.round(i.yaw * 1e4) / 1e4];
}

export function unpackInput([, forward, turn, bits, yaw]: InputFrame): PlayerInput {
  const on = (k: number) => (bits & (1 << k)) !== 0;
  return { forward, turn, yaw, space: on(0), sprint: on(1), interact: on(2), ride: on(3), recover: on(4) };
}

/** Accepts only well-formed input. Returns null for anything else. */
export function parseInput(message: unknown): InputFrame[] | null {
  if (!Array.isArray(message) || message.length === 0 || message.length > MAX_FRAMES_PER_MESSAGE) return null;
  for (const f of message as unknown[]) {
    if (!Array.isArray(f) || f.length !== 5 || !f.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    const [seq, forward, turn, buttons, yaw] = f as InputFrame;
    if (!Number.isInteger(seq) || seq < 1 || seq > 2 ** 40) return null;
    if (Math.abs(forward) > 1 || Math.abs(turn) > 1 || Math.abs(yaw) > 1e4) return null;
    if (!Number.isInteger(buttons) || buttons < 0 || buttons >= 1 << BUTTONS.length) return null;
  }
  return message as InputFrame[];
}

export function cleanName(name: unknown): string {
  const text = typeof name === 'string' ? name.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim() : '';
  return [...text].slice(0, NAME_LENGTH).join('') || 'Guest';
}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
/** 40 random bits. The letters leave out 0, 1, I and O, which are easy to misread. */
export function makeCode(random: Uint8Array): string {
  return Array.from(random.subarray(0, CODE_LENGTH), (b) => CODE_LETTERS[b % 32]).join('');
}
/** Reads a code from typed text or a pasted invite link. */
export function parseCode(text: string): string | null {
  const from = /[?&]join=([^&#\s]+)/.exec(text)?.[1] ?? text;
  const code = from.toUpperCase().replace(/[\s-]/g, '');
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_LETTERS.includes(c)) ? code : null;
}

export interface RosterEntry {
  id: string;
  name: string;
  /** Which of LOOKS they chose */
  look: number;
  host: boolean;
  /** Lost connection and may still return */
  away: boolean;
}

/** Where the host wants everyone to meet next */
export interface Ride {
  x: number;
  y: number;
  z: number;
  name: string;
  /** Everyone who has reached it */
  arrived: string[];
}
export const ARRIVE_METRES = 20;

/** Host choices, sent whenever they change */
export interface RoomState {
  /** False when new people cannot join, even with the code */
  open: boolean;
  ride: Ride | null;
  /** Null until the host has chosen */
  sky: SkyChoice | null;
}

export interface Welcome extends RoomState {
  id: string;
  code: string;
  expiresAt: number;
  build: string;
  vehicles: { kind: VehicleKind; state: VehicleState }[];
  roster: RosterEntry[];
  /** False when this server has no voice */
  voice: boolean;
}

/** Seat is -1 on foot, otherwise vehicle index * 2, plus 1 for the passenger. */
export type PlayerRow = [id: string, seat: number, ...PlayerState];
export type VehicleRow = [index: number, ...VehicleState];

export interface Snapshot {
  tick: number;
  /** Last input from this client that the server has used */
  ack: number;
  players: PlayerRow[];
  /** Only vehicles that changed. The rest are where they were. */
  vehicles: VehicleRow[];
}

const round = (n: number, places: number) => Math.round(n * places) / places;
export const roundPlayer = (s: PlayerState): PlayerState =>
  [round(s[0], 1e3), round(s[1], 1e3), round(s[2], 1e3), round(s[3], 1e3), round(s[4], 1e3), s[5], round(s[6], 100)];
export const roundVehicle = (s: VehicleState): VehicleState =>
  s.map((n, i) => (i >= 3 && i < 7 ? round(n, 1e5) : round(n, 1e3))) as VehicleState;
