import { loadPrefs } from './prefs';
import { Client, type Room } from '@colyseus/sdk';
import {
  CLOSED, NetSession, PROTOCOL_VERSION, ROOM_NAME, type JoinRequest, type RoomState, type SkyChoice, type RosterEntry, type Snapshot, type VoiceMessage, type Welcome,
} from '@hydverse/protocol';
import type { GameSim, RoutePoint } from '@hydverse/sim';
import { Voice } from './voice';

/** The built game is served by the game server. During development they run on separate ports. */
const endpoint = () => (import.meta.env.DEV ? `${location.protocol}//${location.hostname}:2567` : location.origin);

const TOKEN_KEY = 'hydverse.room';
const NAME_KEY = 'hydverse.name';
export const savedName = () => localStorage.getItem(NAME_KEY) ?? '';

export type Entry = { kind: 'create' } | { kind: 'join'; code: string } | { kind: 'resume'; token: string };

/** A room this tab was in before a reload. Only useful while the game version is unchanged. */
export function savedRoom(): string | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null') as { token: string; sim: string } | null;
    return saved?.sim === __SIM_HASH__ ? saved.token : null;
  } catch {
    return null;
  }
}

const ENDINGS: Record<number, string> = {
  [CLOSED.removed]: 'The host removed you from the room.',
  [CLOSED.rubbish]: 'The server closed your connection because it could not understand your game. Refresh the page and join again.',
  [CLOSED.restart]: 'The server restarted, so the room closed. Create a new one to keep playing.',
};

function explain(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // 522 is the room server's own answer. A missing server can also say "not found".
  if ((error as { code?: number } | null)?.code === 522) return 'No open room has that code. Check it, or ask your friend for a new link.';
  if (/locked|already full/i.test(text)) return 'That room is full.';
  if (/refresh|expired|server is full|restarting|closed this room|too many/i.test(text)) return text;
  return 'Could not reach the game server. Check that it is running, then try again.';
}

export class OnlineRoom {
  roster: RosterEntry[];
  /** Host choices */
  state: RoomState;
  reconnecting = false;
  notice: { text: string; until: number } | null = null;
  /** Called when the roster or connection changes. */
  onChange = () => {};
  /** Called once when the room is gone for good. */
  onEnd = (_reason: string) => {};
  /** Null when the server has no voice */
  voice: Voice | null;
  private net: NetSession | null = null;
  private latest: Snapshot;

  private constructor(private readonly room: Room, readonly welcome: Welcome, first: Snapshot) {
    this.roster = welcome.roster;
    this.state = welcome;
    this.latest = first;
    this.voice = welcome.voice
      ? new Voice((message) => {
        if (this.room.connection.isOpen && !this.reconnecting) this.room.send('voice', message);
      })
      : null;
    if (this.voice) {
      this.voice.onChange = () => this.onChange();
      void this.voice.start();
    }
  }

  static async enter(entry: Entry, name: string, mapHash: string): Promise<OnlineRoom> {
    const client = new Client(endpoint());
    const request: JoinRequest = { name, look: loadPrefs().look, protocol: PROTOCOL_VERSION, sim: __SIM_HASH__, mapHash };
    let room: Room;
    try {
      if (entry.kind === 'create') room = await client.create(ROOM_NAME, request);
      else if (entry.kind === 'join') room = await client.joinById(entry.code, request);
      else room = await client.reconnect(entry.token);
    } catch (error) {
      if (entry.kind === 'resume') sessionStorage.removeItem(TOKEN_KEY);
      throw new Error(explain(error));
    }
    Object.assign(room.reconnection, { minUptime: 0, minDelay: 300, maxDelay: 2500, maxRetries: 10 });
    if (entry.kind !== 'resume') localStorage.setItem(NAME_KEY, name);

    let online: OnlineRoom | null = null;
    let welcome: Welcome | null = null;
    return new Promise<OnlineRoom>((resolve, reject) => {
      const timer = setTimeout(() => {
        void room.leave();
        reject(new Error(explain('')));
      }, 10_000);
      room.onMessage('welcome', (w: Welcome) => {
        welcome = w;
        if (online) online.returned(w);
      });
      room.onMessage('roster', (r: RosterEntry[]) => {
        if (online) online.setRoster(r);
        else if (welcome) welcome.roster = r;
      });
      room.onMessage('notice', (text: string) => {
        if (online) online.notice = { text, until: performance.now() + 5000 };
      });
      room.onMessage('state', (s: RoomState) => {
        if (online) online.setState(s);
        else if (welcome) Object.assign(welcome, s);
      });
      room.onMessage('voice', (m: VoiceMessage) => online?.voice?.receive(m));
      room.onMessage('snap', (s: Snapshot) => {
        if (online) return online.snapshot(s);
        if (!welcome) return;
        clearTimeout(timer);
        online = new OnlineRoom(room, welcome, s);
        online.remember();
        resolve(online);
      });
      room.onDrop(() => {
        online?.setReconnecting(true);
        online?.voice?.pause();
      });
      room.onReconnect(() => room.send('ready'));
      room.onLeave((code) => {
        clearTimeout(timer);
        sessionStorage.removeItem(TOKEN_KEY);
        online?.stop();
        if (!online) reject(new Error(explain('')));
        else if (code !== 4000) online.onEnd(ENDINGS[code] ?? 'You lost the connection to the room. Join again with the same link while it is still open.');
      });
      room.send('ready');
    });
  }

  /** Where this player stands, for loading the ground before the first frame. */
  get start(): { x: number; z: number } {
    const row = this.latest.players.find((p) => p[0] === this.welcome.id)!;
    return { x: row[2], z: row[4] };
  }
  get inviteLink(): string {
    return `${location.origin}/?join=${this.welcome.code}`;
  }

  attach(sim: GameSim, route: readonly RoutePoint[]): NetSession {
    const net = new NetSession(sim, route, this.welcome, (frames) => {
      if (this.room.connection.isOpen && !this.reconnecting) this.room.send('input', frames);
    });
    net.receive(this.latest, performance.now());
    this.net = net;
    return net;
  }

  get isHost(): boolean {
    return this.roster.find((r) => r.id === this.welcome.id)?.host ?? false;
  }
  /** Host requests. The server ignores them from anyone else. */
  kick(id: string): void {
    this.room.send('kick', id);
  }
  setOpen(open: boolean): void {
    this.room.send('open', open);
  }
  /** Only the host's choice is accepted. */
  setSky(sky: SkyChoice): void {
    this.room.send('sky', sky);
  }
  setRide(to: { x: number; z: number } | null): void {
    this.room.send('ride', to);
  }

  leave(): void {
    sessionStorage.removeItem(TOKEN_KEY);
    this.stop();
    void this.room.leave().catch(() => {});
  }
  /** Runs once on leaving and again when the connection closes. Messages can still arrive in between, after the physics world is gone. */
  private stop(): void {
    this.voice?.dispose();
    this.voice = null;
    this.net = null;
  }
  /** For tests: loses the connection as a network fault would. */
  drop(): void {
    this.room.connection.close(4010);
  }

  private remember(): void {
    sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: this.room.reconnectionToken, sim: __SIM_HASH__ }));
  }
  private returned(w: Welcome): void {
    this.net?.resume(w);
    this.remember();
    this.setReconnecting(false);
    this.state = w;
    this.setRoster(w.roster);
    void this.voice?.start();
  }
  private snapshot(s: Snapshot): void {
    this.latest = s;
    this.net?.receive(s, performance.now());
  }
  private setRoster(roster: RosterEntry[]): void {
    this.roster = roster;
    this.onChange();
  }
  private setState(state: RoomState): void {
    this.state = state;
    this.onChange();
  }
  private setReconnecting(on: boolean): void {
    this.reconnecting = on;
    this.onChange();
  }
}
