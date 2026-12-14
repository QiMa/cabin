// 海屿 · 小屋 —— 主循环：渲染器 / 光照 / 后处理 / 交互
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

import { LAYOUT } from './islandShape.js';
import { sampleEnv, lightDirection, formatClock, nightFactor } from './env.js';
import { createSky } from './sky.js';
import { createOcean } from './ocean.js';
import { createIsland } from './island.js';
import { createCabin } from './cabin.js';
import { createVegetation } from './vegetation.js';
import { createEffects } from './fx.js';
import { createHud } from './hud.js';
import { windUniforms } from './materials.js';
import {
  createDock, createBoat, createBuoy, createJettyLamp,
  createCampfire, createSign, createRocks, createBoulders, applyBuoyancy,
} from './props.js';
import { createGame } from './game/core.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth01 = (x) => x * x * (3 - 2 * x);

/* --------------------------- 渲染器 / 场景 --------------------------- */
const canvas = document.createElement('canvas');
canvas.id = 'view';
document.body.appendChild(canvas);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x0a1222, 0.006);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.35, 3000);
camera.position.set(-51, 17, 9);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 7;
controls.maxDistance = 170;
controls.maxPolarAngle = 1.53;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.32;
controls.target.set(1, 4.2, 6);

/* ------------------------------- 光照 ------------------------------- */
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 220;
const SH = 44;
sun.shadow.camera.left = -SH;
sun.shadow.camera.right = SH;
sun.shadow.camera.top = SH;
sun.shadow.camera.bottom = -SH;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.05;
const sunTarget = new THREE.Object3D();
sunTarget.position.set(0, 2, 7);
scene.add(sunTarget);
sun.target = sunTarget;
scene.add(sun);

const hemi = new THREE.HemisphereLight(0xa8c8e8, 0x50493a, 0.75);
scene.add(hemi);
const amb = new THREE.AmbientLight(0xffffff, 0.18);
const AMB_WHITE = new THREE.Color('#ffffff');
scene.add(amb);

// 冷色补光：模拟海面反弹的天光，范围只覆盖小屋一带，压低低角度阳光下的泥感阴影
const fill = new THREE.PointLight(0xa8cbe8, 0, 30, 1);
fill.position.set(-9.5, 11.5, 13);
scene.add(fill);

/* ------------------------------ 场景内容 ------------------------------ */
const sky = createSky();
scene.add(sky.mesh);

const ocean = createOcean();
scene.add(ocean.mesh);

const island = createIsland();
scene.add(island);

const cabin = createCabin();
scene.add(cabin.group);

const vegetation = createVegetation();
scene.add(vegetation);

const dock = createDock();
const boat = createBoat();
const buoy = createBuoy();
const jetty = createJettyLamp();
const campfire = createCampfire();
const rocks = createRocks();
const boulders = createBoulders();
scene.add(dock, boat.group, buoy.group, jetty.group, campfire.group, createSign(), rocks, boulders);

const fx = createEffects({ smokeAt: cabin.smokeAt, fireAt: campfire.center });
scene.add(fx.group);

/* ------------------------------ 后处理 ------------------------------ */
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight), 0.6, 0.72, 0.7,
);
composer.addPass(bloom);
composer.addPass(new OutputPass());
// EffectComposer 会绕开 canvas 的 MSAA（走的是离屏 RT），所以 antialias:true 在这里等于没开。
// SMAA 用内置的 base64 面积/搜索表，离线可用，成本是 2 个 target + 3 个全屏 pass。
const smaa = new SMAAPass(
  renderer.getDrawingBufferSize(new THREE.Vector2()).x,
  renderer.getDrawingBufferSize(new THREE.Vector2()).y,
);
composer.addPass(smaa);

/* ------------------------------ 交互状态 ------------------------------ */
const WEATHER = {
  clear: { rain: 0, cloudMul: 1, cloudAdd: 0, dim: 1, fogMul: 1, haze: 0.75, tint: new THREE.Color('#9fb0c2'), mix: 0, expMul: 1 },
  cloudy: { rain: 0, cloudMul: 2.6, cloudAdd: 0.14, dim: 0.7, fogMul: 1.35, haze: 1.1, tint: new THREE.Color('#8e99a8'), mix: 0.5, expMul: 0.96 },
  // 雨夜的可读性档位在 12-12 给风暴做补偿时被漏下了：三项惩罚都比重度风暴更狠，
  // 于是「普通下雨」成了全场景最难看清的天气（wide 夜景暗部 55.8%，陆地带 p95 只剩 18.4）。
  // 补偿只写在 *Night 三项里、只在夜里生效：白天的 dim/fogMul/expMul 保持 12-07 原值。
  // 直接改白天那三项会连白天的雨一起提亮（实测雨夜修好后雨天正午 mean 冲到 72.0，
  // 比风暴还亮），而白天画面本来就有基线可比，不该为了救夜景把它一起动掉。
  // 雨的身份靠云量、雨丝和冷灰调色说话，不靠把陆地压成一块死黑。
  // 12-14 白天雾修正：rain.fogMul 1.85→1.2（夜间 fogMulNight=1.5 不动，夜档门禁全部不受影响）。
  // 雾本是风暴的地盘：风暴等效 1.55×1.35=2.09，雨的 1.85×1.35=2.50 反而最浓——
  // wide 正午 c4 只剩晴天 55%、整幅画糊成一块冷灰。1.2 → 等效 1.62，落在多云(1.35)与风暴(2.09)之间；
  // 探针实测：c4 收回 fog1.0 增益的 ~71%（wide 8h 186→253 / 晴 294），dock 暗部 2.05% 不过 knee（<1.1 才跳变）。
  rain: { rain: 1, cloudMul: 3.2, cloudAdd: 0.22, dim: 0.48, fogMul: 1.2, haze: 1.45, tint: new THREE.Color('#556170'), mix: 0.8, expMul: 0.86,
    dimNight: 0.68, fogMulNight: 1.5, expMulNight: 1.0 },
  // 风暴之夜：雨更凶，但雾和曝光要给玩家留条能看见灯塔的路
  storm: { rain: 1, cloudMul: 3.8, cloudAdd: 0.30, dim: 0.62, fogMul: 1.55, haze: 1.5, tint: new THREE.Color('#4a5666'), mix: 0.85, expMul: 1.06 },
};

const VIEWS = {
  wide: { pos: [-51, 17, 9], tgt: [1, 4.2, 6] },
  cabin: { pos: [-16.7, 9.6, 15], tgt: [0.6, 6.1, 5] },
  dock: { pos: [-13, 7.5, 30.5], tgt: [1, 2.6, 20] },
  fire: { pos: [-16.5, 6.2, 23.5], tgt: [-8, 1.6, 11.4] },
  top: { pos: [3, 62, 26], tgt: [0, 0, 6] },
};

const state = {
  hour: 17.67,
  weather: WEATHER.clear,
  weatherKey: 'clear',
  wind: 0.9,
  bloomOn: true,
  flowing: false,
};

const tween = {
  on: false,
  t: 0,
  dur: 1.8,
  p0: new THREE.Vector3(),
  p1: new THREE.Vector3(),
  g0: new THREE.Vector3(),
  g1: new THREE.Vector3(),
};

function gotoView(key) {
  const v = VIEWS[key] || VIEWS.wide;
  tween.p0.copy(camera.position);
  tween.p1.set(v.pos[0], v.pos[1], v.pos[2]);
  tween.g0.copy(controls.target);
  tween.g1.set(v.tgt[0], v.tgt[1], v.tgt[2]);
  tween.t = 0;
  tween.on = true;
}

let clockPush = 0;
const hud = createHud({
  onFormat: formatClock,
  onTime(h) {
    state.hour = h;
    state.flowing = false;
  },
  onWeather(key) {
    state.weatherKey = key;
    state.weather = WEATHER[key] || WEATHER.clear;
    fx.setRain(state.weather.rain);
  },
  onWind(v) {
    state.wind = v;
    ocean.setWind(v);
  },
  onView: gotoView,
  onFlow() {
    state.flowing = !state.flowing;
  },
  onToggle(kind, on) {
    if (kind === 'orbit') controls.autoRotate = on;
    else if (kind === 'bloom') {
      state.bloomOn = on;
      bloom.enabled = on;
    }
    else if (kind === 'hi') applyQuality(on ? 'high' : 'mid');
  },
});

/* ------------------------------- 尺寸 ------------------------------- */
function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  if (GAME) GAME.onResize();
}
window.addEventListener('resize', onResize);

/* ------------------------------ 画质档位 ------------------------------ */
function applyQuality(lvl) {
  const dpr = Math.min(window.devicePixelRatio || 1, lvl === 'high' ? 2 : lvl === 'low' ? 1 : 1.5);
  renderer.setPixelRatio(dpr);
  // composer 只在构造时记了一次 pixelRatio，切档后不同步会让所有后处理 RT 尺寸算错
  composer.setPixelRatio(dpr);
  const sm = lvl === 'high' ? 4096 : lvl === 'low' ? 1024 : 2048;
  sun.shadow.mapSize.set(sm, sm);
  if (sun.shadow.map) {
    sun.shadow.map.dispose();
    sun.shadow.map = null;
  }
  state.bloomOn = lvl !== 'low';
  smaa.enabled = lvl !== 'low';   // 低配省掉 SMAA 的 3 个全屏 pass
  onResize();
}

/* ------------------------------- 游戏 ------------------------------- */
// ?showroom=1 回到纯展示模式（画廊截图用）
const SHOWROOM = /[?&]showroom=1/.test(location.search);
let GAME = null;
if (!SHOWROOM) {
  GAME = createGame({
    scene,
    camera,
    renderer,
    state,
    WEATHER,
    fx,
    ocean,
    boat,
    jetty,
    island,
    cabin,
    boulders,
    trees: vegetation,
    dom: renderer.domElement,
    onQuality: applyQuality,
  });
}

/* ------------------------------ 主循环 ------------------------------ */
const clock = new THREE.Clock();
const sunDir = new THREE.Vector3();
const wxTint = new THREE.Color();
let frames = 0;
let fpsAcc = 0;

// 截图基线用：钉住动画时间，保证同一格的波浪相位/ shader 动画逐次一致，改动前后才好做数值对比
let frozenTime = null;

function frame() {
  window.__haiyuFrames = (window.__haiyuFrames || 0) + 1;
  const dt = Math.min(clock.getDelta(), 0.05);
  const time = frozenTime === null ? clock.elapsedTime : frozenTime;

  if (state.flowing) {
    state.hour = (state.hour + dt * 0.35) % 24;
    hud.setHour(state.hour);
  }

  // 环境采样（sampleEnv 复用同一对象，逐帧覆写即可）
  const env = sampleEnv(state.hour);
  const wx = state.weather;
  const rain = fx.rainAmount;
  // 夜色提前算：下面的 *Night 补偿要按它插值。nightFactor 只看太阳仰角 env.el，
  // 不受这三个乘子影响，所以提到相乘之前不改变它的值。
  const night = nightFactor(env);
  // 天气只声明了白天值；*Night 缺省就沿用白天值，因此 clear/cloudy/storm 完全不受这段影响。
  const mixN = (day, nxt) => day + (nxt === undefined ? 0 : nxt - day) * night;
  const dim = mixN(wx.dim, wx.dimNight);
  const fogMul = mixN(wx.fogMul, wx.fogMulNight);
  const expMul = mixN(wx.expMul, wx.expMulNight);
  env.lightInt *= dim * (1 - rain * 0.12);
  env.hemiInt *= 1 - rain * 0.28;
  env.fogD *= fogMul * (1 + rain * 0.35);
  env.cloudE = clamp(env.cloudE * wx.cloudMul + wx.cloudAdd, 0, 1);
  env.exp *= expMul;
  // 阴雨调色：天空、雾、海面一起褪向冷灰，避免暖雾糊成奶白。
  // 但这块灰是「白天的天光反射」，它的亮度比夜空高两个数量级——
  // 直接按固定比例混进去，夜里多云/下雨就被洗成一片奶白（云还自带自发光）。
  // 所以先把色板拉向当前夜空色，再按夜色把混合强度压下去，只保留雨意而不牺牲夜晚。
  if (wx.mix > 0) {
    wxTint.copy(wx.tint).lerp(env.top, night * 0.75);
    const k = wx.mix * (1 - night * 0.78);
    env.top.lerp(wxTint, k);
    env.hor.lerp(wxTint, k * 0.85);
    env.fog.lerp(wxTint, k);
    env.lightCol.lerp(wxTint, k * 0.55);
    env.seaDeep.lerp(wxTint, k * 0.45);
    env.seaShallow.lerp(wxTint, k * 0.45);
    env.specCol.lerp(wxTint, k * 0.6);
    env.cloud.lerp(wxTint, 0.5);
  }

  lightDirection(env, sunDir);

  // 灯光
  sun.position.copy(sunDir).multiplyScalar(110).add(sunTarget.position);
  sun.color.copy(env.lightCol);
  sun.intensity = env.lightInt;
  hemi.color.copy(env.hemiSky);
  hemi.groundColor.copy(env.hemiGround);
  hemi.intensity = env.hemiInt;
  amb.intensity = env.amb * (1 + rain * 0.4);
  amb.color.copy(env.fog).lerp(AMB_WHITE, 0.45);

  // 补光：日出日落前后最强，正午与深夜归零，只提亮小屋一带的暗面
  const fillK = smooth01(clamp(1 - Math.abs(env.el - 11) / 27, 0, 1));
  fill.intensity = 12 * fillK * (0.6 + 0.4 * wx.dim);

  scene.fog.color.copy(env.fog);
  scene.fog.density = env.fogD;

  sky.update(env, sunDir, time, wx.haze);
  ocean.update(env, sunDir, time);

  // 风与植被
  windUniforms.uTime.value = time;
  windUniforms.uWindStrength.value = state.wind;

  // 灯火
  cabin.update(night);
  jetty.light.intensity = night * 42;
  jetty.glowMat.emissiveIntensity = 0.08 + night * 2.4;
  if (jetty.halo) jetty.halo.material.opacity = night * 0.7;
  boat.lampMat.emissiveIntensity = 0.05 + night * 2.2;

  // 浮筒与船随浪起伏（游戏模式下船由玩法接管）
  if (!GAME || !GAME.active) applyBuoyancy(boat.boat, LAYOUT.boat.x, LAYOUT.boat.z, time, state.wind, 1);
  applyBuoyancy(buoy.group, LAYOUT.buoy.x, LAYOUT.buoy.z, time, state.wind, 0.55);
  buoy.flag.rotation.y = Math.sin(time * 3.1) * 0.35;

  // 特效
  fx.update(dt, time, env, camera, state.wind);

  // 玩法（在灯火之后，灯塔与营火的光强由游戏覆盖）
  if (GAME) GAME.step(dt, time, env, night, wx);

  // 后处理强度
  bloom.strength = env.bloom * (1 - rain * 0.45) * (state.bloomOn ? 1 : 0);
  renderer.toneMappingExposure = env.exp;

  // 镜头
  if (!GAME || !GAME.ownsCamera) {
    if (tween.on) {
      tween.t = Math.min(1, tween.t + dt / tween.dur);
      const e = smooth01(tween.t);
      camera.position.lerpVectors(tween.p0, tween.p1, e);
      controls.target.lerpVectors(tween.g0, tween.g1, e);
      if (tween.t >= 1) tween.on = false;
    }
    controls.update();
  }

  composer.render();

  // 状态栏
  frames++;
  fpsAcc += dt;
  clockPush += dt;
  if (fpsAcc > 0.5) {
    hud.setFps(Math.round(frames / fpsAcc));
    frames = 0;
    fpsAcc = 0;
  }
  if (clockPush > 0.25) {
    clockPush = 0;
    hud.setClock(formatClock(state.hour));
  }

  requestAnimationFrame(frame);
}

/* ------------------------------- 启动 ------------------------------- */
try {
  renderer.compile(scene, camera);
  hud.setClock(formatClock(state.hour));
  ocean.setWind(state.wind);
  fx.setRain(0);
  requestAnimationFrame((first) => {
    window.__haiyuReady = true;
    hud.hideLoader();
    clock.start();
    frame();
  });
} catch (err) {
  console.error(err);
  hud.fail((err && (err.stack || err.message)) || String(err));
}

/* --------------------- 调试入口（可在浏览器控制台使用） --------------------- */
window.__haiyu = {
  scene,
  camera,
  renderer,
  composer,
  controls,
  state,
  cabin,
  ocean,
  sky,
  fx,
  game: GAME,
  /** 自动化用：直接开局（fresh=false 读存档），返回当前模式 */
  play(fresh) {
    if (!GAME) return null;
    GAME.start(fresh === undefined ? true : !!fresh);
    return GAME.mode;
  },
  setHour(h) {
    state.hour = h;
    state.flowing = false;
    hud.setHour(h);
  },
  setView(key) {
    gotoView(key);
    return key;
  },
  /** 镜头预设表，截图/自动化按同一组机位取数用 */
  views: VIEWS,
  /** 直接把镜头摆到位（跳过补间与自动旋转），保证每次截图构图一致 */
  snapView(key) {
    const v = VIEWS[key] || VIEWS.wide;
    controls.autoRotate = false;
    tween.on = false;
    camera.position.set(v.pos[0], v.pos[1], v.pos[2]);
    controls.target.set(v.tgt[0], v.tgt[1], v.tgt[2]);
    controls.update();
    return key;
  },
  /** 冻结/恢复动画时间（传 null 恢复实时），截图基线专用 */
  setTime(t) {
    frozenTime = t === null || t === undefined ? null : Number(t);
    return frozenTime;
  },
  setWeather(key) {
    state.weatherKey = key;
    state.weather = WEATHER[key] || WEATHER.clear;
    fx.setRain(state.weather.rain);
    return state.weatherKey;
  },
  /** 自动化用：切画质档（'low' | 'mid' | 'high'），走的是和游戏内按钮完全同一条路径 */
  setQuality(lvl) {
    applyQuality(lvl);
    return { level: lvl, dpr: renderer.getPixelRatio(), composerDpr: composer._pixelRatio };
  },
  /** 计算关键物体的屏幕包围盒，供自动化检查用 */
  probe() {
    const named = {
      island,
      cabin: cabin.group,
      dock,
      boat: boat.group,
      buoy: buoy.group,
      jetty: jetty.group,
      fire: campfire.group,
      plants: vegetation,
    };
    const v = new THREE.Vector3();
    const out = [];
    for (const key of Object.keys(named)) {
      const o = named[key];
      if (!o) continue;
      const box = new THREE.Box3().setFromObject(o);
      if (box.isEmpty()) continue;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let front = false;
      for (let i = 0; i < 8; i++) {
        v.set(
          (i & 1) === 0 ? box.min.x : box.max.x,
          (i & 2) === 0 ? box.min.y : box.max.y,
          (i & 4) === 0 ? box.min.z : box.max.z,
        );
        v.project(camera);
        front = front || v.z < 1;
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (1 - (v.y * 0.5 + 0.5)) * window.innerHeight;
        x0 = Math.min(x0, sx);
        y0 = Math.min(y0, sy);
        x1 = Math.max(x1, sx);
        y1 = Math.max(y1, sy);
      }
      out.push({
        name: key,
        rect: [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)],
        worldY: [Math.round(box.min.y * 10) / 10, Math.round(box.max.y * 10) / 10],
        front,
      });
    }
    return out;
  },
  /** 屏幕点拾取：u, v 为 0..1 屏幕坐标，返回命中对象、材质与受光点积 */
  ray(list) {
    const rc = new THREE.Raycaster();
    const n = new THREE.Vector2();
    const sunVec = new THREE.Vector3();
    const wn = new THREE.Vector3();
    const nm = new THREE.Matrix3();
    const res = [];
    const owners = {
      island,
      cabin: cabin.group,
      dock,
      boat: boat.group,
      buoy: buoy.group,
      jetty: jetty.group,
      fire: campfire.group,
      plants: vegetation,
    };
    sunVec.copy(sun.position).sub(sunTarget.position).normalize();
    for (const [u, v] of list) {
      n.set(u * 2 - 1, -(v * 2 - 1));
      rc.setFromCamera(n, camera);
      const hits = rc
        .intersectObjects(scene.children, true)
        .filter((h) => h.object.visible && h.object.material);
      const h = hits[0];
      if (!h) {
        res.push({ uv: [u, v], hit: null });
        continue;
      }
      let o = h.object;
      let name = '';
      while (o) {
        if (o.name) {
          name = o.name;
          break;
        }
        o = o.parent;
      }
      let owner = '';
      for (const k of Object.keys(owners)) {
        const root = owners[k];
        if (!root) continue;
        for (let p = h.object; p; p = p.parent) {
          if (p === root) {
            owner = k;
            break;
          }
        }
        if (owner) break;
      }
      const m = h.object.material;
      let ndl = null;
      if (h.face) {
        nm.getNormalMatrix(h.object.matrixWorld);
        wn.copy(h.face.normal).applyNormalMatrix(nm).normalize();
        ndl = Math.round(wn.dot(sunVec) * 100) / 100;
      }
      res.push({
        uv: [u, v],
        hit: name || h.object.type,
        owner,
        mat: m.name || '',
        dist: Math.round(h.distance * 10) / 10,
        col: m.color ? m.color.getHexString() : null,
        emb: m.emissive ? m.emissive.getHexString() : null,
        embI: m.emissiveIntensity !== undefined ? Math.round(m.emissiveIntensity * 100) / 100 : null,
        ndl,
      });
    }
    return res;
  },
};
