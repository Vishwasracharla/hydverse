import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

import type { TimeOfDay } from '../game/settings';
interface SkyInfo { u: number; v: number; horizon: [number, number, number] }

const LOOK: Record<TimeOfDay, { sun: string; strength: number; high: number; fill: number; env: number; exposure: number; hemi: [string, string]; sky: number; haze: string }> = {
  afternoon: { sun: '#ffd3a0', strength: 5.2, high: 0.44, fill: 0.5, env: 0.85, exposure: 0.92, hemi: ['#cfe0f2', '#8a6a4c'], sky: 1, haze: '#c9c4b4' },
  sunset: { sun: '#ff9a55', strength: 3.4, high: 0.2, fill: 0.3, env: 0.8, exposure: 0.85, hemi: ['#b9c6e6', '#7c5540'], sky: 0.86, haze: '#c8a98c' },
  night: { sun: '#9db4e6', strength: 0.7, high: 0.9, fill: 1.5, env: 0.3, exposure: 1.15, hemi: ['#46567e', '#4a3a2c'], sky: 0.12, haze: '#2a2833' },
};
/** Late afternoon light in December comes from the south-west. */
const SUN_BEARING = new THREE.Vector2(-0.86, 0.5).normalize();

/** Scene-linear colour that the film curve turns into the wanted screen colour, so fog meets the sky without a line. */
function beforeFilm(target: THREE.Color, exposure: number): THREE.Color {
  const film = (c: THREE.Color) => {
    const [r, g, b] = [c.r, c.g, c.b].map((v) => (v * exposure) / 0.6) as [number, number, number];
    const i = [0.59719 * r + 0.35458 * g + 0.04823 * b, 0.076 * r + 0.90834 * g + 0.01566 * b, 0.0284 * r + 0.13383 * g + 0.83777 * b];
    const [x, y, z] = i.map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081)) as [number, number, number];
    return [1.60475 * x - 0.53108 * y - 0.07367 * z, -0.10208 * x + 1.10813 * y - 0.00605 * z, -0.00327 * x - 0.07276 * y + 1.07602 * z];
  };
  const c = target.clone();
  for (let i = 0; i < 40; i++) {
    const [r, g, b] = film(c) as [number, number, number];
    c.setRGB(c.r * (target.r / Math.max(1e-4, r)) ** 0.7, c.g * (target.g / Math.max(1e-4, g)) ** 0.7, c.b * (target.b / Math.max(1e-4, b)) ** 0.7);
  }
  return c;
}

/** Sky, sun, fill light, haze and reflections for one time of day. */
export class Sky {
  readonly root = new THREE.Group();
  readonly sun = new THREE.DirectionalLight('#fff', 1);
  readonly toSun = new THREE.Vector3(0, 1, 0);
  time: TimeOfDay = 'afternoon';
  private readonly fill = new THREE.HemisphereLight('#fff', '#888', 1);
  private readonly dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private environment: THREE.WebGLRenderTarget | null = null;
  private picture: THREE.Texture | null = null;
  private info: Record<string, SkyInfo> | null = null;
  private loading = 0;
  private reach = 80;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly base = `${import.meta.env.BASE_URL}assets/skies/`) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1000, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
        uniforms: { sky: { value: null }, turn: { value: 0 }, haze: { value: new THREE.Color() }, level: { value: 1 }, top: { value: 0.13 } },
        vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform sampler2D sky; uniform float turn, level, top; uniform vec3 haze; varying vec3 d;
          void main() {
            vec3 n = normalize(d);
            // The picture holds the top 1088 of 2048 rows.
            vec2 at = vec2(fract(atan(n.z, n.x) / 6.2831853 + 0.5 - turn), 1.0 - (0.5 - asin(max(n.y, -0.02)) / 3.1415927) * 2048.0 / 1088.0);
            vec3 c = textureLod(sky, at, 0.0).rgb * level;
            gl_FragColor = vec4(mix(haze, c, smoothstep(-0.01, top, n.y)), 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dome.renderOrder = -100;
    this.dome.frustumCulled = false;
    this.root.add(this.dome, this.fill, this.sun, this.sun.target);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
  }

  shadows(size: number, reach: number): void {
    this.reach = reach;
    this.sun.castShadow = size > 0;
    const c = this.sun.shadow.camera;
    Object.assign(c, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 420 });
    c.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(Math.max(1, size), Math.max(1, size));
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  async set(time: TimeOfDay, distance: number): Promise<void> {
    const mine = ++this.loading;
    this.info ??= (await (await fetch(`${this.base}skies.json`)).json()) as Record<string, SkyInfo>;
    const [light, picture] = await Promise.all([
      new HDRLoader().loadAsync(`${this.base}${time}.hdr`),
      new THREE.TextureLoader().loadAsync(`${this.base}${time}.jpg`),
    ]);
    if (mine !== this.loading) {
      light.dispose();
      picture.dispose();
      return;
    }
    const look = LOOK[time], info = this.info[time]!;
    this.time = time;
    light.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const environment = pmrem.fromEquirectangular(light);
    pmrem.dispose();
    light.dispose();
    this.environment?.dispose();
    this.environment = environment;
    this.picture?.dispose();
    this.picture = picture;
    picture.colorSpace = THREE.SRGBColorSpace;
    picture.wrapS = THREE.RepeatWrapping;
    picture.generateMipmaps = false;
    picture.minFilter = THREE.LinearFilter;

    // Turn the picture so its sun stands where the sunlight comes from.
    const wanted = Math.atan2(SUN_BEARING.y, SUN_BEARING.x) / (Math.PI * 2) + 0.5;
    const turn = time === 'night' ? 0 : wanted - info.u;
    const u = this.dome.material.uniforms;
    u.sky!.value = picture;
    u.turn!.value = turn;
    u.level!.value = look.sky;
    // City glow reaches high into the night sky.
    u.top!.value = time === 'night' ? 0.75 : 0.13;
    const haze = new THREE.Color(look.haze);
    u.haze!.value = haze;
    this.scene.environment = environment.texture;
    this.scene.environmentRotation.set(0, -turn * Math.PI * 2, 0);
    this.scene.environmentIntensity = look.env;
    this.scene.background = null;
    this.toSun.set(SUN_BEARING.x * Math.cos(look.high), Math.sin(look.high), SUN_BEARING.y * Math.cos(look.high)).normalize();
    this.sun.color.set(look.sun);
    this.sun.intensity = look.strength;
    this.fill.color.set(look.hemi[0]);
    this.fill.groundColor.set(look.hemi[1]);
    this.fill.intensity = look.fill;
    this.renderer.toneMappingExposure = look.exposure;
    this.haze(distance);
  }

  haze(distance: number): void {
    const c = beforeFilm(new THREE.Color(LOOK[this.time].haze), LOOK[this.time].exposure);
    this.scene.fog = new THREE.Fog(c, distance * 0.12, distance * 1.02);
  }

  /** Keeps the sky and the shadowed area around the viewer, in whole shadow pixels so edges do not crawl. */
  follow(camera: THREE.Vector3, x: number, y: number, z: number): void {
    this.dome.position.copy(camera);
    const texel = (this.reach * 2) / this.sun.shadow.mapSize.x;
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), this.toSun).normalize();
    const up = new THREE.Vector3().crossVectors(this.toSun, right);
    const at = new THREE.Vector3(x, y, z);
    const snap = (axis: THREE.Vector3) => at.addScaledVector(axis, Math.round(at.dot(axis) / texel) * texel - at.dot(axis));
    snap(right);
    snap(up);
    this.sun.target.position.copy(at);
    this.sun.position.copy(at).addScaledVector(this.toSun, 200);
  }

  dispose(): void {
    this.loading++;
    this.environment?.dispose();
    this.picture?.dispose();
    this.dome.geometry.dispose();
    this.dome.material.dispose();
    this.sun.shadow.map?.dispose();
  }
}
