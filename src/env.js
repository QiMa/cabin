// 一天中的光照 / 天空 / 海洋配色关键帧
import * as THREE from 'three';

const KEYS = [
  {
    t: 0.0, el: -30, az: 118,
    top: '#0b1730', hor: '#1e2c4a', fog: '#182740',
    lightCol: '#a9c0e4', lightInt: 0.78,
    hemiSky: '#2c3d61', hemiGround: '#101617', hemiInt: 0.72, amb: 0.25,
    star: 1.0, fogD: 0.0072, exp: 1.30, glow: 1.0, bloom: 0.68,
    seaDeep: '#0a1828', seaShallow: '#0f2c3c', specCol: '#cfe0ff', spec: 0.8,
    cloud: '#161d2e', cloudE: 0.06,
  },
  {
    t: 4.8, el: -6, az: 76,
    top: '#0a1330', hor: '#5b3f5c', fog: '#4a3550',
    lightCol: '#b98a9a', lightInt: 0.4,
    hemiSky: '#3a3252', hemiGround: '#141416', hemiInt: 0.52, amb: 0.18,
    star: 0.5, fogD: 0.009, exp: 1.1, glow: 0.9, bloom: 0.58,
    seaDeep: '#0a1626', seaShallow: '#123043', specCol: '#e6c6d8', spec: 0.55,
    cloud: '#3b2f45', cloudE: 0.1,
  },
  {
    t: 6.3, el: 4, az: 70,
    top: '#2a4276', hor: '#f09a5e', fog: '#c87f5a',
    lightCol: '#ffb077', lightInt: 1.7,
    hemiSky: '#7d84ab', hemiGround: '#3a3128', hemiInt: 0.6, amb: 0.16,
    star: 0.08, fogD: 0.0098, exp: 0.95, glow: 0.6, bloom: 0.52,
    seaDeep: '#123049', seaShallow: '#2f7f92', specCol: '#ffd0a0', spec: 1.5,
    cloud: '#f0a878', cloudE: 0.28,
  },
  {
    t: 9.0, el: 26, az: 96,
    top: '#3d78c4', hor: '#bcd8ec', fog: '#a8c6dc',
    lightCol: '#ffeacb', lightInt: 2.7,
    hemiSky: '#a8c8e8', hemiGround: '#5a5340', hemiInt: 0.84, amb: 0.25,
    star: 0.0, fogD: 0.0044, exp: 0.98, glow: 0.08, bloom: 0.26,
    seaDeep: '#0f4a6b', seaShallow: '#2fa3ad', specCol: '#fff4e0', spec: 1.9,
    cloud: '#ffffff', cloudE: 0.1,
  },
  {
    t: 12.6, el: 63, az: 132,
    top: '#245fc0', hor: '#b8d6f0', fog: '#a9c9e2',
    lightCol: '#fff7ea', lightInt: 3.45,
    hemiSky: '#b6d4ee', hemiGround: '#63593f', hemiInt: 0.98, amb: 0.3,
    star: 0.0, fogD: 0.0036, exp: 0.9, glow: 0.0, bloom: 0.22,
    seaDeep: '#0d5276', seaShallow: '#39b6bb', specCol: '#ffffff', spec: 2.2,
    cloud: '#ffffff', cloudE: 0.08,
  },
  {
    t: 16.4, el: 33, az: 196,
    top: '#3877bf', hor: '#d9cdb2', fog: '#c6bda4',
    lightCol: '#ffe0b0', lightInt: 3.05,
    hemiSky: '#a6c2dc', hemiGround: '#5f5540', hemiInt: 0.78, amb: 0.24,
    star: 0.0, fogD: 0.0048, exp: 0.98, glow: 0.12, bloom: 0.32,
    seaDeep: '#0e4a68', seaShallow: '#34a3a6', specCol: '#ffeac6', spec: 2.0,
    cloud: '#ffeccf', cloudE: 0.14,
  },
  {
    t: 18.7, el: 6, az: 250,
    top: '#2b3a78', hor: '#f4784a', fog: '#cf7050',
    lightCol: '#ff9550', lightInt: 2.55,
    hemiSky: '#8b86b8', hemiGround: '#4a382f', hemiInt: 0.95, amb: 0.3,
    star: 0.05, fogD: 0.0086, exp: 1.03, glow: 0.72, bloom: 0.7,
    seaDeep: '#122f4c', seaShallow: '#2f7e8c', specCol: '#ffb877', spec: 1.7,
    cloud: '#ff9f6e', cloudE: 0.3,
  },
  {
    t: 20.1, el: -4, az: 258,
    top: '#141d4a', hor: '#8b4a63', fog: '#5d3a50',
    lightCol: '#c07a86', lightInt: 0.95,
    hemiSky: '#46446f', hemiGround: '#1d1a20', hemiInt: 0.80, amb: 0.20,
    star: 0.42, fogD: 0.0088, exp: 1.08, glow: 0.95, bloom: 0.66,
    seaDeep: '#0a1b30', seaShallow: '#153a4c', specCol: '#d9a4b8', spec: 0.8,
    cloud: '#6a4a63', cloudE: 0.16,
  },
  {
    t: 21.8, el: -20, az: 285,
    top: '#0c1832', hor: '#243352', fog: '#18253c',
    lightCol: '#9db6dd', lightInt: 0.82,
    hemiSky: '#2f4064', hemiGround: '#111618', hemiInt: 0.74, amb: 0.26,
    star: 0.95, fogD: 0.0074, exp: 1.28, glow: 1.0, bloom: 0.66,
    seaDeep: '#0a1a2e', seaShallow: '#11303f', specCol: '#cfe0ff', spec: 0.85,
    cloud: '#191f31', cloudE: 0.07,
  },
  {
    t: 24.0, el: -30, az: 118,
    top: '#0b1730', hor: '#1e2c4a', fog: '#182740',
    lightCol: '#a9c0e4', lightInt: 0.78,
    hemiSky: '#2c3d61', hemiGround: '#101617', hemiInt: 0.72, amb: 0.25,
    star: 1.0, fogD: 0.0072, exp: 1.30, glow: 1.0, bloom: 0.68,
    seaDeep: '#0a1828', seaShallow: '#0f2c3c', specCol: '#cfe0ff', spec: 0.8,
    cloud: '#161d2e', cloudE: 0.06,
  },
];

const c = (hex) => new THREE.Color(hex);
const cloneState = (k) => ({
  el: k.el,
  az: k.az,
  top: c(k.top),
  hor: c(k.hor),
  fog: c(k.fog),
  lightCol: c(k.lightCol),
  lightInt: k.lightInt,
  hemiSky: c(k.hemiSky),
  hemiGround: c(k.hemiGround),
  hemiInt: k.hemiInt,
  amb: k.amb,
  star: k.star,
  fogD: k.fogD,
  exp: k.exp,
  glow: k.glow,
  bloom: k.bloom,
  seaDeep: c(k.seaDeep),
  seaShallow: c(k.seaShallow),
  specCol: c(k.specCol),
  spec: k.spec,
  cloud: c(k.cloud),
  cloudE: k.cloudE,
});

const STATES = KEYS.map(cloneState);
const _tmp = cloneState(KEYS[0]);

const mixNum = (a, b, t) => a + (b - a) * t;

/** 采样某个时刻（0..24）的环境状态 */
export function sampleEnv(hour, out = _tmp) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  for (let k = 0; k < KEYS.length - 1; k++) {
    if (h >= KEYS[k].t && h <= KEYS[k + 1].t) {
      i = k;
      break;
    }
  }
  const a = STATES[i];
  const b = STATES[i + 1];
  const span = Math.max(1e-4, KEYS[i + 1].t - KEYS[i].t);
  const raw = (h - KEYS[i].t) / span;
  const t = raw * raw * (3 - 2 * raw);

  out.el = mixNum(a.el, b.el, t);
  out.az = mixNum(a.az, b.az, t);
  out.top.copy(a.top).lerp(b.top, t);
  out.hor.copy(a.hor).lerp(b.hor, t);
  out.fog.copy(a.fog).lerp(b.fog, t);
  out.lightCol.copy(a.lightCol).lerp(b.lightCol, t);
  out.lightInt = mixNum(a.lightInt, b.lightInt, t);
  out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
  out.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
  out.hemiInt = mixNum(a.hemiInt, b.hemiInt, t);
  out.amb = mixNum(a.amb, b.amb, t);
  out.star = mixNum(a.star, b.star, t);
  out.fogD = mixNum(a.fogD, b.fogD, t);
  out.exp = mixNum(a.exp, b.exp, t);
  out.glow = mixNum(a.glow, b.glow, t);
  out.bloom = mixNum(a.bloom, b.bloom, t);
  out.seaDeep.copy(a.seaDeep).lerp(b.seaDeep, t);
  out.seaShallow.copy(a.seaShallow).lerp(b.seaShallow, t);
  out.specCol.copy(a.specCol).lerp(b.specCol, t);
  out.spec = mixNum(a.spec, b.spec, t);
  out.cloud.copy(a.cloud).lerp(b.cloud, t);
  out.cloudE = mixNum(a.cloudE, b.cloudE, t);
  return out;
}

/** 太阳方向（低于地平线时返回月亮方向，让水面保留月华反光） */
export function lightDirection(env, target = new THREE.Vector3()) {
  const isNight = env.el <= 0;
  const el = (Math.abs(env.el) < 1.5 ? 1.5 : Math.abs(env.el)) * (Math.PI / 180);
  const az = env.az * (Math.PI / 180);
  target.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  if (isNight) target.negate();
  return target.normalize();
}

export function formatClock(hour) {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
