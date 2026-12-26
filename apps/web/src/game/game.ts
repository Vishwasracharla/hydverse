import { FIXED_DT, FixedStepper, stepVehicle } from '@hydverse/sim';
import * as THREE from 'three';
import { BenchmarkRun, type BenchmarkResult, type FrameCost } from './benchmark';
import type { Capabilities } from './capabilities';
import { summarize } from './frameStats';
import { KeyboardInput } from './input';
import { internalSize, type BenchPlan, type GraphicsSettings } from './settings';
import { createCar } from './syntheticScene';
import type { GroundedState, Place, World } from './world';

export interface HudSnapshot extends FrameCost {
  fps: number;
  p95Ms: number;
  speedKmh: number;
  place: Place | null;
  internal: { width: number; height: number };
  bench: { phase: 'warm-up' | 'measuring'; secondsLeft: number } | null;
}

interface Events {
  onHud(hud: HudSnapshot): void;
  onBenchmark(result: BenchmarkResult): void;
  onContextLost(): void;
}

const HUD_INTERVAL_MS = 250;
const WINDOW_FRAMES = 180;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Owns the animation loop. React receives a snapshot four times a second and never per-frame state. */
export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(62, 1, 0.5, 1200);
  private readonly car = createCar();
  private readonly input: KeyboardInput;
  private readonly stepper = new FixedStepper();
  private readonly abort = new AbortController();
  private readonly observer: ResizeObserver;
  private previous: GroundedState;
  private current: GroundedState;
  private pitch = 0;
  private bench: BenchmarkRun | null = null;
  private lastFrameMs: number | null = null;
  private lastHudMs = 0;
  private recent: number[] = [];
  private internal = { width: 1, height: 1 };
  private readonly cameraTarget = new THREE.Vector3();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly world: World,
    private readonly capabilities: Capabilities,
    private settings: GraphicsSettings,
    private readonly events: Events,
  ) {
    this.current = this.previous = world.spawn();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.scene.background = new THREE.Color('#bcd3de');
    this.scene.add(new THREE.HemisphereLight('#e8f3ff', '#8c8465', 2.2));
    const sun = new THREE.DirectionalLight('#fff1d6', 2);
    sun.position.set(0.6, 1, 0.4);
    this.scene.add(sun, world.root, this.car);
    this.input = new KeyboardInput(() => this.bench || this.resetCar());
    this.applySettings(settings);
    this.resetCar();

    const { signal } = this.abort;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.renderer.setAnimationLoop(null);
      this.events.onContextLost();
    }, { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.bench) this.bench.hidden = true;
    }, { signal });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  applySettings(settings: GraphicsSettings): void {
    this.settings = settings;
    this.world.setMaterials(settings.materials);
    this.scene.fog = new THREE.Fog('#bcd3de', settings.drawDistance * 0.35, settings.drawDistance);
    this.resize();
  }

  startBenchmark(plan: BenchPlan): void {
    this.resetCar();
    this.bench = new BenchmarkRun(plan);
  }

  cancelBenchmark(): void {
    this.bench = null;
    this.resetCar();
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.abort.abort();
    this.observer.disconnect();
    this.input.dispose();
    this.world.dispose();
    this.car.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    this.renderer.dispose();
  }

  private resetCar(): void {
    this.current = this.previous = this.world.spawn();
    this.pitch = 0;
    this.stepper.reset();
    this.placeCamera(this.current.x, this.current.y, this.current.z, this.current.heading, 1);
  }

  private resize(): void {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    const next = internalSize(clientWidth, clientHeight, window.devicePixelRatio, this.settings);
    if (next.width === this.internal.width && next.height === this.internal.height) return;
    if (this.bench) this.bench.resized = true;
    this.internal = next;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(next.width, next.height, false);
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
  }

  private step(): void {
    this.previous = this.current;
    const input = this.bench ? this.world.autopilot(this.current) : this.input.read();
    const next = stepVehicle(this.current, input, this.world.onRoad(this.current), FIXED_DT);
    const y = this.world.heightAt(next.x, next.z, this.current.y);
    // Water, deck edges and the map boundary stop the car.
    this.current = y === null ? { ...this.current, speed: 0 } : { ...next, y };
  }

  private placeCamera(x: number, y: number, z: number, heading: number, blend: number): void {
    this.cameraTarget.set(x - Math.sin(heading) * 8.5, y + 3.75, z + Math.cos(heading) * 8.5);
    this.camera.position.lerp(this.cameraTarget, blend);
    this.camera.lookAt(x + Math.sin(heading) * 4, y + 1.15, z - Math.cos(heading) * 4);
  }

  private frame(now: number): void {
    const deltaMs = this.lastFrameMs === null ? 0 : now - this.lastFrameMs;
    this.lastFrameMs = now;
    const started = performance.now();

    const alpha = this.stepper.advance(deltaMs / 1000, () => this.step());
    const x = lerp(this.previous.x, this.current.x, alpha);
    const z = lerp(this.previous.z, this.current.z, alpha);
    const heading = lerp(this.previous.heading, this.current.heading, alpha);
    const y = lerp(this.previous.y, this.current.y, alpha);
    const settle = (rate: number) => 1 - Math.exp((-rate * deltaMs) / 1000);
    const nose = this.world.heightAt(x + Math.sin(heading) * 1.3, z - Math.cos(heading) * 1.3, y) ?? y;
    const tail = this.world.heightAt(x - Math.sin(heading) * 1.3, z + Math.cos(heading) * 1.3, y) ?? y;
    this.pitch = lerp(this.pitch, Math.atan((nose - tail) / 2.6), settle(12));
    this.car.position.set(x, y, z);
    this.car.rotation.set(this.pitch, -heading, 0, 'YXZ');
    // Frame-rate independent smoothing.
    this.placeCamera(x, y, z, heading, settle(7));
    const activeChunks = this.world.updateVisible(x, z, this.settings.drawDistance);
    this.renderer.render(this.scene, this.camera);

    const mainMs = performance.now() - started;
    const { calls: drawCalls, triangles } = this.renderer.info.render;
    const cost: FrameCost = { drawCalls, triangles, activeChunks };
    if (deltaMs > 0) {
      this.recent.push(deltaMs);
      if (this.recent.length > WINDOW_FRAMES) this.recent.shift();
    }

    if (this.bench?.frame(now, deltaMs, mainMs, cost)) {
      const result = this.bench.finish({
        scene: this.world.id,
        mapHash: this.world.mapHash,
        capabilities: this.capabilities,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        internalResolution: { ...this.internal },
        settings: { ...this.settings },
        simulationSecondsDropped: this.stepper.droppedSeconds,
      });
      this.bench = null;
      this.resetCar();
      this.events.onBenchmark(result);
    }
    if (now - this.lastHudMs >= HUD_INTERVAL_MS) {
      this.lastHudMs = now;
      const s = summarize(this.recent);
      this.events.onHud({
        ...cost,
        fps: s.medianFps,
        p95Ms: s.p95Ms,
        speedKmh: Math.abs(this.current.speed) * 3.6,
        internal: this.internal,
        place: this.world.place(this.current),
        bench: this.bench?.progress(now) ?? null,
      });
    }
  }
}
