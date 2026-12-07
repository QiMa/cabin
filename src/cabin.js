// 海边小屋：石基 + 木板墙 + 双面坡屋顶 + 门廊 + 烟囱 + 暖光窗
import * as THREE from 'three';
import { LAYOUT, CABIN_GROUND_Y } from './islandShape.js';
import { woodPlankTexture, roofTexture, stoneTexture } from './textures.js';

const WOOD_DARK = '#5d452f';
const WOOD_TRIM = '#8a6642';
const GABLE_Y = 3.3; // 墙高

function box(w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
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

export function createCabin() {
  const g = new THREE.Group();
  const gy = CABIN_GROUND_Y;
  const { x: cx, z: cz } = LAYOUT.cabin;
  g.position.set(cx, gy, cz);
  g.rotation.y = LAYOUT.cabin.rot;

  // —— 材质 ——
  const wallTex0 = woodPlankTexture({ rows: 7, base: '#9a6636', dark: '#6a4326', light: '#c08a54' });
  const wallMat = new THREE.MeshStandardMaterial({ map: retex(wallTex0, 1.6, 1), roughness: 0.88, metalness: 0 });
  const wallMatSide = new THREE.MeshStandardMaterial({ map: retex(wallTex0, 1.3, 1), roughness: 0.88, metalness: 0 });
  const trimMat = new THREE.MeshStandardMaterial({ color: WOOD_TRIM, roughness: 0.85 });
  const darkMat = new THREE.MeshStandardMaterial({ color: WOOD_DARK, roughness: 0.8 });
  const deckTex = woodPlankTexture({ rows: 12, base: '#8b6a45', dark: '#5b4026', light: '#a98a60' });
  const deckMat = new THREE.MeshStandardMaterial({ map: retex(deckTex, 1, 3), roughness: 0.92 });
  const roofTex = roofTexture({ rows: 9, base: '#8e4a39' });
  const roofMat = new THREE.MeshStandardMaterial({ map: retex(roofTex, 2, 1.1), roughness: 0.82, side: THREE.DoubleSide });
  const stoneMat = new THREE.MeshStandardMaterial({ map: retex(stoneTexture(), 1.4, 1), roughness: 0.95 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#1b2530',
    emissive: new THREE.Color('#ffca88'),
    emissiveIntensity: 0.0,
    roughness: 0.14,
    metalness: 0.1,
    transparent: true,
    opacity: 0.94,
  });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#d9b267', roughness: 0.35, metalness: 0.85 });
  const lanternGlass = new THREE.MeshStandardMaterial({
    color: '#2a2418',
    emissive: new THREE.Color('#ffb861'),
    emissiveIntensity: 0.0,
    roughness: 0.2,
    transparent: true,
    opacity: 0.9,
  });

  const W = 6.8;
  const D = 5.2;
  const base = 0.26; // 基础顶面
  const wallY = base + GABLE_Y / 2;

  // —— 石砌基础 ——
  g.add(box(W + 0.44, 1.05, D + 0.44, stoneMat, 0, base - 0.525, 0));

  // —— 墙体 ——
  const walls = new THREE.Mesh(new THREE.BoxGeometry(W, GABLE_Y, D), [
    wallMatSide,
    wallMatSide,
    trimMat,
    trimMat,
    wallMat,
    wallMat,
  ]);
  walls.position.set(0, wallY, 0);
  walls.castShadow = true;
  walls.receiveShadow = true;
  g.add(walls);

  // 腰线 / 檐口
  g.add(box(W + 0.18, 0.16, D + 0.18, trimMat, 0, base + GABLE_Y - 0.06, 0));
  g.add(box(W + 0.12, 0.14, D + 0.12, trimMat, 0, base + 0.06, 0));
  // 转角立柱
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(box(0.26, GABLE_Y, 0.26, trimMat, (sx * W) / 2, wallY, (sz * D) / 2));
    }
  }

  // —— 山墙（三角形）——
  const rise = 1.95;
  const tri = new THREE.Shape();
  tri.moveTo(-D / 2, 0);
  tri.lineTo(D / 2, 0);
  tri.lineTo(0, rise);
  tri.closePath();
  const triGeo = new THREE.ShapeGeometry(tri);
  const gableMat = new THREE.MeshStandardMaterial({ map: retex(wallTex0, 0.3, 0.3), roughness: 0.88 });
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(triGeo, gableMat);
    m.rotation.y = (sx * Math.PI) / 2;
    m.position.set((sx * (W - 0.04)) / 2, base + GABLE_Y, 0);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }

  // —— 屋顶 ——
  const ov = 0.62;
  const slope = Math.sqrt((D / 2 + ov) ** 2 + rise ** 2);
  const ang = Math.atan2(rise, D / 2 + ov);
  for (const sz of [-1, 1]) {
    const slabY = base + GABLE_Y + rise / 2 - 0.06;
    const slab = box(W + 1.0, 0.2, slope, roofMat, 0, slabY, (sz * (D / 2 + ov)) / 2);
    slab.rotation.x = sz * ang;
    g.add(slab);
    // 封檐板
    g.add(box(W + 1.04, 0.26, 0.16, darkMat, 0, slabY - Math.sin(ang) * (slope / 2), sz * (D / 2 + ov)));
  }
  // 屋脊
  g.add(box(W + 1.1, 0.26, 0.34, darkMat, 0, base + GABLE_Y + rise + 0.06, 0));

  // —— 烟囱 ——
  const chimH = rise + GABLE_Y + 1.15;
  const chimney = box(0.98, chimH, 0.98, stoneMat, -2.0, base + chimH / 2 - 1.2, -0.5);
  g.add(chimney);
  g.add(box(1.2, 0.18, 1.2, darkMat, -2.0, base + chimH - 1.2 + 0.09, -0.5));
  const chimneyTop = new THREE.Vector3(-2.0, base + chimH - 1.2 + 0.22, -0.5);

  // —— 门 ——
  const doorZ = D / 2;
  g.add(box(1.42, 2.44, 0.16, darkMat, 0, base + 1.22, doorZ + 0.02));
  const door = box(1.14, 2.2, 0.14, new THREE.MeshStandardMaterial({ color: '#7d2f28', roughness: 0.7 }), 0, base + 1.1, doorZ + 0.1);
  g.add(door);
  for (let i = -1; i <= 1; i++) {
    g.add(box(0.09, 2.06, 0.06, trimMat, i * 0.32, base + 1.1, doorZ + 0.19));
  }
  g.add(new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), brassMat).translateX(0.42).translateY(base + 1.12).translateZ(doorZ + 0.22));
  // 门垫
  g.add(box(1.5, 0.05, 0.75, new THREE.MeshStandardMaterial({ color: '#8d7a5c', roughness: 1 }), 0, base + 0.03, doorZ + 0.72));

  // —— 窗户 ——
  const lights = [];
  const windowSpecs = [
    { x: -2.15, z: doorZ + 0.02, ry: 0, light: true },
    { x: 2.15, z: doorZ + 0.02, ry: 0, light: false },
    { x: -W / 2 - 0.02, z: -0.9, ry: -Math.PI / 2, light: false },
    { x: W / 2 + 0.02, z: 0.6, ry: Math.PI / 2, light: true },
    { x: -W / 2 - 0.02, z: 1.3, ry: -Math.PI / 2, light: false },
  ];
  const winFrame = new THREE.BoxGeometry(1.5, 1.4, 0.14);
  const glassGeo = new THREE.PlaneGeometry(1.22, 1.12);
  const sillGeo = new THREE.BoxGeometry(1.72, 0.12, 0.3);
  const shutterGeo = new THREE.BoxGeometry(0.4, 1.34, 0.08);

  for (const s of windowSpecs) {
    const w = new THREE.Group();
    const frame = new THREE.Mesh(winFrame, darkMat);
    frame.castShadow = true;
    w.add(frame);
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.position.z = 0.09;
    w.add(glass);
    w.add(box(0.07, 1.14, 0.09, trimMat, 0, 0, 0.13));
    w.add(box(1.24, 0.07, 0.09, trimMat, 0, 0, 0.13));
    const sill = new THREE.Mesh(sillGeo, trimMat);
    sill.position.set(0, -0.74, 0.1);
    sill.castShadow = true;
    w.add(sill);
    for (const sx of [-1, 1]) {
      const sh = new THREE.Mesh(shutterGeo, new THREE.MeshStandardMaterial({ color: '#3f5a4a', roughness: 0.85 }));
      sh.position.set(sx * 0.98, 0, 0.06);
      sh.castShadow = true;
      w.add(sh);
    }
    w.position.set(s.x, base + 1.72, s.z);
    w.rotation.y = s.ry;
    g.add(w);

    if (s.light) {
      const pl = new THREE.PointLight(new THREE.Color('#ffb469'), 0, 13, 2);
      pl.position.set(s.x - Math.sin(s.ry) * 0.9, base + 1.72, s.z - Math.cos(s.ry) * 0.9);
      g.add(pl);
      lights.push(pl);
    } else {
      lights.push(null);
    }

    // 窗台花箱（正立面）
    if (s.ry === 0) {
      const bx = box(1.5, 0.3, 0.36, new THREE.MeshStandardMaterial({ color: '#5c4128', roughness: 0.9 }), s.x, base + 0.84, s.z + 0.22);
      g.add(bx);
      for (let i = 0; i < 5; i++) {
        const f = new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.09, 0),
          new THREE.MeshStandardMaterial({ color: ['#e8637a', '#f2d34e', '#f28c5a', '#e8e0ee', '#d868a8'][i % 5], roughness: 0.8 }),
        );
        f.position.set(s.x - 0.55 + i * 0.27, base + 1.02, s.z + 0.22);
        g.add(f);
      }
    }
  }

  // —— 门廊 ——
  const porchZ0 = doorZ;
  const porchZ1 = doorZ + 2.9;
  const deckTop = base + 0.06;
  const deck = box(5.9, 0.2, porchZ1 - porchZ0, deckMat, 0, deckTop - 0.1, (porchZ0 + porchZ1) / 2);
  g.add(deck);
  // 裙板
  g.add(box(5.92, 0.34, 0.12, trimMat, 0, deckTop - 0.3, porchZ1));
  for (const sx of [-1, 1]) g.add(box(0.12, 0.34, porchZ1 - porchZ0, trimMat, (sx * 5.9) / 2, deckTop - 0.3, (porchZ0 + porchZ1) / 2));

  const postY = deckTop + 1.28;
  const posts = [
    [-2.72, porchZ1 - 0.22],
    [2.72, porchZ1 - 0.22],
    [-2.72, porchZ0 + 0.5],
    [2.72, porchZ0 + 0.5],
  ];
  for (const [px, pz] of posts) g.add(box(0.24, 2.56, 0.24, trimMat, px, postY, pz));

  // 门廊顶（单向坡）
  const prZ0 = porchZ0 - 0.1;
  const prZ1 = porchZ1 + 0.42;
  const prY0 = base + 2.72;
  const prY1 = base + 2.3;
  const prSlope = Math.sqrt((prZ1 - prZ0) ** 2 + (prY0 - prY1) ** 2);
  const prAng = Math.atan2(prY0 - prY1, prZ1 - prZ0);
  const porchRoof = box(6.3, 0.16, prSlope, roofMat, 0, (prY0 + prY1) / 2, (prZ0 + prZ1) / 2);
  porchRoof.rotation.x = prAng;
  g.add(porchRoof);
  g.add(box(6.34, 0.2, 0.16, darkMat, 0, prY1 + 0.06, prZ1));
  // 牛腿
  for (const sx of [-1, 1]) g.add(box(0.16, 0.55, 0.16, trimMat, sx * 2.72, base + 2.45, porchZ1 - 0.22, 0, 0, sx * 0.5));

  // 栏杆
  const railY = deckTop + 0.92;
  for (const sx of [-1, 1]) {
    g.add(box(0.14, 0.12, porchZ1 - porchZ0 - 0.5, trimMat, sx * 2.72, railY, (porchZ0 + porchZ1 - 0.5) / 2));
    for (let i = 0; i < 7; i++) {
      g.add(box(0.08, 0.86, 0.08, trimMat, sx * 2.72, deckTop + 0.5, porchZ0 + 0.75 + i * 0.33));
    }
  }
  g.add(box(5.4, 0.12, 0.14, trimMat, 0, railY, porchZ1 - 0.22));
  for (let i = -7; i <= 7; i++) {
    if (Math.abs(i) < 2) continue;
    g.add(box(0.08, 0.86, 0.08, trimMat, i * 0.36, deckTop + 0.5, porchZ1 - 0.22));
  }

  // 台阶
  for (let i = 0; i < 2; i++) {
    g.add(box(1.9, 0.16, 0.42, trimMat, 0, deckTop - 0.12 - i * 0.17, porchZ1 + 0.3 + i * 0.42));
  }

  // 门廊灯
  const lantern = new THREE.Group();
  lantern.add(box(0.1, 0.42, 0.1, brassMat, 0, 0.3, 0));
  lantern.add(box(0.3, 0.36, 0.3, lanternGlass, 0, -0.06, 0));
  lantern.add(box(0.36, 0.08, 0.36, brassMat, 0, -0.28, 0));
  lantern.position.set(1.55, base + 2.28, porchZ1 - 0.3);
  g.add(lantern);

  // 屋侧柴堆
  const logMat = new THREE.MeshStandardMaterial({ color: '#8a6039', roughness: 0.9 });
  const logEnd = new THREE.MeshStandardMaterial({ color: '#d8b98a', roughness: 0.9 });
  const logGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.95, 7);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(logGeo, logMat);
      log.rotation.x = Math.PI / 2;
      log.position.set(-W / 2 - 0.72 - row * 0.3, base + 0.2 + row * 0.29, -1.6 + i * 0.32 + (row % 2) * 0.06);
      log.castShadow = true;
      g.add(log);
      const cap = new THREE.Mesh(new THREE.CircleGeometry(0.15, 7), logEnd);
      cap.position.set(log.position.x, log.position.y, log.position.z + 0.478);
      g.add(cap);
    }
  }

  // 木桶
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.35, 0.78, 14), new THREE.MeshStandardMaterial({ map: retex(deckTex, 1, 1), roughness: 0.9 }));
  barrel.position.set(-2.3, deckTop + 0.39, porchZ1 - 0.75);
  barrel.castShadow = true;
  g.add(barrel);
  g.add(box(0.9, 0.06, 0.06, brassMat, -2.3, deckTop + 0.55, porchZ1 - 0.75));

  // 长凳
  const bench = new THREE.Group();
  bench.add(box(1.7, 0.12, 0.5, trimMat, 0, 0.46, 0));
  bench.add(box(1.6, 0.4, 0.1, trimMat, 0, 0.75, -0.2, 0.18, 0, 0));
  for (const sx of [-1, 1]) bench.add(box(0.12, 0.46, 0.44, darkMat, sx * 0.72, 0.23, 0));
  bench.position.set(-1.85, deckTop, porchZ0 + 1.5);
  bench.rotation.y = Math.PI / 2;
  g.add(bench);

  g.updateMatrixWorld(true);
  const smokeAt = chimneyTop.clone();
  g.localToWorld(smokeAt);

  const glowMats = [glassMat, lanternGlass];
  return {
    group: g,
    smokeAt,
    windowLights: lights.filter(Boolean),
    lanternLightColor: new THREE.Color('#ffb45c'),
    update(glow) {
      const k = Math.max(0, Math.min(1, glow));
      glassMat.emissiveIntensity = 0.04 + k * 2.1;
      lanternGlass.emissiveIntensity = k * 2.4;
      for (const pl of lights) {
        if (pl) pl.intensity = k * 15 * (pl.userData.k || 1);
      }
    },
  };
}
