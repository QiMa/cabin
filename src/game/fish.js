// 鱼类图鉴数据与全程序化低多边形鱼模型：选鱼、尺寸、售价、单体模型、水下鱼群（不加载任何外部资源）
import * as THREE from 'three';
import { mulberry32 } from '../noise.js';

/** 渔场分区：近岸 / 礁盘 / 深水 / 夜海 */
export const HABITATS = ['shore', 'reef', 'deep', 'night'];

/**
 * 图鉴 12 条。
 * hours 支持跨午夜：[23, 26] 表示 23:00 到次日 02:00（26 = 次日 2 点）。
 * weather 为 null 表示任意天气；shape 决定程序化剪影。
 */
export const SPECIES = [
  {
    key: 'sardine', zh: '沙丁鱼', rarity: 1, price: 8, size: [0.25, 0.5], fight: 0.22,
    habitat: 'shore', hours: [[5, 11]], weather: null,
    color: '#7fa8b8', color2: '#e8f1f2', shape: 'long',
    note: '晨光里贴着沙岸成群游动，是海屿人家最下饭的一条小鱼',
  },
  {
    key: 'mullet', zh: '乌鲻', rarity: 1, price: 12, size: [0.4, 0.85], fight: 0.38,
    habitat: 'shore', hours: [[16, 21]], weather: null,
    color: '#6b8a90', color2: '#e8dcc0', shape: 'long',
    note: '黄昏在港湾浅水划圈，岸边越喧闹它越不肯开口',
  },
  {
    key: 'hairtail', zh: '带鱼', rarity: 2, price: 32, size: [0.8, 1.7], fight: 0.58,
    habitat: 'shore', hours: [[18, 26]], weather: ['rain'],
    color: '#c3cfd6', color2: '#9a9186', shape: 'long',
    note: '只在雨夜靠岸的一把银刀，雨停时常能装了半舱',
  },
  {
    key: 'seabream', zh: '黑鲷', rarity: 2, price: 26, size: [0.35, 0.72], fight: 0.5,
    habitat: 'reef', hours: [[5, 10], [16, 20]], weather: null,
    color: '#4d6068', color2: '#e8dcc0', shape: 'flat',
    note: '礁盘边上啃食藤壶，中钩的力道沉而不乱，很考验收线的耐心',
  },
  {
    key: 'snapper', zh: '红槽鲷', rarity: 2, price: 30, size: [0.45, 0.95], fight: 0.55,
    habitat: 'reef', hours: [[5, 9], [17, 21]], weather: null,
    color: '#8e4a39', color2: '#e8dcc0', shape: 'round',
    note: '礁洞口成双栖身，日落前抢食最凶，线一松就钻进石缝',
  },
  {
    key: 'rockcrab', zh: '岩礁蟹', rarity: 2, price: 24, size: [0.16, 0.34], fight: 0.42,
    habitat: 'reef', hours: [[19, 26]], weather: null,
    color: '#a45a40', color2: '#e0b57e', shape: 'crab',
    note: '夜里爬出石缝的横行者，先夹住线的往往不是鱼饵',
  },
  {
    key: 'puffer', zh: '刺豚', rarity: 3, price: 48, size: [0.22, 0.5], fight: 0.35,
    habitat: 'reef', hours: [[10, 16]], weather: null,
    color: '#c8a86a', color2: '#5d452f', shape: 'puffer',
    note: '一出水就鼓成一只刺球，得等它气消了才敢提线',
  },
  {
    key: 'grouper', zh: '龙胆石斑', rarity: 3, price: 96, size: [0.9, 2.2], fight: 0.86,
    habitat: 'deep', hours: [[20, 26], [4, 7]], weather: null,
    color: '#3c5b56', color2: '#d8a94e', shape: 'round',
    note: '深水礁坡的底王，咬钩像挂住了一块会呼吸的石头',
  },
  {
    key: 'tuna', zh: '黄鳍金枪', rarity: 3, price: 130, size: [1.3, 2.8], fight: 0.92,
    habitat: 'deep', hours: [[4, 10]], weather: null,
    color: '#2b4c66', color2: '#d8a94e', shape: 'long',
    note: '从外洋追到岛边的拉力机器，线杯能叫满整整一圈',
  },
  {
    key: 'lantern', zh: '灯笼鱼', rarity: 2, price: 42, size: [0.12, 0.28], fight: 0.3,
    habitat: 'night', hours: [[20, 26]], weather: null,
    color: '#16324a', color2: '#7fd8d0', shape: 'long',
    note: '腹下一排冷光灯，深夜提起来像撒了把星子',
  },
  {
    key: 'squid', zh: '萤光鱿', rarity: 3, price: 78, size: [0.5, 1.35], fight: 0.62,
    habitat: 'night', hours: [[21, 26]], weather: null,
    color: '#e8dcc0', color2: '#7fd8d0', shape: 'squid',
    note: '灯诱下浮上水面的白鞘，一紧张就喷出一团青雾',
  },
  {
    key: 'moonshadow', zh: '月光鲸影', rarity: 4, price: 680, size: [3.2, 5.4], fight: 0.97,
    habitat: 'night', hours: [[23, 26]], weather: ['rain'],
    color: '#e8f1f2', color2: '#d8a94e', shape: 'bill',
    note: '雨夜满月时掠过屋前的巨大白影，见过的人都说像一弯落进水里的月',
  },
];

// ---------- 选鱼：全部按数据表算 ----------

// tier → 允许出现的渔场（0 近岸+礁盘；1 加深水；2/3 加夜海）
const TIER_HABITATS = [
  ['shore', 'reef'],
  ['shore', 'reef', 'deep'],
  ['shore', 'reef', 'deep', 'night'],
  ['shore', 'reef', 'deep', 'night'],
];

// tier → 稀有度上限（tier 2 最多稀有，tier 3 才放开传说）
function rarityCeil(tier) {
  return tier >= 3 ? 4 : tier >= 2 ? 3 : 2;
}

// 时段命中：区间可跨午夜（b <= a 时视为绕回 0 点）
function hourActive(ranges, hour) {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 0; i < ranges.length; i++) {
    const a = ((ranges[i][0] % 24) + 24) % 24;
    const b = ((ranges[i][1] % 24) + 24) % 24;
    if (b > a ? h >= a && h < b : h >= a || h < b) return true;
  }
  return false;
}

// 天气命中：weather 为 null 表示通吃
function weatherActive(sp, weatherKey) {
  return !sp.weather || sp.weather.indexOf(weatherKey) >= 0;
}

// 权重：稀有度越高越难遇；当前天气正中它的偏好时权重 ×3
function weightOf(sp, weatherKey) {
  const w = 1 / Math.pow(sp.rarity, 1.6);
  return sp.weather && sp.weather.indexOf(weatherKey) >= 0 ? w * 3 : w;
}

// 过滤规则表：渔场 / 稀有度 / 时段 / 天气，四条全过才进候选池
const FILTERS = [
  (sp, ctx) => ctx.habitats.indexOf(sp.habitat) >= 0,
  (sp, ctx) => sp.rarity <= ctx.rarityMax,
  (sp, ctx) => hourActive(sp.hours, ctx.hour),
  (sp, ctx) => weatherActive(sp, ctx.weatherKey),
];

/** 按时段、天气与 tier 加权抽一条鱼 */
export function pickSpecies(hour, weatherKey, rng, tier = 0) {
  const rand = rng || mulberry32(Math.floor(hour * 60) + 11);
  const ctx = {
    habitats: TIER_HABITATS[THREE.MathUtils.clamp(tier | 0, 0, 3)],
    rarityMax: rarityCeil(tier),
    hour: hour,
    weatherKey: weatherKey,
  };
  let pool = SPECIES.filter((sp) => FILTERS.every((ok) => ok(sp, ctx)));
  if (!pool.length) pool = SPECIES.filter((sp) => sp.rarity === 1); // 兜底：给一条常见鱼
  let total = 0;
  for (let i = 0; i < pool.length; i++) total += weightOf(pool[i], weatherKey);
  let r = rand() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weightOf(pool[i], weatherKey);
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/** 抽一条鱼的体长（米），落在 species.size 区间内；bonus 把分布推向大鱼 */
export function rollSize(species, rng, bonus = 0) {
  const rand = rng || mulberry32(7);
  const lo = species.size[0];
  const hi = species.size[1];
  const t = Math.pow(rand(), Math.max(0.15, 1 - bonus * 0.6));
  return THREE.MathUtils.clamp(lo + (hi - lo) * t, lo, hi);
}

/** 售价（整数）：price 视为 1 米时的基准价，再乘体长系数与自身区间饱满度 */
export function fishValue(species, size, bonus = 0) {
  const lo = species.size[0];
  const hi = species.size[1];
  const len = THREE.MathUtils.clamp(size || 0, 0.02, 12);
  const unit = 0.35 + 0.75 * Math.pow(len, 0.75);
  const fill = 0.8 + 0.45 * THREE.MathUtils.clamp((size - lo) / Math.max(1e-4, hi - lo), 0, 1);
  return Math.max(1, Math.round(species.price * unit * fill * (1 + bonus)));
}

/** 按 key 找图鉴条目 */
function byKey(key) {
  for (let i = 0; i < SPECIES.length; i++) if (SPECIES[i].key === key) return SPECIES[i];
  return null;
}

// ---------- 共享材质 / 共享几何（按 key 缓存，导入时不做任何事） ----------

const matCache = new Map();
const geoCache = new Map();

// 同色系明暗微调
function shade(color, k) {
  return '#' + new THREE.Color(color).multiplyScalar(k).getHexString();
}

// 鱼身统一：低多边形平面着色 + 略微湿反光
function makeMat(color, opt = {}) {
  const key = [color, opt.side ? 1 : 0, opt.emissive || '-', opt.rough || 0.6].join('|');
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: color,
      roughness: opt.rough || 0.6,
      metalness: 0.05,
      flatShading: true,
      side: opt.side ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (opt.emissive) {
      m.emissive = new THREE.Color(opt.emissive);
      m.emissiveIntensity = opt.ei === undefined ? 0.7 : opt.ei;
    }
    matCache.set(key, m);
  }
  return m;
}

function cachedGeo(key, make) {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

// 三角形列表（非索引）→ 平面着色几何
function triGeo(flat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
  g.computeVertexNormals();
  return g;
}

// 沿 X 镜像一组三角形，同时翻转绕序
function flipX(flat) {
  const o = [];
  for (let i = 0; i < flat.length; i += 9) {
    o.push(-flat[i], flat[i + 1], flat[i + 2],
      -flat[i + 6], flat[i + 7], flat[i + 8],
      -flat[i + 3], flat[i + 4], flat[i + 5]);
  }
  return o;
}

// 回旋体型：rows = [半径, 距鼻尖的长度]，长度 1 = 一条鱼；旋转后头朝 +Z、鼻尖落在原点
function latheGeo(rows, seg) {
  const pts = [];
  for (let i = 0; i < rows.length; i++) pts.push(new THREE.Vector2(Math.max(0.003, rows[i][0]), rows[i][1]));
  const g = new THREE.LatheGeometry(pts, seg || 6);
  g.rotateX(-Math.PI / 2);
  return g;
}

function boxGeo() {
  return cachedGeo('unit.box', () => new THREE.BoxGeometry(1, 1, 1));
}

function eyeGeo() {
  return cachedGeo('eye', () => new THREE.OctahedronGeometry(1, 0));
}

function part(geo, mtl, x, y, z) {
  const m = new THREE.Mesh(geo, mtl);
  m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = false;
  m.receiveShadow = false;
  return m;
}

function node(name, x, y, z) {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(x || 0, y || 0, z || 0);
  return o;
}

// 左右对称两片鳍：右片 flat，左片镜像
function finPair(refs, root, key, x, y, z, flat, mtl) {
  refs.finR = node('finR', x, y, z);
  refs.finR.add(part(cachedGeo(key + '.R', () => triGeo(flat)), mtl));
  root.add(refs.finR);
  refs.finL = node('finL', -x, y, z);
  refs.finL.add(part(cachedGeo(key + '.L', () => triGeo(flipX(flat))), mtl));
  root.add(refs.finL);
}

// 侧面 1–2 块异色斑（贴皮小薄片，不用贴图）
function sideSpots(root, sp, glow, list) {
  const mtl = glow ? makeMat(sp.color2, { emissive: sp.color2, ei: 0.85 }) : makeMat(sp.color2);
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    const a = part(boxGeo(), mtl, s[0], s[1], s[2]);
    a.scale.set(s[3], s[4], s[5]);
    root.add(a);
    const b = part(boxGeo(), mtl, -s[0], s[1], s[2]);
    b.scale.set(s[3], s[4], s[5]);
    root.add(b);
  }
}

// 一对眼睛
function eyes(root, sp, r, x, y, z) {
  const mtl = makeMat('#123049');
  const a = part(eyeGeo(), mtl, x, y, z);
  a.scale.setScalar(r);
  root.add(a);
  const b = part(eyeGeo(), mtl, -x, y, z);
  b.scale.setScalar(r);
  root.add(b);
}

// ---------- 七种程序化剪影（头朝 +Z，原点在最前端，单位长度 1） ----------

// 细长：沙丁 / 乌鲻 / 带鱼 / 金枪 / 灯笼
function shapeLong(sp, root, refs, glow, fine) {
  const skin = makeMat(sp.color);
  const fin = makeMat(shade(sp.color, 0.72), { side: true });
  const body = part(cachedGeo('long.body', () => latheGeo([
    [0.004, 0], [0.055, 0.07], [0.085, 0.2], [0.088, 0.42], [0.068, 0.66], [0.034, 0.86], [0.02, 1],
  ], 6)), skin);
  body.name = 'fish';
  root.add(body);

  refs.tail = node('tail', 0, 0, -0.97);
  refs.tail.add(part(cachedGeo('long.tail', () => triGeo([
    0, 0, 0, 0, 0.17, -0.19, 0, 0.03, -0.07,
    0, 0, 0, 0, 0.03, -0.07, 0, -0.17, -0.19,
  ])), fin));
  root.add(refs.tail);

  root.add(part(cachedGeo('long.dorsal', () => triGeo([
    0, 0.07, -0.3, 0, 0.07, -0.6, 0, 0.17, -0.42,
  ])), fin));

  finPair(refs, root, 'long.fin', 0.076, -0.015, -0.2, [
    0, 0, 0.045, 0.03, -0.012, -0.06, 0.11, -0.03, -0.015,
  ], fin);

  if (fine) {
    eyes(root, sp, 0.024, 0.056, 0.02, -0.12);
    sideSpots(root, sp, glow, [[0.062, 0.01, -0.42, 0.012, 0.1, 0.05]]);
  }
}

// 圆胖：石斑 / 红槽鲷
function shapeRound(sp, root, refs, glow, fine) {
  const skin = makeMat(sp.color);
  const fin = makeMat(shade(sp.color, 0.74), { side: true });
  const body = part(cachedGeo('round.body', () => latheGeo([
    [0.005, 0], [0.1, 0.05], [0.155, 0.16], [0.17, 0.34], [0.14, 0.56], [0.085, 0.8], [0.035, 1],
  ], 7)), skin);
  body.name = 'fish';
  root.add(body);

  refs.tail = node('tail', 0, 0, -0.96);
  refs.tail.add(part(cachedGeo('round.tail', () => triGeo([
    0, 0, 0, 0, 0.19, -0.13, 0, 0.075, -0.06,
    0, 0, 0, 0, 0.075, -0.06, 0, -0.02, -0.05,
    0, 0, 0, 0, -0.02, -0.05, 0, -0.19, -0.13,
  ])), fin));
  root.add(refs.tail);

  root.add(part(cachedGeo('round.dorsal', () => triGeo([
    0, 0.15, -0.24, 0, 0.16, -0.52, 0, 0.29, -0.34,
    0, 0.15, -0.24, 0, 0.29, -0.34, 0, 0.2, -0.2,
  ])), fin));
  root.add(part(cachedGeo('round.pectoral.plate', () => triGeo([
    0, -0.1, -0.3, 0, -0.19, -0.5, 0, -0.09, -0.52,
  ])), fin));

  finPair(refs, root, 'round.fin', 0.14, -0.02, -0.22, [
    0, 0, 0.06, 0.04, -0.02, -0.07, 0.14, -0.04, -0.01,
  ], fin);

  if (fine) {
    eyes(root, sp, 0.03, 0.105, 0.035, -0.12);
    sideSpots(root, sp, glow, [
      [0.13, 0.02, -0.36, 0.014, 0.13, 0.07],
      [0.11, -0.03, -0.56, 0.014, 0.08, 0.06],
    ]);
  }
}

// 扁盘：黑鲷
function shapeFlat(sp, root, refs, glow, fine) {
  const skin = makeMat(sp.color);
  const fin = makeMat(shade(sp.color, 0.76), { side: true });
  const body = part(cachedGeo('flat.body', () => latheGeo([
    [0.005, 0], [0.13, 0.05], [0.24, 0.15], [0.29, 0.3], [0.26, 0.5], [0.17, 0.7], [0.08, 0.88], [0.03, 1],
  ], 7)), skin);
  body.name = 'fish';
  body.scale.set(0.34, 1.08, 1); // 压薄成盘状
  root.add(body);

  refs.tail = node('tail', 0, 0, -0.97);
  refs.tail.add(part(cachedGeo('flat.tail', () => triGeo([
    0, 0, 0, 0, 0.2, -0.1, 0, -0.2, -0.1,
    0, 0, 0, 0, -0.2, -0.1, 0, -0.05, -0.04,
  ])), fin));
  root.add(refs.tail);

  root.add(part(cachedGeo('flat.dorsal', () => triGeo([
    0, 0.27, -0.22, 0, 0.3, -0.66, 0, 0.4, -0.4,
  ])), fin));
  root.add(part(cachedGeo('flat.belly', () => triGeo([
    0, -0.26, -0.3, 0, -0.28, -0.62, 0, -0.36, -0.44,
  ])), fin));

  finPair(refs, root, 'flat.fin', 0.08, -0.04, -0.24, [
    0, 0, 0.05, 0.03, -0.02, -0.08, 0.13, -0.05, -0.01,
  ], fin);

  if (fine) {
    eyes(root, sp, 0.026, 0.052, 0.07, -0.12);
    sideSpots(root, sp, glow, [[0.045, 0.02, -0.4, 0.012, 0.16, 0.1]]);
  }
}

// 球身 + 一圈小刺（刺手工合并成一个几何体，只有一次 draw）
function spikeGeo(key, r, h, rad, count) {
  return cachedGeo(key, () => {
    const pos = [];
    const n = new THREE.Vector3();
    const t = new THREE.Vector3();
    const b = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 2;
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      const a = i * 2.39996;
      n.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
      t.crossVectors(n, up);
      if (t.lengthSq() < 1e-5) t.set(1, 0, 0);
      t.normalize();
      b.crossVectors(t, n).normalize();
      const ax = n.x * (r + h), ay = n.y * (r + h), az = n.z * (r + h);
      const cx = n.x * r, cy = n.y * r, cz = n.z * r;
      const c0 = [cx + t.x * rad, cy + t.y * rad, cz + t.z * rad];
      const c1 = [cx - 0.5 * t.x * rad + 0.866 * b.x * rad, cy - 0.5 * t.y * rad + 0.866 * b.y * rad, cz - 0.5 * t.z * rad + 0.866 * b.z * rad];
      const c2 = [cx - 0.5 * t.x * rad - 0.866 * b.x * rad, cy - 0.5 * t.y * rad - 0.866 * b.y * rad, cz - 0.5 * t.z * rad - 0.866 * b.z * rad];
      pos.push(
        c1[0], c1[1], c1[2], c0[0], c0[1], c0[2], ax, ay, az,
        c2[0], c2[1], c2[2], c1[0], c1[1], c1[2], ax, ay, az,
        c0[0], c0[1], c0[2], c2[0], c2[1], c2[2], ax, ay, az,
      );
    }
    return triGeo(pos);
  });
}

// 河豚：鼓球 + 短尾
function shapePuffer(sp, root, refs, glow, fine) {
  const skin = makeMat(sp.color);
  const fin = makeMat(shade(sp.color, 0.72), { side: true });
  const body = part(cachedGeo('puffer.body', () => {
    const g = new THREE.IcosahedronGeometry(0.3, 1);
    g.scale(1, 0.95, 1.16);
    g.translate(0, 0, -0.34);
    return g;
  }), skin);
  body.name = 'fish';
  root.add(body);
  root.add(part(spikeGeo('puffer.spikes', 0.29, 0.08, 0.032, 14), skin, 0, 0, -0.34));

  refs.tail = node('tail', 0, 0, -0.66);
  refs.tail.add(part(cachedGeo('puffer.tail', () => triGeo([
    0, 0, 0, 0, 0.14, -0.14, 0, -0.14, -0.14,
  ])), fin));
  root.add(refs.tail);

  finPair(refs, root, 'puffer.fin', 0.26, -0.02, -0.3, [
    0, 0, 0.05, 0.03, -0.02, -0.07, 0.12, -0.04, 0,
  ], fin);

  if (fine) {
    eyes(root, sp, 0.032, 0.16, 0.08, -0.16);
    sideSpots(root, sp, glow, [[0.24, 0.02, -0.4, 0.014, 0.07, 0.07]]);
  }
}

// 鱿鱼：尖鞘 + 头部 + 八腕
function shapeSquid(sp, root, refs, glow, fine) {
  const skin = makeMat(sp.color);
  const fin = makeMat(shade(sp.color, 0.86), { side: true });
  const mantle = part(cachedGeo('squid.mantle', () => {
    const g = new THREE.ConeGeometry(0.17, 0.72, 6, 1, false);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0.01, -0.61);
    return g;
  }), skin);
  mantle.name = 'fish';
  root.add(mantle);

  const head = part(cachedGeo('squid.head', () => new THREE.IcosahedronGeometry(0.14, 0)), skin, 0, 0, -0.15);
  root.add(head);

  refs.tentacles = node('tentacles', 0, -0.01, -0.06);
  const tent = cachedGeo('squid.tent', () => {
    const g = new THREE.CylinderGeometry(0.011, 0.024, 0.36, 4, 1, true);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.18);
    return g;
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const t = part(tent, skin, Math.cos(a) * 0.07, Math.sin(a) * 0.05, 0);
    t.rotation.set(-Math.sin(a) * 0.32, Math.cos(a) * 0.32, 0);
    refs.tentacles.add(t);
  }
  root.add(refs.tentacles);

  root.add(part(cachedGeo('squid.fin', () => triGeo([
    0.02, 0.01, -0.58, 0.17, 0.04, -0.8, 0.02, 0.01, -0.92,
  ])), fin));
  root.add(part(cachedGeo('squid.fin.L', () => triGeo(flipX([
    0.02, 0.01, -0.58, 0.17, 0.04, -0.8, 0.02, 0.01, -0.92,
  ]))), fin));

  if (fine) {
    eyes(root, sp, 0.036, 0.115, 0.03, -0.14);
    sideSpots(root, sp, glow, [[0.1, 0.06, -0.56, 0.012, 0.05, 0.16]]);
  }
}

// 岩礁蟹：扁壳 + 双钳 + 六足 + 腹甲
function shapeCrab(sp, root, refs, glow, fine) {
  const skin = makeMat(sp.color, { rough: 0.5 });
  const dark = makeMat(shade(sp.color, 0.68), { rough: 0.5 });
  const shell = part(cachedGeo('crab.shell', () => {
    const g = new THREE.IcosahedronGeometry(1, 0);
    g.scale(0.34, 0.15, 0.28);
    g.translate(0, 0.02, -0.3);
    return g;
  }), skin);
  shell.name = 'fish';
  root.add(shell);

  for (let s = -1; s <= 1; s += 2) {
    const claw = node(s > 0 ? 'finR' : 'finL', s * 0.3, 0.02, -0.1);
    const arm = part(boxGeo(), skin, s * 0.07, 0, 0.02);
    arm.scale.set(0.16, 0.05, 0.055);
    arm.rotation.y = -s * 0.4;
    claw.add(arm);
    const pin = part(boxGeo(), dark, s * 0.17, 0.005, -0.06);
    pin.scale.set(0.11, 0.055, 0.07);
    pin.rotation.y = -s * 0.75;
    claw.add(pin);
    root.add(claw);
    if (s > 0) refs.finR = claw; else refs.finL = claw;
  }

  refs.legs = [];
  for (let i = 0; i < 6; i++) {
    const s = i < 3 ? 1 : -1;
    const k = i % 3;
    const leg = node('leg' + i, s * 0.26, -0.01, -0.16 - k * 0.11);
    leg.rotation.y = s * (0.45 + k * 0.18);
    const seg = part(boxGeo(), dark, s * 0.1, -0.02, 0);
    seg.scale.set(0.2, 0.028, 0.028);
    leg.add(seg);
    leg.userData.p = i * 1.05;
    root.add(leg);
    refs.legs.push(leg);
  }

  refs.tail = node('tail', 0, -0.07, -0.5);
  const flap = part(boxGeo(), dark, 0, 0, 0);
  flap.scale.set(0.16, 0.03, 0.13);
  refs.tail.add(flap);
  root.add(refs.tail);

  if (fine) {
    eyes(root, sp, 0.028, 0.09, 0.12, -0.08);
    sideSpots(root, sp, glow, [[0.13, 0.12, -0.3, 0.014, 0.05, 0.11]]);
  }
}

// 长吻：旗鱼 / 月光鲸影
function shapeBill(sp, root, refs, glow, fine) {
  const skin = makeMat(sp.color);
  const fin = makeMat(shade(sp.color, 0.8), { side: true });
  root.add(part(cachedGeo('bill.rostrum', () => {
    const g = new THREE.ConeGeometry(0.05, 0.5, 5, 1, false);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -0.24);
    return g;
  }), skin));

  const body = part(cachedGeo('bill.body', () => {
    const g = latheGeo([[0.004, 0], [0.085, 0.05], [0.105, 0.16], [0.095, 0.34], [0.062, 0.5], [0.03, 0.62]], 7);
    g.translate(0, 0, -0.46);
    return g;
  }), skin);
  body.name = 'fish';
  root.add(body);

  root.add(part(cachedGeo('bill.sail', () => triGeo([
    0, 0.08, -0.52, 0, 0.12, -0.96, 0, 0.34, -0.62,
    0, 0.12, -0.96, 0, 0.17, -0.9, 0, 0.34, -0.62,
  ])), fin));

  refs.tail = node('tail', 0, 0, -1.05);
  refs.tail.add(part(cachedGeo('bill.tail', () => triGeo([
    0, 0, 0, 0, 0.23, -0.24, 0, 0.04, -0.08,
    0, 0, 0, 0, 0.04, -0.08, 0, -0.23, -0.24,
  ])), fin));
  root.add(refs.tail);

  finPair(refs, root, 'bill.fin', 0.085, -0.03, -0.52, [
    0, 0, 0.07, 0.03, -0.02, -0.13, 0.18, -0.07, -0.04,
  ], fin);

  if (fine) {
    eyes(root, sp, 0.028, 0.078, 0.03, -0.56);
    sideSpots(root, sp, glow, [[0.07, 0.02, -0.72, 0.012, 0.055, 0.28]]);
  }
}

const SHAPES = {
  long: shapeLong,
  round: shapeRound,
  flat: shapeFlat,
  puffer: shapePuffer,
  squid: shapeSquid,
  crab: shapeCrab,
  bill: shapeBill,
};

function hashKey(s) {
  let h = 2166136261;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 生成一条鱼：头朝 +Z，原点在最前端（方便挂在鱼线下端）。
 * 单位长度 1 米，实际体长由 group.scale 放大，所以几何体可跨实例共享。
 * opt.school 为真时省掉眼睛与斑纹，给水下的鱼群用（廉价副本）。
 */
export function createFishMesh(species, size, opt = {}) {
  const sp = species || SPECIES[0];
  const len = THREE.MathUtils.clamp(size || sp.size[0], 0.02, 12);
  const glow = sp.habitat === 'night' || !!opt.glow;
  const fine = !opt.school;
  const group = new THREE.Group();
  group.name = 'fish_' + sp.key;
  const refs = {};
  (SHAPES[sp.shape] || SHAPES.long)(sp, group, refs, glow, fine);
  group.scale.setScalar(len);
  group.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = false;
  });

  const rand = opt.rng || mulberry32(hashKey(sp.key));
  const legList = refs.legs || null;
  const tentacles = refs.tentacles || null;
  let ph = rand() * Math.PI * 2;
  const off = rand() * Math.PI * 2;
  const u = {
    species: sp,
    size: len,
    tailPhase: ph,
    swim: 0.55, // 0 = 快没气了，1 = 活蹦乱跳；外部随时改
    update: (dt, time) => {
      const s = THREE.MathUtils.clamp(u.swim === undefined ? 0.55 : u.swim, 0, 1);
      ph += dt * (2 + s * 7);
      u.tailPhase = ph;
      if (refs.tail) {
        refs.tail.rotation.y = Math.sin(ph) * (0.14 + s * 0.5);
        refs.tail.rotation.z = Math.cos(ph) * 0.04;
      }
      const flap = Math.sin(ph * 0.8 + 1.1) * (0.16 + s * 0.34);
      if (refs.finL) refs.finL.rotation.y = flap;
      if (refs.finR) refs.finR.rotation.y = -flap;
      if (legList) {
        for (let i = 0; i < legList.length; i++) {
          legList[i].rotation.x = Math.sin(ph * 1.6 + legList[i].userData.p) * (0.08 + s * 0.25);
        }
      }
      if (tentacles) tentacles.rotation.y = Math.sin(ph * 0.55) * (0.06 + s * 0.14);
      group.rotation.x = Math.sin(time * 0.7 + off) * 0.03;
    },
  };
  group.userData = u;
  return group;
}

// ---------- 对外：水下鱼群 ----------

const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _zero = new THREE.Vector3();

/** n 条（上限 24）同种小鱼绕 center 巡游：phase 错开的圆周 / 8 字，外加向心收放与摆尾 */
export function createFishSchool(speciesList, n, rng) {
  const rand = rng || mulberry32(1337);
  const src = [];
  const list = Array.isArray(speciesList) ? speciesList : [speciesList];
  for (let i = 0; i < list.length; i++) {
    const sp = typeof list[i] === 'string' ? byKey(list[i]) : list[i];
    if (sp) src.push(sp);
  }
  if (!src.length) src.push(SPECIES[0]);

  const group = new THREE.Group();
  group.name = 'fishSchool';
  const count = THREE.MathUtils.clamp(Math.floor(n) || 1, 1, 24);
  const members = [];
  for (let i = 0; i < count; i++) {
    const sp = src[i % src.length];
    const len = sp.size[0] * (0.5 + rand() * 0.4); // 幼鱼尺寸，水下更省面
    const mesh = createFishMesh(sp, len, { rng: rand, school: true });
    group.add(mesh);
    members.push({
      node: mesh,
      u: mesh.userData,
      r: 0.5 + rand() * 1.2 + len * 2,
      drift: rand() * 0.35,
      ang: rand() * Math.PI * 2,
      spd: (0.22 + rand() * 0.5) * (rand() < 0.5 ? -1 : 1),
      y: -0.2 - rand() * 0.9,
      bob: 0.05 + rand() * 0.16,
      wob: rand() * Math.PI * 2,
      fig8: rand() < 0.4,
      swim: 0.35 + rand() * 0.4,
    });
  }

  // 群内某条鱼在角度 ang、收放系数 k 处的位置
  function spot(m, ang, k, out) {
    const r = m.r * k;
    out.set(
      Math.sin(ang) * r + Math.sin(ang * 0.5) * m.drift,
      0,
      m.fig8 ? Math.sin(ang * 2) * r * 0.7 : Math.cos(ang) * r,
    );
    return out;
  }

  function update(dt, time, center) {
    if (!group.visible) return;
    const c = center || _zero.set(0, 0, 0);
    const k = 1 + Math.sin(time * 0.4) * 0.18; // 整群一圈圈向心收放
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      m.ang += dt * m.spd;
      spot(m, m.ang, k, _pA);
      spot(m, m.ang + 0.14 * (m.spd >= 0 ? 1 : -1), k, _pB);
      m.u.swim = m.swim;
      m.u.update(dt, time);
      m.node.position.set(c.x + _pA.x, c.y + m.y + Math.sin(time * 0.8 + m.wob) * m.bob, c.z + _pA.z);
      // 头朝 +Z，所以朝向直接取切线的 atan2(x, z)
      m.node.rotation.set(Math.sin(time * 0.9 + m.wob) * 0.06, Math.atan2(_pB.x - _pA.x, _pB.z - _pA.z), 0);
    }
  }

  return { group: group, update: update };
}
