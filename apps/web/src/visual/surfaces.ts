import * as THREE from 'three';
import type { Library } from './library';

/** A colour, or linear gains above 1 for photos that are darker than the real ground */
type Tint = string | [number, number, number];
const toned = (t: Tint | undefined) => (Array.isArray(t) ? new THREE.Color().setRGB(...t) : new THREE.Color(t ?? '#ffffff'));

/** How wet the ground is, shared by every surface */
export const WET = { value: 0 };

export interface SurfaceOptions {
  colour: THREE.Texture | null;
  normal?: THREE.Texture | null;
  /** Second material mixed in by large soft patches */
  mix?: { colour: THREE.Texture | null; normal?: THREE.Texture | null; metres: number; amount: number; tint?: Tint };
  /** Metres covered by one repeat */
  metres: number;
  tint?: Tint;
  roughness?: number;
  bumps?: number;
  /** Extra road wear: stains, patches and wheel polish */
  worn?: boolean;
  /** Rain marks, dust and faded paint on walls whose texture coordinates carry their height */
  aged?: boolean;
  vertexColors?: boolean;
  material?: THREE.MeshStandardMaterialParameters;
}

const HEAD = /* glsl */ `
varying vec3 vPlace;
varying vec3 vFace;
varying vec2 vWall;
uniform sampler2D tA; uniform sampler2D tAn; uniform sampler2D tB; uniform sampler2D tBn;
uniform vec3 uTintB; uniform float uWet; uniform vec4 uSurface; // metres A, metres B, bump strength, mix amount
float blotch(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  #define H(q) fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453)
  return mix(mix(H(i), H(i + vec2(1, 0)), f.x), mix(H(i + vec2(0, 1)), H(i + vec2(1, 1)), f.x), f.y); }
vec3 sT, sB; float sMix; float sPool;
`;

/** A physically based material laid out in world metres, so map geometry needs no texture coordinates. */
export function surface(o: SurfaceOptions): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: toned(o.tint), roughness: o.roughness ?? 0.92, metalness: 0, vertexColors: o.vertexColors ?? false, ...o.material });
  const mixing = !!o.mix?.colour;
  m.defines = { ...m.defines, ...(o.normal ? { SURFACE_BUMP: 1 } : {}), ...(mixing ? { SURFACE_MIX: 1 } : {}), ...(o.worn ? { SURFACE_WORN: 1 } : {}), ...(o.aged ? { SURFACE_AGED: 1 } : {}) };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      tA: { value: o.colour }, tAn: { value: o.normal ?? null }, tB: { value: o.mix?.colour ?? null }, tBn: { value: o.mix?.normal ?? o.normal ?? null },
      uWet: WET, uTintB: { value: toned(o.mix?.tint) }, uSurface: { value: new THREE.Vector4(o.metres, o.mix?.metres ?? 1, o.bumps ?? 1, o.mix?.amount ?? 0) },
    });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFace;\nvarying vec2 vWall;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef SURFACE_AGED
          vWall = uv;
        #endif
        vec4 place = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          place = instanceMatrix * place;
        #endif
        vPlace = (modelMatrix * place).xyz; vFace = mat3(modelMatrix) * objectNormal;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec3 face = normalize(vFace);
        if (abs(face.y) > 0.6) { sT = vec3(1, 0, 0); sB = vec3(0, 0, -1); } else { sT = normalize(vec3(face.z, 0, -face.x)); sB = vec3(0, 1, 0); }
        vec2 flatAt = vec2(dot(vPlace, sT), dot(vPlace, sB));
        vec3 tone = texture2D(tA, flatAt / uSurface.x).rgb;
        // A second, larger reading hides the repeat.
        float broad = texture2D(tA, flatAt / (uSurface.x * 6.3)).g;
        tone *= 0.8 + min(broad * 0.62, 0.35);
        sMix = 0.0;
        #ifdef SURFACE_MIX
          float cover = blotch(flatAt / 17.0) * 0.6 + blotch(flatAt / 5.3 + 9.0) * 0.3 + broad * 0.25;
          sMix = smoothstep(1.0 - uSurface.w, 1.25 - uSurface.w, cover);
          tone = mix(tone, texture2D(tB, flatAt / uSurface.y).rgb * uTintB / max(diffuse, vec3(0.01)), sMix);
        #endif
        #ifdef SURFACE_WORN
          float patchy = smoothstep(0.66, 0.7, blotch(floor(flatAt / 3.1) * 7.7 + 0.5)) * step(0.72, blotch(flatAt / 23.0));
          tone *= 1.0 - 0.28 * patchy;
          tone *= 0.86 + 0.24 * blotch(flatAt / 9.0);
          float oil = smoothstep(0.74, 0.92, blotch(flatAt / 1.7 + 40.0)) * smoothstep(0.5, 0.8, blotch(flatAt / 13.0 + 5.0));
          tone *= 1.0 - 0.3 * oil;
        #endif
        #ifdef SURFACE_AGED
          tone *= 0.9 + 0.16 * blotch(flatAt / 7.0);
          if (vWall.x > 9.0 && abs(face.y) < 0.6) {
            float under = vWall.x - 10.0 - vWall.y;
            float runs = blotch(vec2(flatAt.x * 1.9, flatAt.y * 0.09)) * 0.6 + blotch(vec2(flatAt.x * 5.3, flatAt.y * 0.2 + 7.0)) * 0.4;
            // Dark runs below the parapet, and dust thrown up from the street
            tone *= 1.0 - 0.42 * smoothstep(0.42, 0.8, runs) * (0.25 + 0.75 * exp(-under * 0.35));
            tone = mix(tone, tone * vec3(0.66, 0.56, 0.47), exp(-max(0.0, vWall.y) * 1.5) * (0.45 + 0.5 * blotch(flatAt * 1.4)));
          }
        #endif
        // Wet ground is darker, and rain stands in the low spots.
        float level = max(0.0, face.y);
        sPool = 0.0;
        #ifdef SURFACE_WORN
          sPool = uWet * smoothstep(0.56, 0.74, blotch(flatAt / 4.7 + 3.0) * 0.7 + blotch(flatAt / 1.3) * 0.3 + uWet * 0.08) * level;
        #endif
        tone *= 1.0 - uWet * (0.16 + 0.42 * level);
        diffuseColor.rgb *= tone;`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(roughness * (0.82 + 0.36 * (1.0 - broad)), 0.05, 1.0);
        #ifdef SURFACE_WORN
          roughnessFactor -= 0.22 * oil;
          roughnessFactor = mix(roughnessFactor, 0.55, uWet * 0.8 * level);
          roughnessFactor = mix(roughnessFactor, 0.12, sPool);
        #else
          roughnessFactor = mix(roughnessFactor, 0.6, uWet * 0.7 * level);
        #endif`)
      .replace('#include <normal_fragment_maps>', `
        #ifdef SURFACE_BUMP
          vec3 bump = texture2D(tAn, flatAt / uSurface.x).xyz * 2.0 - 1.0;
          #ifdef SURFACE_MIX
            bump = mix(bump, texture2D(tBn, flatAt / uSurface.y).xyz * 2.0 - 1.0, sMix);
          #endif
          bump.xy *= uSurface.z * (1.0 - 0.97 * sPool);
          normal = normalize(mat3(viewMatrix) * normalize(sT * bump.x + sB * -bump.y + face * bump.z) * faceDirection);
        #endif`);
  };
  m.customProgramCacheKey = () => `surface-${mixing}-${!!o.normal}-${!!o.worn}-${!!o.aged}`;
  return m;
}

export type SurfaceName =
  | 'ground' | 'park' | 'road' | 'deck' | 'concrete' | 'barrier' | 'bank' | 'paving' | 'kerb' | 'plaster' | 'granite' | 'paint' | 'metal' | 'hedge' | 'wear';

/** The materials shared by the whole city. */
export async function citySurfaces(library: Library): Promise<Record<SurfaceName, THREE.MeshStandardMaterial>> {
  const pair = (name: string) => Promise.all([library.texture(`${name}-colour`), library.texture(`${name}-normal`)]);
  const [asphalt, cracked, soil, grass, paving, concrete, plaster, granite] = await Promise.all(
    ['asphalt', 'cracked', 'soil', 'grass', 'paving', 'concrete', 'plaster', 'granite'].map(pair),
  ) as [THREE.Texture | null, THREE.Texture | null][];
  const of = (p: [THREE.Texture | null, THREE.Texture | null] | undefined) => ({ colour: p![0], normal: p![1] });
  return {
    ground: surface({ ...of(soil), metres: 3.4, tint: [2.5, 3.9, 3.7], mix: { ...of(grass), metres: 2.6, amount: 0.6, tint: [0.62, 0.95, 0.6] } }),
    park: surface({ ...of(grass), metres: 2.4, tint: [0.66, 0.98, 0.62], mix: { ...of(soil), metres: 3.4, amount: 0.24, tint: [3.2, 3.8, 3.8] } }),
    road: surface({ ...of(asphalt), metres: 5, tint: '#8b8a88', roughness: 0.95, worn: true, mix: { ...of(cracked), metres: 3.2, amount: 0.3, tint: '#8a8784' } }),
    deck: surface({ ...of(asphalt), metres: 5, tint: '#77777a', roughness: 0.9, worn: true }),
    concrete: surface({ ...of(plaster), metres: 4, tint: '#bdbab2' }),
    barrier: surface({ ...of(plaster), metres: 3, tint: '#cfccc3' }),
    bank: surface({ ...of(soil), metres: 4, tint: [2, 3, 2.9], mix: { ...of(granite), metres: 3.5, amount: 0.62, tint: [1.15, 1.2, 1.35] } }),
    paving: surface({ ...of(paving), metres: 2.2, tint: '#c9bfb2' }),
    kerb: surface({ ...of(concrete), metres: 1.8, tint: '#ffffff', vertexColors: true }),
    plaster: surface({ ...of(plaster), metres: 4.5, vertexColors: true, bumps: 0.6, roughness: 0.93, aged: true }),
    granite: surface({ ...of(granite), metres: 2.6, tint: '#cfc2b4', roughness: 0.6 }),
    // Paint wears through with the road under it.
    paint: surface({ colour: asphalt![0], metres: 2.1, tint: '#ffffff', roughness: 0.7, material: { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, emissive: '#fff', emissiveIntensity: 0.05 } }),
    wear: surface({ colour: asphalt![0], metres: 1.6, tint: '#ffffff', roughness: 0.8, vertexColors: true, material: { transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 } }),
    hedge: surface({ ...of(grass), metres: 0.7, vertexColors: true, bumps: 1.6, tint: [1.25, 1.35, 1.2], roughness: 1 }),
    metal: new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.45, metalness: 0.55 }),
  };
}

/** Lake surface with small moving ripples. */
export function waterMaterial(time: { value: number }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#26382c', roughness: 0.09, metalness: 0.02, envMapIntensity: 1.25 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', /* glsl */ `#include <common>
      varying vec3 vPlace; uniform float uTime;
      float h2(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
      vec3 wave(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
        float a = h2(i), b = h2(i + vec2(1, 0)), c = h2(i + vec2(0, 1)), d = h2(i + vec2(1, 1));
        return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx)); }`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        vec2 w = vPlace.xz; float away = length(cameraPosition - vPlace);
        vec2 slope = wave(w * 0.6 + uTime * vec2(0.22, 0.1)).yz * 0.045 + wave(w * 1.9 - uTime * vec2(0.3, 0.34)).yz * 0.04 + wave(w * 5.4 + uTime * vec2(-0.6, 0.5)).yz * 0.03;
        slope *= mix(1.0, 0.25, smoothstep(30.0, 260.0, away));
        normal = normalize(mat3(viewMatrix) * normalize(vec3(-slope.x, 1.0, -slope.y)));`);
  };
  return m;
}
