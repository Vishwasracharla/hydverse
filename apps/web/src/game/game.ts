import {
  FixedStepper, GameSim, IDLE, PLAYER_CENTRE, RouteDriver, restHeight, type Player, type Spawn, type Vehicle, type VehicleKind,
} from '@hydverse/sim';
import type { NetSession } from '@hydverse/protocol';
import * as THREE from 'three';
import { BenchmarkRun, type BenchmarkResult, type FrameCost } from './benchmark';
import { FollowCamera, PhotoCamera, type CameraTarget } from './camera';
import type { Capabilities } from './capabilities';
import { Drivetrain, REDLINE } from './drivetrain';
import { FrameLog, type LongFrame, type Work } from './frameLog';
import { summarize } from './frameStats';
import { Input, keyLabel, type Bindings } from './input';
import { breathe, type LoadReport } from './loading';
import {
  createAvatar, createBeacon, createNameTag, createVehicleModel, disposeModel, disposeNameTag, type AvatarModel, type VehicleModel,
} from './models';
import type { OnlineRoom } from './online';
import { internalSize, type BenchPlan, type GraphicsSettings } from './settings';
import { Acting, type People } from '../visual/people';
import { SoloTraffic } from './traffic';
import { Walkers } from './walkers';
import { EngineSound, type Volumes } from './sound';
import { Visuals } from '../visual/visuals';
import { QUALITY } from '../visual/quality';
import type { World } from './world';

/** A key and what it does here and now */
export interface Prompt {
  key: string;
  text: string;
}

export interface HudSnapshot extends FrameCost {
  fps: number;
  mode: 'foot' | VehicleKind;
  speedKmh: number;
  road: string;
  roadEnds: boolean;
  prompts: Prompt[];
  notice: string | null;
  loading: boolean;
  problem: string | null;
  internal: { width: number; height: number };
  bench: { phase: 'warm-up' | 'measuring'; secondsLeft: number } | null;
}

/** What the dial shows, read once a frame */
export interface Dash {
  speedKmh: number;
  /** 0 to 1, where 1 is the red line. Null on foot. */
  revs: number | null;
  gear: string;
  redline: number;
}

/** Everything the developer panel shows */
export interface Probe {
  fps: number;
  medianFps: number;
  lowFps: number;
  /** Milliseconds, oldest first */
  times: number[];
  long: readonly LongFrame[];
  drawCalls: number;
  triangles: number;
  textures: number;
  geometries: number;
  programs: number;
  activeChunks: number;
  tiles: number;
  tilesWaiting: number;
  zones: number;
  zonesPreparing: number;
  internal: { width: number; height: number };
}

export interface MapView {
  x: number;
  z: number;
  heading: number;
  vehicles: { kind: VehicleKind; x: number; z: number; mine: boolean }[];
  friends: { initial: string; x: number; z: number }[];
}

export interface GameEvents {
  onHud(hud: HudSnapshot): void;
  onBenchmark(result: BenchmarkResult): void;
  onContextLost(): void;
  onMenu(): void;
  /** A key for the map, photo mode or the display was pressed. */
  onShow(what: 'map' | 'photo' | 'hide' | 'help'): void;
  /** The photo camera's field of view changed. */
  onZoom(degrees: number): void;
}

const HUD_INTERVAL_MS = 250;
const WINDOW_FRAMES = 180;
const ME = 'me';
const SKY = '#bcd3de';

interface Pose {
  p: THREE.Vector3;
  q: THREE.Quaternion;
}
const pose = (): Pose => ({ p: new THREE.Vector3(), q: new THREE.Quaternion() });

/** Previous and current state of one body, blended for drawing between fixed steps. */
class Track {
  private readonly before = pose();
  private readonly after = pose();
  readonly shown = pose();

  record(p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }): void {
    this.before.p.copy(this.after.p);
    this.before.q.copy(this.after.q);
    this.after.p.copy(p);
    this.after.q.copy(q);
    // A recovery moves a body far in one step. Do not smear across it.
    if (this.before.p.distanceToSquared(this.after.p) > 9) this.settle();
  }
  settle(): void {
    this.before.p.copy(this.after.p);
    this.before.q.copy(this.after.q);
  }
  blend(alpha: number): void {
    this.shown.p.lerpVectors(this.before.p, this.after.p, alpha);
    this.shown.q.slerpQuaternions(this.before.q, this.after.q, alpha);
  }
}

interface Figure {
  player: Player;
  name: string;
  model: AvatarModel;
  /** Null for this player */
  tag: THREE.Sprite | null;
  track: Track;
  stride: number;
  /** The realistic person drawn in its place */
  acting: Acting | null;
  /** Metres the figure stands above the flat ground, on a footpath */
  lift: number;
}
const PLACE = new THREE.Matrix4(), CENTRE = new THREE.Vector3();
const SHIRTS = ['#5aa9e6', '#e0607e', '#7bc86c', '#b28ae0', '#f4844c', '#4fc1b0'];

/** Owns the animation loop. React receives a snapshot four times a second and never per-frame state. */
export class Game {
  readonly input: Input;
  private readonly follow = new FollowCamera();
  private readonly stepper = new FixedStepper();
  private readonly abort = new AbortController();
  private readonly observer: ResizeObserver;
  private readonly driver: RouteDriver;
  private readonly net: NetSession | null;
  private readonly spawns: { vehicle: Vehicle; at: Spawn }[] = [];
  private readonly player: Player;
  private readonly actors: { vehicle: Vehicle; model: VehicleModel; track: Track; spin: number; speed: number; push: number; heading: number; sway: number }[];
  private readonly sound = new EngineSound();
  private readonly drivetrain = new Drivetrain();
  private readonly log = new FrameLog();
  private photo: PhotoCamera | null = null;
  /** Blend shown last, held while a photo stops the solo game */
  private alpha = 1;
  private look = 0;
  private cost: FrameCost = { drawCalls: 0, triangles: 0, activeChunks: 0 };
  private mainMs = 0;
  private sizes = 0;
  /** Set when the tab was hidden, so the gap is not taken for a slow frame */
  private returned = false;
  /** Temporary drawing scale chosen by the frame time */
  private ease = { scale: 1, since: 0 };
  private readonly figures = new Map<string, Figure>();
  private readonly shown = { x: 0, y: 0, z: 0, heading: 0, speed: 0, mode: 'foot' as CameraTarget['mode'] };
  private readonly beacon = createBeacon();
  /** Null in rooms and in the test scene */
  private readonly traffic: SoloTraffic | null;
  private readonly walkers: Walkers | null;
  private readonly riders = new Map<number, Acting>();
  private bench: BenchmarkRun | null = null;
  private lastFrameMs: number | null = null;
  private lastHudMs = 0;
  /** Counts preparations, so only the newest one starts the loop */
  private preparing = 0;
  private fixedView: { from: THREE.Vector3; at: THREE.Vector3 } | null = null;
  private recent: number[] = [];
  private internal = { width: 1, height: 1 };

  static async create(
    canvas: HTMLCanvasElement, world: World, capabilities: Capabilities, settings: GraphicsSettings, scripted: VehicleKind, events: GameEvents,
    online: OnlineRoom | null = null, report: LoadReport | null = null,
  ): Promise<Game> {
    const [rx, , rz] = world.route[world.startIndex]!;
    const { x, z } = online?.start ?? { x: rx, z: rz };
    report?.at('ground');
    await world.preload(x, z, (done, total) => report?.at('ground', done, total));
    const sim = await GameSim.create(world.provider, world.roads);
    const realistic = settings.materials === 'lit' && !capabilities.software && world.finish !== null;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: realistic && QUALITY[settings.quality].smooth, powerPreference: 'high-performance' });
    const scene = new THREE.Scene();
    let visuals: Visuals | null = null;
    let fault: string | null = null;
    if (realistic) {
      const stop = report?.watchFiles();
      try {
        visuals = await Visuals.load(renderer, scene, settings.quality, settings.time, settings.weather, world.finish, [x, z]);
        world.useVisuals(visuals);
        if (visuals.library.missing.length) fault = `Some scenery could not load: ${visuals.library.missing.join(', ')}.`;
        else if (!visuals.district) fault = 'The finished area is missing. Run pnpm map:build.';
      } catch (error) {
        console.error('Realistic graphics could not load.', error);
        fault = 'Realistic graphics could not load, so the game is drawn plainly.';
      } finally {
        stop?.();
      }
    }
    const game = new Game(renderer, scene, visuals, fault, canvas, world, sim, capabilities, settings, scripted, events, online);
    await game.traffic?.setLevel(settings.traffic);
    await game.prepare(report);
    return game;
  }

  private constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly visuals: Visuals | null,
    private readonly fault: string | null,
    private readonly canvas: HTMLCanvasElement,
    private readonly world: World,
    private readonly sim: GameSim,
    private readonly capabilities: Capabilities,
    private settings: GraphicsSettings,
    /** Vehicle used for the start and the benchmark drive */
    private readonly scripted: VehicleKind,
    private readonly events: GameEvents,
    private readonly online: OnlineRoom | null,
  ) {
    if (!visuals) {
      this.scene.background = new THREE.Color(SKY);
      const sun = new THREE.DirectionalLight('#fff1d6', 2);
      sun.position.set(0.6, 1, 0.4);
      this.scene.add(new THREE.HemisphereLight('#e8f3ff', '#8c8465', 2.2), sun);
    }
    this.scene.add(world.root, this.beacon);

    this.driver = new RouteDriver(world.route, true);
    if (online) {
      this.net = online.attach(sim, world.route);
      this.player = this.net.me;
    } else {
      this.net = null;
      this.player = this.addSoloWorld();
    }
    const people = visuals?.people, district = visuals?.district, relief = world.finish?.relief;
    this.walkers = people && district && relief ? new Walkers(people, {
      path: (x, z) => district.footpath(x, z),
      height: (x, z) => relief.height(x, z) + 0.15,
    }, QUALITY[settings.quality].walkers) : null;
    this.traffic = online || world.id !== 'hyd-bridge' ? null : new SoloTraffic(world, sim, scene, visuals?.library ?? null, this.follow.camera);
    this.actors = sim.vehicles.map((vehicle) => {
      const model = visuals?.vehicle(vehicle.kind) ?? createVehicleModel(vehicle.kind);
      this.scene.add(model.root);
      return { vehicle, model, track: new Track(), spin: 0, speed: 0, push: 0, heading: 0, sway: 0 };
    });

    this.input = new Input(canvas, {
      look: (dx, dy) => (this.photo ?? (this.bench ? null : this.follow))?.look(dx, dy),
      zoom: (by) => this.photo && this.setPhotoFov(this.photo.fov + by * 3),
      show: (what) => {
        // Places on the map are picked with the cursor.
        if (what === 'map' && (!online || online.isHost)) this.input.freeCursor();
        events.onShow(what);
      },
      camera: () => this.follow.next(),
      menu: () => events.onMenu(),
      talk: (down) => this.talk(down),
      voice: () => this.online?.voice?.nextStyle(),
    });
    this.applySettings(settings);
    if (online) this.settle();
    else this.reset();

    const { signal } = this.abort;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.renderer.setAnimationLoop(null);
      this.events.onContextLost();
    }, { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.returned = true;
      if (document.hidden && this.bench) this.bench.hidden = true;
    }, { signal });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
  }

  /**
   * Builds every graphics program while the loading screen is up, then starts drawing.
   * Left to the first frame, they build one after another and stop the game for seconds.
   */
  private async prepare(report: LoadReport | null = null): Promise<void> {
    const mine = ++this.preparing;
    const { renderer, scene, visuals, shown } = this;
    const { camera } = this.follow;
    renderer.setAnimationLoop(null);
    if (visuals) {
      // The camera has not moved yet, and streaming around its old place would drop the scenery just loaded.
      visuals.update(new THREE.Vector3(shown.x, shown.y + 2, shown.z), shown.x, shown.y, shown.z, 0);
      report?.at('graphics');
      await breathe();
      const ready = report && setInterval(() => {
        const all = renderer.info.programs ?? [];
        report.at('graphics', all.filter((p) => (p as unknown as { isReady(): boolean }).isReady()).length, all.length);
      }, 120);
      await renderer.compileAsync(scene, camera).catch(() => {});
      if (ready) clearInterval(ready);
      if (this.abort.signal.aborted || mine !== this.preparing) return;
      report?.at('picture');
      await breathe();
      if (this.abort.signal.aborted || mine !== this.preparing) return;
      // One full picture with nothing culled also builds the shadow programs and uploads the geometry.
      const before: [THREE.Object3D, boolean, boolean][] = [];
      const empty: THREE.InstancedMesh[] = [];
      const lit = new Set<THREE.Object3D>();
      scene.traverseVisible((o) => { if (o instanceof THREE.Light) lit.add(o); });
      scene.traverse((o) => {
        before.push([o, o.visible, o.frustumCulled]);
        // The number of lights is part of every program, so hidden lights stay hidden.
        o.visible = !(o instanceof THREE.Light) || lit.has(o);
        o.frustumCulled = false;
        if (o instanceof THREE.InstancedMesh && !o.count && o.instanceMatrix.count) {
          o.count = 1;
          empty.push(o);
        }
      });
      renderer.render(scene, camera);
      for (const [o, visible, culled] of before) Object.assign(o, { visible, frustumCulled: culled });
      for (const o of empty) o.count = 0;
      await this.drawn();
      if (this.abort.signal.aborted || mine !== this.preparing) return;
    }
    this.lastFrameMs = null;
    this.log.reset(this.work());
    renderer.setAnimationLoop((now) => this.frame(now));
  }

  /** Day and night use different programs, so the picture holds still while they are swapped. */
  private async relight(settings: GraphicsSettings): Promise<void> {
    const mine = ++this.preparing;
    await this.visuals!.setTime(settings.time, settings.weather).catch(() => {});
    if (mine === this.preparing && !this.abort.signal.aborted) await this.prepare();
  }

  /** Waits for the graphics chip to finish what it was given, without holding up the page. */
  private async drawn(): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    const until = performance.now() + 15_000;
    while (!gl.isContextLost() && performance.now() < until && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) await new Promise((r) => setTimeout(r, 30));
    gl.deleteSync(sync);
  }

  /** The car or motorbike to drive in the lane, and the other waiting on the left, clear of the scripted line. */
  private addSoloWorld(): Player {
    const { sim, scripted } = this;
    const lane = this.driver.spawn(this.world.startIndex);
    const beside: Spawn = {
      ...lane,
      x: lane.x - Math.cos(lane.heading) * 2.4 + Math.sin(lane.heading) * 3,
      z: lane.z - Math.sin(lane.heading) * 2.4 - Math.cos(lane.heading) * 3,
    };
    const player = sim.addPlayer(ME, lane);
    for (const [kind, at] of [[scripted, lane], [scripted === 'car' ? 'bike' : 'car', beside]] as const) {
      this.spawns.push({ vehicle: sim.addVehicle(kind, kind, at), at });
    }
    return player;
  }

  private talk(down: boolean): void {
    const voice = this.online?.voice;
    if (!voice) return;
    voice.press(down);
    if (down && voice.mic !== 'on') this.online!.notice = { text: 'Your microphone is off. Turn it on in Room.', until: performance.now() + 3000 };
  }

  setBindings(bindings: Bindings): void {
    this.input.bindings = bindings;
  }

  applySettings(settings: GraphicsSettings): void {
    const before = this.settings;
    this.settings = settings;
    this.ease = { scale: 1, since: 0 };
    const { visuals } = this;
    if (visuals) {
      if (visuals.quality !== settings.quality) visuals.setQuality(settings.quality);
      if (before.time !== settings.time || before.weather !== settings.weather) void this.relight(settings);
    } else {
      this.world.setMaterials(settings.materials);
      this.scene.fog = new THREE.Fog(SKY, 0, settings.drawDistance * 0.6);
    }
    if (!this.bench) void this.traffic?.setLevel(settings.traffic);
    this.resize();
  }

  setVolumes(volumes: Volumes): void {
    this.sound.volumes = volumes;
  }

  /** Lets the player fly the camera. Alone the game holds still. In a room it goes on without their keys. */
  setPhoto(on: boolean): number {
    if (on !== !!this.photo && !this.bench) {
      if (on) this.input.freeCursor();
      this.input.photo = on;
      this.photo = on ? new PhotoCamera(this.follow.camera) : null;
    }
    return this.follow.camera.fov;
  }
  setPhotoFov(degrees: number): void {
    if (!this.photo) return;
    this.photo.fov = degrees;
    this.events.onZoom(this.photo.fov);
  }

  /** Draws the present view once, at least 1920 pixels wide, with the map credit written on it. */
  async picture(): Promise<Blob | null> {
    const { renderer, scene, canvas, internal } = this, { camera } = this.follow;
    const width = Math.max(1920, internal.width), height = Math.round((width * canvas.clientHeight) / canvas.clientWidth);
    const page = document.createElement('canvas');
    page.width = width;
    page.height = height;
    const g = page.getContext('2d')!;
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
    g.drawImage(canvas, 0, 0);
    renderer.setSize(internal.width, internal.height, false);
    renderer.render(scene, camera);
    this.sizes++;
    const text = `HYDverse${this.world.id === 'hyd-bridge' ? ' · Map data © OpenStreetMap contributors, Overture Maps Foundation' : ''}`;
    g.font = '500 20px system-ui, sans-serif';
    const w = g.measureText(text).width;
    g.fillStyle = 'rgb(17 22 24 / 0.62)';
    g.fillRect(width - w - 28, height - 38, w + 28, 38);
    g.fillStyle = '#f4f1ea';
    g.textBaseline = 'middle';
    g.fillText(text, width - w - 14, height - 18);
    return new Promise((resolve) => page.toBlob(resolve, 'image/png'));
  }

  dash(): Dash {
    const { shown, drivetrain } = this, kind = shown.mode === 'foot' ? null : shown.mode;
    return { speedKmh: Math.abs(shown.speed) * 3.6, revs: kind && drivetrain.revs, gear: drivetrain.label, redline: kind ? REDLINE[kind] : 0 };
  }

  /** Where the prompt belongs on screen, as parts of its width and height. Null when that place is out of view. */
  promptSpot(): { x: number; y: number } | null {
    const { player, sim, follow } = this;
    const vehicle = player.seat?.vehicle ?? sim.vehicleInReach(player, 'driver') ?? sim.vehicleInReach(player, 'passenger');
    const a = this.actors.find((x) => x.vehicle === vehicle);
    if (!a || (follow.inside && player.seat)) return null;
    const at = this.spot.copy(a.track.shown.p);
    // Over the roof, or over the head of whoever is riding.
    at.y += vehicle!.kind === 'car' ? 0.8 : player.seat ? 1.35 : 1;
    at.project(follow.camera);
    return at.z > 1 || Math.abs(at.x) > 1 || Math.abs(at.y) > 1 ? null : { x: (at.x + 1) / 2, y: (1 - at.y) / 2 };
  }
  private readonly spot = new THREE.Vector3();

  probe(): Probe {
    const { memory, programs } = this.renderer.info, zones = this.visuals?.district?.counts;
    return {
      ...this.log.summary(), ...this.cost, times: this.log.times(), long: this.log.long,
      textures: memory.textures, geometries: memory.geometries, programs: programs?.length ?? 0,
      tiles: this.world.loadedTiles, tilesWaiting: this.world.streaming?.waiting ?? 0,
      zones: zones?.ready ?? 0, zonesPreparing: zones?.preparing ?? 0, internal: this.internal,
    };
  }

  private work(): Work {
    const zones = this.visuals?.district?.counts;
    return {
      tiles: this.world.streaming?.built ?? 0, zones: zones?.ready ?? 0, adding: zones?.adding ? 1 : 0,
      programs: this.renderer.info.programs?.length ?? 0, sizes: this.sizes, shadow: this.visuals?.sky.sun.shadow.mapSize.x ?? 0,
    };
  }

  startBenchmark(plan: BenchPlan): void {
    if (this.online) return;
    this.setPhoto(false);
    this.reset();
    this.ease = { scale: 1, since: 0 };
    this.resize();
    this.bench = new BenchmarkRun(plan);
    void this.traffic?.setLevel(plan.traffic ?? 'off');
  }

  cancelBenchmark(): void {
    this.bench = null;
    void this.traffic?.setLevel(this.settings.traffic);
    this.reset();
  }

  /** Puts both vehicles back at the start with the player driving the first. Rooms are left to the server. */
  reset(): void {
    if (this.online) return;
    const { player, sim } = this;
    if (player.seat) {
      player.seat.vehicle.occupants[player.seat.name] = null;
      player.seat = null;
    }
    for (const { vehicle, at } of this.spawns) {
      vehicle.checkpoints.splice(0, Infinity, at);
      vehicle.place(at.x, at.y, at.z, at.heading);
    }
    const { vehicle, at } = this.spawns[0]!;
    player.body.setTranslation({ x: at.x, y: at.y + PLAYER_CENTRE, z: at.z }, true);
    sim.seat(player, vehicle, 'driver');
    sim.syncTiles(true);
    this.driver.reset(this.world.startIndex);
    this.traffic?.reset();
    this.settle();
  }

  /** Starts drawing from the current state, with nothing blended in from before. */
  private settle(): void {
    this.stepper.reset();
    this.record();
    for (const a of this.actors) a.track.settle();
    for (const f of this.figures.values()) f.track.settle();
    this.show(1);
    this.follow.snap(this.shown);
  }

  mapView(): MapView {
    return {
      x: this.shown.x, z: this.shown.z, heading: this.shown.mode === 'foot' ? this.follow.yaw : this.shown.heading,
      vehicles: this.actors.map(({ vehicle, track }) => ({
        kind: vehicle.kind, x: track.shown.p.x, z: track.shown.p.z, mine: this.player.seat?.vehicle === vehicle,
      })),
      friends: [...this.figures.values()].filter((f) => f.tag && f.player.seat?.vehicle !== (this.player.seat?.vehicle ?? 0))
        .map((f) => ({ initial: [...f.name][0]!.toUpperCase(), x: f.track.shown.p.x, z: f.track.shown.p.z })),
    };
  }

  /** For the streaming test: moves the first vehicle along the route and reports what is held in memory. */
  readonly debug = {
    ground: (x: number, z: number) => this.world.provider.ground?.(x, z) ?? 0,
    /** Holds the camera still for comparison pictures. */
    look: (from: [number, number, number] | null, at: [number, number, number] = [0, 0, 0]) => {
      this.fixedView = from && { from: new THREE.Vector3(...from), at: new THREE.Vector3(...at) };
    },
    drop: () => this.online?.drop(),
    voice: () => this.online?.voice?.probe() ?? null,
    id: () => this.player.id,
    place: () => ({
      x: this.shown.x, z: this.shown.z, seat: this.player.seat?.name ?? null, vehicle: this.player.seat?.vehicle.id ?? null,
      others: [...this.figures.values()].filter((f) => f.tag).map((f) => ({ name: f.name, x: f.track.shown.p.x, z: f.track.shown.p.z })),
    }),
    jump: (metres: number) => {
      const at = this.driver.spawn(Math.round(metres / 3) % this.world.route.length);
      this.spawns[0]!.vehicle.place(at.x, at.y, at.z, at.heading);
    },
    traffic: () => this.traffic?.list() ?? [],
    memory: () => ({
      geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures,
      tiles: this.world.loadedTiles, colliders: this.sim.world.colliders.len(), collisionTiles: this.sim.loadedTiles,
    }),
  };

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.abort.abort();
    this.observer.disconnect();
    this.input.dispose();
    this.traffic?.dispose();
    this.world.dispose();
    this.sound.dispose();
    for (const a of this.actors) a.model.dispose();
    for (const f of this.figures.values()) this.removeFigure(f);
    disposeModel(this.beacon);
    this.visuals?.dispose();
    this.sim.dispose();
    this.renderer.dispose();
    // Choosing another place makes a new canvas, and browsers allow only a few of these at once.
    this.renderer.forceContextLoss();
  }

  private resize(): void {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    const next = internalSize(clientWidth, clientHeight, window.devicePixelRatio, { ...this.settings, renderScale: this.settings.renderScale * this.ease.scale });
    if (next.width === this.internal.width && next.height === this.internal.height) return;
    if (this.bench) this.bench.resized = true;
    this.internal = next;
    this.sizes++;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(next.width, next.height, false);
    this.follow.camera.aspect = clientWidth / clientHeight;
    this.follow.camera.updateProjectionMatrix();
  }

  private step(): void {
    this.traffic?.step();
    if (this.net) {
      this.net.step(this.input.read(this.follow.yaw), performance.now());
    } else if (this.bench) {
      const { vehicle } = this.spawns[0]!;
      const t = vehicle.body.translation();
      const drive = this.driver.drive({ x: t.x, z: t.z, heading: vehicle.heading, speed: vehicle.speed });
      const input = this.traffic?.careful(drive, vehicle) ?? drive;
      this.sim.step(new Map([[ME, IDLE]]), { vehicle, input });
    } else {
      this.sim.step(new Map([[ME, this.input.read(this.follow.yaw)]]));
    }
    this.record();
  }

  private record(): void {
    this.syncFigures();
    const { player, net } = this;
    // Hides server corrections on whatever this player controls.
    const eased = (p: { x: number; y: number; z: number }) =>
      net ? { x: p.x + net.correction.x, y: p.y + net.correction.y, z: p.z + net.correction.z } : p;
    const driven = player.seat?.name === 'driver' ? player.seat.vehicle : null;
    for (const { vehicle, track } of this.actors) {
      const at = vehicle.body.translation();
      track.record(vehicle === driven ? eased(at) : at, vehicle.body.rotation());
    }
    for (const f of this.figures.values()) {
      const half = -f.player.heading / 2;
      const at = f.player.body.translation();
      f.track.record(f.player === player && !player.seat ? eased(at) : at, { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
  }

  /** Keeps one avatar per player in the simulation. */
  private syncFigures(): void {
    for (const [id, f] of this.figures) {
      if (this.sim.players.get(id) === f.player) continue;
      this.removeFigure(f);
      this.figures.delete(id);
    }
    for (const [id, player] of this.sim.players) {
      if (this.figures.has(id)) continue;
      const mine = player === this.player;
      const entry = this.online?.roster.find((r) => r.id === id), name = entry?.name;
      // Wait for the name, which can arrive just after the player does.
      if (!mine && !name) continue;
      const color = mine ? undefined : SHIRTS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % SHIRTS.length];
      const model = createAvatar(color, !!this.visuals);
      const tag = mine ? null : createNameTag(name!);
      this.scene.add(model.root);
      if (tag) this.scene.add(tag);
      this.figures.set(id, { player, name: name ?? '', model, tag, track: new Track(), stride: 0, lift: 0, acting: this.visuals?.people ? new Acting(mine ? this.look : entry?.look ?? 0) : null });
    }
  }

  private removeFigure(f: Figure): void {
    f.model.root.removeFromParent();
    disposeModel(f.model.root);
    if (f.tag) disposeNameTag(f.tag);
  }

  /** Changes what the player wears. Friends in a room see it from the next visit. */
  setLook(look: number): void {
    this.look = look;
    for (const f of this.figures.values()) if (f.player === this.player && f.acting) f.acting = new Acting(look);
  }

  /** Moves the models to the blended state and works out what the camera follows. */
  private show(alpha: number, dt = 0): void {
    for (const a of this.actors) {
      a.track.blend(alpha);
      const { model, vehicle } = a;
      model.root.position.copy(a.track.shown.p);
      model.root.quaternion.copy(a.track.shown.q);
      model.body.rotation.z = -vehicle.lean;
      a.spin -= (vehicle.speed * dt) / vehicle.spec.wheelRadius;
      for (const w of model.wheels) w.rotation.x = a.spin;
      for (const f of model.front) f.rotation.y = -vehicle.steer;
      this.rock(a, dt);
    }
    for (const f of this.figures.values()) this.showFigure(f, alpha, dt);
    this.visuals?.shine(this.actors.find((a) => a.vehicle === this.player.seat?.vehicle)?.model.body ?? null);
    const { player, shown } = this;
    const seat = player.seat;
    if (seat) {
      const a = this.actors.find((x) => x.vehicle === seat.vehicle)!;
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(a.track.shown.q);
      Object.assign(shown, {
        x: a.track.shown.p.x, y: a.track.shown.p.y - restHeight(seat.vehicle.kind), z: a.track.shown.p.z,
        heading: Math.atan2(forward.x, -forward.z), speed: seat.vehicle.speed, mode: seat.vehicle.kind,
      });
    } else {
      const { p } = this.figures.get(player.id)!.track.shown;
      Object.assign(shown, { x: p.x, y: p.y - PLAYER_CENTRE, z: p.z, heading: player.heading, speed: player.speed, mode: 'foot' });
    }
  }

  /** Body dive, squat and roll on the springs, worked out from how the vehicle moves. */
  private rock(a: Game['actors'][number], dt: number): void {
    const { vehicle, model } = a;
    if (dt > 0) {
      const push = THREE.MathUtils.clamp((vehicle.speed - a.speed) / Math.max(dt, 0.008), -9, 7);
      const q = a.track.shown.q;
      const heading = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
      const turning = Math.atan2(Math.sin(heading - a.heading), Math.cos(heading - a.heading)) / dt;
      const sway = THREE.MathUtils.clamp(turning * vehicle.speed, -8, 8);
      a.push += (push - a.push) * (1 - Math.exp(-7 * dt));
      a.sway += (sway - a.sway) * (1 - Math.exp(-6 * dt));
      a.speed = vehicle.speed;
      a.heading = heading;
    }
    model.chassis.rotation.x = a.push * 0.0042;
    model.chassis.rotation.z = vehicle.kind === 'car' ? -a.sway * 0.0055 : 0;
    const manned = Object.values(vehicle.occupants).some(Boolean);
    model.light(!!this.visuals?.dark && manned, manned && a.push < -1.6);
  }

  private showFigure(f: Figure, alpha: number, dt: number): void {
    f.track.blend(alpha);
    const { p, q } = f.track.shown;
    const { root } = f.model;
    const seat = f.player.seat;
    f.tag?.material.color.set(this.online?.voice?.speakers.includes(f.player.id) ? '#ffb45e' : '#ffffff');
    root.visible = (!seat || seat.vehicle.kind === 'bike') && !(this.follow.inside && !this.photo && f.player === this.player);
    if (seat) {
      const a = this.actors.find((x) => x.vehicle === seat.vehicle)!;
      // Parent to the bike's body, so the rider leans with it.
      if (root.parent !== a.model.body) a.model.body.add(root);
      const [sx, sy, sz] = seat.vehicle.spec.seats[seat.name];
      root.position.set(sx, sy + restHeight(seat.vehicle.kind) - 0.86, sz + 0.12);
      root.quaternion.identity();
      f.model.pose('sit', 0, 0);
      // Two names in one vehicle sit one above the other.
      f.tag?.position.copy(a.track.shown.p).add({ x: 0, y: seat.name === 'driver' ? 1.6 : 2.1, z: 0 });
    } else {
      if (root.parent !== this.scene) this.scene.add(root);
      f.stride += f.player.speed * dt * 2.6;
      const step = this.visuals?.district?.rise(p.x, p.y - PLAYER_CENTRE, p.z) ?? 0;
      f.lift += (step - f.lift) * (1 - Math.exp(-14 * dt));
      root.position.set(p.x, p.y - PLAYER_CENTRE + f.lift, p.z);
      root.quaternion.copy(q);
      f.model.pose('walk', f.stride, Math.min(0.75, f.player.speed * 0.22));
      f.tag?.position.set(p.x, p.y + 1.15, p.z);
    }
  }

  /** Draws every person: players, drivers in the traffic and people on the footpaths. */
  private crowd(people: People, dt: number): void {
    const eye = this.follow.camera.position, mine = this.player.seat?.vehicle;
    people.begin();
    for (const f of this.figures.values()) {
      const seat = f.player.seat, { root } = f.model, acting = f.acting!;
      root.visible = false;
      if (this.follow.inside && f.player === this.player) continue;
      if (seat) {
        if (seat.vehicle.kind === 'car') continue; // The low roof leaves no room for a grown person.
        const a = this.actors.find((x) => x.vehicle === seat.vehicle)!, [x, y, z] = seat.vehicle.spec.seats[seat.name];
        a.model.body.updateWorldMatrix(true, false);
        acting.play(people, seat.name === 'driver' ? 'ride' : 'sit', dt);
        PLACE.makeTranslation(x, y + restHeight(seat.vehicle.kind) - 0.6, z + 0.12).premultiply(a.model.body.matrixWorld);
      } else {
        const { speed } = f.player;
        acting.play(people, speed > 2.6 ? 'run' : speed > 0.15 ? 'walk' : 'idle', dt, speed);
        root.updateWorldMatrix(true, false);
        PLACE.copy(root.matrixWorld);
      }
      people.add(acting, PLACE, eye.distanceTo(CENTRE.setFromMatrixPosition(PLACE)));
    }
    const riding = new Set<number>();
    for (const r of this.traffic?.riders ?? []) {
      let acting = this.riders.get(r.id);
      if (!acting) this.riders.set(r.id, (acting = new Acting([0, 1, 2, 3, 4][r.id % 5]!)));
      acting.play(people, r.sits, dt);
      people.add(acting, r.seat, r.away);
      riding.add(r.id);
    }
    if (this.riders.size > 80) for (const id of this.riders.keys()) if (!riding.has(id)) this.riders.delete(id);
    if (this.walkers) {
      this.walkers.count = QUALITY[this.settings.quality].walkers;
      const at = this.fixedView ? eye : this.shown;
      this.walkers.update(dt, eye, at, mine ? { x: this.shown.x, z: this.shown.z, speed: mine.speed } : null);
    }
    people.end();
  }

  private frame(now: number): void {
    const deltaMs = this.lastFrameMs === null ? 0 : now - this.lastFrameMs;
    this.lastFrameMs = now;
    const started = performance.now();
    // A photo holds the solo game still. In a room the others play on.
    const still = !!this.photo && !this.net;
    const dt = still ? 0 : deltaMs / 1000;
    if (deltaMs > 0 && !this.returned) this.log.add(now, deltaMs, this.mainMs, this.work());
    this.returned = false;

    if (!still) this.alpha = this.stepper.advance(dt, () => this.step());
    this.show(this.alpha, dt);
    const { shown } = this;
    const mine = this.player.seat?.vehicle;
    if (this.photo) {
      this.photo.update(
        Math.min(deltaMs / 1000, 0.1), this.input.photoMove(), { x: shown.x, y: shown.y + 1, z: shown.z },
        (from, direction, max) => this.sim.clearDistance(from, direction, max), (x, z) => this.world.provider.ground?.(x, z) ?? 0,
      );
    } else this.follow.update(shown, Math.min(dt, 0.1), (from, direction, max) => this.sim.clearDistance(from, direction, max, mine));
    this.online?.voice?.update(
      this.figures.get(this.player.id)!.track.shown.p, this.follow.yaw, new Map([...this.figures].map(([id, f]) => [id, f.track.shown.p])),
    );
    const ride = this.online?.state.ride;
    this.beacon.visible = !!ride;
    if (ride) this.beacon.position.set(ride.x, ride.y, ride.z);
    const v = mine?.body.linvel() ?? { x: 0, z: 0 };
    const activeChunks = this.world.update(shown.x, shown.z, v.x, v.z, this.settings.drawDistance);
    const { camera } = this.follow;
    const driven = mine && this.player.seat?.name === 'driver' ? mine : null;
    const throttle = driven && !this.photo && (this.bench || this.input.holds('forward')) ? 1 : 0;
    if (!still) this.drivetrain.update(mine?.speed ?? 0, throttle, mine?.kind ?? null, dt);
    this.sound.update(mine?.speed ?? 0, throttle, still ? null : mine?.kind ?? null, this.drivetrain.revs);
    const across = mine ? Math.abs(v.x * Math.cos(mine.heading) + v.z * Math.sin(mine.heading)) : 0;
    this.sound.hear({
      kind: mine?.kind ?? null, speed: mine?.speed ?? this.player.speed, raining: this.visuals?.raining ?? 0, dark: this.visuals?.dark ?? false,
      traffic: this.traffic?.near(shown.x, shown.z, 90) ?? 0, horn: !!driven && this.input.holds('horn'),
      slide: Math.min(1, Math.max(0, across - 1.2) / 3 + (driven && this.input.holds('space') ? 0.7 : 0)), paused: still,
    });
    if (this.fixedView) {
      this.follow.camera.position.copy(this.fixedView.from);
      this.follow.camera.lookAt(this.fixedView.at);
    }
    this.visuals?.update(camera.position, this.fixedView ? camera.position.x : shown.x, this.fixedView ? this.world.provider.ground?.(camera.position.x, camera.position.z) ?? 0 : shown.y, this.fixedView ? camera.position.z : shown.z, dt, [shown.x + v.x * 6, shown.z + v.z * 6]);
    this.traffic?.show(this.alpha, this.visuals?.dark ?? false, !!this.visuals?.people);
    if (this.visuals?.people) this.crowd(this.visuals.people, Math.min(dt, 0.1));
    this.renderer.render(this.scene, camera);

    const mainMs = performance.now() - started;
    const { calls: drawCalls, triangles } = this.renderer.info.render;
    const cost: FrameCost = { drawCalls, triangles, activeChunks };
    this.cost = cost;
    this.mainMs = mainMs;
    if (deltaMs > 0) {
      this.recent.push(deltaMs);
      if (this.recent.length > WINDOW_FRAMES) this.recent.shift();
      if (!this.bench) this.adapt(now);
    }

    if (this.bench?.frame(now, deltaMs, mainMs, cost)) {
      const result = this.bench.finish({
        scene: this.world.id,
        mapHash: this.world.mapHash,
        vehicle: this.scripted,
        capabilities: this.capabilities,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        internalResolution: { ...this.internal },
        settings: { ...this.settings, traffic: this.bench.plan.traffic ?? 'off' },
        simulationSecondsDropped: this.stepper.droppedSeconds,
      });
      this.bench = null;
      void this.traffic?.setLevel(this.settings.traffic);
      this.reset();
      this.events.onBenchmark(result);
    }
    if (now - this.lastHudMs >= HUD_INTERVAL_MS) {
      this.lastHudMs = now;
      this.report(now, cost);
    }
  }

  /** Draws fewer pixels while frames take longer than the 30 FPS target, and recovers slowly. */
  private adapt(now: number): void {
    if (!this.settings.adaptive || !this.visuals || this.recent.length < 60 || now - this.ease.since < 2500) return;
    const last = this.recent.slice(-60).sort((a, b) => a - b);
    const slow = last[45]!;
    const next = slow > 31 ? Math.max(0.65, this.ease.scale - 0.1) : slow < 18 ? Math.min(1, this.ease.scale + 0.05) : this.ease.scale;
    this.ease.since = now;
    if (next === this.ease.scale) return;
    this.ease.scale = next;
    this.resize();
  }

  private report(now: number, cost: FrameCost): void {
    const { shown, player, sim, world } = this;
    const hit = world.roads.nearest(shown.x, shown.y, shown.z);
    const key = this.input.bindings;
    let prompts: Prompt[] = [];
    if (!player.seat) {
      const drive = sim.vehicleInReach(player, 'driver');
      const ride = sim.vehicleInReach(player, 'passenger');
      if (drive) prompts.push({ key: keyLabel(key.interact), text: `Drive ${drive.kind}` });
      if (ride) prompts.push({ key: keyLabel(key.ride), text: 'Ride as passenger' });
    } else if (Math.abs(player.seat.vehicle.speed) < 1.5 && !this.bench) {
      prompts = [{ key: keyLabel(key.interact), text: 'Get out' }];
    }
    const s = summarize(this.recent);
    this.events.onHud({
      ...cost,
      fps: s.medianFps,
      mode: shown.mode,
      speedKmh: Math.abs(shown.speed) * 3.6,
      road: hit?.onRoad ? hit.edge.name ?? 'Unnamed road' : 'Off road',
      roadEnds: !!hit?.onRoad && world.graph.cuts.some((c) => c.way === hit.edge.way && Math.hypot(c.x - shown.x, c.z - shown.z) < 90),
      prompts,
      notice: this.notice(),
      loading: !sim.ready(shown.x, shown.z),
      problem: world.problem ?? this.fault,
      internal: this.internal,
      bench: this.bench?.progress(now) ?? null,
    });
  }

  private notice(): string | null {
    const { online, player, sim } = this;
    if (online) return online.notice && online.notice.until > performance.now() ? online.notice.text : null;
    return player.notice && player.notice.until > sim.time ? player.notice.text : null;
  }
}
