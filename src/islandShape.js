// 海屿轮廓：JS 与 GLSL 共用同一套高度函数，
// 这样海面着色器里的浪花带才能精确贴合沙滩。
import { fbm } from './noise.js';

export const ISLAND_R = 18; // 平均海岸线半径（高度为 0 处）

export const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** 海岸线半径（带有机起伏） */
export function shoreRadius(theta) {
  return (
    ISLAND_R *
    (1 +
      0.1 * Math.sin(3 * theta + 1.1) +
      0.06 * Math.cos(5 * theta + 2.3) +
      0.04 * Math.sin(7 * theta + 0.4))
  );
}

/** 大尺度地形轮廓：山丘 + 山尖 + 台地 + 沙滩 + 水下陆架 */
export function baseLand(r, theta) {
  const x = r / shoreRadius(theta);
  const hill = 5.9 * (1 - smoothstep(0.22, 0.78, x));
  const terrace = 0.9 * (1 - smoothstep(0.62, 0.86, x));
  const berm = 0.55 * (1 - smoothstep(0.8, 1.0, x));
  const shelf = -2.9 * smoothstep(1.0, 1.42, x);
  const peak = peakBump(r, theta);
  return hill + peak + terrace + berm + shelf;
}

/** 小屋背后的山尖（位于机位背面，给海岛一条真正的轮廓线） */
function peakBump(r, theta) {
  const wx = r * Math.cos(theta) - 5.6;
  const wz = r * Math.sin(theta) + 3.4;
  const x = r / shoreRadius(theta);
  return 3.6 * Math.exp(-(wx * wx + wz * wz) / 26) * (1 - smoothstep(0.85, 1.05, x));
}

// —— 场景布局（各模块共享）——
export const LAYOUT = {
  cabin: { x: 0.6, z: 5.0, rot: 0.0 },
  padRadius: 4.6,
  padBlend: 11.5,
  dock: { x: 0.4, z0: 16.4, z1: 24.6, width: 2.7, deckY: 1.0 },
  boat: { x: 2.45, z: 22.6 },
  buoy: { x: 7.5, z: 27.5 },
  campfire: { x: -8.0, z: 11.2 },
  jettyLamp: { x: 1.9, z: 24.0 },
};

function padFactor(x, z) {
  const d = Math.hypot(x - LAYOUT.cabin.x, z - LAYOUT.cabin.z);
  return 1 - smoothstep(LAYOUT.padRadius, LAYOUT.padBlend, d);
}

const PAD_Y = baseLand(Math.hypot(LAYOUT.cabin.x, LAYOUT.cabin.z), Math.atan2(LAYOUT.cabin.z, LAYOUT.cabin.x));

/** 含细节噪声与小屋平台的地面高度 */
export function groundHeight(x, z) {
  const r = Math.hypot(x, z);
  const th = Math.atan2(z, x);
  let h = baseLand(r, th);
  // 细节起伏：近水处衰减，保持干净的沙滩
  const damp = smoothstep(-0.4, 1.6, h) * (1 - 0.55 * smoothstep(1.0, 2.6, r / shoreRadius(th)));
  const detail = (fbm(x * 0.14 + 40, z * 0.14 - 20, 4, 21) - 0.5) * 2.1 + (fbm(x * 0.55, z * 0.55, 3, 91) - 0.5) * 0.42;
  h += detail * damp;
  const pad = padFactor(x, z);
  if (pad > 0) h = h * (1 - pad * 0.94) + PAD_Y * pad * 0.94;
  return h;
}

export const CABIN_GROUND_Y = groundHeight(LAYOUT.cabin.x, LAYOUT.cabin.z);

/** 水面下的深度（>0 表示水深） */
export function waterDepth(x, z) {
  return Math.max(0, -groundHeight(x, z));
}

// GLSL 版本：与 baseLand / shoreRadius 完全一致
export const GLSL_SHAPE = /* glsl */ `
const float ISLAND_R = ${ISLAND_R.toFixed(1)};
float shoreR(float th){
  return ISLAND_R * (1.0
    + 0.10 * sin(3.0 * th + 1.1)
    + 0.06 * cos(5.0 * th + 2.3)
    + 0.04 * sin(7.0 * th + 0.4));
}
float peakLand(float r, float th){
  float wx = r * cos(th) - 5.6;
  float wz = r * sin(th) + 3.4;
  float x = r / shoreR(th);
  return 3.6 * exp(-(wx * wx + wz * wz) / 26.0) * (1.0 - smoothstep(0.85, 1.05, x));
}
float baseLand(float r, float th){
  float x = r / shoreR(th);
  float hill = 5.9 * (1.0 - smoothstep(0.22, 0.78, x));
  float terrace = 0.9 * (1.0 - smoothstep(0.62, 0.86, x));
  float berm = 0.55 * (1.0 - smoothstep(0.80, 1.00, x));
  float shelf = -2.9 * smoothstep(1.00, 1.42, x);
  return hill + peakLand(r, th) + terrace + berm + shelf;
}
`;

// GLSL 噪声工具
export const GLSL_NOISE = /* glsl */ `
float hash21(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm2(vec2 p){
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(13.7, -9.1);
    a *= 0.5;
  }
  return s;
}
`;
