import * as THREE from 'three';

const BOX = 26;
/** Falling streaks in a box that moves with the camera. They are animated on the graphics chip. */
export class Rain {
  readonly mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(private readonly clock: { value: number }) {
    const n = 5200, seed = new Float32Array(n * 6), end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const p = [Math.random() * BOX, Math.random() * BOX, Math.random() * BOX];
      seed.set([...p, ...p], i * 6);
      end[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
    g.setAttribute('end', new THREE.BufferAttribute(end, 1));
    this.mesh = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uTime: this.clock, eye: { value: new THREE.Vector3() }, tone: { value: new THREE.Color() } },
      vertexShader: `attribute float end; uniform float uTime; uniform vec3 eye; varying float vNear;
        void main() {
          vec3 fall = vec3(1.6, -13.0, 0.7);
          vec3 p = mod(position + fall * uTime - eye, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
          vNear = smoothstep(1.0, 3.5, length(p)) * (1.0 - smoothstep(8.0, 13.0, length(p)));
          gl_Position = projectionMatrix * viewMatrix * vec4(p + eye - fall * end * 0.042, 1.0);
        }`,
      fragmentShader: 'uniform vec3 tone; varying float vNear; void main() { gl_FragColor = vec4(tone, vNear * 0.34); }',
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 50;
    this.mesh.visible = false;
  }

  /** 0 is dry, 1 is heavy rain. */
  set(amount: number, tone: THREE.Color): void {
    this.mesh.visible = amount > 0;
    this.mesh.geometry.setDrawRange(0, Math.round(5200 * amount) * 2);
    this.mesh.material.uniforms.tone!.value.copy(tone);
  }

  follow(eye: THREE.Vector3): void {
    this.mesh.material.uniforms.eye!.value.copy(eye);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
