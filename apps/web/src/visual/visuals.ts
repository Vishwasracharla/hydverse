import type { Relief, VehicleKind } from '@hydverse/sim';
import * as THREE from 'three';
import type { VehicleModel } from '../game/models';
import { District } from './district';
import { Far } from './far';
import { Library } from './library';
import { People } from './people';
import { QUALITY, type QualityName } from './quality';
import type { TimeOfDay, Weather } from '../game/settings';
import { Rain } from './rain';
import { Sky } from './sky';
import { citySurfaces, waterMaterial, WET, type SurfaceName } from './surfaces';
import { Garage } from './vehicles';

/** Everything that makes the scene look real. The simulation never depends on it. */
export class Visuals {
  readonly sky: Sky;
  readonly library: Library;
  readonly garage = new Garage();
  surfaces!: Record<SurfaceName, THREE.MeshStandardMaterial>;
  water!: THREE.MeshStandardMaterial;
  /** Generic walls for buildings outside the detailed area */
  facade!: THREE.MeshStandardMaterial;
  district: District | null = null;
  /** Null when their files are missing. Players are then drawn as simple figures. */
  people: People | null = null;
  /** The city beyond the loaded tiles */
  far: Far | null = null;
  /** The headlight beam of the vehicle this player is in. It is dimmed, not removed: removing a light rebuilds every program. */
  readonly beam = new THREE.SpotLight('#ffedcf', 0, 70, 0.5, 0.65, 1.6);
  private readonly clock = { value: 0 };
  private readonly night = { value: 0 };
  private readonly rain = new Rain(this.clock);

  quality: QualityName;

  private constructor(renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, quality: QualityName) {
    this.quality = quality;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sky = new Sky(renderer, scene);
    this.library = new Library(renderer, QUALITY[quality].anisotropy);
    this.beam.position.set(0, 0.75, -1.6);
    this.beam.target.position.set(0, -0.6, -16);
    this.beam.visible = false;
    scene.add(this.sky.root, this.rain.mesh, this.beam, this.beam.target);
  }

  static async load(renderer: THREE.WebGLRenderer, scene: THREE.Scene, quality: QualityName, time: TimeOfDay, weather: Weather, map: { base: string; hash: string; tileSize: number; waterY: number; relief: Relief | null } | null, start: readonly [number, number] = [0, 0]): Promise<Visuals> {
    const v = new Visuals(renderer, scene, quality);
    try {
      const q = QUALITY[quality];
      v.sky.shadows(q.shadow, q.shadowReach);
      const [surfaces, people] = await Promise.all([citySurfaces(v.library), People.load().catch(() => null), v.garage.load(v.library), v.sky.set(time, weather)]);
      v.surfaces = surfaces;
      v.people = people;
      if (people) scene.add(people.root);
      v.water = waterMaterial(v.clock);
      v.facade = facadeMaterial(v.night, q.anisotropy);
      if (map) [v.district, v.far] = await Promise.all([
        District.load(v.library, map.base, map.hash, map.tileSize, surfaces, q, map.waterY, map.relief),
        Far.load(map.base, map.hash, map.tileSize, map.relief, v.facade),
      ]);
      if (v.far) scene.add(v.far.root);
      if (v.district) {
        await v.district.preload(...start);
        scene.add(v.district.root);
        v.setQuality(quality);
      }
      v.applyTime(weather);
      return v;
    } catch (error) {
      // Leave nothing half drawn behind.
      scene.remove(v.sky.root, v.rain.mesh);
      if (v.district) scene.remove(v.district.root);
      if (v.far) scene.remove(v.far.root);
      if (v.people) scene.remove(v.people.root);
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.shadowMap.enabled = false;
      v.dispose();
      throw error;
    }
  }

  get dark(): boolean {
    return this.sky.dark > 0.5;
  }

  async setTime(time: TimeOfDay, weather: Weather): Promise<void> {
    await this.sky.set(time, weather);
    this.applyTime(weather);
  }

  /** 0 is dry, 1 is heavy rain, for sound */
  raining = 0;

  private applyTime(weather: Weather): void {
    const level = this.sky.dark;
    this.raining = { clear: 0, cloudy: 0, overcast: 0, mist: 0, rain: 0.45, storm: 1 }[weather];
    WET.value = { clear: 0, cloudy: 0, overcast: 0.12, mist: 0.25, rain: 0.8, storm: 1 }[weather];
    this.rain.set(this.raining, new THREE.Color('#aeb9c2').multiplyScalar(1 - level * 0.7));
    this.night.value = level;
    this.beam.visible = this.dark;
    this.district?.setNight(level);
  }

  setQuality(name: QualityName): void {
    const q = QUALITY[name];
    this.quality = name;
    this.sky.shadows(q.shadow, q.shadowReach);
    this.district?.setQuality(q);
  }

  vehicle(kind: VehicleKind): VehicleModel {
    return this.garage.create(kind);
  }

  /** Fits the headlight beam to a vehicle, or switches it off. */
  shine(body: THREE.Object3D | null): void {
    this.beam.intensity = body ? 260 : 0;
    if (body && this.beam.parent !== body) body.add(this.beam, this.beam.target);
  }

  update(camera: THREE.Vector3, x: number, y: number, z: number, dt: number, ahead?: readonly [number, number]): void {
    this.clock.value += dt;
    this.sky.follow(camera, x, y, z);
    this.rain.follow(camera);
    this.district?.update(camera.x, camera.z, ahead);
    this.far?.update(camera.x, camera.z);
  }

  dispose(): void {
    this.sky.dispose();
    this.rain.dispose();
    this.beam.dispose();
    this.garage.dispose();
    this.district?.dispose();
    this.far?.dispose();
    this.people?.dispose();
    for (const m of Object.values(this.surfaces ?? {})) m.dispose();
    this.water?.dispose();
    this.facade?.map?.dispose();
    this.facade?.roughnessMap?.dispose();
    this.facade?.dispose();
    this.library.dispose();
    this.scene.environment = null;
  }
}

/** Four by four bays of varied windows, so distant blocks do not repeat one window. */
export function facadeMaterial(night: { value: number }, anisotropy: number): THREE.MeshStandardMaterial {
  const N = 4, S = 512, B = S / N;
  const draw = (paint: (g: CanvasRenderingContext2D) => void, colour: boolean) => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    paint(c.getContext('2d')!);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / (3.6 * N), 1 / (3.3 * N));
    t.anisotropy = anisotropy;
    if (colour) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const cells = (f: (x: number, y: number, k: number) => void) => { for (let i = 0; i < N * N; i++) f((i % N) * B, Math.floor(i / N) * B, (i * 7) % 16); };
  const map = draw((g) => {
    g.fillStyle = '#f3f1ec';
    g.fillRect(0, 0, S, S);
    cells((x, y, k) => {
      g.fillStyle = '#cfcac0';
      g.fillRect(x, y, B, 9);
      g.fillStyle = 'rgba(60,50,40,0.28)';
      g.fillRect(x, y + 9, B, 5);
      const balcony = k % 5 === 1;
      const [wx, wy, ww, wh] = balcony ? [16, 30, 96, 90] : [30, 38, 68, 52];
      g.fillStyle = 'rgba(40,35,30,0.45)';
      g.fillRect(x + wx - 6, y + wy - 12, ww + 12, 14);
      g.fillStyle = '#e6e2d8';
      g.fillRect(x + wx - 8, y + wy - 14, ww + 16, 7);
      const s = g.createLinearGradient(0, y + wy, 0, y + wy + wh);
      s.addColorStop(0, '#2c3a42');
      s.addColorStop(1, ['#4c5d66', '#39484f', '#5d6a6e'][k % 3]!);
      g.fillStyle = s;
      g.fillRect(x + wx, y + wy, ww, wh);
      g.fillStyle = '#d9d5cb';
      g.fillRect(x + wx + ww / 2 - 2, y + wy, 4, wh);
      if (balcony) {
        g.fillStyle = ['#b9a48a', '#8f6a55', '#c7c1b4'][k % 3]!;
        g.fillRect(x + 6, y + 82, B - 12, 38);
      } else if (k % 4 === 2) {
        g.fillStyle = '#c9c8c2';
        g.fillRect(x + 101, y + 78, 20, 15);
      }
    });
    // Roofs sample this corner.
    g.fillStyle = '#e9e5dc';
    g.fillRect(0, S - 6, 6, 6);
  }, true);
  const roughnessMap = draw((g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, S, S);
    g.fillStyle = '#ff2000';
    cells((x, y, k) => (k % 5 === 1 ? g.fillRect(x + 16, y + 30, 96, 52) : g.fillRect(x + 30, y + 38, 68, 52)));
  }, false);
  const m = new THREE.MeshStandardMaterial({ map, roughnessMap, vertexColors: true, roughness: 0.95 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uNight = night;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        // Negative U is reserved for mapped offices. Roof UVs remain zero.
        vec2 bay = vec2(abs(vMapUv.x), vMapUv.y) * 4.0;
        vec2 localBay = fract(bay);
        float officeMask = 0.0;
        if (vMapUv.y < -0.0005) {
          // Below the ground floor: the base that reaches down a slope.
          diffuseColor.rgb = vec3(0.42, 0.39, 0.35);
        } else if (vMapUv.x < 0.0) {
          vec2 edge = min(localBay, 1.0 - localBay);
          float pane = abs(localBay.x - 0.5);
          float aa = clamp(fwidth(bay.x), 0.002, 0.15);
          float mullion = smoothstep(0.005, 0.011 + aa, min(pane, edge.x));
          float slab = smoothstep(0.06, 0.10, edge.y);
          officeMask = mullion * slab;
          float blind = fract(sin(dot(floor(bay * vec2(2.,1.)),vec2(13.1,57.7))) * 4375.1);
          vec3 glazing = mix(vec3(0.045,0.105,0.15), vec3(0.21,0.34,0.41), blind);
          glazing *= 0.72 + 0.28 * localBay.y;
          diffuseColor.rgb = mix(vec3(0.27,0.31,0.33) * (0.6 + 0.4 * slab), glazing, officeMask);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (vMapUv.x < 0.0) roughnessFactor = mix(0.68, 0.16, officeMask);`)
      .replace('#include <emissivemap_fragment>', `
        vec2 room = floor(vMapUv * 4.0);
        float r1 = fract(sin(dot(room, vec2(41.3, 289.1))) * 43758.5);
        totalEmissiveRadiance += vec3(1.0, 0.68, 0.36) * step(0.6, r1) * (vMapUv.x < 0.0 ? officeMask : 1.0 - texelRoughness.g) * uNight * 0.8;`);
  };
  return m;
}
