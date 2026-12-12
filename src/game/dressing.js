// 点缀系统 dressing：水花 / 涟漪 / 泡沫 / 脚印 / 船尾尾迹 / 尘团 / 火花 / 光环 / 轻烟 —— 全程序化、零外部资源
// 设计要点（移动端优先，一切为「一次 draw + 零 GC」服务）：
// 1. 每种粒子 = 一个 THREE.Points，容量创建时分配死；活跃粒子永远压缩在 [0, n) 连续区间，绘制与上传都只覆盖这段区间。
// 2. 回收与区间末尾交换（swap-remove）：[n, cap) 天然就是一张栈式空闲表，分配 = n++、回收 = n--，不需要 free 索引数组，也没有碎片和 GC 抖动。
// 3. 贴片类（涟漪 / 光环 / 脚印）= InstancedMesh，一次 draw 画完；逐实例透明度走自定义 aAlpha 属性，颜色走 three 的 instanceColor。
// 4. update() 内不 new、不建数组/对象字面量、不建闭包；临时向量与颜色全在文件顶部建一次。唯一的上游分配来自 evalSea() 自身返回的小对象，已按「只有贴海面的少数实例每帧取样」控制调用次数。
// 5. 随机数全部来自 mulberry32(seed)，不使用 Math.random，便于复现同一场演出。
import * as THREE from 'three';
import { sparkTexture } from '../textures.js';
import { evalSea } from '../waves.js';
import { mulberry32 } from '../noise.js';

const TAU = Math.PI * 2;
const GRAV = 9.8; // 重力加速度（向下）
const DEG2RAD = 0.017453292519943295;
const PIX_H = 720; // 点尺寸换算用的近似视口高（CSS 像素）
const FAR_A2 = 48 * 48; // 远距淡出起点²
const FAR_B2 = 104 * 104; // 远距淡出终点²
const FAR_INV = 1 / (FAR_B2 - FAR_A2);
const SEA_PROBE = 1.05; // 只有低于此高度才值得查一次浪高

// 颜色常量：只在出生瞬间写进缓冲区，所以用模块级 Color 复用
const COL_SPLASH = new THREE.Color('#eef7f8'); // 水花：近白带一点点青
const COL_FOAM = new THREE.Color('#f2f7f6'); // 泡沫：奶白
const COL_DUST = new THREE.Color('#c9bda6'); // 尘土：灰沙
const COL_SPARK = new THREE.Color('#ffd08a'); // 火花：暖金
const COL_RING = new THREE.Color('#7fd8d0'); // 涟漪 / 光环：青绿
const COL_MARK = new THREE.Color('#b3a284'); // 脚印：湿沙压痕

// update / spawn 内复用的临时对象（绝不在帧内新建）
const _p = new THREE.Vector3(), _sc = new THREE.Vector3(1, 1, 1), _nm = new THREE.Vector3();
const _q = new THREE.Quaternion(), _eu = new THREE.Euler(), _up = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _c = new THREE.Color(), _c2 = new THREE.Color(), _z0 = new THREE.Vector3();

// 粒子行为位（一个字节描述一种受力）
const B_GRAV = 1, B_SEA = 2, B_RISE = 4; // 重力下坠 / 贴海面浮动 / 上浮膨胀
const B_SWIRL = 8, B_FLICK = 16, B_NOKILL = 32; // 横向游走 / 高频闪烁 / 免回收

// 画质档：发射率、生命、尾迹涟漪、活跃上限比例（cap 只削上限，不重复削发射数）
const QUALITY = {
  low: { rate: 0.35, life: 0.7, wakeRipple: false, cap: 0.5 },
  medium: { rate: 0.7, life: 0.85, wakeRipple: true, cap: 0.8 },
  high: { rate: 1, life: 1, wakeRipple: true, cap: 1 },
};

// 只认 QUALITY 自己的三档，避开 toString 这类原型键被当成合法档位
const level = (s) => (Object.prototype.hasOwnProperty.call(QUALITY, s) ? s : null);

// 着色器：粒子（手写尺寸衰减 + uDpr）与贴片（逐实例 alpha / 颜色）
const VS_POINTS = /* glsl */ `
  attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
  uniform float uScale; uniform float uDpr;
  varying float vAlpha; varying vec3 vCol;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(-mv.z, 0.35) * uDpr;
    vAlpha = aAlpha; vCol = aColor;
    gl_Position = projectionMatrix * mv;
  }`;
const FS_POINTS = /* glsl */ `
  uniform sampler2D uMap;
  varying float vAlpha; varying vec3 vCol;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord); float a = t.a * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vCol * t.rgb, a);
  }`;
// 贴片：自定义 ShaderMaterial 挂 InstancedMesh 时，instanceMatrix / instanceColor 必须留在
// three 注入的 #ifdef 里（USE_INSTANCING / USE_INSTANCING_COLOR）
const VS_DECAL = /* glsl */ `
  attribute float aAlpha;
  varying float vA; varying vec2 vUv; varying float vR; varying vec3 vCol;
  void main() {
    vUv = uv; vA = aAlpha;
    vR = length(position.xz); // 环形几何（已摊平到 XZ）的局部半径
    vCol = vec3(1.0);
    #ifdef USE_INSTANCING_COLOR
      vCol = instanceColor;
    #endif
    vec4 lp = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      lp = instanceMatrix * lp;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * lp;
  }`;
// 环形：只在 0.86..1.0 的环带里出一条柔边，两端都收敛到 0，所以没有硬边锯齿
const FS_RING = /* glsl */ `
  varying float vA; varying float vR; varying vec3 vCol;
  void main() {
    float band = smoothstep(0.855, 0.945, vR) * smoothstep(1.0, 0.952, vR);
    float a = vA * band;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vCol, a);
  }`;
// 脚印：椭圆软压痕，中心略深
const FS_MARK = /* glsl */ `
  varying float vA; varying vec2 vUv; varying vec3 vCol;
  void main() {
    vec2 d = (vUv - 0.5) * vec2(1.0, 0.78);
    float a = vA * (1.0 - smoothstep(0.16, 0.48, length(d)));
    if (a < 0.004) discard;
    gl_FragColor = vec4(vCol, a);
  }`;

/** 把调用方传来的颜色读成 Color 实例；空值回落到默认色（数字 / 字符串走复用实例） */
function readColor(src, fallback) {
  if (!src) return fallback;
  if (src.isColor) return src;
  if (typeof src === 'number') return _c.setHex(src);
  return _c.setStyle(String(src));
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 粒子材质：手写 gl_PointSize 衰减，再乘 uDpr，高分屏上才不会只剩半个像素 */
function pointsMaterial(tex, blending) {
  const u = { uMap: { value: tex }, uScale: { value: 940 }, uDpr: { value: 1 } };
  const o = { uniforms: u, vertexShader: VS_POINTS, fragmentShader: FS_POINTS, blending };
  o.transparent = true; o.depthWrite = false; o.fog = false;
  return new THREE.ShaderMaterial(o);
}

/** 贴片材质：双面、不写深度，逐实例 alpha 由自定义属性喂进来 */
function decalMaterial(frag, blending) {
  const o = { vertexShader: VS_DECAL, fragmentShader: frag, blending, side: THREE.DoubleSide };
  o.transparent = true; o.depthWrite = false; o.fog = false;
  return new THREE.ShaderMaterial(o);
}

// 粒子池：一个 Points + 一组 SoA（structure of arrays）状态
function makePoints(cap, mat) {
  const geo = new THREE.BufferGeometry();
  const V3 = () => new Float32Array(cap * 3), A = () => new Float32Array(cap);
  const pos = V3(), col = V3(), size = A(), alpha = A();
  const at = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', at(pos, 3)); geo.setAttribute('aSize', at(size, 1));
  geo.setAttribute('aAlpha', at(alpha, 1)); geo.setAttribute('aColor', at(col, 3));
  geo.setDrawRange(0, 0);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4000); // 假的巨大包围球
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false; pts.renderOrder = 8;
  const p = { pts, geo, pos, size, alpha, col };
  p.vel = V3(); // 速度
  p.life = A(); p.max = A(); // 剩余寿命 / 初始寿命（算归一化 t）
  p.s0 = A(); p.s1 = A(); // 起始尺寸 / 结束尺寸
  p.a0 = A(); p.base = A(); // 起始透明度 / 出生高度（贴海面时是浮高）
  p.seed = A(); p.flag = new Uint8Array(cap); // 随机相位 / 受力位
  p.attrs = [geo.attributes.position, geo.attributes.aSize, geo.attributes.aAlpha];
  p.colAttr = geo.attributes.aColor;
  p.vec = [p.pos, p.vel, p.col]; // 三条 vec3 通道，回收时整体搬运
  p.scal = [p.life, p.max, p.s0, p.s1, p.a0, p.base, p.seed, p.flag];
  p.cap = cap; p.limit = cap; p.n = 0; p.colDirty = false; // 容量 / 上限 / 活跃数 / 颜色脏标
  return p;
}

/** 从空闲表（区间尾部）取一格；满了返回 -1，调用方直接放弃这次发射 */
function alloc(p) {
  if (p.n >= p.limit) return -1;
  return p.n++;
}

/** 回收 i：把区间末尾那格整体搬过来，[n, cap) 因此天然就是空闲栈 */
function swapKill(p, i) {
  const last = --p.n;
  if (i === last) return;
  const ia = i * 3, ib = last * 3;
  for (let k = 0; k < 3; k++) {
    const v = p.vec[k];
    v[ia] = v[ib]; v[ia + 1] = v[ib + 1]; v[ia + 2] = v[ib + 2];
  }
  for (let k = 0; k < 8; k++) p.scal[k][i] = p.scal[k][last];
}

/** 只上传前 n 个元素（three 的 updateRanges 为空时才整块上传，这里永远给窄区间） */
function upl(a, n) {
  a.needsUpdate = true;
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * a.itemSize);
}

/** 只上传活跃区间，并且只画活跃区间 */
function flushPoints(p) {
  p.geo.setDrawRange(0, p.n);
  if (p.n === 0) return;
  for (let k = 0; k < 3; k++) upl(p.attrs[k], p.n);
  if (p.colDirty) { upl(p.colAttr, p.n); p.colDirty = false; }
}

/**
 * 推进一个粒子池：受力 → 位移 → 海面耦合 / 落地回收 → 写尺寸与透明度。
 * 帧内零分配：所有中间量都是局部 number，海面只在必要时查一次。
 */
function stepPoints(p, dt, time, wind, cx, cy, cz) {
  const pos = p.pos, vel = p.vel;
  let i = 0;
  while (i < p.n) {
    p.life[i] -= dt;
    if (p.life[i] <= 0) { swapKill(p, i); continue; } // 末尾那格搬过来，本轮还要算它，所以不 i++
    const i3 = i * 3, f = p.flag[i], sd = p.seed[i];
    let vx = vel[i3], vy = vel[i3 + 1], vz = vel[i3 + 2];
    if (f & B_GRAV) {
      vy -= GRAV * dt;
      const kd = 1 - 0.45 * dt; // 空气水平阻尼
      vx *= kd; vz *= kd;
    }
    if (f & B_RISE) {
      vy += (0.9 + 0.7 * sd) * dt; // 浮力
      const kr = 1 - 1.35 * dt; // 烟团阻力大
      vx *= kr; vy *= 1 - 0.5 * dt; vz *= kr;
    }
    if (f & B_SEA) {
      const ks = 1 - 1.9 * dt; // 泡沫很快铺开停住
      vx *= ks; vz *= ks;
    }
    if (f & B_SWIRL) {
      const w = time * 1.6 + sd * TAU;
      vx += Math.sin(w) * 0.5 * dt; vz += Math.cos(w * 0.83) * 0.5 * dt;
    }
    let x = pos[i3] + vx * dt, y = pos[i3 + 1] + vy * dt, z = pos[i3 + 2] + vz * dt;
    if (f & B_SEA) {
      y = evalSea(x, z, time, wind).h + p.base[i]; // 贴水面
    } else if (!(f & B_NOKILL)) {
      // 比出生点低 0.6，或低到可能贴住海面（浪高只在这里查一次）就回收
      if (y < p.base[i] - 0.6) {
        swapKill(p, i);
        continue;
      }
      if (y < SEA_PROBE * (0.45 + wind * 0.55) && y < evalSea(x, z, time, wind).h) {
        swapKill(p, i);
        continue;
      }
    }
    pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z;
    vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
    const t = 1 - p.life[i] / p.max[i]; // 生命周期曲线 t: 0 → 1
    p.size[i] = p.s0[i] + (p.s1[i] - p.s0[i]) * t;
    let a = p.a0[i] * (t < 0.125 ? t * 8 : 1); // 开头一小段淡入，避免「啪」地出现
    if (f & B_RISE) a *= (1 - t) * (1 - t); // 尘团尾段化开
    else if (f & B_FLICK) a *= (1 - t * t * t) * (0.7 + 0.3 * Math.sin(time * 38 + sd * 24));
    else a *= 1 - t * (0.55 + 0.45 * t);
    const dx = x - cx, dy = y - cy, dz = z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > FAR_A2) a *= d2 >= FAR_B2 ? 0 : 1 - (d2 - FAR_A2) * FAR_INV;
    p.alpha[i] = a;
    i++;
  }
  flushPoints(p);
}

// 贴片池：InstancedMesh + 逐实例 alpha（涟漪 / 光环 / 脚印共用一套壳）
function makeDecal(geo, mat, cap) {
  const mesh = new THREE.InstancedMesh(geo, mat, cap);
  const alpha = new Float32Array(cap), colArr = new Float32Array(cap * 3).fill(1);
  const alphaAttr = new THREE.InstancedBufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aAlpha', alphaAttr);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(colArr, 3).setUsage(THREE.DynamicDrawUsage);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; mesh.renderOrder = 8; mesh.count = 0;
  const d = { mesh, alpha, alphaAttr, colArr };
  d.x = new Float32Array(cap); d.y = new Float32Array(cap); d.z = new Float32Array(cap);
  d.r0 = new Float32Array(cap); d.r1 = new Float32Array(cap); // 起始 / 结束半径
  d.life = new Float32Array(cap); d.max = new Float32Array(cap);
  d.a0 = new Float32Array(cap); d.up = new Uint8Array(cap); // up: 1 = 平放，0 = 朝向相机
  d.scal = [d.x, d.y, d.z, d.r0, d.r1, d.life, d.max, d.a0, d.up];
  d.cap = cap; d.n = 0; d.cursor = 0; d.alive = 0; d.colDirty = false;
  return d;
}

/** 交换删除：贴片每帧都会重写矩阵，所以这里只需搬状态数组 */
function swapKillDecal(d, i) {
  const last = --d.n;
  if (i === last) return;
  const ia = i * 3, ib = last * 3, c = d.colArr;
  c[ia] = c[ib]; c[ia + 1] = c[ib + 1]; c[ia + 2] = c[ib + 2];
  for (let k = 0; k < 9; k++) d.scal[k][i] = d.scal[k][last];
}

function flushDecal(d, count, matNeedUpdate) {
  d.mesh.count = count;
  if (count === 0) return;
  if (matNeedUpdate) d.mesh.instanceMatrix.needsUpdate = true;
  upl(d.alphaAttr, count);
  if (d.colDirty) { upl(d.mesh.instanceColor, count); d.colDirty = false; }
}

/**
 * 推进一圈扩散的环（涟漪 / 光环）。followSea = true：每帧按 evalSea 抬到浪面并用 gx/gz
 * 倾转贴片；false：按 up 决定平放还是朝向摄像机。
 */
function stepRings(d, dt, time, wind, followSea, cx, cy, cz) {
  let i = 0;
  while (i < d.n) {
    d.life[i] -= dt;
    if (d.life[i] <= 0) { swapKillDecal(d, i); continue; }
    const t = 1 - d.life[i] / d.max[i];
    const e = 1 - (1 - t) * (1 - t); // easeOut：先快后慢地扩散
    const r = d.r0[i] + (d.r1[i] - d.r0[i]) * e;
    const x = d.x[i], y = d.y[i], z = d.z[i];
    let yy = y;
    if (followSea) {
      const s = evalSea(x, z, time, wind);
      yy = s.h + 0.035;
      _nm.set(-s.gx, 1, -s.gz).normalize(); // 浪面法线
    } else if (d.up[i] === 0) {
      _nm.set(cx - x, cy - y, cz - z).normalize(); // 广告牌朝向相机
    } else {
      _nm.set(0, 1, 0);
    }
    _p.set(x, yy, z); _sc.set(r, r, r); _q.setFromUnitVectors(_up, _nm);
    _m.compose(_p, _q, _sc); d.mesh.setMatrixAt(i, _m);
    d.alpha[i] = d.a0[i] * (1 - t) * (t < 0.1 ? t * 10 : 1);
    i++;
  }
  flushDecal(d, d.n, true);
}

/** 脚印：固定 60 格的环形缓冲，写针覆盖最老的一格；贴地不浮动，每帧只改 alpha */
function stepMarks(d, dt) {
  if (d.alive === 0) return;
  let touched = false;
  for (let i = 0; i < d.cap; i++) {
    if (d.life[i] <= 0) {
      if (d.alpha[i] !== 0) touched = true;
      d.alpha[i] = 0; continue;
    }
    d.life[i] -= dt;
    const t = 1 - Math.max(0, d.life[i]) / d.max[i];
    d.alpha[i] = d.a0[i] * (t < 0.08 ? t * 12.5 : 1) * (1 - (t - 0.08) / 0.92); // 前 8% 显影
    if (d.life[i] <= 0) d.alive--; // 淡到 0 之后归还名额
    touched = true;
  }
  if (touched) flushDecal(d, d.cap, false);
}

// 工厂：创建一整套点缀系统
export function createDressing(opt = {}) {
  const max = Math.max(120, Math.floor(opt.max || 1200));
  const rnd = mulberry32(opt.seed === undefined ? 20260107 : opt.seed);
  let q = level(opt.quality) || 'medium';
  let rate = QUALITY[q].rate, lifeMul = QUALITY[q].life, wakeRipple = QUALITY[q].wakeRipple;
  let wakeFoamAcc = 0, wakeRipAcc = 0, smokeAcc = 0; // 按 dt 控频率的发射累加器
  let stepSide = 1; // 左右脚 / 左右舷交替
  const group = new THREE.Group();
  group.name = 'dressing';
  // 两种柔光贴图：软边给泡沫 / 尘，核亮给水花 / 火花（都由 sparkTexture 现算）
  const texSoft = sparkTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
  const texCore = sparkTexture('rgba(255,255,255,1)', 'rgba(255,238,214,0)');
  // 四个粒子池：容量之和 ≈ max，按用途分权重
  const matSplash = pointsMaterial(texCore, THREE.AdditiveBlending);
  const matFoam = pointsMaterial(texSoft, THREE.NormalBlending);
  const matDust = pointsMaterial(texSoft, THREE.NormalBlending);
  const matSpark = pointsMaterial(texCore, THREE.AdditiveBlending);
  const splashP = makePoints(Math.round(max * 0.34), matSplash);
  const foamP = makePoints(Math.round(max * 0.24), matFoam);
  const dustP = makePoints(Math.round(max * 0.22), matDust);
  const sparkP = makePoints(Math.round(max * 0.2), matSpark);
  const pps = [splashP, foamP, dustP, sparkP];
  const pms = [matSplash, matFoam, matDust, matSpark];
  // 环形几何：0.86→1.0 的环带，摊平到 XZ（法线 +Y），实例缩放即半径
  const ringGeo = () => new THREE.RingGeometry(0.86, 1, 24, 3).rotateX(-Math.PI / 2);
  const rippleD = makeDecal(ringGeo(), decalMaterial(FS_RING, THREE.NormalBlending), 24);
  const ringD = makeDecal(ringGeo(), decalMaterial(FS_RING, THREE.AdditiveBlending), 16);
  // 脚印薄片：1×1.55 四边形摊平，60 格环形缓冲；polygonOffset 防止与沙面闪面
  const geoMark = new THREE.PlaneGeometry(1, 1.55, 1, 1).rotateX(-Math.PI / 2);
  const matMark = decalMaterial(FS_MARK, THREE.NormalBlending);
  matMark.polygonOffset = true; matMark.polygonOffsetFactor = -4; matMark.polygonOffsetUnits = -6;
  const markD = makeDecal(geoMark, matMark, 60);
  markD.mesh.count = 60; // 常驻满员，未启用的格子靠 alpha = 0 藏住
  group.add(splashP.pts, foamP.pts, dustP.pts, sparkP.pts, rippleD.mesh, ringD.mesh, markD.mesh);
  applyQuality();

  // 内部发射原语：只写数组，不新建任何东西
  /** 写一格的运动学：位置 + 速度 */
  function put(p, i, x, y, z, vx, vy, vz) {
    const i3 = i * 3;
    p.pos[i3] = x; p.pos[i3 + 1] = y; p.pos[i3 + 2] = z;
    p.vel[i3] = vx; p.vel[i3 + 1] = vy; p.vel[i3 + 2] = vz;
  }

  /** 写一格的生命曲线：寿命、起止尺寸、起始透明度、基准高度、受力位、随机相位 */
  function arc(p, i, life, s0, s1, a0, base, flag, sd) {
    p.life[i] = life; p.max[i] = life;
    p.s0[i] = s0; p.s1[i] = s1; p.a0[i] = a0; p.base[i] = base;
    p.seed[i] = sd; p.flag[i] = flag;
  }

  /** 写一格颜色（回收时会连颜色一起搬，所以只标脏，一帧上传一次） */
  function tint(p, i, col) {
    const i3 = i * 3;
    p.col[i3] = col.r; p.col[i3 + 1] = col.g; p.col[i3 + 2] = col.b; p.colDirty = true;
  }

  /** 写一格贴片：位置、起止半径、寿命、起始透明度、是否平放、颜色 */
  function putDecal(d, i, x, y, z, r0, r1, life, a0, up, col) {
    d.x[i] = x; d.y[i] = y; d.z[i] = z;
    d.r0[i] = r0; d.r1[i] = r1; d.a0[i] = a0; d.up[i] = up;
    d.life[i] = life; d.max[i] = life;
    const i3 = i * 3; d.colArr[i3] = col.r; d.colArr[i3 + 1] = col.g; d.colArr[i3 + 2] = col.b;
    d.colDirty = true;
  }

  /** 海面涟漪：贴浪面起伏 + 按浪面法线倾斜；池满则忽略这次发射 */
  function emitRipple(x, y, z, r0, life, col, a0) {
    if (rippleD.n >= rippleD.cap) return; const i = rippleD.n++;
    const r1 = r0 * (3.1 + rnd() * 0.9); // 终半径约起始半径的 3~4 倍
    putDecal(rippleD, i, x, y, z, r0, r1, Math.max(0.15, life) * lifeMul, a0, 1, col);
  }

  /** 一次性光环：从 25% 半径胀到 r1 再淡出 */
  function emitRing(x, y, z, r1, life, col, up) {
    if (ringD.n >= ringD.cap) return; const i = ringD.n++;
    putDecal(ringD, i, x, y, z, r1 * 0.25, r1, Math.max(0.1, life) * lifeMul, 0.9, up, col);
  }

  const fx = {
    group,

    /**
     * 白色水花：一簇向上飞的水珠 + 一圈扩散环。
     * opt2 { color, up } —— up 非 0（默认）环平贴水面；up 为 0 或落在岸上时改用朝相机光环。
     */
    splash(pos, scale = 1, opt2 = {}) {
      const s = clamp(scale, 0.2, 3), col = readColor(opt2.color, COL_SPLASH);
      const up = opt2.up === undefined ? 1 : opt2.up ? 1 : 0;
      const cnt = Math.round(clamp(10 * s * rate, 2, 30));
      for (let k = 0; k < cnt; k++) {
        const i = alloc(splashP); if (i < 0) break;
        const a = rnd() * TAU, ca = Math.cos(a), sa = Math.sin(a);
        const sp = (2.0 + rnd() * 2.6) * (0.6 + 0.55 * s); // 向上初速
        const h = sp * 0.38; // 水平分量比竖直分量小一截，看着才像喷起来的水
        const rr = rnd() * 0.14 * s, py = pos.y + 0.03;
        const size = (0.055 + rnd() * 0.05) * (0.7 + 0.5 * s), lf = (0.5 + rnd() * 0.55) * lifeMul;
        put(splashP, i, pos.x + ca * rr, py, pos.z + sa * rr, ca * h, sp, sa * h);
        arc(splashP, i, lf, size, size * 0.5, 0.92, pos.y, B_GRAV | B_SWIRL, rnd());
        tint(splashP, i, col);
      }
      if (up === 1 && pos.y < 0.85) emitRipple(pos.x, pos.y, pos.z, 0.2 * s, 1.15, col, 0.55);
      else emitRing(pos.x, pos.y, pos.z, 0.95 * s, 0.55, col, up);
    },

    /** 海面圆形涟漪：跟随浪面高度起伏，并按 gx/gz 倾斜 */
    ripple(pos, r0 = 0.3, life = 1.4, opt2 = {}) {
      emitRipple(pos.x, pos.y, pos.z, clamp(r0, 0.05, 4), life, readColor(opt2.color, COL_RING), 0.6);
    },

    /** 一坨贴水面的白色泡沫：慢散开、淡出，浮在浪面上一点点 */
    foam(pos, scale = 1) {
      const s = clamp(scale, 0.2, 3), cnt = Math.round(clamp(7 * s * rate, 1, 22));
      for (let k = 0; k < cnt; k++) {
        const i = alloc(foamP); if (i < 0) break;
        const a = rnd() * TAU, ca = Math.cos(a), sa = Math.sin(a);
        const rr = rnd() * 0.22 * s, sp = 0.35 + rnd() * 0.5;
        const size = (0.1 + rnd() * 0.09) * (0.7 + 0.55 * s), lf = (1.5 + rnd() * 1.3) * lifeMul;
        put(foamP, i, pos.x + ca * rr, pos.y, pos.z + sa * rr, ca * sp, 0, sa * sp);
        arc(foamP, i, lf, size, size * 3.2, 0.5, 0.02 + rnd() * 0.07, B_SEA | B_SWIRL, rnd());
        tint(foamP, i, COL_FOAM);
      }
    },

    /**
     * 沙滩脚印：压痕薄片，最多 60 个（环形缓冲，超了覆盖最老的），显影后淡出。
     * wet 0..1 越湿越深越明显；左右脚自动交替侧移。
     */
    footprint(pos, yaw, wet = 0) {
      const w = clamp(wet, 0, 1), i = markD.cursor;
      const fx0 = Math.sin(yaw), fz0 = Math.cos(yaw);
      markD.cursor = (markD.cursor + 1) % markD.cap;
      if (markD.life[i] > 0) markD.alive--; // 覆盖一个还没褪干净的旧脚印
      markD.alive++;
      stepSide = -stepSide;
      const side = stepSide * 0.115, px = pos.x + fz0 * side, pz = pos.z - fx0 * side;
      const py = pos.y + 0.014, lf = (9 + rnd() * 4) * lifeMul, a0 = 0.36 + 0.34 * w;
      _c2.copy(COL_MARK).multiplyScalar(0.86 - 0.34 * w);
      putDecal(markD, i, px, py, pz, 0.34, 0.34 + 0.05 * w, lf, a0, 1, _c2);
      // 薄片只在出生时摆一次矩阵（之后只改 alpha）：朝向 = 行进方向 + 一点随机歪斜
      _q.setFromEuler(_eu.set(0, yaw + (rnd() - 0.5) * 0.22, 0));
      _p.set(px, py, pz); _sc.set(0.3 + 0.05 * w, 1, 0.46 + 0.06 * w);
      _m.compose(_p, _q, _sc); markD.mesh.setMatrixAt(i, _m);
      markD.alpha[i] = 0; // 显影曲线由 stepMarks 接管
      flushDecal(markD, markD.cap, true);
    },

    /**
     * 船尾尾迹：沿船尾持续发射泡沫 + 两侧涟漪。内部按 dt 累加发射率，调用方每帧无脑调即可；
     * 低画质不发涟漪。
     */
    wake(pos, yaw, strength, dt) {
      const st = clamp(strength, 0, 1), d = clamp(dt, 0, 0.1);
      const fx0 = Math.sin(yaw), fz0 = Math.cos(yaw);
      wakeFoamAcc += d * (7 + 20 * st) * rate;
      while (wakeFoamAcc >= 1) {
        wakeFoamAcc -= 1;
        const i = alloc(foamP); if (i < 0) break;
        const side = rnd() < 0.5 ? -1 : 1;
        const back = 0.45 + rnd() * 0.5, out = (0.5 + rnd() * 0.75) * (0.5 + st); // 尾后 / 两侧推开
        const size = (0.11 + rnd() * 0.1) * (0.7 + 0.6 * st), lf = (1.7 + rnd() * 1.4) * lifeMul;
        const vx = -fx0 * (0.5 + st) + fz0 * side * out, vz = -fz0 * (0.5 + st) - fx0 * side * out;
        const px = pos.x - fx0 * back + fz0 * side * 0.25, pz = pos.z - fz0 * back - fx0 * side * 0.25;
        put(foamP, i, px, pos.y, pz, vx, 0, vz);
        arc(foamP, i, lf, size, size * 3.6, 0.34 + 0.34 * st, 0.02 + rnd() * 0.06, B_SEA, rnd());
        tint(foamP, i, COL_FOAM);
      }
      if (!wakeRipple) return;
      wakeRipAcc += d * (1.3 + 3.4 * st);
      while (wakeRipAcc >= 1) {
        wakeRipAcc -= 1;
        if (rippleD.n >= rippleD.cap) break;
        stepSide = -stepSide; // 左右舷交替起波，读起来才像船走过的痕
        const px = pos.x - fx0 * 0.75 + fz0 * stepSide * 0.62;
        const pz = pos.z - fz0 * 0.75 - fx0 * stepSide * 0.62;
        emitRipple(px, pos.y, pz, 0.22 + rnd() * 0.14, 1.5 + rnd() * 0.7, COL_FOAM, 0.4 + 0.3 * st);
      }
    },

    /** 通用尘团 / 烟团：灰白沙色，向上膨胀淡出。opt2 { color } */
    puff(pos, scale = 1, opt2 = {}) {
      const s = clamp(scale, 0.2, 3), col = readColor(opt2.color, COL_DUST);
      const cnt = Math.round(clamp(8 * s * rate, 2, 26));
      for (let k = 0; k < cnt; k++) {
        const i = alloc(dustP); if (i < 0) break;
        const a = rnd() * TAU, sp = (0.8 + rnd() * 1.5) * s;
        const size = (0.14 + rnd() * 0.12) * s, lf = (0.75 + rnd() * 0.6) * lifeMul;
        const px = pos.x + (rnd() - 0.5) * 0.12 * s, pz = pos.z + (rnd() - 0.5) * 0.12 * s;
        const py = pos.y + (rnd() - 0.3) * 0.1 * s, vy = 0.5 + rnd() * 1.1;
        put(dustP, i, px, py, pz, Math.cos(a) * sp, vy, Math.sin(a) * sp);
        arc(dustP, i, lf, size, size * 4.2, 0.4, pos.y, B_RISE | B_SWIRL, rnd());
        tint(dustP, i, col);
      }
    },

    /** additive 亮点迸发（拾取、金币、上钩）。opt2 { color } */
    spark(pos, scale = 1, opt2 = {}) {
      const s = clamp(scale, 0.2, 3), col = readColor(opt2.color, COL_SPARK);
      const core = alloc(sparkP);
      if (core >= 0) {
        put(sparkP, core, pos.x, pos.y, pos.z, 0, 0.2, 0); // 中心一闪而过的高亮核
        arc(sparkP, core, 0.16 * lifeMul, 0.5 * s, 0.08 * s, 0.95, pos.y, B_NOKILL | B_FLICK, rnd());
        tint(sparkP, core, col);
      }
      const cnt = Math.round(clamp(12 * s * rate, 3, 34));
      for (let k = 0; k < cnt; k++) {
        const i = alloc(sparkP); if (i < 0) break;
        const a = rnd() * TAU, el = 0.35 + rnd() * 1.0; // el 抛射仰角
        const sp = (2.2 + rnd() * 3.4) * s, cp = Math.cos(el) * sp;
        const size = (0.035 + rnd() * 0.035) * (0.7 + 0.5 * s), lf = (0.42 + rnd() * 0.5) * lifeMul;
        put(sparkP, i, pos.x, pos.y, pos.z, Math.cos(a) * cp, Math.sin(el) * sp, Math.sin(a) * cp);
        arc(sparkP, i, lf, size, size * 0.45, 1, pos.y, B_GRAV | B_FLICK, rnd());
        tint(sparkP, i, col);
      }
    },

    /** 一次性光环：从 25% 半径胀到 r1 并淡出。opt2 { color, up }（up 非 0 = 平放，0 = 朝相机） */
    ring(pos, r1 = 1.2, life = 0.6, opt2 = {}) {
      const col = readColor(opt2.color, COL_RING);
      emitRing(pos.x, pos.y, pos.z, clamp(r1, 0.1, 12), life, col, opt2.up ? 1 : 0);
    },

    /** 轻量持续烟（烟囱 / 灯笼）：量少，内部按 dt 控频率 */
    smokeTrail(pos, dt) {
      smokeAcc += clamp(dt, 0, 0.1) * (rate > 0.5 ? 7 : 3.2);
      while (smokeAcc >= 1) {
        smokeAcc -= 1;
        const i = alloc(dustP); if (i < 0) break;
        const size = 0.09 + rnd() * 0.06, lf = (1.1 + rnd() * 0.8) * lifeMul;
        const px = pos.x + (rnd() - 0.5) * 0.06, pz = pos.z + (rnd() - 0.5) * 0.06;
        const vx = (rnd() - 0.5) * 0.16, vz = (rnd() - 0.5) * 0.16;
        put(dustP, i, px, pos.y, pz, vx, 0.55 + rnd() * 0.35, vz);
        arc(dustP, i, lf, size, size * 4.6, 0.2, pos.y, B_RISE | B_SWIRL, rnd());
        tint(dustP, i, COL_DUST);
      }
    },

    /** 每帧推进。camera 供点尺寸透视系数、远距淡出与广告牌朝向；帧内不 new、不建字面量 */
    update(dt, time, camera, wind = 1) {
      const d = dt > 0 ? (dt < 0.05 ? dt : 0.05) : 0;
      // 透视系数：fov 越大点越小（PIX_H 为近似视口高，uDpr 在着色器里再乘一次）
      const fov = camera && camera.fov > 0 ? camera.fov : 42;
      const sc = (0.5 / Math.tan(fov * 0.5 * DEG2RAD)) * PIX_H;
      const cp = camera ? camera.position : _z0, cx = cp.x, cy = cp.y, cz = cp.z;
      for (let k = 0; k < 4; k++) {
        pms[k].uniforms.uScale.value = sc;
        if (d > 0) stepPoints(pps[k], d, time, wind, cx, cy, cz);
        else flushPoints(pps[k]);
      }
      if (d <= 0) {
        flushDecal(rippleD, rippleD.n, true); flushDecal(ringD, ringD.n, true);
        return;
      }
      stepRings(rippleD, d, time, wind, true, cx, cy, cz);
      stepRings(ringD, d, time, wind, false, cx, cy, cz);
      stepMarks(markD, d);
    },

    /** 'low' | 'medium' | 'high'：发射率、生命、尾迹涟漪与活跃上限 */
    setQuality(nq) {
      const v = level(nq);
      if (!v) return;
      q = v; applyQuality();
    },

    /** 清场：所有活跃数归零（缓冲区保留，不重建） */
    clear() {
      for (let k = 0; k < 4; k++) pps[k].n = 0;
      rippleD.n = 0; ringD.n = 0; markD.n = 0; markD.alive = 0; markD.cursor = 0;
      wakeFoamAcc = 0; wakeRipAcc = 0; smokeAcc = 0;
      markD.life.fill(0); markD.alpha.fill(0);
      for (let k = 0; k < 4; k++) flushPoints(pps[k]);
      flushDecal(rippleD, 0, false); flushDecal(ringD, 0, false); flushDecal(markD, markD.cap, false);
    },

    /** 设备像素比：gl_PointSize 必须乘 uDpr，否则高分屏上的粒子只有半个像素 */
    setPixelRatio(v) {
      const r = v > 0 ? v : 1;
      for (let k = 0; k < 4; k++) pms[k].uniforms.uDpr.value = r;
    },

    /** 当前活跃数（四个粒子池 + 两个环池 + 脚印），给调试 HUD 用 */
    get count() {
      let n = rippleD.n + ringD.n + (markD.alive < 0 ? 0 : markD.alive);
      for (let k = 0; k < 4; k++) n += pps[k].n;
      return n;
    },
  };

  /** 把当前画质档写进各池上限，并当场裁掉超出的活跃数 */
  function applyQuality() {
    const s = QUALITY[q], cm = s.cap;
    rate = s.rate; lifeMul = s.life; wakeRipple = s.wakeRipple;
    for (let k = 0; k < 4; k++) {
      const p = pps[k];
      p.limit = Math.max(8, Math.round(p.cap * cm));
      if (p.n > p.limit) p.n = p.limit; // 数组内容不动，绘制区间之外不会被画
    }
    rippleD.cap = Math.max(4, Math.round(rippleD.mesh.instanceMatrix.count * cm));
    ringD.cap = Math.max(3, Math.round(ringD.mesh.instanceMatrix.count * cm));
    if (rippleD.n > rippleD.cap) rippleD.n = rippleD.cap; if (ringD.n > ringD.cap) ringD.n = ringD.cap;
  }

  return fx;
}
