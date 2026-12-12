// 植被：松树、椰子树、灌木、草丛、野花（全部实例化 + 风的摆动）
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { groundHeight, shoreRadius, LAYOUT } from './islandShape.js';
import { fbm, mulberry32 } from './noise.js';
import { windMaterial } from './materials.js';

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _col = new THREE.Color();

/** 给几何体刷单一颜色（线性空间） */
function colorize(geo, hex, mul = 1) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(mul);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** 按高度渐变刷色（y0..y1） */
function colorizeY(geo, hexLow, hexHigh, y0, y1) {
  const a = new THREE.Color(hexLow);
  const b = new THREE.Color(hexHigh);
  const pos = geo.attributes.position;
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = THREE.MathUtils.clamp((pos.getY(i) - y0) / (y1 - y0), 0, 1);
    _col.copy(a).lerp(b, t);
    arr[i * 3] = _col.r;
    arr[i * 3 + 1] = _col.g;
    arr[i * 3 + 2] = _col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function place(geo, pos, rot, scale) {
  _e.set(rot[0], rot[1], rot[2]);
  _q.setFromEuler(_e);
  _v.set(pos[0], pos[1], pos[2]);
  _s.set(scale[0], scale[1], scale[2]);
  _m.compose(_v, _q, _s);
  geo.applyMatrix4(_m);
  return geo;
}

/** 合并：多面体几何没有索引，统一转成非索引再合并 */
function mergeParts(parts) {
  const g = mergeGeometries(
    parts.map((p) => (p.index ? p.toNonIndexed() : p)),
    false,
  );
  if (!g) throw new Error('植被合并失败');
  g.computeVertexNormals();
  return g;
}

/** 松树：分层针叶 */
function makePine(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  const trunkH = 1.1 + rnd() * 0.5;
  const trunk = new THREE.CylinderGeometry(0.11, 0.2, trunkH, 6);
  colorize(trunk, '#4b3524');
  parts.push(trunk);
  const layers = 4;
  const baseR = 1.35 + rnd() * 0.3;
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const r = baseR * (1 - t * 0.62);
    const h = 1.5 - t * 0.42;
    const cone = new THREE.ConeGeometry(r, h, 8);
    colorizeY(cone, '#2f5c33', '#5c9440', 0, h);
    place(cone, [0, trunkH + i * 0.78 + h * 0.42, 0], [0, rnd() * 1.2, 0], [1, 1, 1]);
    parts.push(cone);
  }
  return mergeParts(parts);
}

/** 椰子树：弯干 + 下垂叶片 + 椰子 */
function makePalm(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  const segs = 8;
  const lean = 0.34 + rnd() * 0.3;
  const height = 3.9 + rnd() * 1.1;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    pts.push(new THREE.Vector3(lean * t * t * 1.6, height * t, Math.sin(t * 2.1) * 0.16 * lean));
  }
  const bark = '#6d563a';
  for (let i = 0; i < segs; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dir = b.clone().sub(a);
    const r0 = 0.19 * (1 - (i / segs) * 0.42);
    const seg = new THREE.CylinderGeometry(r0 * 0.92, r0, dir.length() * 1.04, 6);
    colorize(seg, i % 2 ? bark : '#7b6242');
    const mid = a.clone().add(b).multiplyScalar(0.5);
    _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    _m.compose(mid, _q, new THREE.Vector3(1, 1, 1));
    seg.applyMatrix4(_m);
    parts.push(seg);
  }
  const top = pts[segs];
  // 叶片
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const f = new THREE.PlaneGeometry(0.66, 2.35, 1, 6);
    const pos = f.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const u = (pos.getY(v) + 1.175) / 2.35; // 0..1 沿叶长
      const x = pos.getX(v) * (1 - 0.82 * u * u);
      const y = u * 2.1;
      const z = -0.62 * u * u * u * 2.2 + Math.sin(u * 7.5) * 0.03;
      pos.setXYZ(v, x, y, z);
    }
    colorizeY(f, '#2e6b32', '#69a845', 0, 2.2);
    f.computeVertexNormals();
    const theta = (i / fronds) * Math.PI * 2 + rnd() * 0.3;
    const m = new THREE.Matrix4()
      .makeTranslation(top.x, top.y, top.z)
      .multiply(new THREE.Matrix4().makeRotationY(theta))
      .multiply(new THREE.Matrix4().makeRotationX(-1.18 - rnd() * 0.22))
      .multiply(new THREE.Matrix4().makeScale(1, 0.92 + rnd() * 0.28, 1));
    f.applyMatrix4(m);
    parts.push(f);
  }
  // 椰子
  for (let i = 0; i < 3; i++) {
    const nut = new THREE.IcosahedronGeometry(0.15, 0);
    colorize(nut, '#5a4026');
    const a = i * 2.1 + 0.6;
    place(nut, [top.x + Math.cos(a) * 0.22, top.y - 0.2, top.z + Math.sin(a) * 0.22], [0, a, 0], [1, 1, 1]);
    parts.push(nut);
  }
  return mergeParts(parts);
}

/** 灌木球 */
function makeBush(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  const n = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < n; i++) {
    const r = 0.34 + rnd() * 0.3;
    const blob = new THREE.IcosahedronGeometry(r, 0);
    const pos = blob.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      pos.setXYZ(v, pos.getX(v) * (0.85 + rnd() * 0.35), pos.getY(v) * (0.7 + rnd() * 0.3), pos.getZ(v) * (0.85 + rnd() * 0.35));
    }
    colorizeY(blob, '#33612f', '#6ea047', -r, r);
    place(blob, [(rnd() - 0.5) * 0.6, r * 0.72, (rnd() - 0.5) * 0.6], [rnd(), rnd() * 3, rnd()], [1, 1, 1]);
    parts.push(blob);
  }
  return mergeParts(parts);
}

/** 草丛：3 片叶子 */
function makeTuft(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const h = 0.3 + rnd() * 0.42;
    const w = 0.045 + rnd() * 0.03;
    const g = new THREE.BufferGeometry();
    const bend = (rnd() - 0.5) * 0.22;
    const verts = new Float32Array([
      -w, 0, 0, w, 0, 0, w * 0.3 + bend, h * 0.62, bend, -w * 0.3 + bend, h * 0.62, bend,
      0, h, bend * 1.6,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2]);
    g.computeVertexNormals();
    const a = new THREE.Color('#3d6b2c');
    const b = new THREE.Color('#8fbd54');
    const arr = new Float32Array(5 * 3);
    for (let v = 0; v < 5; v++) {
      const t = v === 4 ? 1 : Math.min(1, verts[v * 3 + 1] / h);
      _col.copy(a).lerp(b, t * (0.7 + rnd() * 0.5));
      arr[v * 3] = _col.r;
      arr[v * 3 + 1] = _col.g;
      arr[v * 3 + 2] = _col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    place(g, [0, 0, 0], [0, (i / 3) * Math.PI + rnd(), 0], [1, 1, 1]);
    parts.push(g);
  }
  return mergeParts(parts);
}

/** 野花：细茎 + 花心 */
function makeFlower() {
  const stem = new THREE.BoxGeometry(0.025, 0.34, 0.025);
  colorize(stem, '#4a7a34');
  place(stem, [0, 0.17, 0], [0, 0, 0], [1, 1, 1]);
  const bloom = new THREE.IcosahedronGeometry(0.075, 0);
  colorize(bloom, '#ffffff');
  place(bloom, [0, 0.37, 0], [0, 0, 0], [1.4, 0.6, 1.4]);
  const leaf = new THREE.BoxGeometry(0.13, 0.02, 0.07);
  colorize(leaf, '#548a3c');
  place(leaf, [0.06, 0.14, 0], [0, 0.5, 0.25], [1, 1, 1]);
  return mergeParts([stem, bloom, leaf]);
}

/** 是否符合放置条件 */
function spotOk(x, z, h, opts) {
  const sr = shoreRadius(Math.atan2(z, x));
  const xs = Math.hypot(x, z) / sr;
  if (opts.xsMin !== undefined && xs < opts.xsMin) return false;
  if (opts.xsMax !== undefined && xs > opts.xsMax) return false;
  if (h < (opts.hMin ?? 0) || h > (opts.hMax ?? 99)) return false;
  if (Math.hypot(x - LAYOUT.cabin.x, z - LAYOUT.cabin.z) < (opts.padClear ?? 7.2)) return false;
  if (Math.abs(x - LAYOUT.dock.x) < (opts.dockClear ?? 2.6) && z > LAYOUT.dock.z0 - 3) return false;
  if (Math.abs(x - 0.55) < 1.5 && z > 7.2 && z < LAYOUT.dock.z0) return false; // 小径
  if (Math.hypot(x - LAYOUT.campfire.x, z - LAYOUT.campfire.z) < 3.4) return false;
  return true;
}

function scatter(geo, mat, count, rngSeed, filter, opts = {}) {
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.castShadow = !!opts.castShadow;
  mesh.receiveShadow = opts.receiveShadow !== false;
  const rnd = mulberry32(rngSeed);
  const tint = opts.tint !== false;
  let n = 0;
  let guard = 0;
  while (n < count && guard++ < count * 60) {
    const a = rnd() * Math.PI * 2;
    const sr = shoreRadius(a);
    const rad = sr * Math.sqrt(rnd()) * 1.02;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const h = groundHeight(x, z);
    if (!filter(x, z, h)) continue;
    const sc = (opts.sMin ?? 0.8) + rnd() * ((opts.sMax ?? 1.25) - (opts.sMin ?? 0.8));
    _e.set((rnd() - 0.5) * (opts.tilt ?? 0.12), rnd() * Math.PI * 2, (rnd() - 0.5) * (opts.tilt ?? 0.12));
    _q.setFromEuler(_e);
    _v.set(x, h - (opts.sink ?? 0.04), z);
    _s.set(sc, sc * (1 + (rnd() - 0.5) * 0.25), sc);
    _m.compose(_v, _q, _s);
    mesh.setMatrixAt(n, _m);
    if (tint) {
      const k = 0.82 + rnd() * 0.36;
      mesh.setColorAt(n, _col.setRGB(k, k * (0.96 + rnd() * 0.09), k * (0.86 + rnd() * 0.2)));
    }
    n++;
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

export function createVegetation() {
  const group = new THREE.Group();
  group.name = 'vegetation';

  const matTree = windMaterial('#ffffff', { vertexColors: true, instanced: true, sway: 0.17, stiffness: 2.6, refH: 4.6, roughness: 0.95, side: THREE.DoubleSide });
  const matBush = windMaterial('#ffffff', { vertexColors: true, instanced: true, sway: 0.1, stiffness: 1.7, refH: 0.75, roughness: 1, flatShading: true, side: THREE.DoubleSide });
  const matTuft = windMaterial('#ffffff', { vertexColors: true, instanced: true, sway: 0.26, stiffness: 1.0, refH: 0.62, roughness: 1, side: THREE.DoubleSide });
  const matFlower = windMaterial('#ffffff', { vertexColors: true, instanced: true, sway: 0.12, stiffness: 1.15, refH: 0.4, roughness: 0.9, side: THREE.DoubleSide });

  // 松树：内坡
  for (let v = 0; v < 2; v++) {
    const geo = makePine(11 + v * 7);
    const m = scatter(geo, matTree, v ? 20 : 22, 501 + v * 13, (x, z, h) => {
      if (!spotOk(x, z, h, { xsMax: 0.82, hMin: 1.9 })) return false;
      const n = fbm(x * 0.09 + v * 12, z * 0.09 - v * 9, 3, 77);
      return n > 0.48;
    }, { sMin: 0.72, sMax: 1.35, sink: 0.1, castShadow: true });
    m.name = 'tree';
    group.add(m);
  }
  // 椰子树：靠海一侧的草滩与沙地交界
  for (let v = 0; v < 2; v++) {
    const geo = makePalm(23 + v * 5);
    const m = scatter(geo, matTree, v ? 15 : 17, 909 + v * 31, (x, z, h) => {
      if (!spotOk(x, z, h, { xsMin: 0.52, xsMax: 0.97, hMin: 0.55, hMax: 3.0, padClear: 6.6 })) return false;
      const n = fbm(x * 0.12 - v * 30, z * 0.12 + v * 17, 3, 133);
      return n > 0.44;
    }, { sMin: 0.78, sMax: 1.2, sink: 0.12, castShadow: true });
    m.name = 'tree';
    group.add(m);
  }
  // 灌木
  for (let v = 0; v < 2; v++) {
    group.add(
      scatter(makeBush(41 + v * 3), matBush, v ? 42 : 48, 202 + v * 61, (x, z, h) => spotOk(x, z, h, { xsMax: 0.96, hMin: 0.5 }), {
        sMin: 0.6,
        sMax: 1.3,
        sink: 0.08,
        castShadow: true,
      }),
    );
  }
  // 草丛
  group.add(
    scatter(makeTuft(7), matTuft, 2600, 4242, (x, z, h) => spotOk(x, z, h, { xsMax: 1.0, hMin: 0.85, dockClear: 2.2 }), {
      sMin: 0.7,
      sMax: 1.5,
      sink: 0.03,
      castShadow: false,
    }),
  );
  // 野花（三批不同色）
  const fgeo = makeFlower();
  const flowerTints = ['#ffd3e0', '#fff2c4', '#e0e6ff'];
  for (let v = 0; v < 3; v++) {
    const m = scatter(fgeo, matFlower, 130, 777 + v * 101, (x, z, h) => spotOk(x, z, h, { xsMax: 0.92, hMin: 1.15 }), {
      sMin: 0.8,
      sMax: 1.4,
      sink: 0.02,
      castShadow: false,
      tint: false,
    });
    // 用整批统一色调（乘上白色花瓣）
    const base = new THREE.Color(flowerTints[v]);
    const rnd = mulberry32(31 + v);
    for (let i = 0; i < m.count; i++) {
      const k = 0.86 + rnd() * 0.28;
      m.setColorAt(i, _col.copy(base).multiplyScalar(k));
    }
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    group.add(m);
  }

  // 玩法里只有树会挡人：草、花、灌木标记为可穿过
  for (const m of group.children) {
    if (m.name !== 'tree') m.userData.noCollide = true;
  }

  return group;
}
