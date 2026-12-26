import { randomBytes } from 'node:crypto';
import { Room, ServerError, type Client } from '@colyseus/core';
import {
  ARRIVE_METRES, CLOSED, InputQueue, MAX_PLAYERS, PROTOCOL_VERSION, RECONNECT_SECONDS, REFUSED, SNAPSHOT_EVERY, TICK_RATE, cleanLook, cleanName, cleanSky, makeCode, parseInput,
  roundPlayer, roundVehicle, type JoinRequest, type SkyChoice, type PlayerRow, type Ride, type RosterEntry, type Snapshot, type VehicleRow, type Welcome,
} from '@hydverse/protocol';
import { FixedStepper, GameSim, IDLE, ROOM_VEHICLES, arrival, parkedVehicle, type PlayerInput } from '@hydverse/sim';
import type { Place, VoiceHouse, VoiceRoom } from '@hydverse/voice';
import type { ServerMap } from './map';

export interface RoomConfig {
  map: ServerMap;
  build: string;
  simHash: string;
  maxRooms: number;
  /** Across every room. No limit when missing. */
  maxPlayers?: number;
  inviteMinutes: number;
  reconnectSeconds?: number;
  voice?: VoiceHouse | null;
  /** Receives names and a reason. Never audio or positions. */
  onReport?: (report: { room: string; by: string; about: string; reason: string }) => void;
  /** Called when a room fails. The others carry on. */
  onError?: (where: string, error: Error) => void;
}

interface Member extends RosterEntry {
  client: Client;
  queue: InputQueue;
  /** Has asked for snapshots since it last connected */
  ready: boolean;
  /** Needs every vehicle, not only the changed ones */
  full: boolean;
  badMessages: number;
  notice: unknown;
}

/** Slowest recent steps, for the health page. Holds no player data. */
export const stepTimes: number[] = [];
let openRooms = 0;
export const roomCount = () => openRooms;
let playersOnline = 0;
export const playerCount = () => playersOnline;
let draining = false;
/** Refuses new rooms while the server is about to stop. */
export const setDraining = (on: boolean) => (draining = on);

export class BridgeRoom extends Room {
  static config: RoomConfig;
  static readonly all = new Set<BridgeRoom>();
  override maxClients = MAX_PLAYERS;
  override patchRate = null;
  override maxMessagesPerSecond = 120;
  sim!: GameSim;
  voice: VoiceRoom | null = null;
  readonly members = new Map<string, Member>();
  private readonly stepper = new FixedStepper();
  private readonly sent = new Map<number, string>();
  private tick = 0;
  private joined = 0;
  private expiresAt = 0;
  private counted = false;
  private open = true;
  private sky: SkyChoice | null = null;
  private ride: Ride | null = null;
  /** People who may not come back to their seat */
  private readonly removed = new Set<string>();

  override async onCreate(): Promise<void> {
    const { map, maxRooms, inviteMinutes, voice } = BridgeRoom.config;
    if (draining) throw new ServerError(REFUSED.busy, 'The server is restarting. Try again in a minute.');
    if (openRooms >= maxRooms) throw new ServerError(REFUSED.busy, 'The server is full. Try again later.');
    openRooms++;
    this.counted = true;
    BridgeRoom.all.add(this);
    this.roomId = makeCode(randomBytes(8));
    this.expiresAt = Date.now() + inviteMinutes * 60_000;
    // Unlisted: the code is the only way in.
    await this.setPrivate(true);
    this.sim = await GameSim.create(map.provider, map.roads);
    ROOM_VEHICLES.forEach((kind, i) => this.sim.addVehicle(`${kind}-${i}`, kind, parkedVehicle(map.route, i)));

    const nameOf = (id: string) => this.members.get(id)?.name ?? 'Unknown';
    this.voice = (await voice?.openRoom((by, about, reason) =>
      BridgeRoom.config.onReport?.({ room: this.roomId, by: nameOf(by), about: nameOf(about), reason })).catch(() => null)) ?? null;

    this.onMessage('voice', (client, message: unknown) => {
      const m = this.members.get(client.sessionId);
      if (m && this.voice?.receive(m.id, message) === false) this.strike(m);
    });
    this.onMessage('kick', (client, id: unknown) => {
      const target = this.members.get(String(id));
      if (!this.isHost(client) || !target || target.id === client.sessionId) return;
      // The code still works for anyone who has it, so the door closes too.
      this.open = false;
      this.remove(target, CLOSED.removed, 'Removed by the host');
      this.shareState();
    });
    this.onMessage('open', (client, on: unknown) => {
      if (!this.isHost(client) || typeof on !== 'boolean') return;
      this.open = on;
      this.shareState();
    });
    this.onMessage('ride', (client, to: unknown) => {
      if (this.isHost(client)) this.setRide(to);
    });
    this.onMessage('sky', (client, choice: unknown) => {
      const sky = cleanSky(choice);
      if (!this.isHost(client) || !sky) return;
      this.sky = sky;
      this.shareState();
    });
    this.onMessage('ready', (client) => this.welcome(client));
    this.onMessage('input', (client, message: unknown) => {
      const m = this.members.get(client.sessionId);
      if (!m) return;
      const frames = parseInput(message);
      if (frames) m.queue.push(frames);
      else this.strike(m);
    });
    // Anything else is ignored. There is no message that sets a position, seat or distance.
    this.onMessage('*', (client) => {
      const m = this.members.get(client.sessionId);
      if (m) this.strike(m);
    });
    // Measured here because the room clock is also ticked elsewhere when patches are off.
    let last = performance.now();
    this.setTimestep(() => {
      const now = performance.now();
      try {
        this.stepper.advance((now - last) / 1000, () => this.step());
      } catch (error) {
        this.fail(error);
      }
      last = now;
    }, 1000 / TICK_RATE);
  }

  override onAuth(_client: Client, options: Partial<JoinRequest> | undefined): boolean {
    const { map, simHash } = BridgeRoom.config;
    if (options?.protocol !== PROTOCOL_VERSION || options.sim !== simHash || options.mapHash !== map.hash) {
      throw new ServerError(REFUSED.version, 'Your game version differs from the server. Refresh the page to update.');
    }
    if (Date.now() > this.expiresAt) throw new ServerError(REFUSED.invite, 'This invite has expired. Ask the host for a new room.');
    if (playersOnline >= (BridgeRoom.config.maxPlayers ?? Infinity)) throw new ServerError(REFUSED.busy, 'The server is full. Try again later.');
    if (!this.open) throw new ServerError(REFUSED.invite, 'The host has closed this room to new people. Ask them to open it.');
    return true;
  }

  /** One broken room must not take the others with it. */
  private fail(error: unknown): void {
    BridgeRoom.config.onError?.('step', error instanceof Error ? error : new Error(String(error)));
    this.setTimestep();
    void this.disconnect(1011).catch(() => {});
  }

  override onJoin(client: Client, options: JoinRequest): void {
    const id = client.sessionId;
    playersOnline++;
    this.sim.addPlayer(id, arrival(BridgeRoom.config.map.route, this.joined++));
    this.members.set(id, {
      id, name: cleanName(options.name), look: cleanLook(options.look), host: this.members.size === 0, away: false,
      client, queue: new InputQueue(), ready: false, full: true, badMessages: 0, notice: null,
    });
    this.shareRoster();
  }

  override onDrop(client: Client): void {
    const m = this.members.get(client.sessionId);
    if (!m) return;
    m.away = true;
    m.ready = false;
    m.queue.reset();
    // Without a control connection nobody could stop the audio, so it ends now.
    this.voice?.disconnect(m.id);
    // onLeave follows at once.
    if (this.removed.has(m.id)) return;
    this.shareRoster();
    // The seat and avatar stay for a while. onLeave runs if nobody comes back.
    this.allowReconnection(client, BridgeRoom.config.reconnectSeconds ?? RECONNECT_SECONDS).catch(() => {});
  }

  override onReconnect(client: Client): void {
    const m = this.members.get(client.sessionId);
    if (!m) return;
    m.client = client;
    m.away = false;
    this.shareRoster();
  }

  override onLeave(client: Client): void {
    const m = this.members.get(client.sessionId);
    if (!m) return;
    this.voice?.leave(m.id);
    this.sim.removePlayer(m.id);
    this.members.delete(m.id);
    playersOnline--;
    if (m.host) {
      const next = [...this.members.values()].find((x) => !x.away) ?? this.members.values().next().value;
      if (next) next.host = true;
    }
    this.shareRoster();
  }

  override onDispose(): void {
    if (this.counted) openRooms--;
    BridgeRoom.all.delete(this);
    playersOnline -= this.members.size;
    this.members.clear();
    this.setTimestep();
    this.voice?.close();
    this.sim?.dispose();
  }

  warn(text: string): void {
    for (const m of this.members.values()) if (m.ready) m.client.send('notice', text);
  }

  private isHost(client: Client): boolean {
    return this.members.get(client.sessionId)?.host ?? false;
  }
  private strike(m: Member): void {
    if (++m.badMessages > 20) this.remove(m, CLOSED.rubbish, 'Invalid messages');
  }
  /** Ends someone's visit without keeping their seat. */
  private remove(m: Member, code: number, reason: string): void {
    this.removed.add(m.id);
    this.voice?.disconnect(m.id);
    m.client.leave(code, reason);
  }

  private setRide(to: unknown): void {
    if (to === null) {
      this.ride = null;
    } else {
      const { x, z } = (typeof to === 'object' ? to : {}) as { x?: unknown; z?: unknown };
      if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) return;
      const at = this.sim.roads.snap(x, z, 120);
      if (!at) return;
      this.ride = { x: at.x, y: at.y, z: at.z, name: at.name ?? 'the marked stop', arrived: [] };
    }
    this.shareState();
  }
  private checkRide(): void {
    const { ride } = this;
    if (!ride) return;
    let changed = false;
    for (const m of this.members.values()) {
      if (m.away || ride.arrived.includes(m.id)) continue;
      const at = this.sim.players.get(m.id)!.body.translation();
      if (Math.hypot(at.x - ride.x, at.y - ride.y, at.z - ride.z) > ARRIVE_METRES) continue;
      ride.arrived.push(m.id);
      changed = true;
    }
    if (changed) this.shareState();
  }
  private shareState(): void {
    for (const m of this.members.values()) if (m.ready) m.client.send('state', { open: this.open, ride: this.ride, sky: this.sky });
  }

  private roster(): RosterEntry[] {
    return [...this.members.values()].map(({ id, name, look, host, away }) => ({ id, name, look, host, away }));
  }
  private shareRoster(): void {
    for (const m of this.members.values()) if (m.ready) m.client.send('roster', this.roster());
  }

  private welcome(client: Client): void {
    const m = this.members.get(client.sessionId);
    if (!m) return;
    m.queue.reset();
    m.ready = true;
    m.full = true;
    const message: Welcome = {
      id: m.id, code: this.roomId, expiresAt: this.expiresAt, build: BridgeRoom.config.build, roster: this.roster(), voice: this.voice !== null,
      open: this.open, ride: this.ride, sky: this.sky,
      vehicles: this.sim.vehicles.map((v) => ({ kind: v.kind, state: roundVehicle(v.state()) })),
    };
    this.voice?.join(m.id, (v) => m.client.send('voice', v));
    client.send('welcome', message);
  }

  private step(): void {
    const started = performance.now();
    const inputs = new Map<string, PlayerInput>();
    // Someone who dropped out while driving brakes instead of rolling on.
    for (const m of this.members.values()) inputs.set(m.id, m.away ? { ...IDLE, space: this.sim.players.get(m.id)?.seat != null } : m.queue.next());
    this.sim.step(inputs);
    // Every step, so a teleport or recovery changes who can hear at once.
    if (this.voice) {
      const places = new Map<string, Place>();
      for (const m of this.members.values()) if (!m.away) places.set(m.id, this.sim.players.get(m.id)!.body.translation());
      this.voice.update(places);
    }
    this.tick++;
    if (this.tick % 15 === 0) this.checkRide();
    for (const m of this.members.values()) {
      const notice = this.sim.players.get(m.id)?.notice;
      if (notice && notice !== m.notice) {
        m.notice = notice;
        if (m.ready) m.client.send('notice', notice.text);
      }
    }
    if (this.tick % SNAPSHOT_EVERY === 0) this.share();
    stepTimes.push(performance.now() - started);
    if (stepTimes.length > 3600) stepTimes.splice(0, 600);
  }

  private share(): void {
    const all: VehicleRow[] = this.sim.vehicles.map((v, i) => [i, ...roundVehicle(v.state())]);
    const changed = all.filter((row) => {
      const text = row.join();
      if (this.sent.get(row[0]) === text) return false;
      this.sent.set(row[0], text);
      return true;
    });
    const players: PlayerRow[] = [...this.sim.players.values()].map((p) => {
      const seat = p.seat ? this.sim.vehicles.indexOf(p.seat.vehicle) * 2 + (p.seat.name === 'passenger' ? 1 : 0) : -1;
      return [p.id, seat, ...roundPlayer(p.state())];
    });
    for (const m of this.members.values()) {
      if (!m.ready) continue;
      const snapshot: Snapshot = { tick: this.tick, ack: m.queue.ack, players, vehicles: m.full ? all : changed };
      m.full = false;
      m.client.send('snap', snapshot);
    }
  }
}
