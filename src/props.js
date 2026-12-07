// 场景道具：栈桥、小船、浮标、码头灯、篝火堆、指示牌、礁石
import * as THREE from 'three';
import { LAYOUT, groundHeight, shoreRadius, waterDepth } from './islandShape.js';
import { woodPlankTexture, stoneTexture, sparkTexture } from './textures.js';
import { mulberry32 } from './noise.js';
import { evalSea } from './waves.js';

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(r1, r2, h, seg, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function retex(tex, rx, ry) {
  const t = tex.clone();
  t.needsUpdate = true;
  t.repeat.set(rx, ry);
  return t;
}

const matCache = {};
function woodMats() {
  if (!matCache.pile) {
    const t = woodPlankTexture({ rows: 10, base: '#7d6042', dark: '#4e3a26', light: '#9c7d58' });
    matCache.deck = new THREE.MeshStandardMaterial({ map: retex(t, 1, 4), roughness: 0.94 });
    matCache.pile = new THREE.MeshStandardMaterial({ color: '#4b3927', roughness: 0.92 });
    matCache.plank = new THREE.MeshStandardMaterial({ map: retex(t, 1, 1), roughness: 0.9 });
  }
  return matCache;
}

/** 栈桥：从沙滩一直伸到深水区 */
export function createDock() {
  const g = new THREE.Group();
  const { x, z0, z1, width, deckY } = LAYOUT.dock;
  const m = woodMats();
  const len = z1 - z0;

  // 甲板：横向铺板
  const plankN = Math.round(len / 0.34);
  const plankGeo = new THREE.BoxGeometry(width, 0.1, 0.3);
  const deck = new THREE.InstancedMesh(plankGeo, m.deck, plankN);
  deck.castShadow = true;
  deck.receiveShadow = true;
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const rnd = mulberry32(31);
  for (let i = 0; i < plankN; i++) {
    const z = z0 + (i + 0.5) * (len / plankN);
    const s = 1 + (rnd() - 0.5) * 0.06;
    mtx.compose(new THREE.Vector3(x + (rnd() - 0.5) * 0.04, deckY, z), q, new THREE.Vector3(s, 1, 1));
    deck.setMatrixAt(i, mtx);
  }
  deck.instanceMatrix.needsUpdate = true;
  g.add(deck);

  // 大梁
  for (const sx of [-1, 1]) {
    g.add(box(0.24, 0.26, len, m.pile, x + (sx * width) / 2 + -sx * 0.16, deckY - 0.18, (z0 + z1) / 2));
  }

  // 支柱
  const postZ = [16.9, 18.6, 20.3, 22.0, 23.6, 24.4];
  const bottom = -3.4;
  for (const pz of postZ) {
    for (const sx of [-1, 1]) {
      const px = x + sx * (width / 2 - 0.22);
      const h = deckY - 0.22 - bottom;
      g.add(cyl(0.15, 0.18, h, 9, m.pile, px, bottom + h / 2, pz));
    }
  }
  // 斜撑
  for (let i = 0; i < postZ.length - 1; i++) {
    for (const sx of [-1, 1]) {
      const px = x + sx * (width / 2 - 0.22);
      const a = new THREE.Vector3(px, deckY - 0.3, postZ[i]);
      const b = new THREE.Vector3(px, deckY - 1.5, postZ[i + 1]);
      const dir = b.clone().sub(a);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const bar = cyl(0.06, 0.06, dir.length(), 6, m.pile, mid.x, mid.y, mid.z);
      bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      g.add(bar);
    }
  }

  // 系缆桩 + 端头
  g.add(cyl(0.16, 0.19, 0.62, 9, m.pile, x + width / 2 - 0.34, deckY + 0.31, z1 - 0.5));
  g.add(cyl(0.16, 0.19, 0.62, 9, m.pile, x - width / 2 + 0.34, deckY + 0.31, z1 - 0.5));
  g.add(box(width + 0.3, 0.2, 0.26, m.pile, x, deckY + 0.05, z1));

  // 木箱与旧桶
  const crateMat = new THREE.MeshStandardMaterial({ color: '#7a5c3c', roughness: 0.92 });
  const cr1 = box(0.95, 0.8, 0.9, crateMat, x - width / 2 + 0.62, deckY + 0.45, z1 - 2.3);
  cr1.rotation.y = 0.3;
  g.add(cr1);
  const cr2 = box(0.72, 0.62, 0.72, crateMat, x - width / 2 + 0.9, deckY + 0.36, z1 - 1.35);
  cr2.rotation.y = -0.5;
  g.add(cr2);
  const barrel = cyl(0.34, 0.3, 0.7, 12, new THREE.MeshStandardMaterial({ color: '#6d5133', roughness: 0.9 }), x + width / 2 - 0.55, deckY + 0.4, z1 - 3.1);
  g.add(barrel);

  // 靠岸处的引桥台阶
  for (let i = 0; i < 3; i++) {
    g.add(box(width, 0.12, 0.36, m.plank, x, deckY - 0.16 - i * 0.2, z0 - 0.2 - i * 0.34));
  }

  return g;
}

/** 小船（随波起伏） */
export function createBoat() {
  const g = new THREE.Group();
  const L = 3.7;
  const Wd = 1.42;

  const shape = new THREE.Shape();
  shape.moveTo(-L / 2, -Wd * 0.34);
  shape.quadraticCurveTo(-L / 2 - 0.16, 0, -L / 2, Wd * 0.34);
  shape.lineTo(-L * 0.16, Wd / 2);
  shape.quadraticCurveTo(L * 0.3, Wd * 0.44, L / 2, 0);
  shape.quadraticCurveTo(L * 0.3, -Wd * 0.44, -L * 0.16, -Wd / 2);
  shape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.62,
    bevelEnabled: true,
    bevelSize: 0.16,
    bevelThickness: 0.2,
    bevelSegments: 2,
    curveSegments: 6,
  });
  hullGeo.rotateX(-Math.PI / 2);
  hullGeo.translate(0, 0.1, 0);
  const paint = new THREE.MeshStandardMaterial({ color: '#2f6f7d', roughness: 0.55, metalness: 0.05 });
  const hull = new THREE.Mesh(hullGeo, paint);
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // 船内底板与舷座
  const inner = new THREE.MeshStandardMaterial({ color: '#d9c9a8', roughness: 0.85 });
  g.add(box(L * 0.78, 0.07, Wd * 0.62, inner, -0.05, 0.16, 0));
  for (const bz of [-0.95, 0.1, 1.05]) g.add(box(0.26, 0.09, Wd * 0.78, inner, bz, 0.42, 0));

  // 船沿
  const rim = new THREE.Mesh(hullGeo.clone(), new THREE.MeshStandardMaterial({ color: '#f0e6d2', roughness: 0.6 }));
  rim.scale.set(1.02, 0.12, 1.02);
  rim.position.y = 0.66;
  g.add(rim);

  // 船桨
  const oarMat = new THREE.MeshStandardMaterial({ color: '#c8a06a', roughness: 0.8 });
  for (const sz of [-1, 1]) {
    const oar = new THREE.Group();
    oar.add(cyl(0.035, 0.035, 2.3, 6, oarMat, 0, 0, 0));
    const blade = box(0.06, 0.42, 0.2, oarMat, 0, -1.2, 0);
    oar.add(blade);
    oar.rotation.z = Math.PI / 2.35;
    oar.rotation.y = sz * 0.22;
    oar.position.set(-0.1, 0.56, sz * 0.62);
    g.add(oar);
  }

  // 船头小灯
  const lampMat = new THREE.MeshStandardMaterial({
    color: '#2a2418',
    emissive: new THREE.Color('#ffb45c'),
    emissiveIntensity: 0,
    roughness: 0.3,
  });
  const lamp = new THREE.Group();
  lamp.add(cyl(0.04, 0.04, 0.22, 6, new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.6 }), 0, 0.11, 0));
  lamp.add(box(0.17, 0.2, 0.17, lampMat, 0, 0.02, 0));
  lamp.position.set(0.55, 0.72, 0);
  g.add(lamp);

  // 缆绳：船尾系到栈桥的系缆桩
  const { x: dx, z1 } = LAYOUT.dock;
  const ry = -0.62;
  g.rotation.y = ry;
  const anchorLocal = new THREE.Vector3(-L / 2 + 0.06, 0.6, 0.16);
  const baseM = new THREE.Matrix4().compose(
    new THREE.Vector3(LAYOUT.boat.x, 0, LAYOUT.boat.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
    new THREE.Vector3(1, 1, 1),
  );
  const aWorld = anchorLocal.clone().applyMatrix4(baseM);
  const bWorld = new THREE.Vector3(dx + LAYOUT.dock.width / 2 - 0.34, LAYOUT.dock.deckY + 0.58, z1 - 0.5);
  const mid = aWorld.clone().add(bWorld).multiplyScalar(0.5);
  mid.y -= 0.55;
  const curve = new THREE.CatmullRomCurve3([aWorld, mid, bWorld]);
  const rope = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 22, 0.028, 5, false),
    new THREE.MeshStandardMaterial({ color: '#c2ab84', roughness: 1 }),
  );
  rope.castShadow = true;
  g.position.set(LAYOUT.boat.x, 0, LAYOUT.boat.z);

  const group = new THREE.Group();
  group.add(g);
  group.add(rope);

  return {
    group,
    boat: g,
    hullCenter: new THREE.Vector3(LAYOUT.boat.x, 0, LAYOUT.boat.z),
    lampMat,
  };
}

/** 浮标 */
export function createBuoy() {
  const g = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: '#c2413a', roughness: 0.6 });
  const white = new THREE.MeshStandardMaterial({ color: '#efe6d6', roughness: 0.7 });
  g.add(new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 10), red));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.3, 0.24, 14), white);
  band.position.y = 0.02;
  g.add(band);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.5, 12), red);
  cone.position.y = 0.62;
  g.add(cone);
  g.add(cyl(0.03, 0.03, 0.55, 6, white, 0, 1.1, 0));
  const flagMat = new THREE.MeshStandardMaterial({ color: '#f2b134', roughness: 0.85, side: THREE.DoubleSide });
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.22), flagMat);
  flag.position.set(0.19, 1.24, 0);
  g.add(flag);
  for (const o of g.children) {
    o.castShadow = true;
  }
  g.position.set(LAYOUT.buoy.x, 0, LAYOUT.buoy.z);
  return { group: g, flag };
}

/** 码头灯（真实光源） */
export function createJettyLamp() {
  const g = new THREE.Group();
  const { x, z } = LAYOUT.jettyLamp;
  const post = new THREE.MeshStandardMaterial({ color: '#4a3626', roughness: 0.9 });
  g.add(cyl(0.09, 0.12, 3.1, 8, post, x, LAYOUT.dock.deckY + 1.5, z));
  const glowMat = new THREE.MeshStandardMaterial({
    color: '#241f16',
    emissive: new THREE.Color('#ffc07a'),
    emissiveIntensity: 0,
    roughness: 0.25,
    transparent: true,
    opacity: 0.95,
  });
  g.add(box(0.4, 0.44, 0.4, glowMat, x, LAYOUT.dock.deckY + 3.16, z));
  g.add(box(0.54, 0.1, 0.54, post, x, LAYOUT.dock.deckY + 3.44, z));
  const light = new THREE.PointLight(new THREE.Color('#ffbd74'), 0, 22, 2);
  light.position.set(x, LAYOUT.dock.deckY + 3.1, z);
  g.add(light);

  // 灯下的光晕贴片
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: sparkTexture('rgba(255,214,150,1)'),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    }),
  );
  halo.scale.set(2.6, 2.6, 1);
  halo.position.copy(light.position);
  g.add(halo);

  return { group: g, light, glowMat, halo };
}

/** 篝火堆（石头圈 + 柴火），火焰在 fx.js */
export function createCampfire() {
  const g = new THREE.Group();
  const { x, z } = LAYOUT.campfire;
  const gy = groundHeight(x, z);
  const stoneMat = new THREE.MeshStandardMaterial({ map: retex(stoneTexture(), 1, 1), roughness: 0.95, color: '#8f887c' });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const r = 0.78 + (i % 3) * 0.05;
    const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24 + (i % 2) * 0.05, 0), stoneMat);
    s.position.set(x + Math.cos(a) * r, gy + 0.14, z + Math.sin(a) * r);
    s.rotation.set(a, a * 2, a * 0.5);
    s.castShadow = true;
    s.receiveShadow = true;
    g.add(s);
  }
  const logMat = new THREE.MeshStandardMaterial({ color: '#4a3423', roughness: 0.95 });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4;
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 1.25, 6), logMat);
    log.position.set(x + Math.cos(a) * 0.2, gy + 0.3, z + Math.sin(a) * 0.2);
    log.rotation.set(Math.PI / 2.4, a, 0);
    log.castShadow = true;
    g.add(log);
  }
  // 坐的木头
  for (let i = 0; i < 3; i++) {
    const a = 1.1 + i * 1.9;
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.72, 9), new THREE.MeshStandardMaterial({ color: '#6b4e33', roughness: 0.95 }));
    seat.position.set(x + Math.cos(a) * 2.05, groundHeight(x + Math.cos(a) * 2.05, z + Math.sin(a) * 2.05) + 0.3, z + Math.sin(a) * 2.05);
    seat.rotation.set(Math.PI / 2, 0, a);
    seat.castShadow = true;
    seat.receiveShadow = true;
    g.add(seat);
  }
  return { group: g, center: new THREE.Vector3(x, gy + 0.42, z) };
}

/** 木质指示牌 */
export function createSign() {
  const g = new THREE.Group();
  const x = 2.4;
  const z = 9.2;
  const gy = groundHeight(x, z);
  const post = new THREE.MeshStandardMaterial({ color: '#5b4128', roughness: 0.92 });
  g.add(cyl(0.09, 0.11, 2.0, 8, post, x, gy + 1.0, z));
  const board = box(1.5, 0.5, 0.09, new THREE.MeshStandardMaterial({ color: '#c9a472', roughness: 0.88 }), x + 0.42, gy + 1.72, z);
  board.rotation.y = -0.35;
  g.add(board);
  const board2 = box(1.1, 0.36, 0.09, new THREE.MeshStandardMaterial({ color: '#b08e5e', roughness: 0.88 }), x + 0.24, gy + 1.24, z);
  board2.rotation.y = -0.28;
  g.add(board2);
  return g;
}

/** 礁石（实例化撒点） */
export function createRocks(count = 190) {
  const rnd = mulberry32(4242);
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({ map: retex(stoneTexture({ base: '#8e857a' }), 1, 1), roughness: 0.95, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  let n = 0;
  let guard = 0;
  while (n < count && guard++ < count * 40) {
    const a = rnd() * Math.PI * 2;
    const sr = shoreRadius(a);
    const rr = sr * (0.72 + rnd() * 0.55);
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const h = groundHeight(x, z);
    if (h < -1.4 || h > 2.6) continue;
    const dCabin = Math.hypot(x - LAYOUT.cabin.x, z - LAYOUT.cabin.z);
    if (dCabin < 6.4) continue;
    if (Math.abs(x - LAYOUT.dock.x) < 2.4 && z > LAYOUT.dock.z0 - 2 && z < LAYOUT.dock.z1 + 2) continue;
    const sc = 0.16 + Math.pow(rnd(), 2) * 0.62 + (h < 0.2 ? 0.22 : 0);
    s.set(sc * (0.75 + rnd() * 0.6), sc * (0.55 + rnd() * 0.5), sc * (0.75 + rnd() * 0.6));
    e.set(rnd() * 3, rnd() * 6.28, rnd() * 3);
    q.setFromEuler(e);
    p.set(x, h - sc * 0.28, z);
    m4.compose(p, q, s);
    mesh.setMatrixAt(n, m4);
    n++;
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/** 大砾石：几块有个性的礁石 */
export function createBoulders() {
  const g = new THREE.Group();
  const spots = [
    { x: -6.4, z: 17.6, s: 1.5 },
    { x: 6.2, z: 15.4, s: 1.15 },
    { x: -12.6, z: -6.2, s: 1.9 },
    { x: 11.4, z: -3.4, s: 1.4 },
    { x: 3.1, z: -13.8, s: 1.6 },
    { x: -9.8, z: 16.2, s: 0.95 },
  ];
  const mat = new THREE.MeshStandardMaterial({ map: retex(stoneTexture({ base: '#948a7d' }), 1, 1), roughness: 0.96, flatShading: true });
  for (const sp of spots) {
    const geo = new THREE.IcosahedronGeometry(sp.s, 0);
    const pos = geo.attributes.position;
    const r2 = mulberry32(Math.round(sp.x * 100 + sp.z));
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) * (0.8 + r2() * 0.5),
        pos.getY(i) * (0.6 + r2() * 0.4),
        pos.getZ(i) * (0.8 + r2() * 0.5),
      );
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    const gy = groundHeight(sp.x, sp.z);
    m.position.set(sp.x, gy - sp.s * 0.35, sp.z);
    m.rotation.y = r2() * 6.28;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

/** 随波浪起伏 */
export function applyBuoyancy(obj, cx, cz, time, wind, bob = 1) {
  const sea = evalSea(cx, cz, time, wind);
  obj.position.y = sea.h + bob * 0.04;
  obj.rotation.z = sea.gx * 0.85;
  obj.rotation.x = -sea.gz * 0.85;
}
