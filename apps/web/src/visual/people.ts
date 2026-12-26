import * as THREE from 'three';

export type Move = 'idle' | 'look' | 'talk' | 'walk' | 'run' | 'sit' | 'wave' | 'drive' | 'ride';
interface Clip { start: number; count: number; fps: number; metresPerSecond: number }
interface Entry { id: string; sex: 'm' | 'f'; vertices: number; position: number; normal: number; uv: number; joint: number; weight: number; levels: { at: number; count: number }[]; frames: number; clips: Record<Move, Clip> }
interface PeopleFile { scale: number; bones: number; people: Entry[] }
/** Most people of one kind and level of detail drawn at once */
const ROOM = 48;
const LEVELS = [14, 40] as const;

const SKIN = /* glsl */ `
attribute vec4 joint; attribute vec4 weight; attribute vec4 pose; attribute float poseB;
uniform highp sampler2D tBones;
vec4 rowAt(int bone, int row) {
  int x = bone * 3 + row;
  vec4 a = mix(texelFetch(tBones, ivec2(x, int(pose.x)), 0), texelFetch(tBones, ivec2(x, int(pose.y)), 0), pose.z);
  return pose.w > 0.001 ? mix(a, texelFetch(tBones, ivec2(x, int(poseB)), 0), pose.w) : a;
}
vec4 S0, S1, S2;
void gather() {
  S0 = S1 = S2 = vec4(0.0);
  for (int i = 0; i < 4; i++) if (weight[i] > 0.02) { int b = int(joint[i] + 0.5); S0 += rowAt(b, 0) * weight[i]; S1 += rowAt(b, 1) * weight[i]; S2 += rowAt(b, 2) * weight[i]; }
  float all = dot(weight, step(vec4(0.02), weight));
  S0 /= all; S1 /= all; S2 /= all;
}`;

function skinned(m: THREE.Material, bones: THREE.Texture): void {
  m.onBeforeCompile = (s) => {
    s.uniforms.tBones = { value: bones };
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SKIN}`)
      .replace('void main() {', 'void main() {\n  gather();')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(dot(S0.xyz, normal), dot(S1.xyz, normal), dot(S2.xyz, normal));')
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(dot(S0, vec4(position, 1.0)), dot(S1, vec4(position, 1.0)), dot(S2, vec4(position, 1.0)));');
  };
  m.customProgramCacheKey = () => 'people';
}

/** What one person is doing, with a short blend from the move before. */
export class Acting {
  move: Move = 'idle';
  private time = 0;
  private last = 0;
  private blend = 0;
  constructor(readonly kind: number, offset = 0) { this.time = offset; }

  /** speed only matters for walking and running, so feet keep up with the ground. */
  play(people: People, move: Move, dt: number, speed = 0): void {
    if (move !== this.move) {
      this.last = this.frame(people);
      this.blend = 1;
      this.move = move;
      if (move === 'wave' || move === 'drive' || move === 'ride') this.time = 0;
    }
    const clip = people.clip(this.kind, move);
    this.time += dt * (clip.metresPerSecond > 0.4 && (move === 'walk' || move === 'run') ? Math.min(2.2, speed / clip.metresPerSecond) : 1);
    this.blend = Math.max(0, this.blend - dt * 4.5);
  }

  private frame(people: People): number {
    const c = people.clip(this.kind, this.move);
    return c.start + Math.floor((this.time * c.fps) % c.count);
  }

  /** Writes frame, next frame, the share between them and the share of the move before. */
  write(people: People, pose: Float32Array, before: Float32Array, i: number): void {
    const c = people.clip(this.kind, this.move), at = (this.time * c.fps) % c.count, f = Math.floor(at);
    pose[i * 4] = c.start + f;
    pose[i * 4 + 1] = c.start + ((f + 1) % c.count);
    pose[i * 4 + 2] = at - f;
    pose[i * 4 + 3] = this.blend * this.blend * (3 - 2 * this.blend);
    before[i] = this.last;
  }
}

/** Every person on screen, drawn as instances. Moves are read from a table on the graphics chip, so a crowd costs little. */
export class People {
  readonly root = new THREE.Group();
  private readonly meshes: { mesh: THREE.InstancedMesh; pose: THREE.InstancedBufferAttribute; before: THREE.InstancedBufferAttribute }[][];
  private readonly turned = new THREE.Matrix4().makeRotationY(Math.PI);
  private readonly owned: { dispose(): void }[] = [];

  static async load(base = `${import.meta.env.BASE_URL}assets/people/`): Promise<People | null> {
    const head = await fetch(`${base}people.json`);
    if (!head.ok || !head.headers.get('content-type')?.includes('json')) return null;
    const file = (await head.json()) as PeopleFile, loader = new THREE.TextureLoader();
    const [data, ...pictures] = await Promise.all([
      fetch(`${base}people.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('People could not load')))),
      ...file.people.map((p) => loader.loadAsync(`${base}${p.id}.webp`)),
    ]);
    return new People(file, data as ArrayBuffer, pictures as THREE.Texture[]);
  }

  private constructor(private readonly file: PeopleFile, data: ArrayBuffer, pictures: THREE.Texture[]) {
    this.meshes = file.people.map((p, k) => {
      const n = p.vertices, f32 = (typed: Int16Array | Int8Array, by: number) => Float32Array.from({ length: n * 3 }, (_, i) => typed[Math.floor(i / 3) * 4 + (i % 3)]! * by);
      const position = new THREE.BufferAttribute(f32(new Int16Array(data, p.position, n * 4), file.scale), 3);
      const normal = new THREE.BufferAttribute(f32(new Int8Array(data, p.normal, n * 4), 1 / 127), 3);
      const uv = new THREE.BufferAttribute(new Uint16Array(data, p.uv, n * 2), 2, true);
      const joint = new THREE.BufferAttribute(new Uint8Array(data, p.joint, n * 4), 4), weight = new THREE.BufferAttribute(new Uint8Array(data, p.weight, n * 4), 4, true);
      const total = Math.max(...Object.values(p.clips).map((c) => c.start + c.count));
      const bones = new THREE.DataTexture(new Uint16Array(data, p.frames, total * file.bones * 12), file.bones * 3, total, THREE.RGBAFormat, THREE.HalfFloatType);
      bones.needsUpdate = true;
      const map = pictures[k]!;
      map.flipY = false;
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      const m = new THREE.MeshStandardMaterial({ map, roughness: 0.82, alphaTest: 0.4, side: THREE.DoubleSide, name: 'Person' });
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      skinned(m, bones);
      skinned(depth, bones);
      this.owned.push(bones, map, m, depth);
      return p.levels.map((l, level) => {
        const g = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries({ position, normal, uv, joint, weight })) g.setAttribute(name, a);
        g.setIndex(new THREE.BufferAttribute(new Uint16Array(data, l.at, l.count), 1));
        const pose = new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4), before = new THREE.InstancedBufferAttribute(new Float32Array(ROOM), 1);
        pose.setUsage(THREE.DynamicDrawUsage);
        before.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('pose', pose);
        g.setAttribute('poseB', before);
        const mesh = new THREE.InstancedMesh(g, m, ROOM);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.customDepthMaterial = depth;
        mesh.castShadow = level < 2;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.root.add(mesh);
        this.owned.push(g, mesh);
        return { mesh, pose, before };
      });
    });
  }

  get kinds(): number { return this.file.people.length; }
  clip(kind: number, move: Move): Clip { return this.file.people[kind]!.clips[move]; }
  /** Same person for the same name everywhere */
  kindOf(id: string): number { return [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % this.kinds; }

  begin(): void {
    for (const levels of this.meshes) for (const l of levels) l.mesh.count = 0;
  }

  /** place is where the feet are, facing north before turning, like the vehicles. */
  add(acting: Acting, place: THREE.Matrix4, away: number): void {
    const l = this.meshes[acting.kind]![away < LEVELS[0] ? 0 : away < LEVELS[1] ? 1 : 2]!, i = l.mesh.count;
    if (i >= ROOM) return;
    l.mesh.setMatrixAt(i, scratch.multiplyMatrices(place, this.turned));
    acting.write(this, l.pose.array as Float32Array, l.before.array as Float32Array, i);
    l.mesh.count = i + 1;
  }

  end(): void {
    for (const levels of this.meshes) for (const l of levels) {
      l.mesh.visible = l.mesh.count > 0;
      if (l.mesh.count) l.mesh.instanceMatrix.needsUpdate = l.pose.needsUpdate = l.before.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const x of this.owned) x.dispose();
  }
}
const scratch = new THREE.Matrix4();
