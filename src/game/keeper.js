// 海岛看守人：全程序化生成的低多边形第三人称角色（骨架 + 姿态状态机，不加载任何模型/贴图）
import * as THREE from 'three';
import { mulberry32 } from '../noise.js';

/* ------------------------------------------------------------------ *
 * 比例常量：脚底 y=0，正面朝 +Z，含草帽总高 2.4，头身比约 1:3.2
 * 左右约定：角色面朝 +Z 时，左手在 +X、右手在 -X（右手执竿、左手提灯）
 * ------------------------------------------------------------------ */
const HIP = 0.78; // 髋高（腿短，可爱比例）
const TORSO = 0.95; // 躯干长
const NECK = 0.95; // 颈部枢轴（躯干顶）
const HEAD_Y = 0.16, HEAD_R = 0.3; // 头部抬起 / 头半径（二十面体，低模感）
const SH_X = 0.3, SH_Y = 0.86; // 肩宽（半）/ 肩高（躯干局部）
const UARM = 0.3, FARM = 0.28; // 上臂长（粗）/ 前臂长
const THIGH = 0.32, SHIN = 0.32; // 大腿长 / 小腿长
const SKIRT_Y = 0.04, HAT_Y = 0.17; // 雨衣下摆枢轴 / 草帽默认佩戴高度
const HEIGHT = 2.4; // 含草帽的头顶高度

/* ------------------------------------------------------------------ *
 * 共享几何体：模块顶层只创建一次，所有实例复用（分段数 5–8）
 * 全身合计约 540 三角面（详见各几何体后注释）
 * ------------------------------------------------------------------ */
const G = {
  torso: new THREE.CylinderGeometry(0.37, 0.28, TORSO, 7), // 28 雨衣躯干
  collar: new THREE.CylinderGeometry(0.25, 0.31, 0.19, 7, 1, true), // 14 立起衣领
  placket: new THREE.BoxGeometry(0.11, 0.66, 0.08), // 12 雨衣门襟
  button: new THREE.OctahedronGeometry(0.045), // 8  黄铜扣
  belt: new THREE.BoxGeometry(0.6, 0.1, 0.47), // 12 腰带
  skirt: new THREE.CylinderGeometry(0.33, 0.57, 0.6, 7, 2, true), // 28 雨衣下摆
  head: new THREE.IcosahedronGeometry(HEAD_R, 0), // 20 头
  eye: new THREE.BoxGeometry(0.08, 0.09, 0.05), // 12 ×2 眼睛
  glint: new THREE.BoxGeometry(0.028, 0.024, 0.02), // 12 ×2 眼内高光
  brim: new THREE.CylinderGeometry(0.62, 0.55, 0.05, 8), // 32 草帽帽檐
  crown: new THREE.CylinderGeometry(0.26, 0.33, 0.34, 7), // 28 草帽帽筒
  band: new THREE.CylinderGeometry(0.345, 0.345, 0.1, 7, 1, true), // 14 帽带
  upper: new THREE.CylinderGeometry(0.12, 0.1, UARM, 6, 1, true), // 12 上臂
  fore: new THREE.CylinderGeometry(0.1, 0.085, FARM, 6, 1, true), // 12 前臂
  hand: new THREE.OctahedronGeometry(0.115), // 8  连指手
  thigh: new THREE.CylinderGeometry(0.145, 0.125, THIGH, 6, 1, true), // 12 大腿
  shin: new THREE.CylinderGeometry(0.125, 0.105, SHIN, 6, 1, true), // 12 小腿
  boot: new THREE.BoxGeometry(0.21, 0.14, 0.32), // 12 靴子
  bag: new THREE.BoxGeometry(0.44, 0.36, 0.24), // 12 麻袋包
  flap: new THREE.BoxGeometry(0.47, 0.15, 0.27), // 12 包盖
  strap: new THREE.BoxGeometry(0.09, 0.9, 0.06), // 12 ×2 背带
  lampCap: new THREE.ConeGeometry(0.13, 0.15, 6), // 12 灯铜帽
  lampGlass: new THREE.CylinderGeometry(0.095, 0.095, 0.21, 6, 1, true), // 12 灯罩
  lampBase: new THREE.BoxGeometry(0.16, 0.06, 0.16), // 12 灯座
  lampGlow: new THREE.OctahedronGeometry(0.065), // 8  灯芯发光体
  lampHook: new THREE.BoxGeometry(0.03, 0.17, 0.03), // 12 灯钩
  rodGrip: new THREE.CylinderGeometry(0.055, 0.05, 0.36, 6, 1, true), // 12 竿柄
  rodSeg1: new THREE.CylinderGeometry(0.042, 0.033, 0.76, 5, 1, true), // 10 竿第一节
  rodSeg2: new THREE.CylinderGeometry(0.033, 0.024, 0.86, 5, 1, true), // 10 竿第二节
  rodSeg3: new THREE.CylinderGeometry(0.024, 0.01, 1.02, 5, 1, true), // 10 竿梢（合计 2.6）
  reel: new THREE.BoxGeometry(0.1, 0.1, 0.13), // 12 卷线器
};

// 角色默认配色（可被 opt.palette 覆盖；全部取自场景既有颜色族）
const PALETTE = {
  coat: '#3f7c86', coatDark: '#2c5b64', // 油布雨衣 / 雨衣暗部
  pants: '#5d452f', boot: '#3a2c1f', // 裤子（深木）/ 靴子
  skin: '#e0b48c', hat: '#d8bd82', hatBand: '#8e4a39', // 皮肤 / 草帽 / 帽带（屋顶红）
  bag: '#c2a878', brass: '#c99a4e', rod: '#8a6136', // 麻袋包 / 黄铜扣 / 鱼竿（暗木）
  eyes: '#20242c', glint: '#e0b57e', // 眼睛 / 眼内一点高光
  glass: '#7fd8d0', flame: '#ffb45a', // 灯罩玻璃（强调青）/ 灯芯（暖灯）
};

const POSES = ['idle', 'walk', 'run', 'swim', 'row', 'cast', 'reel', 'lift', 'sleep', 'sit'];

// 闪光预设：kind -> [颜色, 时长]
const FLASH = { hurt: ['#8e4a39', 0.42], heal: ['#7fd8d0', 0.7], catch: ['#ffb45a', 0.55] };

const clamp01 = (v) => (typeof v === 'number' && v > 0 ? (v < 1 ? v : 1) : 0);

/**
 * 创建一个海岛看守人。
 * @param {{palette?: Object, scale?: number, seed?: number}} opt
 * @returns {{group: THREE.Group, height: number, parts: Object,
 *   update: Function, setWet: Function, setLampOn: Function, setGhost: Function,
 *   flash: Function, setRod: Function}}
 */
export function createKeeper(opt = {}) {
  const COL = Object.assign({}, PALETTE, opt.palette || {});
  const scale = typeof opt.scale === 'number' && opt.scale > 0 ? opt.scale : 1;
  const rnd = mulberry32((opt.seed >>> 0) + 20261207);

  /* ---------------- 材质（每个实例独立，便于湿身的颜色/高光变化） ---------------- */
  const allMats = []; // 全部材质（ghost 用）
  const wetMats = []; // 参与湿身变暗的材质
  const flashMats = []; // 参与闪光的材质
  const noWet = new Set(); // 金属件不参与湿身变暗

  // 统一材质工厂：roughness 0.88 / metalness 0，小金属件另给 0.35/0.45
  function mk(hex, o) {
    const p = o || {};
    const m = new THREE.MeshStandardMaterial({
      color: hex,
      roughness: p.metal ? 0.45 : 0.88,
      metalness: p.metal ? 0.35 : 0,
      flatShading: true,
    });
    m.userData = { base: m.color.clone(), dark: m.color.clone().multiplyScalar(0.62), r0: m.roughness, m0: m.metalness, wf: p.wf === undefined ? 1 : p.wf, o0: 1 };
    allMats.push(m);
    if (!p.metal) wetMats.push(m);
    if (!p.noFlash) flashMats.push(m);
    return m;
  }
  const MAT = {
    coat: mk(COL.coat),
    coatDark: mk(COL.coatDark),
    pants: mk(COL.pants, { wf: 0.7 }),
    boot: mk(COL.boot),
    skin: mk(COL.skin, { wf: 0.35 }),
    hat: mk(COL.hat, { wf: 0.8 }),
    band: mk(COL.hatBand, { wf: 0.6 }),
    bag: mk(COL.bag, { wf: 0.8 }),
    brass: mk(COL.brass, { metal: true, wf: 0 }),
    rod: mk(COL.rod, { wf: 0.4 }),
    eyes: mk(COL.eyes, { wf: 0, noFlash: true }),
    glint: mk(COL.glint, { wf: 0, noFlash: true }),
    glass: mk(COL.glass, { metal: true, wf: 0, noFlash: true }),
  };
  MAT.glint.emissive = new THREE.Color(COL.glint);
  MAT.glint.emissiveIntensity = 0.35;
  MAT.glass.transparent = true;
  MAT.glass.opacity = 0.42;
  MAT.glass.depthWrite = false;
  MAT.glass.userData.o0 = 0.42;
  MAT.glass.userData.tr = true;
  // 灯芯：唯一由 setLampOn 控制的自发光材质
  const glowMat = new THREE.MeshStandardMaterial({
    color: COL.flame,
    emissive: new THREE.Color('#ffb45a'),
    emissiveIntensity: 0,
    roughness: 0.5,
    metalness: 0,
    flatShading: true,
  });
  glowMat.userData = { base: glowMat.color.clone(), dark: glowMat.color.clone(), r0: 0.5, m0: 0, wf: 0, o0: 1 };
  allMats.push(glowMat);

  /* ---------------- 网格工具 ---------------- */
  function mesh(geo, mat, name, x, y, z, shadow) {
    const e = new THREE.Mesh(geo, mat);
    e.name = name;
    e.position.set(x || 0, y || 0, z || 0);
    e.castShadow = shadow !== false; // 眼睛/高光/灯芯不投影
    e.receiveShadow = false;
    return e;
  }
  const grp = (name, x, y, z) => {
    const g2 = new THREE.Group();
    g2.name = name;
    g2.position.set(x || 0, y || 0, z || 0);
    return g2;
  };
  // 一条手臂：肩枢轴 -> 上臂 -> 肘 -> 前臂 -> 手
  function buildArm(side) {
    const sx = side === 'L' ? SH_X : -SH_X;
    const sh = grp('keeper.arm' + side, sx, SH_Y, 0);
    sh.add(mesh(G.upper, MAT.coat, 'keeper.upper' + side, 0, -UARM / 2, 0));
    const el = grp('elbow' + side, 0, -UARM, 0);
    el.add(mesh(G.fore, MAT.coatDark, 'keeper.fore' + side, 0, -FARM / 2, 0));
    const hand = grp('hand' + side, 0, -FARM, 0);
    hand.add(mesh(G.hand, MAT.skin, 'keeper.hand' + side, 0, -0.04, 0));
    el.add(hand);
    sh.add(el);
    return { sh, el, hand };
  }
  // 一条腿：髋枢轴 -> 大腿 -> 膝 -> 小腿 -> 靴
  function buildLeg(side) {
    const sx = side === 'L' ? 0.14 : -0.14;
    const hip = grp('keeper.leg' + side, sx, 0, 0);
    hip.add(mesh(G.thigh, MAT.pants, 'keeper.thigh' + side, 0, -THIGH / 2, 0));
    const knee = grp('knee' + side, 0, -THIGH, 0);
    knee.add(mesh(G.shin, MAT.pants, 'keeper.shin' + side, 0, -SHIN / 2, 0));
    knee.add(mesh(G.boot, MAT.boot, 'keeper.boot' + side, 0, -SHIN - 0.07, 0.05));
    hip.add(knee);
    return { hip, knee };
  }

  /* ---------------- 骨架层级 ---------------- */
  const group = new THREE.Group(); // 外部放置：脚底 y=0，朝向由 update 写 rotation.y
  group.name = 'keeper';
  const posture = grp('posture'); // 整体姿态：起伏、倾斜、躺倒
  group.add(posture);
  const hips = grp('hips', 0, HIP, 0);
  posture.add(hips);
  const spine = grp('spine'); // 躯干枢轴（前倾/扭转）
  hips.add(spine);

  // 躯干与雨衣
  const body = mesh(G.torso, MAT.coat, 'keeper.body', 0, TORSO / 2, 0);
  spine.add(body); spine.add(mesh(G.collar, MAT.coatDark, 'keeper.collar', 0, TORSO - 0.02, 0));
  spine.add(mesh(G.placket, MAT.coatDark, 'keeper.placket', 0, 0.36, 0.29));
  spine.add(mesh(G.button, MAT.brass, 'keeper.button1', 0, 0.58, 0.33));
  spine.add(mesh(G.button, MAT.brass, 'keeper.button2', 0, 0.34, 0.3));
  spine.add(mesh(G.belt, MAT.coatDark, 'keeper.belt', 0, 0.12, 0));

  // 雨衣下摆（独立枢轴，走路时随惯性甩动）
  const coatSkirt = grp('keeper.coatSkirt', 0, SKIRT_Y, 0);
  coatSkirt.add(mesh(G.skirt, MAT.coat, 'keeper.skirt', 0, -0.3, 0));
  hips.add(coatSkirt);

  // 四肢
  const armL = buildArm('L');
  const armR = buildArm('R');
  spine.add(armL.sh, armR.sh);
  const legL = buildLeg('L');
  const legR = buildLeg('R');
  hips.add(legL.hip, legR.hip);

  // 麻袋包（背在身后，相机一侧看得见）
  const satchel = grp('keeper.satchel', 0.06, 0.46, -0.36);
  satchel.rotation.set(0.12, 0, -0.08);
  satchel.add(mesh(G.bag, MAT.bag, 'keeper.bag', 0, 0, 0));
  satchel.add(mesh(G.flap, MAT.coatDark, 'keeper.bagFlap', 0, 0.14, 0.02));
  satchel.add(mesh(G.button, MAT.brass, 'keeper.bagButton', 0, 0.06, 0.15)); spine.add(satchel);
  const strapA = mesh(G.strap, MAT.bag, 'keeper.strapA', 0.14, 0.5, 0.28);
  strapA.rotation.set(0.1, 0, -0.42);
  const strapB = mesh(G.strap, MAT.bag, 'keeper.strapB', -0.14, 0.5, 0.28);
  strapB.rotation.set(0.1, 0, 0.42);
  spine.add(strapA, strapB);

  // 颈 -> 头 -> 眼 / 草帽
  const neck = grp('neck', 0, NECK, 0);
  spine.add(neck);
  const head = grp('keeper.head', 0, HEAD_Y, 0);
  neck.add(head);
  const skull = mesh(G.head, MAT.skin, 'keeper.skull', 0, 0, 0);
  skull.scale.set(1.1, 1, 1.04);
  head.add(skull);
  const eyes = grp('keeper.eyes');
  eyes.add(mesh(G.eye, MAT.eyes, 'keeper.eyeL', 0.115, 0.04, 0.26, false));
  eyes.add(mesh(G.eye, MAT.eyes, 'keeper.eyeR', -0.115, 0.04, 0.26, false));
  eyes.add(mesh(G.glint, MAT.glint, 'keeper.glintL', 0.09, 0.075, 0.288, false));
  eyes.add(mesh(G.glint, MAT.glint, 'keeper.glintR', -0.14, 0.075, 0.288, false)); head.add(eyes);

  const hat = grp('keeper.hat', 0, HAT_Y, 0);
  hat.add(mesh(G.brim, MAT.hat, 'keeper.hatBrim', 0, 0.055, 0));
  hat.add(mesh(G.crown, MAT.hat, 'keeper.hatCrown', 0, 0.17, 0));
  hat.add(mesh(G.band, MAT.band, 'keeper.hatBand', 0, 0.11, 0)); head.add(hat);

  // 提灯（挂在左手下方，带独立摆动枢轴）
  const lanternRoot = grp('lanternRoot', 0, -0.1, 0); const lantern = grp('keeper.lantern', 0, -0.19, 0);
  lantern.add(mesh(G.lampHook, MAT.brass, 'keeper.lampHook', 0, 0.15, 0));
  lantern.add(mesh(G.lampCap, MAT.brass, 'keeper.lampCap', 0, 0.1, 0));
  lantern.add(mesh(G.lampGlass, MAT.glass, 'keeper.lampGlass', 0, -0.02, 0, false));
  lantern.add(mesh(G.lampBase, MAT.brass, 'keeper.lampBase', 0, -0.15, 0));
  const glow = mesh(G.lampGlow, glowMat, 'keeper.lanternGlow', 0, -0.02, 0, false);
  // 让 parts.lanternGlow 无论按网格（.visible）还是按材质（.emissiveIntensity）使用都成立
  Object.defineProperty(glow, 'emissiveIntensity', {
    get: () => glowMat.emissiveIntensity,
    set: (v) => { glowMat.emissiveIntensity = v; },
  });
  lantern.add(glow);
  const lampLight = new THREE.PointLight(new THREE.Color(COL.flame), 0, 4.6, 2);
  lampLight.name = 'keeper.lampLight';
  lampLight.position.set(0, -0.02, 0);
  lantern.add(lampLight);
  armL.hand.add(lanternRoot);

  // 鱼竿（右手，长 2.6，默认隐藏；分节旋转近似竿身弯曲）
  const rodRoot = grp('rodRoot', 0, -0.02, 0.02); const rod = grp('keeper.rod');
  rod.visible = false;
  rod.add(mesh(G.rodGrip, MAT.coatDark, 'keeper.rodGrip', 0, 0.14, 0));
  const reelKnob = mesh(G.reel, MAT.brass, 'keeper.reel', 0.06, 0.3, 0.04);
  rod.add(reelKnob);
  const rodA = grp('rodA', 0, 0.36, 0);
  rodA.add(mesh(G.rodSeg1, MAT.rod, 'keeper.rod1', 0, 0.38, 0));
  const rodB = grp('rodB', 0, 0.76, 0);
  rodB.add(mesh(G.rodSeg2, MAT.rod, 'keeper.rod2', 0, 0.43, 0));
  const rodC = grp('rodC', 0, 0.86, 0);
  rodC.add(mesh(G.rodSeg3, MAT.rod, 'keeper.rod3', 0, 0.51, 0));
  rodA.add(rodB);
  rodB.add(rodC);
  rod.add(rodA);
  rodRoot.add(rod);
  armR.hand.add(rodRoot);

  // 用种子给每件细节一点不规则（帽子歪一点、包斜一点、靴尖外八）
  const jitter = {
    hatR: (rnd() - 0.5) * 0.12,
    hatP: (rnd() - 0.5) * 0.06,
    satchelY: (rnd() - 0.5) * 0.3,
    bootY: (rnd() - 0.5) * 0.1,
    eyeGap: 1 + (rnd() - 0.5) * 0.06,
  };
  hat.rotation.z = jitter.hatR;
  satchel.rotation.y = jitter.satchelY;
  legL.hip.rotation.y = jitter.bootY * 0.5;
  legR.hip.rotation.y = -jitter.bootY * 0.5;
  eyes.scale.x = jitter.eyeGap;

  /* ---------------- 姿态状态：目标值 / 当前值（平滑混合） ---------------- */
  // 每个关节一个数值键；RATE 给不同关节不同跟随速度（8–14；摆动件更慢以产生滞后）
  const DEF = {
    bob: 0, drop: 0, swayY: 0, pitchAll: 0, rollAll: 0,
    spineP: 0, spineY: 0, spineR: 0, chest: 0,
    headP: 0, headY: 0,
    armLP: 0, armLYaw: 0, armLRoll: 0.14, armLE: 0.18,
    armRP: 0, armRYaw: 0, armRRoll: -0.14, armRE: 0.18,
    legLP: 0, legLK: 0.05, legRP: 0, legRK: 0.05,
    skirtP: 0, skirtR: 0, lanP: 0, lanR: 0,
    rodPitch: 0, rodRoll: 0, rodB1: 0, rodB2: 0,
    hatDX: 0, hatDY: 0, hatDZ: 0, hatPitch: 0, hatRoll: 0,
  };
  const RATE = {
    bob: 13, drop: 8, swayY: 9, pitchAll: 9, rollAll: 9,
    spineP: 10, spineY: 10, spineR: 10, chest: 12,
    headP: 9, headY: 8,
    armLP: 11, armLYaw: 11, armLRoll: 11, armLE: 11,
    armRP: 11, armRYaw: 11, armRRoll: 11, armRE: 11,
    legLP: 12, legLK: 12, legRP: 12, legRK: 12,
    skirtP: 4.5, skirtR: 4.5, lanP: 4, lanR: 4,
    rodPitch: 10, rodRoll: 10, rodB1: 7, rodB2: 7,
    hatDX: 6, hatDY: 6, hatDZ: 6, hatPitch: 6, hatRoll: 6,
  };
  const cur = Object.assign({}, DEF);
  const tgt = Object.assign({}, DEF);
  const reset = () => {
    for (const k in DEF) tgt[k] = DEF[k];
  };

  // 弹簧状态（下摆与提灯的惯性）
  const sp = { skirtP: 0, skirtV: 0, skirtR: 0, skirtRV: 0, lanP: 0, lanV: 0, lanR: 0, lanRV: 0 };
  function spring(v, x, target, k, c, dt) {
    const nv = v + ((target - x) * k - v * c) * dt;
    return [x + nv * dt, nv];
  }

  let gait = 0; // 步态相位（随速度累加，避免变速跳相）
  let rowT = 0; // 划桨相位（周期固定 1.6s）
  let reelSpin = 0; // 卷线器转动
  let wetTarget = 0;
  let wetCur = 0;
  let lampOn = 0;
  let ghostTarget = 0;
  let ghostCur = 0;
  let ghostFlag = false;
  let flashT = 0;
  let flashDur = 0.5;
  const flashCol = new THREE.Color('#000000');
  let rodMode = 'auto'; // auto：撒网/收线姿态自动亮出鱼竿
  const easeOut = (u) => 1 - Math.pow(1 - u, 3);

  /* ---------------- 外观状态：湿身 / 灯笼 / 幽灵 / 闪光 ---------------- */
  function applyWet(w) {
    for (let i = 0; i < wetMats.length; i++) {
      const m = wetMats[i];
      const u = m.userData;
      const k = w * u.wf;
      if (k <= 0 && wetCur <= 0) continue;
      m.color.copy(u.base).lerp(u.dark, k);
      m.roughness = u.r0 - 0.3 * k; // 湿了更亮一点（反光变化）
      m.metalness = u.m0 + 0.1 * k;
    }
  }
  function applyGhost(v) {
    const tr = v > 0.002;
    if (tr !== ghostFlag) {
      ghostFlag = tr;
      for (const m of allMats) m.needsUpdate = true;
    }
    const o = 1 - 0.86 * v;
    for (const m of allMats) {
      m.opacity = m.userData.o0 * o;
      m.transparent = m.userData.tr || tr;
      m.depthWrite = tr ? false : m.userData.o0 === 1;
    }
  }
  function applyFlash(f) {
    for (const m of flashMats) m.emissive.copy(flashCol).multiplyScalar(f);
  }

  /* ---------------- update：算目标 -> 平滑 -> 写回骨架 ---------------- */
  function update(dt, s) {
    dt = dt > 0 ? (dt < 0.05 ? dt : 0.05) : 0; // 强制夹紧
    s = s || {};
    const time = +s.time || 0;
    const pose = POSES.indexOf(s.pose) >= 0 ? s.pose : 'idle';
    const speed = clamp01(s.speed);
    const sprint = !!s.sprint;
    const ground = s.ground !== false;
    const wp = clamp01(s.workPhase);
    const lean = typeof s.lean === 'number' ? s.lean : 0;
    const pitch = typeof s.pitch === 'number' ? s.pitch : 0;

    // 相位累加：游泳打腿更快，走跑随速度提升
    gait += (pose === 'swim' ? 7.6 : 5.2 + speed * 3.6 + (sprint ? 1.5 : 0)) * dt;
    rowT += (Math.PI * 2 / 1.6) * dt;

    reset();
    const P = tgt;

    if (pose === 'idle') {
      // 站立呼吸 + 偶尔缓慢转头张望（用慢正弦 + 阈值门控，避免机械式来回摆）
      const breathe = Math.sin(time * 1.5);
      P.bob = breathe * 0.014; P.chest = breathe * 0.022;
      P.spineP = -0.02 + breathe * 0.012; // 躯干/头/竿的轴朝 +Y：负值 = 向前倒
      P.rollAll = Math.sin(time * 0.5) * 0.022;
      const look = Math.sin(time * 0.26 + 1.3);
      P.headY = Math.abs(look) > 0.7 ? Math.sign(look) * (Math.abs(look) - 0.7) * 2.2 : 0;
      P.headP = breathe * 0.03 - 0.02; P.armLP = Math.sin(time * 1.1) * 0.05;
      P.armRP = -Math.sin(time * 1.1) * 0.05; P.armLE = 0.2; P.armRE = 0.2;
    } else if (pose === 'walk' || pose === 'run') {
      // 走/跑：双腿反相 ±0.6，双臂反相 ±0.45；跑时幅度 ×1.6、身体前倾 0.16
      const run = pose === 'run';
      const amp = (run ? 1.6 : 1) * (0.55 + speed * 0.55);
      const s1 = Math.sin(gait);
      const s2 = Math.cos(gait * 2);
      P.legLP = s1 * 0.6 * amp; P.legRP = -s1 * 0.6 * amp;
      P.legLK = 0.12 + Math.max(0, Math.sin(gait + 2.1)) * (run ? 1.1 : 0.68);
      P.legRK = 0.12 + Math.max(0, Math.sin(gait + 5.2)) * (run ? 1.1 : 0.68);
      P.armLP = -s1 * 0.45 * amp; P.armRP = s1 * 0.45 * amp;
      P.armLE = run ? 0.62 : 0.3; P.armRE = run ? 0.62 : 0.3; P.spineY = -s1 * 0.07;
      P.bob = -s2 * (run ? 0.05 : 0.025); P.spineR = s1 * (run ? 0.07 : 0.05);
      P.spineP = -(run ? 0.16 : 0.06) - Math.abs(s2) * 0.01; // 跑前倾 0.16，走微微前倾
      P.headP = run ? 0.05 : -0.02;
      P.hatPitch = Math.abs(s1) * (run ? 0.12 : 0.05); // 草帽随步伐轻跳
      P.hatDY = -Math.abs(s2) * (run ? 0.022 : 0.008);
      P.skirtP = s1 * 0.16 * amp; // 下摆甩动（弹簧跟随）
      P.skirtR = -s1 * 0.08; P.lanP = -s1 * 0.22; P.lanR = Math.sin(gait * 0.5) * 0.1;
    } else if (pose === 'swim') {
      // 游泳：整个身体俯卧前倒（pitchAll 1.0，躯干≈规格里的 -1.15 rad），
      // 双腿快速打水，左臂前伸锁定、右臂划水循环，头后仰露出水面
      P.pitchAll = 1.0; P.spineP = 0.12;
      P.drop = 0.1; P.bob = Math.sin(time * 1.8) * 0.035;
      P.legLP = 0.15 + Math.sin(gait * 1.7) * 0.3; P.legRP = 0.15 - Math.sin(gait * 1.7) * 0.3;
      P.legLK = 0.25 + Math.max(0, Math.sin(gait * 1.7 - 0.5)) * 0.3;
      P.legRK = 0.25 + Math.max(0, -Math.sin(gait * 1.7 - 0.5)) * 0.3;
      P.armLP = -2.5; P.armLE = 0.1; P.armLRoll = 0.05; // 左臂前伸锁定
      const st = Math.sin(gait * 0.85); // 右臂划水循环
      P.armRP = -0.9 + st * 1.5; P.armRE = 0.5 + Math.max(0, -st) * 1.1;
      P.headP = 0.52; // 抬头露出水面
      P.headY = Math.sin(time * 0.9) * 0.1; P.lanP = 0.5; P.skirtP = -0.22;
    } else if (pose === 'row') {
      // 划船：双手前伸握桨，躯干推拉循环（周期 1.6s），坐姿屈髋
      const a = rowT;
      const push = Math.sin(a);
      P.drop = -0.24; P.legLP = -1.05; P.legRP = -1.05; P.legLK = 1.15; P.legRK = 1.15;
      P.spineP = 0.24 * push + 0.04; // 前送 / 后拉
      P.armLP = -1.2 + push * 0.3; P.armRP = -1.2 + push * 0.3;
      P.armLE = 0.55 - push * 0.2; P.armRE = 0.55 - push * 0.2; P.armLRoll = 0.3; P.armRRoll = -0.3;
      P.headP = -0.05 + push * 0.06; P.bob = -Math.cos(a) * 0.018; P.skirtP = -0.1 + push * 0.1;
    } else if (pose === 'cast') {
      // 抛竿：workPhase 0→0.35 后引，0.35→0.55 快速前甩（easeOutCubic），之后回落
      if (wp < 0.35) {
        const u = wp / 0.35;
        P.armRP = 0.3 + 1.05 * u * u; P.armRE = 0.5 + 0.7 * u; // 右手把竿举到脑后
        P.spineY = -0.24 * u; P.spineP = 0.06 * u; P.headY = -0.22 * u; // 躯干微微后弓
        P.rodPitch = 0.2 - 1.4 * u; P.rodB1 = -0.12 * u; // 竿梢举到脑后（rotation.x 负 = 竿尖朝后）
      } else if (wp < 0.55) {
        const u = (wp - 0.35) / 0.2;
        const e = easeOut(u); // 猛挥
        P.armRP = 1.35 - 2.9 * e; P.armRE = 1.2 - 0.9 * e;
        P.spineY = -0.24 + 0.5 * e; P.headY = -0.22 + 0.32 * e;
        P.spineP = 0.06 - 0.3 * e; // 甩竿时躯干向前折
        P.rodPitch = -1.2 + 2.15 * e; P.rodB1 = -0.45 + 0.9 * e; // 由脑后向前甩，竿梢先滞后再回弹
        P.rodB2 = -0.2 + 0.5 * e; P.drop = -0.02 * e;
      } else {
        const u = Math.min(1, (wp - 0.55) / 0.45);
        const w = Math.sin((wp - 0.55) * 26) * (1 - u) * 0.3; // 竿身余震
        P.armRP = -1.55 + 0.55 * u; P.armRE = 0.3; P.headP = -0.1;
        P.spineY = 0.26 - 0.16 * u; P.headY = 0.1 - 0.05 * u;
        P.spineP = -0.24 + 0.18 * u; // 随挥向前，再慢慢直起，竿停在身前上方
        P.rodPitch = 1.0 + 0.62 * u + w; P.rodB1 = 0.3 + w; P.rodB2 = 0.2 + w * 0.6;
      }
      P.armLP = -0.75 - 0.5 * Math.min(1, wp * 2); P.armLE = 0.4; P.lanP = 0.2; // 左手指向水面配重
    } else if (pose === 'reel') {
      // 收线：右手小幅画圈摇轮，身体随 workPhase 增大而后坐对抗，竿身持续弯曲
      const a = time * (3.6 + wp * 5);
      P.armRP = -1.05 + Math.cos(a) * 0.15; P.armRYaw = Math.sin(a) * 0.12; P.armLE = 0.32;
      P.armRE = 0.55 + Math.sin(a) * 0.08; P.armLP = -1.5;
      P.spineP = 0.1 + 0.24 * wp; // 越大越力，身体越后坐
      P.drop = -0.03 - 0.05 * wp; P.legLP = -0.18 - 0.1 * wp; P.legRP = 0.14 + 0.16 * wp;
      P.legLK = 0.25 + 0.25 * wp; P.headP = -0.06; P.headY = Math.sin(time * 0.7) * 0.08;
      const strain = 0.2 + 0.3 * wp;
      P.rodB1 = strain + Math.sin(a * 2) * 0.035; P.rodPitch = 0.9 - 0.22 * wp; // 竿柄斜举身前，力越大竿梢越向前下
      P.rodB2 = strain * 0.7 + Math.sin(a * 2 + 1) * 0.04; P.bob = Math.sin(a) * 0.01; // 鱼线拉扯的抖动
    } else if (pose === 'lift') {
      // 高举双手：双臂上举略内收，躯干微后仰平衡，头仰视
      P.armLP = -2.7; P.armRP = -2.7; P.armLRoll = 0.28; P.armRRoll = -0.28;
      P.armLE = 0.12; P.armRE = 0.12; P.chest = 0.03; P.lanP = -0.5;
      P.spineP = 0.1; P.legLK = 0.08; P.skirtP = 0.1; // 高举时后仰配平
      P.headP = -0.26; P.bob = Math.sin(time * 2.2) * 0.018;
    } else if (pose === 'sleep') {
      // 睡：整个角色绕 X 轴朝背后放平（仰躺，脸朝上），腿微曲，呼吸很慢
      const br = Math.sin(time * 0.55);
      P.pitchAll = -1.42; P.drop = 0.3 + br * 0.006; P.spineP = br * 0.02; // 躯干只随呼吸起伏
      P.chest = br * 0.05; P.legLP = 0.12; P.legRP = 0.06; P.legLK = 0.42; P.legRK = 0.3;
      P.headP = -0.14; P.headY = Math.sin(time * 0.21) * 0.16;
      P.armLP = -0.25 + br * 0.03; P.armRP = 0.2 + br * 0.03; P.armLE = 0.5; P.armRE = 0.35;
      P.armLRoll = 0.5; P.armRRoll = -0.5; P.hatDX = 0.02; P.skirtP = 0.12;
      P.hatDY = -0.52; P.hatDZ = 0.16; P.hatPitch = -1.25; P.hatRoll = 0.2; // 草帽摘下搁在身侧
    } else if (pose === 'sit') {
      // 坐（栈桥边）：大腿水平、小腿垂直下垂，躯干略后仰，手随意搭在膝上
      P.drop = -0.26; P.legLP = -1.45; P.legRP = -1.45; P.legLK = 1.45; P.legRK = 1.4;
      P.spineP = 0.12; P.armLP = -0.72; P.armRP = -0.72; P.armLE = 0.5; P.armRE = 0.5;
      P.armLRoll = 0.22; P.armRRoll = -0.22; P.headP = 0.06 + Math.sin(time * 0.8) * 0.04;
      const look = Math.sin(time * 0.19 + 0.6);
      P.headY = Math.abs(look) > 0.75 ? Math.sign(look) * (Math.abs(look) - 0.75) * 2.4 : 0;
      P.bob = Math.sin(time * 1.1) * 0.008; P.skirtP = 0.16;
    }

    // 离地（跳跃/下落）：不管什么姿态，腿脚收拢、手臂微张
    if (!ground && pose !== 'swim' && pose !== 'sleep') {
      P.legLP = -0.45; P.legRP = 0.3; P.legLK = 0.7; P.legRK = 1.1;
      P.armLP = Math.min(P.armLP, -0.5); P.armRP = Math.min(P.armRP, -0.5); P.skirtP += 0.18;
    }
    // 外部倾斜量：lean -1..1 左右侧倾，pitch -1..1 前后倾（正为向前倒，与 pitchAll 同号）
    P.rollAll += lean * 0.17; P.pitchAll += pitch * 0.2;

    /* ------ 平滑混合：k = 1 - exp(-rate*dt)，关节间连续过渡不跳变 ------ */
    for (const k in DEF) cur[k] += (tgt[k] - cur[k]) * (1 - Math.exp(-RATE[k] * dt));

    // 下摆与提灯用弹簧（真实的滞后与回摆）
    let r = spring(sp.skirtV, sp.skirtP, tgt.skirtP, 90, 9, dt); sp.skirtP = r[0]; sp.skirtV = r[1];
    r = spring(sp.skirtRV, sp.skirtR, tgt.skirtR, 70, 8, dt); sp.skirtR = r[0]; sp.skirtRV = r[1];
    r = spring(sp.lanV, sp.lanP, tgt.lanP, 60, 6.5, dt); sp.lanP = r[0]; sp.lanV = r[1];
    r = spring(sp.lanRV, sp.lanR, tgt.lanR, 50, 6, dt); sp.lanR = r[0]; sp.lanRV = r[1];

    /* ------ 写回骨架 ------ */
    if (typeof s.heading === 'number' && isFinite(s.heading)) group.rotation.y = s.heading;
    posture.position.set(0, cur.bob + cur.drop + cur.swayY, 0);
    posture.rotation.set(cur.pitchAll, 0, cur.rollAll);
    spine.position.set(0, cur.chest, 0);
    spine.rotation.set(cur.spineP, cur.spineY, cur.spineR); neck.rotation.set(cur.headP, cur.headY, 0);
    armL.sh.rotation.set(cur.armLP, cur.armLYaw, cur.armLRoll);
    armR.sh.rotation.set(cur.armRP, cur.armRYaw, cur.armRRoll);
    armL.el.rotation.x = -cur.armLE;
    armR.el.rotation.x = -cur.armRE;
    legL.hip.rotation.x = cur.legLP;
    legR.hip.rotation.x = cur.legRP;
    legL.knee.rotation.x = cur.legLK;
    legR.knee.rotation.x = cur.legRK;
    coatSkirt.rotation.set(sp.skirtP, 0, sp.skirtR); lanternRoot.rotation.set(sp.lanP, 0, sp.lanR);
    hat.position.set(jitter.hatR * 0.2 + cur.hatDX, HAT_Y + cur.hatDY, cur.hatDZ);
    hat.rotation.set(cur.hatPitch + jitter.hatP, 0, jitter.hatR + cur.hatRoll);
    // 竿身沿 +Y 伸出：rotation.x 为正 = 竿尖倒向前方（+Z）
    rodRoot.rotation.set(cur.rodPitch, 0, cur.rodRoll);
    rodA.rotation.x = cur.rodB1;
    rodB.rotation.x = cur.rodB2;
    rodC.rotation.x = (cur.rodB1 + cur.rodB2) * 0.35;

    // 鱼竿：手动 setRod 之后听外部的，否则抛/收姿态自动出现
    if (rodMode === 'auto') rod.visible = pose === 'cast' || pose === 'reel';
    if (pose === 'reel') {
      reelSpin += (3.6 + wp * 6) * dt;
      reelKnob.rotation.x = reelSpin;
    }

    /* ------ 外观状态推进 ------ */
    if (typeof s.wet === 'number' && Math.abs(s.wet - wetTarget) > 0.001) wetTarget = clamp01(s.wet);
    if (Math.abs(wetCur - wetTarget) > 0.001) {
      wetCur += (wetTarget - wetCur) * (1 - Math.exp(-6 * dt)); applyWet(wetCur);
    }
    if (Math.abs(ghostCur - ghostTarget) > 0.001) {
      ghostCur += (ghostTarget - ghostCur) * (1 - Math.exp(-7 * dt)); applyGhost(ghostCur);
    }
    if (flashT > 0) {
      flashT = Math.max(0, flashT - dt);
      const u = 1 - flashT / flashDur;
      applyFlash(Math.sin(Math.PI * u) * 0.85);
      if (flashT === 0) applyFlash(0);
    }
  }

  /* ---------------- 对外接口 ---------------- */
  function setWet(v) { wetTarget = wetCur = clamp01(v); applyWet(wetCur); }
  function setLampOn(v) {
    lampOn = clamp01(v);
    glowMat.emissiveIntensity = lampOn * 2.4;
    lampLight.intensity = lampOn * 2.6;
  }
  function setGhost(v) { ghostTarget = ghostCur = clamp01(v); applyGhost(ghostCur); }
  function flash(kind) {
    const f = FLASH[kind] || FLASH.hurt;
    flashCol.set(f[0]); flashDur = f[1]; flashT = f[1];
  }
  function setRod(on) { rodMode = 'manual'; rod.visible = !!on; }

  // 初始姿态：站立、灯灭、干燥、不透明
  group.scale.setScalar(scale);
  for (const k in DEF) cur[k] = DEF[k];
  posture.position.y = 0;
  applyWet(0); applyGhost(0); setLampOn(0);

  const parts = {
    head, body, coatSkirt,
    armL: armL.sh, armR: armR.sh,
    legL: legL.hip, legR: legR.hip,
    hat, lantern, lanternGlow: glow, rod, satchel, eyes,
  };
  return { group, height: HEIGHT * scale, parts, update, setWet, setLampOn, setGhost, flash, setRod };
}
