// 玩法世界：在既有小屋/栈桥/船上，补一座可作为胜利目标的低模灯塔，并托管可交互点、
// 柴堆、漂流货箱、钓点标记，以及一份给玩家用的圆形碰撞表。规则与结算不在这里。
import * as THREE from 'three';
import { LAYOUT, groundHeight, shoreRadius } from '../islandShape.js';
import { mulberry32 } from '../noise.js';
import { evalSea } from '../waves.js';
import { createBuoy, applyBuoyancy } from '../props.js';
import { windMaterial } from '../materials.js';
import { sparkTexture } from '../textures.js';

const CREAM = '#e6ddcb';
const BAND = '#a24a3c';
const BRASS = '#c99a4e';
const WOOD = '#6f5236';
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _ax = new THREE.Vector3();

// 共享几何体：只分配一次，实例之间复用
const G = {
  log: null,
  logCap: null,
  crate: null,
  crateLid: null,
  ring: null,
};

function ensureGeo() {
  if (G.log) return;
  G.log = new THREE.CylinderGeometry(0.16, 0.19, 1.15, 6, 1);
  G.log.rotateZ(Math.PI / 2);
  G.crate = new THREE.BoxGeometry(0.86, 0.72, 0.86);
  G.crateLid = new THREE.BoxGeometry(0.94, 0.1, 0.94);
  G.ring = new THREE.RingGeometry(0.72, 1.0, 26);
  G.ring.rotateX(-Math.PI / 2);
}

// 在小岛上找一处最合适的山顶放灯塔：避开 cabin 与栈桥轴线
export function findPeak() {
  let bx = 0;
  let bz = 0;
  let best = -1e9;
  for (let a = 0; a < 64; a++) {
    const th = (a / 64) * Math.PI * 2;
    const sr = shoreRadius(th);
    for (let i = 3; i <= 14; i++) {
      const r = (i / 14) * sr * 0.94;
      const x = Math.cos(th) * r;
      const z = Math.sin(th) * r;
      if (Math.hypot(x - LAYOUT.cabin.x, z - LAYOUT.cabin.z) < 8.2) continue;
      if (z > 9 && Math.abs(x - LAYOUT.dock.x) < 8) continue;
      const h = groundHeight(x, z);
      if (h < 3.2) continue;
      // 稍微偏北更好看（镜头从海面上看过来时塔在岛后）
      const score = h + (-z) * 0.055;
      if (score > best) {
        best = score;
        bx = x;
        bz = z;
      }
    }
  }
  return { x: bx, z: bz, y: groundHeight(bx, bz) };
}

/* ------------------------------- 灯塔 ------------------------------- */
function buildLighthouse(rng) {
  const group = new THREE.Group();
  const mat = (col, extra) => new THREE.MeshStandardMaterial(
    Object.assign({ color: col, roughness: 0.86, metalness: 0.02, flatShading: true }, extra || {})
  );
  const stone = mat('#8f887c');
  const cream = mat(CREAM);
  const band = mat(BAND);
  const brass = mat(BRASS, { metalness: 0.55, roughness: 0.42 });
  const dark = mat('#2b3038', { roughness: 0.7 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 3.3, 1.5, 9), stone);
  base.position.y = 0.7;
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 2.05, 9.6, 9), cream);
  tower.position.y = 6.1;
  group.add(base, tower);

  // 三道红白横带：低模条带比贴图更统一，也更省纹理内存
  for (let i = 0; i < 3; i++) {
    const y = 3.0 + i * 2.55;
    const t = (y - 1.3) / 9.6;
    const rr = 2.05 + (1.35 - 2.05) * t;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(rr * 1.012, rr * 1.012, 0.92, 9), band);
    b.position.y = y;
    group.add(b);
  }

  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.72, 1.5, 0.36, 9), dark);
  gallery.position.y = 11.05;
  const rail = new THREE.Mesh(new THREE.TorusGeometry(1.66, 0.06, 5, 14), brass);
  rail.rotation.x = Math.PI / 2;
  rail.position.y = 11.6;
  const lampRoom = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.24, 1.7, 8), dark);
  lampRoom.position.y = 12.1;
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#ffdca0', emissive: new THREE.Color('#ffb45a'), emissiveIntensity: 0.0,
    roughness: 0.28, metalness: 0.0, transparent: true, opacity: 0.92, flatShading: true,
  });
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 1.06, 1.28, 8), glassMat);
  glass.position.y = 12.1;
  const capMat = mat(BAND);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.45, 1.5, 8), capMat);
  cap.position.y = 13.5;
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.17, 6, 5), brass);
  finial.position.y = 14.35;
  group.add(gallery, rail, lampRoom, glass, cap, finial);

  // 门 + 窗：让塔不至于像个纯几何体
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.9, 0.22), mat(WOOD));
  door.position.set(0, 2.4, 1.86);
  const win = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 0.18), mat('#3a4652'));
  win.position.set(0, 7.6, 1.62);
  group.add(door, win);

  // 灯塔灯：距离受限的点光源（three 没有按对象过滤光）
  const lamp = new THREE.PointLight(new THREE.Color('#ffc27a'), 0, 96, 1.4);
  lamp.position.y = 12.1;
  group.add(lamp);

  // 旋转光柱：分层加色锥（外柔内锐）+ 掠射角体积感，夜里才出现，胜利后是画面主角
  const BEAM_LEN = 74;
  const makeBeamMat = (col, gain) => new THREE.ShaderMaterial({
    uniforms: {
      uCol: { value: new THREE.Color(col).multiplyScalar(gain) },
      uOpacity: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      void main(){
        vT = clamp(position.x / ${BEAM_LEN.toFixed(1)}, 0.0, 1.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      uniform float uOpacity;
      uniform float uTime;
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      void main(){
        // 掠射角更亮：让空心锥面读起来像一段有厚度的光
        float graze = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float along = pow(1.0 - vT, 1.45);          // 越远越稀薄
        float head = smoothstep(0.0, 0.05, vT);     // 灯口处不硬切
        float shimmer = 0.92 + 0.08 * sin(vT * 24.0 - uTime * 2.1);
        float a = uOpacity * along * head * (0.28 + 0.72 * graze) * shimmer;
        gl_FragColor = vec4(uCol * (0.72 + 0.6 * graze), a);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // 顶点在原点、沿 +X 展开的开口锥
  const beamGeo = (radius, len) => new THREE.ConeGeometry(radius, len, 12, 1, true)
    .translate(0, -len / 2, 0).rotateZ(Math.PI / 2);
  const outerMat = makeBeamMat('#ffd9a4', 0.9);
  const coreMat = makeBeamMat('#fff2d8', 1.7);
  const beamMats = [outerMat, coreMat];
  const makeArm = (flip) => {
    const arm = new THREE.Group();
    const o = new THREE.Mesh(beamGeo(5.4, BEAM_LEN), outerMat);
    const c = new THREE.Mesh(beamGeo(1.9, BEAM_LEN * 0.86), coreMat);
    o.renderOrder = 6; c.renderOrder = 7;
    o.frustumCulled = false; c.frustumCulled = false;
    arm.add(o, c);
    if (flip) arm.rotation.y = Math.PI;
    return arm;
  };
  const beamPivot = new THREE.Group();
  beamPivot.position.y = 12.1;
  beamPivot.add(makeArm(false), makeArm(true));
  // 光锥是装饰体，绝不能进镜头遮挡射线：它长 74m，一旦被打中相机会莫名缩到塔里
  beamPivot.traverse((o) => { o.userData.camIgnore = true; });
  group.add(beamPivot);

  // 灯室光晕：夜里在塔顶糊出一团暖光，让塔本身先亮起来
  const glowMat = new THREE.SpriteMaterial({
    map: sparkTexture('rgba(255,236,198,0.95)', 'rgba(255,168,86,0)'),
    color: new THREE.Color('#ffcf90'),
    transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const lampGlow = new THREE.Sprite(glowMat);
  lampGlow.position.y = 12.1;
  lampGlow.scale.setScalar(7);
  lampGlow.userData.camIgnore = true;   // 光晕是画上去的，不该挡镜头
  group.add(lampGlow);

  // 三件待修复的灯塔零件（胜利条件）：铜齿轮 / 透镜 / 灯芯油壶
  const parts = [];
  const partDefs = [
    () => {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.13, 5, 10), brass);
      g.add(ring);
      for (let i = 0; i < 8; i++) {
        const t = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.2), brass);
        const a = (i / 8) * Math.PI * 2;
        t.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
        t.rotation.y = -a;
        g.add(t);
      }
      return g;
    },
    () => {
      const g = new THREE.Group();
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.44, 8, 6), new THREE.MeshStandardMaterial({
        color: '#cfeaf0', roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.8, flatShading: true,
      }));
      lens.scale.set(1, 1, 0.72);
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.06, 4, 12), brass);
      g.add(lens, hoop);
      return g;
    },
    () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.56, 7), brass);
      const spout = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.4, 6), brass);
      spout.rotation.z = -0.9;
      spout.position.set(0.3, 0.16, 0);
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.045, 4, 10), dark);
      handle.position.y = 0.42;
      g.add(body, spout, handle);
      return g;
    },
  ];
  for (let i = 0; i < partDefs.length; i++) {
    const m = partDefs[i]();
    m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
    parts.push(m);
    group.add(m);
  }

  const state = { lampOn: 0, installed: 0, beamSpin: 0.42, broken: 1, showcase: 0, level: 0, quality: true };

  // 装几件零件就亮几分：塔不再是一整局都黑着的剪影
  const INSTALL_LEVEL = [0, 0.34, 0.66, 1];
  const installLevel = (n) => INSTALL_LEVEL[Math.max(0, Math.min(3, n | 0))];

  return {
    group,
    lampMat: glassMat,
    beamMats,
    lamp,
    beamPivot,
    parts,
    height: 14.4,
    // installed: 0..3；kit 决定零件摆在塔基周围的位置（尚未安装时摆在地上）
    layoutParts(kitSlots) {
      for (let i = 0; i < parts.length; i++) {
        const s = kitSlots[i];
        if (i < state.installed) {
          parts[i].visible = true;
          parts[i].position.set(0, 12.1 + (i - 1) * 0.02, 0);
          parts[i].scale.setScalar(1);
        } else if (s) {
          parts[i].visible = true;
          parts[i].position.set(s.x, s.y, s.z);
          parts[i].userData.baseY = s.y;
          parts[i].rotation.y = s.ry || 0;
          parts[i].scale.setScalar(0.9);
        } else {
          parts[i].visible = false;
        }
      }
    },
    setInstalled(n) {
      state.installed = Math.max(0, Math.min(parts.length, n));
    },
    // setLamp 是「人为强制点亮」的覆盖位（胜利演出用），不与安装进度互相干扰
    setLamp(v) { state.lampOn = Math.max(0, Math.min(1, v)); },
    // 标题页展示用：不改变游戏进度，只让塔亮起来
    setShowcase(v) { state.showcase = Math.max(0, Math.min(1, v)); },
    setQuality(on) { state.quality = !!on; },
    level() { return state.level; },
    // 光柱的世界方位角（atan2(z, x) 约定，海面光带着色器用的就是这一套）
    beamAngle() {
      beamPivot.getWorldQuaternion(_q);
      _ax.set(1, 0, 0).applyQuaternion(_q);
      return Math.atan2(_ax.z, _ax.x);
    },
    update(dt, time, night) {
      const lv = Math.max(state.lampOn, installLevel(state.installed), state.showcase);
      // 一件零件都没装时，只剩一盏将熄的旧灯偶尔咳一下
      const sputter = lv < 0.02
        ? Math.max(0, Math.sin(time * 0.62) - 0.982) * 26 * (0.55 + 0.45 * Math.sin(time * 12.7))
        : 0;
      const flick = 1 + 0.05 * Math.sin(time * 3.1) + 0.03 * Math.sin(time * 7.7 + 1.2);
      const on = Math.min(1.2, lv * flick + sputter);
      state.level = on;
      glassMat.emissiveIntensity = on * 1.95;
      lamp.intensity = on * 42;
      glowMat.opacity = Math.min(0.8, on * 0.6 * (0.3 + 0.7 * night));
      lampGlow.scale.setScalar(6.2 + on * 2.8 + Math.sin(time * 2.3) * 0.3);

      // 光柱射程随安装进度展开
      const range = state.installed >= 3 ? 1 : (state.installed === 2 ? 0.44 : 0.14);
      const wantOp = night * on * 0.4 * range;
      for (let i = 0; i < beamMats.length; i++) {
        const u = beamMats[i].uniforms;
        u.uTime.value = time;
        const want = wantOp * (i === 0 ? 1 : 0.6);
        u.uOpacity.value += (want - u.uOpacity.value) * (1 - Math.exp(-2.4 * dt));
      }
      beamPivot.rotation.y += dt * state.beamSpin;
      beamPivot.visible = state.quality && beamMats[0].uniforms.uOpacity.value > 0.004;
      // 未安装的零件在地上轻轻反光提示
      for (let i = state.installed; i < parts.length; i++) {
        const m = parts[i];
        if (!m.visible) continue;
        m.position.y = m.userData.baseY !== undefined
          ? m.userData.baseY + Math.sin(time * 1.6 + i) * 0.045
          : m.position.y;
        m.rotation.y += dt * 0.5;
      }
    },
  };
}

/* ------------------------------ 柴堆 / 货箱 ------------------------------ */
function makeLogPile(rng) {
  ensureGeo();
  const g = new THREE.Group();
  const n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const shade = 0.78 + rng() * 0.35;
    const m = new THREE.Mesh(G.log, new THREE.MeshStandardMaterial({
      color: new THREE.Color(WOOD).multiplyScalar(shade), roughness: 0.95, flatShading: true,
    }));
    m.position.set((rng() - 0.5) * 0.5, 0.17 + i * 0.28, (rng() - 0.5) * 0.5);
    m.rotation.y = rng() * Math.PI;
    m.rotation.z = (rng() - 0.5) * 0.22;
    m.castShadow = true;
    g.add(m);
  }
  g.userData.logs = n;
  return g;
}

function makeCrate() {
  ensureGeo();
  const g = new THREE.Group();
  const body = new THREE.Mesh(G.crate, new THREE.MeshStandardMaterial({
    color: '#a5824f', roughness: 0.9, flatShading: true,
  }));
  body.position.y = 0.36;
  const lid = new THREE.Mesh(G.crateLid, new THREE.MeshStandardMaterial({
    color: '#8a6a3f', roughness: 0.9, flatShading: true,
  }));
  lid.position.y = 0.76;
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.09, 0.09), new THREE.MeshStandardMaterial({
    color: BRASS, roughness: 0.5, metalness: 0.4,
  }));
  strap.position.y = 0.4;
  g.add(body, lid, strap);
  return g;
}

/* ------------------------------- 主入口 ------------------------------- */
export function createWorld(opt = {}) {
  ensureGeo();
  const rng = mulberry32(opt.seed || 20261207);
  const group = new THREE.Group();

  const peak = opt.peak || findPeak();
  const lh = buildLighthouse(rng);
  lh.group.position.set(peak.x, peak.y, peak.z);
  lh.group.rotation.y = Math.atan2(-peak.x, -peak.z) + Math.PI;   // 门朝向岛心
  group.add(lh.group);

  // 灯塔零件的摆放位（未安装时散在塔基旁）。parts 是 lh.group 的子对象，
  // 所以给模型的必须是局部坐标，另外再存一份世界坐标给玩法判定用。
  const slots = [];
  const partSpots = [];
  for (let i = 0; i < 3; i++) {
    const a = -0.7 + i * 0.62;
    const r = 3.6;
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const wx = peak.x + lx;
    const wz = peak.z + lz;
    const wy = groundHeight(wx, wz);
    slots.push({ x: lx, y: wy + 0.55 - peak.y, z: lz, ry: a });
    partSpots.push({ x: wx, y: wy, z: wz, taken: false });
  }
  lh.layoutParts(slots);

  // 柴堆：确定性地散布在树林边缘
  const woodGroup = new THREE.Group();
  group.add(woodGroup);
  const piles = [];
  function spawnPiles(n, seed) {
    for (let i = 0; i < piles.length; i++) woodGroup.remove(piles[i].mesh);
    piles.length = 0;
    const r2 = mulberry32(seed === undefined ? 7717 : seed);
    for (let i = 0; i < n; i++) {
      // 沿岛缘随机取点，只要站得住人
      let x = 0;
      let z = 0;
      let ok = false;
      for (let k = 0; k < 26 && !ok; k++) {
        const th = r2() * Math.PI * 2;
        const sr = shoreRadius(th);
        const rr = sr * (0.42 + r2() * 0.5);
        x = Math.cos(th) * rr;
        z = Math.sin(th) * rr;
        const h = groundHeight(x, z);
        if (h < 1.4) continue;
        if (Math.hypot(x - peak.x, z - peak.z) < 4.4) continue;
        if (z > 9 && Math.abs(x - LAYOUT.dock.x) < 5) continue;
        ok = true;
      }
      if (!ok) continue;
      const mesh = makeLogPile(r2);
      mesh.position.set(x, groundHeight(x, z), z);
      mesh.rotation.y = r2() * Math.PI * 2;
      woodGroup.add(mesh);
      piles.push({ x, z, y: groundHeight(x, z), mesh, taken: false, value: 2 + Math.floor(r2() * 2) });
    }
    return piles;
  }

  // 漂流货箱：漂在近海，靠近即可捞
  const crateGroup = new THREE.Group();
  group.add(crateGroup);
  const crates = [];
  function spawnCrates(n, seed) {
    for (let i = 0; i < crates.length; i++) crateGroup.remove(crates[i].mesh);
    crates.length = 0;
    const r2 = mulberry32(seed === undefined ? 4409 : seed);
    for (let i = 0; i < n; i++) {
      const th = r2() * Math.PI * 2;
      const sr = shoreRadius(th);
      const rr = sr + 4 + r2() * 16;
      const x = Math.cos(th) * rr;
      const z = Math.sin(th) * rr;
      const mesh = makeCrate();
      mesh.position.set(x, 0, z);
      crateGroup.add(mesh);
      crates.push({ x, z, mesh, taken: false, value: 18 + Math.floor(r2() * 26) });
    }
    return crates;
  }

  // 钓点：用现成的浮标 + 一圈水面光环标记
  const spotGroup = new THREE.Group();
  group.add(spotGroup);
  const spots = [];
  const spotDefs = [
    { th: 1.15, off: 8.5, tier: 0, zh: '浅湾' },
    { th: 2.35, off: 12, tier: 0, zh: '西岸礁' },
    { th: -0.6, off: 15, tier: 1, zh: '外礁' },
    { th: -1.9, off: 22, tier: 1, zh: '深水槽' },
    { th: 3.6, off: 28, tier: 2, zh: '海沟口' },
  ];
  const ringMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#7fd8d0'), transparent: true, opacity: 0.26,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  for (let i = 0; i < spotDefs.length; i++) {
    const d = spotDefs[i];
    const sr = shoreRadius(d.th);
    const rr = sr + d.off;
    const x = Math.cos(d.th) * rr;
    const z = Math.sin(d.th) * rr;
    const b = createBuoy();
    b.group.position.set(x, 0, z);
    spotGroup.add(b.group);
    const ring = new THREE.Mesh(G.ring, ringMat);
    ring.position.set(x, 0.06, z);
    ring.scale.setScalar(2.6);
    spotGroup.add(ring);
    spots.push({ x, z, tier: d.tier, zh: d.zh, buoy: b, ring, r: 5.2 });
  }

  // 收购台（栈桥头）：一个木台 + 铜秤，卖货与商店同一个点
  const sellGroup = new THREE.Group();
  {
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.16, 1.1), new THREE.MeshStandardMaterial({
      color: '#8a6642', roughness: 0.9, flatShading: true,
    }));
    top.position.y = 0.92;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.86, 0.9), new THREE.MeshStandardMaterial({
      color: '#5d452f', roughness: 0.95, flatShading: true,
    }));
    leg.position.y = 0.44;
    const pan = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.3, 0.1, 10), new THREE.MeshStandardMaterial({
      color: BRASS, roughness: 0.42, metalness: 0.55, flatShading: true,
    }));
    pan.position.set(0.42, 1.06, 0);
    top.castShadow = true;
    leg.castShadow = true;
    sellGroup.add(top, leg, pan);
  }
  // 收货台挪回桥面上：原来的 x 在甲板矩形外，整个摊子悬在海里
  const sellPos = { x: LAYOUT.dock.x - 0.75, z: LAYOUT.dock.z0 + 1.15 };
  sellGroup.position.set(sellPos.x, LAYOUT.dock.deckY + 0.02, sellPos.z);
  sellGroup.rotation.y = -0.5;
  group.add(sellGroup);

  /* ---------------------------- 碰撞表 ---------------------------- */
  // 收集一组网格的位置当作圆形障碍（InstancedMesh 会展开每个实例）
  function collect(obj, r, out, maxH) {
    if (!obj) return out;
    obj.updateMatrixWorld(true);
    const push = (x, z, y, rad) => {
      if (y !== undefined && maxH !== undefined && y > maxH) return;
      out.push({ x, z, r: rad, y, h: 4 });
    };
    obj.traverse((o) => {
      if (o.userData && o.userData.noCollide) return;
      if (o.isInstancedMesh) {
        const m = new THREE.Matrix4();
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m);
          _v.setFromMatrixPosition(m);
          o.localToWorld(_v);
          push(_v.x, _v.z, _v.y, r);
        }
      } else if (o.isMesh && !o.userData.noCollide) {
        _v.setFromMatrixPosition(o.matrixWorld);
        push(_v.x, _v.z, _v.y, (o.userData.cr || r));
      }
    });
    return out;
  }

  const colliders = [];
  // 小屋：一个大圆 + 烟囱
  colliders.push({ x: LAYOUT.cabin.x, z: LAYOUT.cabin.z, r: 3.15, y: 0, h: 6 });
  // 灯塔
  colliders.push({ x: peak.x, z: peak.z, r: 2.6, y: peak.y, h: 8 });
  // 栈桥柱子：桥面下方可以穿行，桥面上不受影响
  for (let z = LAYOUT.dock.z0 + 0.6; z < LAYOUT.dock.z1; z += 2.6) {
    const half = LAYOUT.dock.width * 0.5 - 0.3;
    colliders.push({ x: LAYOUT.dock.x - half, z, r: 0.26, y: 0, h: 0.55, under: 0 });
    colliders.push({ x: LAYOUT.dock.x + half, z, r: 0.26, y: 0, h: 0.55 });
  }
  // 营火石圈
  colliders.push({ x: LAYOUT.campfire.x, z: LAYOUT.campfire.z, r: 1.05, y: 0, h: 4 });
  // 收货台：只在桥面高度挡人，桥洞底下照样能走
  colliders.push({ x: sellPos.x, z: sellPos.z, r: 0.92, y: 0.9, h: 1.6 });
  if (opt.boulders) collect(opt.boulders, 0.9, colliders);
  if (opt.trees) collect(opt.trees, 0.52, colliders);

  /* ------------------------------ 更新 ------------------------------ */
  let time = 0;
  function update(dt, t, env, wind, night) {
    time = t;
    // 浮标与钓点光环跟随海面（buoy.group / crateGroup 都在世界原点，
    // applyBuoyancy 写的是局部 y，正好等于海高）
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      applyBuoyancy(s.buoy.group, s.x, s.z, t, wind, 0.62);
      const sea = evalSea(s.x, s.z, t, wind);
      s.ring.position.y = sea.h + 0.1 + Math.sin(t * 1.3 + i) * 0.03;
      const k = 1 + Math.sin(t * 1.1 + i * 1.7) * 0.06;
      s.ring.scale.set(2.6 * k, 2.6, 2.6 * k);
    }
    // 货箱漂在水面
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      if (c.taken) continue;
      c.mesh.rotation.y += dt * 0.16;
      applyBuoyancy(c.mesh, c.x, c.z, t, wind, 0.34);
    }
    lh.update(dt, t, night);
  }

  return {
    group,
    lighthouse: lh,
    peak,
    spots,
    piles,
    crates,
    colliders,
    sellPos,
    partSpots,
    spawnPiles,
    spawnCrates,
    collect,
    update,
    // 安装第 n 件零件（同时把该零件从塔基旁搬进灯室）
    installPart(n) {
      lh.setInstalled(n);
      lh.layoutParts(slots);
    },
    setBeamQuality(on) {
      lh.setQuality(on);
    },
    // 柴堆被捡走 / 货箱被捞起时隐藏模型
    takePile(i) {
      const pl = piles[i];
      if (!pl || pl.taken) return 0;
      pl.taken = true;
      woodGroup.remove(pl.mesh);
      return pl.value;
    },
    takeCrate(i) {
      const c = crates[i];
      if (!c || c.taken) return 0;
      c.taken = true;
      crateGroup.remove(c.mesh);
      return c.value;
    },
    nearestPile(pos, r) {
      let bi = -1;
      let bd = r * r;
      for (let i = 0; i < piles.length; i++) {
        if (piles[i].taken) continue;
        const d = (piles[i].x - pos.x) ** 2 + (piles[i].z - pos.z) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
      return bi;
    },
    nearestCrate(pos, r) {
      let bi = -1;
      let bd = r * r;
      for (let i = 0; i < crates.length; i++) {
        if (crates[i].taken) continue;
        const d = (crates[i].x - pos.x) ** 2 + (crates[i].z - pos.z) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
      return bi;
    },
    nearestSpot(pos, r) {
      let bs = null;
      let bd = r * r;
      for (let i = 0; i < spots.length; i++) {
        const d = (spots[i].x - pos.x) ** 2 + (spots[i].z - pos.z) ** 2;
        if (d < bd) { bd = d; bs = spots[i]; }
      }
      return bs;
    },
  };
}
