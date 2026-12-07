// 海浪：一组合成正弦波。GLSL 与 JS 共用同一组参数，
// 小船 / 浮标因此能跟着同一片水面起伏。
import * as THREE from 'three';
import { baseLand } from './islandShape.js';

const G = 9.81;
const TAU = Math.PI * 2;

export const WAVE_COUNT = 6;

const DEFS = [
  { dir: [1.0, 0.22], L: 27.0, amp: 0.3, speed: 0.7, phase: 0.0 },
  { dir: [0.82, 0.58], L: 16.5, amp: 0.185, speed: 0.86, phase: 1.7 },
  { dir: [-0.32, 1.0], L: 10.5, amp: 0.115, speed: 1.05, phase: 3.1 },
  { dir: [0.42, -0.9], L: 6.6, amp: 0.07, speed: 1.25, phase: 0.7 },
  { dir: [-1.0, -0.42], L: 4.2, amp: 0.045, speed: 1.5, phase: 2.4 },
  { dir: [0.15, 1.0], L: 2.9, amp: 0.028, speed: 1.8, phase: 5.2 },
];

export const WAVES = DEFS.map((w) => {
  const len = Math.hypot(w.dir[0], w.dir[1]);
  const k = TAU / w.L;
  return {
    dx: w.dir[0] / len,
    dz: w.dir[1] / len,
    k,
    amp: w.amp,
    omega: Math.sqrt(G * k) * w.speed,
    phase: w.phase,
  };
});

/** 供 ShaderMaterial 使用的 uniform 数组 */
export function waveUniformArrays() {
  const a = [];
  const b = [];
  for (const w of WAVES) {
    a.push(new THREE.Vector4(w.dx, w.dz, w.amp, w.k));
    b.push(new THREE.Vector2(w.omega, w.phase));
  }
  return { a, b };
}

export const GLSL_WAVES = /* glsl */ `
#define WAVE_N ${WAVE_COUNT}
uniform vec4 uWaveA[WAVE_N]; // x,z = 方向; z = 波高; w = 波数 k
uniform vec2 uWaveB[WAVE_N]; // x = 角频率; y = 相位
uniform float uTime;
uniform float uWind;

// 返回 (高度, dH/dx, dH/dz)
vec3 seaSurface(vec2 p, float depthScale){
  float h = 0.0;
  vec2 grad = vec2(0.0);
  for (int i = 0; i < WAVE_N; i++) {
    vec2 dir = uWaveA[i].xy;
    float amp = uWaveA[i].z * uWind * depthScale;
    float k = uWaveA[i].w;
    float ang = k * dot(dir, p) - uWaveB[i].x * uTime + uWaveB[i].y;
    float s = sin(ang);
    float c = cos(ang);
    h += amp * s;
    grad += amp * k * dir * c;
  }
  return vec3(h, grad.x, grad.y);
}
float shoreDamp(float r, float th){
  float land = baseLand(r, th);
  return mix(0.32, 1.0, smoothstep(0.0, 3.0, -land));
}
`;

/** 在 CPU 侧评估同一片海面（给漂浮物用） */
export function evalSea(x, z, time, wind = 1) {
  const r = Math.hypot(x, z);
  const th = Math.atan2(z, x);
  const damp = THREE_SHORE_DAMP(r, th);
  let h = 0;
  let gx = 0;
  let gz = 0;
  for (const w of WAVES) {
    const amp = w.amp * wind * damp;
    const ang = w.k * (w.dx * x + w.dz * z) - w.omega * time + w.phase;
    const s = Math.sin(ang);
    const c = Math.cos(ang);
    h += amp * s;
    gx += amp * w.k * w.dx * c;
    gz += amp * w.k * w.dz * c;
  }
  return { h, gx, gz };
}

function THREE_SHORE_DAMP(r, th) {
  const land = baseLand(r, th);
  const t = Math.min(1, Math.max(0, -land / 3.0));
  return 0.32 + (1 - 0.32) * (t * t * (3 - 2 * t));
}
