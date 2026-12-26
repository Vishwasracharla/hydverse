import { randomBytes } from 'node:crypto';
import { Room, ServerError, type Client } from '@colyseus/core';
import {
  InputQueue, MAX_PLAYERS, PROTOCOL_VERSION, RECONNECT_SECONDS, REFUSED, SNAPSHOT_EVERY, TICK_RATE, cleanName, makeCode, parseInput,
  roundPlayer, roundVehicle, type JoinRequest, type PlayerRow, type RosterEntry, type Snapshot, type VehicleRow, type Welcome,
} from '@hydverse/protocol';
import { FixedStepper, GameSim, IDLE, ROOM_VEHICLES, arrival, parkedVehicle, type PlayerInput } from '@hydverse/sim';
import type { Place, VoiceHouse, VoiceRoom } from '@hydverse/voice';
import type { ServerMap } from './map';

export interface RoomConfig {
  map: ServerMap;
  build: string;
  simHash: string;
  maxRooms: number;
  inviteMinutes: number;
  reconnectSeconds?: number;
  voice?: VoiceHouse | null;
  /** Receives names and a reason. Never audio or positions. */
  onReport?: (report: { room: string; by: string; about: string; reason: string }) => void;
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

export class BridgeRoom extends Room {
  static config: RoomConfig;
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

  override async onCreate(): Promise<void> {
    const { map, maxRooms, inviteMinutes, voice } = BridgeRoom.config;
    if (openRooms >= maxRooms) throw new ServerError(REFUSED.busy, 'The server is full. Try again later.');
    openRooms++;
    this.counted = true;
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
      if (m && this.voice?.receive(m.id, message) === false && ++m.badMessages > 20) client.leave(4400, 'Invalid messages');
    });
    this.onMessage('ready', (client) => this.welcome(client));
    this.onMessage('input', (client, message: unknown) => {
      const m = this.members.get(client.sessionId);
      if (!m) return;
      const frames = parseInput(message);
      if (frames) m.queue.push(frames);
      else if (++m.badMessages > 20) client.leave(4400, 'Invalid messages');
    });
    // Anything else is ignored. There is no message that sets a position, seat or distance.
    this.onMessage('*', (client) => {
      const m = this.members.get(client.sessionId);
      if (m && ++m.badMessages > 20) client.leave(4400, 'Invalid messages');
    });
    // Measured here because the room clock is also ticked elsewhere when patches are off.
    let last = performance.now();
    this.setTimestep(() => {
      const now = performance.now();
      this.stepper.advance((now - last) / 1000, () => this.step());
      last = now;
    }, 1000 / TICK_RATE);
  }

  override onAuth(_client: Client, options: Partial<JoinRequest> | undefined): boolean {
    const { map, simHash } = BridgeRoom.config;
    if (options?.protocol !== PROTOCOL_VERSION || options.sim !== simHash || options.mapHash !== map.hash) {
      throw new ServerError(REFUSED.version, 'Your game version differs from the server. Refresh the page to update.');
    }
    if (Date.now() > this.expiresAt) throw new ServerError(REFUSED.invite, 'This invite has expired. Ask the host for a new room.');
    return true;
  }

  override onJoin(client: Client, options: JoinRequest): void {
    const id = client.sessionId;
    this.sim.addPlayer(id, arrival(BridgeRoom.config.map.route, this.joined++));
    this.members.set(id, {
      id, name: cleanName(options.name), host: this.members.size === 0, away: false,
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
    if (m.host) {
      const next = [...this.members.values()].find((x) => !x.away) ?? this.members.values().next().value;
      if (next) next.host = true;
    }
    this.shareRoster();
  }

  override onDispose(): void {
    if (this.counted) openRooms--;
    this.setTimestep();
    this.voice?.close();
    this.sim?.dispose();
  }

  private roster(): RosterEntry[] {
    return [...this.members.values()].map(({ id, name, host, away }) => ({ id, name, host, away }));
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
