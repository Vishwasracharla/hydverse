import { Client, type Room } from '@colyseus/sdk';
import { NetSession, PROTOCOL_VERSION, ROOM_NAME, type JoinRequest, type RosterEntry, type Snapshot, type Welcome } from '@hydverse/protocol';
import { FixedStepper, GameSim, IDLE, type PlayerInput } from '@hydverse/sim';
import { loadServerMap } from '../../src/map';
import { startServer, type RunningServer } from '../../src/server';

export const map = loadServerMap();
export const SIM = 'test-sim';
export const boot = (patch: { inviteMinutes?: number; reconnectSeconds?: number; maxRooms?: number } = {}): Promise<RunningServer> =>
  startServer({ host: '127.0.0.1', port: 0, map, build: 'test', simHash: SIM, maxRooms: 20, inviteMinutes: 60, reconnectSeconds: 1.5, ...patch });

export const request = (name: string, patch: Partial<JoinRequest> = {}): JoinRequest =>
  ({ name, protocol: PROTOCOL_VERSION, sim: SIM, mapHash: map.hash, ...patch });

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(what: string, test: () => boolean, ms = 6000): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(10);
  }
}

/** A headless player running the same prediction as the browser. */
export class Bot {
  input: PlayerInput = { ...IDLE };
  net!: NetSession;
  welcome!: Welcome;
  roster: RosterEntry[] = [];
  notices: string[] = [];
  snaps: Snapshot[] = [];
  bytes = 0;
  /** Largest jump of the drawn position in one step, beyond what its speed explains */
  worstJump = 0;
  private timer!: ReturnType<typeof setInterval>;

  private constructor(readonly room: Room, private readonly lag: number) {}

  static async join(port: number, how: { create: JoinRequest } | { code: string; as: JoinRequest } | { token: string }, lagMs = 0): Promise<Bot> {
    const client = new Client(`http://127.0.0.1:${port}`);
    const room = 'create' in how ? await client.create(ROOM_NAME, how.create)
      : 'code' in how ? await client.joinById(how.code, how.as) : await client.reconnect(how.token);
    const bot = new Bot(room, lagMs);
    await bot.start();
    return bot;
  }

  private later(run: () => void): void {
    if (this.lag) setTimeout(run, this.lag);
    else run();
  }

  private async start(): Promise<void> {
    const { room } = this;
    room.reconnection.enabled = false;
    const welcomed = new Promise<Welcome>((done) => room.onMessage('welcome', (w: Welcome) => this.later(() => done(w))));
    const early: Snapshot[] = [];
    room.onMessage('roster', (r: RosterEntry[]) => (this.roster = r));
    room.onMessage('notice', (n: string) => this.notices.push(n));
    room.onMessage('snap', (s: Snapshot) => this.later(() => {
      this.snaps.push(s);
      if (this.net) this.net.receive(s, performance.now());
      else early.push(s);
    }));
    room.send('ready');
    this.welcome = await welcomed;
    this.roster = this.welcome.roster;
    const sim = await GameSim.create(map.provider, map.roads);
    this.net = new NetSession(sim, map.route, this.welcome, (f) => this.later(() => room.connection.isOpen && room.send('input', f)));
    early.forEach((s) => this.net.receive(s, performance.now()));
    const stepper = new FixedStepper();
    let last = performance.now();
    let shown = this.shown;
    this.timer = setInterval(() => {
      const now = performance.now();
      stepper.advance((now - last) / 1000, () => {
        this.net.step(this.input, now);
        this.input = { ...this.input, interact: false, ride: false, recover: false };
        const next = this.shown;
        const speed = Math.abs(this.net.me.speed);
        this.worstJump = Math.max(this.worstJump, Math.hypot(next.x - shown.x, next.z - shown.z) - speed / 60);
        shown = next;
      });
      last = now;
    }, 8);
  }

  get id(): string {
    return this.welcome.id;
  }
  get at(): { x: number; y: number; z: number } {
    return this.net.me.body.translation();
  }
  get shown(): { x: number; z: number } {
    const c = this.net.correction;
    return { x: this.at.x + c.x, z: this.at.z + c.z };
  }
  press(patch: Partial<PlayerInput>): void {
    this.input = { ...this.input, ...patch };
  }
  release(): void {
    this.input = { ...IDLE, yaw: this.input.yaw };
  }
  /** Stops cleanly, as a player choosing Leave. */
  async leave(): Promise<void> {
    clearInterval(this.timer);
    await this.room.leave();
  }
  /** Drops the connection without saying goodbye. */
  drop(): void {
    clearInterval(this.timer);
    this.room.connection.close(4010);
  }
}
