import { arrival, type GameSim, type Player, type PlayerInput, type PlayerState, type RoutePoint, type VehicleState } from '@hydverse/sim';
import { TICK_RATE, packInput, type InputFrame, type Snapshot, type Welcome } from './messages';

const STEP_MS = 1000 / TICK_RATE;
/** Others are drawn this far in the past, so there are usually two snapshots to blend between. */
export const VIEW_DELAY_MS = 110;
const COAST_MS = 120;
const SEND_EVERY = 2;
const HISTORY_MS = 1000;
/** Prediction this close to the server is left alone. */
const CLOSE = 0.03;
const TELEPORT = 3;

interface Sample<T> { tick: number; state: T }

/** Blends two samples around a tick, coasting briefly when the newest is late. */
function sampleAt<T extends number[]>(history: Sample<T>[], tick: number, blend: (a: T, b: T, t: number) => T): T | null {
  if (!history.length) return null;
  if (tick <= history[0]!.tick) return history[0]!.state;
  for (let i = history.length - 1; i > 0; i--) {
    const a = history[i - 1]!;
    const b = history[i]!;
    if (tick < a.tick) continue;
    if (Math.hypot(b.state[0]! - a.state[0]!, b.state[2]! - a.state[2]!) > 6) return tick < b.tick ? a.state : b.state;
    const most = 1 + COAST_MS / STEP_MS / (b.tick - a.tick);
    return blend(a.state, b.state, Math.min(most, (tick - a.tick) / (b.tick - a.tick)));
  }
  return history.at(-1)!.state;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const blendVehicle = (a: VehicleState, b: VehicleState, t: number): VehicleState => {
  const out = a.map((n, i) => mix(n, b[i]!, t)) as VehicleState;
  // Opposite signs describe the same rotation. Blend the short way.
  const sign = a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6] < 0 ? -1 : 1;
  for (let i = 3; i < 7; i++) out[i] = mix(a[i]!, b[i]! * sign, t);
  const length = Math.hypot(out[3], out[4], out[5], out[6]) || 1;
  for (let i = 3; i < 7; i++) out[i]! /= length;
  return out;
};
const blendPlayer = (a: PlayerState, b: PlayerState, t: number): PlayerState => {
  const out = a.map((n, i) => mix(n, b[i]!, t)) as PlayerState;
  out[3] = a[3] + Math.atan2(Math.sin(b[3] - a[3]), Math.cos(b[3] - a[3])) * t;
  out[5] = b[5];
  return out;
};

/** A client's copy of a room. Predicts this player at once and corrects against the server. */
export class NetSession {
  readonly me: Player;
  /** Shrinking offset that hides a correction. Add it to the drawn position. */
  readonly correction = { x: 0, y: 0, z: 0 };
  /** Round trip including server queueing, smoothed, in milliseconds */
  latency = 0;
  corrections = 0;
  private seq = 0;
  private pending: { seq: number; at: number; input: PlayerInput; after: number[] }[] = [];
  private outbox: InputFrame[] = [];
  private readonly people = new Map<string, Sample<PlayerState>[]>();
  private readonly machines: Sample<VehicleState>[][];
  private clock: { at: number; offset: number }[] = [];
  private started = false;

  constructor(
    readonly sim: GameSim,
    private readonly route: readonly RoutePoint[],
    welcome: Welcome,
    private readonly send: (frames: InputFrame[]) => void,
  ) {
    welcome.vehicles.forEach(({ kind, state }, i) => {
      const v = sim.addVehicle(`${kind}-${i}`, kind, { x: state[0], y: state[1], z: state[2], heading: 0 });
      v.setRemote(true);
      v.apply(state);
    });
    this.machines = welcome.vehicles.map(({ state }) => [{ tick: 0, state }]);
    sim.focus = welcome.id;
    this.me = sim.addPlayer(welcome.id, arrival(route, 0));
  }

  /** After a reconnection the server has forgotten old input. */
  resume(welcome: Welcome): void {
    // Snapshots only list changes, so take every vehicle again.
    welcome.vehicles.forEach(({ state }, i) => (this.machines[i] = [{ tick: 0, state }]));
    this.seq = 0;
    this.pending = [];
    this.outbox = [];
    this.clock = [];
    this.started = false;
  }

  /** Advances one step. Does nothing until the first snapshot places the player. */
  step(input: PlayerInput, now: number): void {
    if (!this.started) return;
    this.placeOthers(now);
    this.seq++;
    this.sim.stepLocal(this.me.id, input);
    this.pending.push({ seq: this.seq, at: now, input, after: this.controlled() });
    // A long outage would otherwise leave thousands of steps to replay.
    if (this.pending.length > 120) this.pending.shift();
    this.outbox.push(packInput(this.seq, input));
    if (this.outbox.length >= SEND_EVERY) {
      this.send(this.outbox);
      this.outbox = [];
    }
    for (const k of ['x', 'y', 'z'] as const) this.correction[k] *= 0.88;
  }

  private viewTick(now: number): number {
    // The smallest offset belongs to the snapshot that arrived fastest.
    const offset = Math.min(...this.clock.map((c) => c.offset));
    return (now - offset - VIEW_DELAY_MS) / STEP_MS;
  }

  private placeOthers(now: number): void {
    const tick = this.viewTick(now);
    this.sim.vehicles.forEach((v, i) => {
      if (!v.remote) return;
      const s = sampleAt(this.machines[i]!, tick, blendVehicle);
      if (s) v.apply(s);
    });
    for (const [id, history] of this.people) {
      const p = this.sim.players.get(id);
      if (!p || p === this.me) continue;
      const s = sampleAt(history, tick, blendPlayer);
      if (s) p.apply(s);
    }
  }

  private controlled(): number[] {
    const seat = this.me.seat;
    return seat ? (seat.name === 'driver' ? seat.vehicle.state() : []) : this.me.state();
  }

  receive(s: Snapshot, now: number): void {
    this.clock.push({ at: now, offset: now - s.tick * STEP_MS });
    this.clock = this.clock.filter((c) => now - c.at < 3000);
    const oldest = s.tick - HISTORY_MS / STEP_MS;

    const changed = new Map(s.vehicles.map(([i, ...state]) => [i, state as VehicleState]));
    this.machines.forEach((history, i) => {
      history.push({ tick: s.tick, state: changed.get(i) ?? history.at(-1)!.state });
      while (history.length > 2 && history[1]!.tick < oldest) history.shift();
    });

    const present = new Set(s.players.map((p) => p[0]));
    for (const id of [...this.sim.players.keys()]) {
      if (present.has(id) || id === this.me.id) continue;
      this.sim.removePlayer(id);
      this.people.delete(id);
    }
    let seatChanged = false;
    let mine: PlayerState | null = null;
    for (const [id, seat, ...state] of s.players) {
      const p = this.sim.players.get(id) ?? this.sim.addPlayer(id, arrival(this.route, 0));
      const wanted = seat < 0 ? null : { vehicle: this.sim.vehicles[seat >> 1]!, name: seat & 1 ? ('passenger' as const) : ('driver' as const) };
      if (p === this.me) {
        mine = state;
        seatChanged = p.seat?.vehicle !== wanted?.vehicle || p.seat?.name !== wanted?.name;
      } else {
        let history = this.people.get(id);
        if (!history) this.people.set(id, (history = []));
        history.push({ tick: s.tick, state });
        while (history.length > 2 && history[1]!.tick < oldest) history.shift();
      }
      this.sim.setSeat(p, wanted);
    }
    const driving = this.me.seat?.name === 'driver' ? this.me.seat.vehicle : null;
    for (const v of this.sim.vehicles) v.setRemote(v !== driving);
    if (mine) this.reconcile(s.ack, mine, driving ? this.machines[this.sim.vehicles.indexOf(driving)]!.at(-1)!.state : null, seatChanged || !this.started, now);
    this.started = true;
  }

  private reconcile(ack: number, mine: PlayerState, vehicle: VehicleState | null, fresh: boolean, now: number): void {
    const used = this.pending.find((p) => p.seq === ack);
    if (used) this.latency = this.latency ? mix(this.latency, now - used.at, 0.1) : now - used.at;
    this.pending = this.pending.filter((p) => p.seq > ack);
    if (this.me.seat && !vehicle) return; // Passengers follow the driver's vehicle.

    const truth: number[] = vehicle ?? mine;
    if (!fresh && used?.after.length === truth.length) {
      const [a, b] = [used.after, truth];
      const off = Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
      const turned = vehicle ? Math.abs(1 - Math.abs(a[3]! * b[3]! + a[4]! * b[4]! + a[5]! * b[5]! + a[6]! * b[6]!)) > 2e-5 : false;
      const speed = vehicle ? Math.hypot(a[7]! - b[7]!, a[9]! - b[9]!) > 0.15 : Math.abs(a[4]! - b[4]!) > 0.3;
      if (off < CLOSE && !turned && !speed) return;
    }
    const before = this.controlled();
    if (vehicle) this.me.seat!.vehicle.apply(vehicle);
    else this.me.apply(mine);
    if (fresh) {
      // Input sent before this change was for a different vehicle or place.
      this.pending = [];
      Object.assign(this.correction, { x: 0, y: 0, z: 0 });
      return;
    }
    this.corrections++;
    for (const p of this.pending) {
      this.sim.stepLocal(this.me.id, p.input);
      p.after = this.controlled();
    }
    const after = this.controlled();
    const c = this.correction;
    c.x += before[0]! - after[0]!;
    c.y += before[1]! - after[1]!;
    c.z += before[2]! - after[2]!;
    if (Math.hypot(c.x, c.y, c.z) > TELEPORT) Object.assign(c, { x: 0, y: 0, z: 0 });
  }
}
