// 海岛地形：极坐标网格 + 解析高度 + 顶点配色（沙滩 / 草地 / 岩地 / 小径）
import * as THREE from 'three';
import { groundHeight, shoreRadius, baseLand, LAYOUT, smoothstep } from './islandShape.js';
import { fbm, mulberry32 } from './noise.js';
import { terrainDetailTexture } from './textures.js';

const PAL = {
  silt: new THREE.Color('#38504f'),
  sandDeep: new THREE.Color('#9d8c68'),
  sandWet: new THREE.Color('#c2a878'),
  sand: new THREE.Color('#e8d3a4'),
  grass: new THREE.Color('#5f9c52'),
  grassDark: new THREE.Color('#3f7238'),
  grassDry: new THREE.Color('#8fae5c'),
  rock: new THREE.Color('#7a7166'),
  rockDark: new THREE.Color('#544c44'),
  dirt: new THREE.Color('#8b6a45'),
  moss: new THREE.Color('#6f8f4a'),
};

const PATH = { x0: 0.55, z0: 7.6, x1: LAYOUT.dock.x, z1: LAYOUT.dock.z0, w: 1.05 };

function distToPath(x, z) {
  const vx = PATH.x1 - PATH.x0;
  const vz = PATH.z1 - PATH.z0;
  const wx = x - PATH.x0;
  const wz = z - PATH.z0;
  const len2 = vx * vx + vz * vz;
  const t = Math.min(1, Math.max(0, (wx * vx + wz * vz) / len2));
  const px = PATH.x0 + vx * t;
  const pz = PATH.z0 + vz * t;
  return Math.hypot(x - px, z - pz);
}

function terrainNormal(x, z) {
  const e = 0.32;
  const nx = (groundHeight(x - e, z) - groundHeight(x + e, z)) / (2 * e);
  const nz = (groundHeight(x, z - e) - groundHeight(x, z + e)) / (2 * e);
  const n = new THREE.Vector3(nx, 1, nz).normalize();
  return n;
}

const R_MAX = 44;

export function buildIslandGeometry() {
  const SEG = 256;
  const rings = [];
  for (let r = 0; r <= 26; r += 0.26) rings.push(r);
  for (let r = 26.4; r <= R_MAX; r += 0.55) rings.push(r);
  const n = rings.length;
  const stride = SEG + 1;
  const pos = new Float32Array((n + 1) * stride * 3);
  const nor = new Float32Array((n + 1) * stride * 3);
  const col = new Float32Array((n + 1) * stride * 3);
  const uv = new Float32Array((n + 1) * stride * 2);
  const rnd = mulberry32(2024);

  const c = new THREE.Color();
  let p = 0;
  let q = 0;
  let u = 0;
  for (let i = 0; i < n; i++) {
    const rad = rings[i];
    for (let j = 0; j <= SEG; j++) {
      const a = (j / SEG) * Math.PI * 2;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const h = groundHeight(x, z);
      pos[p++] = x;
      pos[p++] = h;
      pos[p++] = z;

      const nn = terrainNormal(x, z);
      nor[q] = nn.x;
      nor[q + 1] = nn.y;
      nor[q + 2] = nn.z;

      uv[u++] = x * 0.05;
      uv[u++] = z * 0.05;

      colorAt(x, z, h, nn.y, a, c, rnd);
      col[q] = c.r;
      col[q + 1] = c.g;
      col[q + 2] = c.b;
      q += 3;
    }
  }

  const index = [];
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < SEG; j++) {
      const a0 = i * stride + j;
      const b0 = a0 + 1;
      const c0 = a0 + stride;
      const d0 = c0 + 1;
      index.push(a0, b0, d0, a0, d0, c0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

function colorAt(x, z, h, ny, theta, out, rnd) {
  const rr = Math.hypot(x, z);
  const base = baseLand(rr, theta);
  const shoreX = rr / shoreRadius(theta);
  const patch = fbm(x * 0.3 + 5, z * 0.3 - 3, 3, 77);
  const fine = fbm(x * 1.7, z * 1.7, 2, 133);

  // —— 水下：淤泥 → 湿沙 ——
  if (h < -1.15) {
    const t = smoothstep(-2.9, -1.15, h);
    out.copy(PAL.silt).lerp(PAL.sandDeep, t);
    out.lerp(PAL.moss, (patch - 0.5) * 0.35 * t);
    return;
  }
  if (h < 0.62) {
    const t = smoothstep(-1.15, 0.62, h);
    out.copy(PAL.sandDeep).lerp(PAL.sandWet, t);
    if (h > 0.0) out.lerp(PAL.sand, smoothstep(0.0, 0.6, h));
    // 水下沙纹
    const ripple = 0.5 + 0.5 * Math.sin(rr * 2.4 + Math.sin(theta * 3.0) * 2.0 + fine * 4.0);
    out.multiplyScalar(0.94 + ripple * 0.1);
    return;
  }

  // —— 沙滩 / 草地 ——
  const beach = 1 - smoothstep(0.62, 1.95, h);
  const dry = smoothstep(0.4, 1.4, h);
  out.copy(PAL.sand).lerp(PAL.sandWet, 1 - dry);

  // 草地
  const grassNoise = fbm(x * 0.16 + 21, z * 0.16 + 9, 4, 31);
  const gMix = smoothstep(0.55, 1.25, h) * smoothstep(1.12, 0.95, shoreX) * (0.55 + 0.6 * grassNoise);
  const g = new THREE.Color().copy(PAL.grass).lerp(PAL.grassDark, smoothstep(0.35, 0.8, patch));
  g.lerp(PAL.grassDry, smoothstep(0.55, 0.95, fine) * 0.35);
  out.lerp(g, Math.min(1, gMix));

  // 陡坡露岩
  const slope = 1 - ny;
  const rockMix = smoothstep(0.30, 0.62, slope) * smoothstep(0.45, 1.2, h);
  const rk = new THREE.Color().copy(PAL.rock).lerp(PAL.rockDark, smoothstep(0.3, 0.8, patch));
  out.lerp(rk, Math.min(1, rockMix));

  // 海岸礁石带
  const coastRock = smoothstep(0.92, 1.02, shoreX) * smoothstep(0.6, 0.2, h) * smoothstep(0.55, 0.75, patch);
  out.lerp(PAL.rock, coastRock * 0.75);

  // 泥土小径
  const dp = distToPath(x, z);
  const pathMask = (1 - smoothstep(PATH.w * 0.55, PATH.w, dp)) * beach * 0.95;
  const dirtC = new THREE.Color().copy(PAL.dirt).lerp(PAL.sandWet, 0.25 + 0.3 * fine);
  out.lerp(dirtC, Math.max(0, pathMask));

  // 小屋周围的踩实土地
  const dcab = Math.hypot(x - LAYOUT.cabin.x, z - LAYOUT.cabin.z);
  const yard = (1 - smoothstep(5.0, 8.2, dcab)) * smoothstep(0.9, 2.0, h) * (0.4 + 0.4 * patch);
  out.lerp(dirtC, yard * 0.5);

  // 整体斑驳
  out.multiplyScalar(0.95 + fine * 0.1);
}

export function createIsland() {
  const detail = terrainDetailTexture();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detail,
    bumpMap: detail,
    bumpScale: 0.035,
    roughness: 0.96,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(buildIslandGeometry(), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'island';
  return mesh;
}
