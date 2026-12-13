/* 海屿·守灯 —— 玩法核心
 * 三天守塔：劈柴、捞箱、出海钓鱼、栈桥卖货换升级，风暴来前修亮山顶灯塔。
 * 本文件只管规则与调度：昼夜、体力/体温、任务、经济、钓鱼小游戏、结算与存档。
 * 视觉/输入/角色分别来自 world / input / player / camera / dressing / ui / audio。
 */
import * as THREE from 'three';
import { LAYOUT, groundHeight, shoreRadius, clamp, smoothstep } from '../islandShape.js';
import { evalSea } from '../waves.js';
import { formatClock } from '../env.js';
import { mulberry32 } from '../noise.js';
import { createAudio } from '../audio.js';
import { createInput } from './input.js';
import { createCameraRig } from './camera.js';
import { createPlayer } from './player.js';
import { createWorld } from './world.js';
import { createDressing } from './dressing.js';
import { createFloatText } from './floatText.js';
import { createUI } from './ui.js';
import { pickSpecies, rollSize, fishValue, createFishMesh } from './fish.js';
import { applyBuoyancy } from '../props.js';

const SAVE_KEY = 'haiyu.lamp.save.v2';
const DAY_START = 6.6;        // 6.0 开机时太阳还压在地平线下，第一屏是黑的；6.6 才够「清晨出海」
const DAY_END = 22.0;
const HOUR_RATE = 1 / 11.5;      // 一个白天约 184 秒
const STORM_RATE = 1 / 9.5;      // 风暴夜：22:00→06:00 共 8 小时 ≈ 76 秒
const TOTAL_DAYS = 3;
const WX_ZH = { clear: '晴', cloudy: '多云', rain: '雨', storm: '风暴' };
// 飘字锚点高度，相对玩家脚底 / 道具本体。floatText 的 depthTest 是**有意**开着的
// （见 floatText.js:109），字被屋梁、帽檐、道具挡住是本来的行为，不是渲染缺陷。
// 这个数只是把原先六处散写的 1.62 / 1.25 / 1.7 统一成一个锚点，**别指望它治遮挡**：
// 从 1.62 抬到 2.05 实测 occluded 没降（遮挡物挡在视线方向前面 0.4~1.0 单位，
// 竖着挪 0.43 绕不开），量法和结论见 docs/visual-baseline.md「抬锚点治不了遮挡」。
// 导出是给 tools/floatprobe.mjs 用的：探针必须测**上线的那个值**，不能自己抄一份。
export const FLOAT_Y = 2.05;

// 任务表：每天三条，prog 由 g.prog 里的同名计数驱动
const TASK_SET = [
  [
    { key: 'wood', zh: '拾 6 捆柴', need: 6 },
    { key: 'fish', zh: '钓 2 条鱼', need: 2 },
    { key: 'fire', zh: '入夜后点燃营火', need: 1 },
  ],
  [
    { key: 'sell', zh: '卖货进账 120 金', need: 120 },
    { key: 'crate', zh: '捞回 2 个漂流货箱', need: 2 },
    { key: 'part', zh: '找回 1 件灯塔零件', need: 1 },
  ],
  [
    { key: 'part', zh: '找齐 3 件灯塔零件', need: 3 },
    { key: 'install', zh: '在塔基装好 3 件零件', need: 3 },
    { key: 'storm', zh: '守到风暴过去', need: 1 },
  ],
];

const SHOP = [
  { id: 'basket', zh: '大渔篓', desc: '货舱 +3 格', cost: 110 },
  { id: 'axe', zh: '钢斧', desc: '每次劈柴多 1 捆', cost: 90 },
  { id: 'coat', zh: '油布外套', desc: '体温流失 -35%', cost: 130 },
  { id: 'sail', zh: '主帆', desc: '船速 +35%', cost: 150 },
  { id: 'lamp', zh: '雾灯', desc: '提灯更暖更亮', cost: 70 },
];

// 三件零件被海潮冲到岛的另一头，得摸黑找回来
const PART_ANCHORS = [
  { x: -12.6, z: -3.2 },
  { x: 3.4, z: -13.4 },
  { x: 12.2, z: 7.6 },
];

function nowMs() {
  return (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
}

function readSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || typeof d.day !== 'number' || d.day < 1 || d.day > TOTAL_DAYS) return null;
    return d;
  } catch (e) {
    return null;
  }
}

export function createGame(opt) {
  const scene = opt.scene;
  const camera = opt.camera;
  const S = opt.state;              //  showroom 的 { hour, weather, weatherKey, wind, ... }
  const fx = opt.fx;
  const ocean = opt.ocean;
  const boat = opt.boat;
  const jetty = opt.jetty;
  const rng = mulberry32(20260818);

  const input = createInput({ dom: opt.dom || undefined });
  const audio = createAudio();
  const world = createWorld({ boulders: opt.boulders, trees: opt.trees, seed: 4242 });
  scene.add(world.group);
  const dressing = createDressing({ quality: 'medium', max: 1500, seed: 99117 });
  scene.add(dressing.group);
  // 飘字：把「拿到了什么」钉回它发生的那个点，toast 在屏幕上方补不上的空间感
  const floats = createFloatText({ quality: 'medium' });
  scene.add(floats.group);
  const player = createPlayer({ scene, colliders: world.colliders });

  const rig = createCameraRig(camera, {
    yaw: -Math.PI * 0.5, pitch: 0.30, dist: 12.5, distMin: 5.0, distMax: 26,
  });

  const G = {
    mode: 'title',
    day: 1,
    coins: 0,
    wood: 4,
    hp: 100,
    warm: 100,
    cargo: [],
    cargoMax: 6,
    partsCarried: 0,
    partsInstalled: 0,
    upgrades: {},
    prog: {},
    earnedToday: 0,
    fishToday: 0,
    bestFish: null,
    storm: 0,
    stormDone: false,
    stormDawn: false,
    fire: 0,
    lampOn: false,
    downCount: 0,
    seenDay: 0,
  };

  const mv = { x: 0, y: 0 };
  const _v = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const _sea = { h: 0, gx: 0, gz: 0 };
  const _lamp = new THREE.Vector3();

  /* --------------------------- 零件重新藏好 --------------------------- */
  const parts = [];
  (function scatterParts() {
    const peak = world.peak;
    const slots = [];
    // 落点判定：要在干爽的岸上、不卡进任何碰撞体、不贴着灯塔、
    // 不在栈桥走廊里，并且和已放好的零件拉开距离（三个零件要跑三个方向）
    const score = (x, z, gap) => {
      const h = groundHeight(x, z);
      if (h < 0.75) return 0;
      if (blockedByCollider(x, z, 1.4)) return 0;
      if (Math.hypot(x - peak.x, z - peak.z) < 4.6) return 0;
      if (z > 8 && Math.abs(x - LAYOUT.dock.x) < 5.5) return 0;
      for (let j = 0; j < parts.length; j++) {
        if (Math.hypot(parts[j].x - x, parts[j].z - z) < gap) return 0;
      }
      return h;
    };
    for (let i = 0; i < PART_ANCHORS.length; i++) {
      const a = PART_ANCHORS[i];
      let bx = a.x;
      let bz = a.z;
      let best = -1;
      // 螺旋外扩：先试严格间距，找不到就放宽，最后一定能落在岸上
      for (let pass = 0; pass < 2 && best <= 0; pass++) {
        const gap = pass ? 4.0 : 7.5;
        for (let k = 0; k < 160; k++) {
          const ang = i * 1.9 + k * 2.399;
          const rr = 0.5 + k * 0.14;
          const x = a.x + Math.cos(ang) * rr;
          const z = a.z + Math.sin(ang) * rr;
          const s = score(x, z, gap);
          if (s > best) {
            best = s;
            bx = x;
            bz = z;
          }
          if (s > 0 && rr > 1.8) break; // 离锚点稍远一点再落位，别贴着房子
        }
      }
      const y = groundHeight(bx, bz);
      parts.push({ x: bx, y, z: bz, taken: false, i });
      slots.push({ x: bx - peak.x, y: y + 0.6 - peak.y, z: bz - peak.z, ry: i * 1.7 });
    }
    world.lighthouse.layoutParts(slots);
    G.slots = slots;
  })();

  function blockedByCollider(x, z, pad) {
    const cs = world.colliders;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      if (Math.hypot(c.x - x, c.z - z) < c.r + pad) return true;
    }
    return false;
  }

  function hideLooseParts() {
    const ps = world.lighthouse.parts;
    if (!ps) return;
    for (let i = 0; i < ps.length; i++) {
      ps[i].visible = !(parts[i] && parts[i].taken);
    }
  }

  /* ------------------------------ 存档 ------------------------------ */
  function save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        day: G.day, coins: G.coins, wood: G.wood, upgrades: G.upgrades,
        partsInstalled: G.partsInstalled, hp: Math.round(G.hp),
      }));
    } catch (e) { /* 隐私模式：忽略 */ }
  }

  function applySave(d) {
    G.day = d.day;
    G.coins = d.coins | 0;
    G.wood = Math.max(0, d.wood | 0);
    G.upgrades = d.upgrades || {};
    G.partsInstalled = clamp(d.partsInstalled | 0, 0, 3);
    G.hp = 100;
    G.warm = 100;
    world.installPart(G.partsInstalled);
    hideLooseParts();
  }

  function wipeSave() {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* 忽略 */ }
  }

  /* ------------------------------ UI ------------------------------ */
  const handlers = {
    start(fresh) {
      audio.resume();
      audio.sfx('uiTap');
      if (fresh) wipeSave();
      const d = fresh ? null : readSave();
      resetRun();
      if (d) applySave(d);
      startDay(G.day, true);
    },
    resume() { audio.sfx('uiBack'); setMode('play'); },
    toTitle() {
      audio.sfx('uiBack');
      save();
      toTitle();
    },
    quality(lvl) { setQuality(lvl); },
    sound(on) {
      audio.setEnabled(on !== false);
      audio.sfx('uiTap');
    },
    uiTap() { audio.sfx('uiTap'); },
    buy(id) { buy(id); },
    sellAll() { sellCargo(); },
    nextDay() { audio.sfx('wake'); beginNextDay(); },
    restart() {
      audio.sfx('uiTap');
      wipeSave();
      resetRun();
      startDay(1, true);
    },
    continueAfterDown() {
      audio.sfx('wake');
      revive();
    },
  };

  const U = createUI({ handlers });
  U.setTouch(input.isTouch);
  document.body.classList.add('play-mode');

  // 触屏按钮 / 悬浮球
  input.bindButton(U.pads.padAction, 'action');
  input.bindButton(U.pads.padUse, 'interact');
  input.bindButton(U.pads.padLamp, 'lamp');
  input.bindButton(U.pads.padSprint, 'sprint');
  input.bindButton(U.pads.fabPause, 'pause');
  input.bindButton(U.pads.fabBag, 'help');

  /* --------------------------- 小工具 --------------------------- */
  // 内部模式名 → U.screens 的屏幕键。对不上就会弹一层空幕布：
  // 暂停在手机上按下去什么都看不见，等于卡死。
  const SCREEN_OF = { summary: 'sum', paused: 'pause' };

  function setMode(m) {
    const wasTitle = G.mode === 'title';
    G.mode = m;
    // 展厅里灯塔是常亮的（先让玩家看见目标长什么样），离开标题页必须收回，
    // 否则正式流程一开局灯塔就满功率亮着，装零件的进度感全没了。
    if (wasTitle && m !== 'title' && world.lighthouse && world.lighthouse.setShowcase) {
      world.lighthouse.setShowcase(0);
    }
    const playing = m === 'play';
    input.setEnabled(playing);
    U.setHudVisible(playing || m === 'help');
    if (playing) {
      U.hideAll();
      audio.setLowPass(1);
    } else {
      const scr = SCREEN_OF[m] || m;
      if (U.screens[scr]) U.show(scr); else U.hideAll();
      audio.setLowPass(m === 'help' ? 0.75 : 0.3);
    }
  }

  function toast(t, kind) { U.toast(t, kind); }

  function bump(key, n) {
    G.prog[key] = (G.prog[key] || 0) + (n === undefined ? 1 : n);
  }

  function has(id) { return !!G.upgrades[id]; }

  function dayIndex() { return clamp(G.day - 1, 0, TASK_SET.length - 1); }

  function tasksNow() {
    const list = TASK_SET[dayIndex()];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      let v = G.prog[t.key] || 0;
      if (t.key === 'install') v = G.partsInstalled;
      if (t.key === 'part') v = G.partsInstalled + G.partsCarried;
      out.push({ zh: t.zh, prog: clamp(v, 0, t.need * 2), done: v >= t.need });
    }
    return out;
  }

  let uiAcc = 0;
  function syncUI(force) {
    uiAcc = 0;
    const hh = ((S.hour % 24) + 24) % 24;
    const phase = hh < 5.6 ? '夜' : hh < 7.6 ? '清晨' : hh < 11.5 ? '上午'
      : hh < 14.5 ? '正午' : hh < 17.6 ? '下午' : hh < 19.6 ? '黄昏' : hh < 21 ? '傍晚' : '夜';
    U.setClock(G.day, formatClock(hh), WX_ZH[G.storm > 0.5 ? 'storm' : S.weatherKey] || '晴', phase);
    U.setRes({
      coins: G.coins, wood: G.wood, cargo: G.cargo.length,
      cargoMax: G.cargoMax, parts: G.partsInstalled,
    });
    U.setBar('hp', G.hp / 100, Math.round(G.hp) + '');
    U.setBar('warm', G.warm / 100, Math.round(G.warm) + '°');
    U.setTasks(tasksNow());
    if (force) hintNow(true);
  }

  const hintState = { text: '', key: '' };
  function setHint(text, key) {
    const a = text || '';
    const b = input.isTouch ? '' : (key || ''); // 触屏上没有按键图标可提示
    if (a === hintState.text && b === hintState.key) return;
    hintState.text = a;
    hintState.key = b;
    U.setHint(a, b);
  }

  function hintNow() { /* 交互提示每帧自行刷新，这里只留给强制刷新用 */ }

  /* ------------------------- 天候与日子 ------------------------- */
  let wxKey = 'clear';
  let windTarget = 0.85;

  /* 环境层去抖。setLayer 内部走 rampTo(0.9s)：先 cancelAndHold 再起新斜坡，
     所以每帧无脑重下会把渐变永远掐在半路（有效响应退化成指数逼近），还把
     automation 事件刷满图。死区 0.02 让一次天候切换只产生几件事件，手感不变。 */
  const layerLast = {};
  function setLayerIf(name, v) {
    if (!audio.setLayer) return;
    const prev = layerLast[name];
    if (prev === undefined || Math.abs(v - prev) > 0.02) {
      layerLast[name] = v;
      audio.setLayer(name, v);
    }
  }

  function setWeather(key, force) {
    if (key === wxKey && !force) return;
    wxKey = key;
    S.weatherKey = key;
    // 风暴之夜玩法上仍算「雨」，但画面走 storm 那档：雨更大，雾更薄，曝光抬一点，
    // 不然月亮光被 rain 的 dim 一压就全黑了，玩家找不到灯塔。
    const vis = key === 'rain' && G.storm > 0 ? 'storm' : key;
    S.weather = (opt.WEATHER && (opt.WEATHER[vis] || opt.WEATHER[key])) || S.weather;
    if (fx && fx.setRain) fx.setRain(S.weather && S.weather.rain ? S.weather.rain : 0);
  }

  function scheduleWeather(hh) {
    if (G.storm > 0) { setWeather('rain'); return; }
    if (G.day === 1) setWeather(hh > 15.5 ? 'cloudy' : 'clear');
    else if (G.day === 2) setWeather(hh > 9.5 && hh < 19 ? 'rain' : 'cloudy');
    else setWeather(hh > 12 ? 'rain' : 'cloudy');
  }

  function windFor(hh) {
    const base = 0.68 + G.day * 0.16;
    const gust = Math.sin(G.t * 0.06) * 0.14 + Math.sin(G.t * 0.021 + 1.4) * 0.08;
    const rain = wxKey === 'rain' ? 0.34 : wxKey === 'cloudy' ? 0.12 : 0;
    return clamp(base + gust + rain + G.storm * 1.05, 0.3, 2.0);
  }

  function resetRun() {
    G.day = 1;
    G.coins = 0;
    G.wood = 4;
    G.hp = 100;
    G.warm = 100;
    G.cargo.length = 0;
    G.cargoMax = 6;
    G.partsCarried = 0;
    G.partsInstalled = 0;
    G.upgrades = {};
    G.prog = {};
    G.earnedToday = 0;
    G.fishToday = 0;
    G.bestFish = null;
    G.storm = 0;
    G.stormDone = false;
    G.stormDawn = false;
    G.fire = 0;
    G.lampOn = false;
    G.lampFuel = 0;
    G.downCount = 0;
    G.t = 0;
    for (let i = 0; i < parts.length; i++) { parts[i].taken = false; }
    vessel.pos.set(LAYOUT.boat.x, 0, LAYOUT.boat.z);
    vessel.heading = Math.PI;
    vessel.speed = 0;
    world.installPart(0);
    world.lighthouse.layoutParts(G.slots);
    hideLooseParts();
    if (player.mode === 'boat') player.leaveBoat();
    rod.state = 'idle';
    U.fishClose();
  }

  function startDay(n, first) {
    G.day = n;
    G.seenDay = n;
    G.earnedToday = 0;
    G.fishToday = 0;
    G.prog = {};
    S.hour = DAY_START;
    S.wind = windTarget = 0.75;
    setWeather('clear', true);
    const seed = 7717 + n * 131;
    world.spawnPiles(5 + n, seed);
    world.spawnCrates(5 + n * 2, 4409 + n * 97);
    player.teleport(LAYOUT.cabin.x + 0.4, LAYOUT.cabin.z + 4.0, Math.PI);
    player.setVisible(true);
    rig.snap(player.pos);
    rig.yaw = 0; // 机位回到南侧，正对小屋与山坡
    rig.pitch = 0.26;
    bellDusk = 0;
    bellNight = 0;
    warnTimer = 4;
    setHint('', '');
    setMode('play');
    audio.setStorm(0);
    syncUI(true);
    toast(first ? '第 1 天 · 风暴三天后过境' : `第 ${n} 天 · 醒了`, 'gold');
    if (n === TOTAL_DAYS) toast('天在变暗——今晚有风暴', 'bad');
  }

  function beginNextDay() {
    // 风暴简报已经点过一次了：再点就是「开始熬夜」，不能又回简报
    if (G.storm > 0) { setMode('play'); return; }
    if (G.day >= TOTAL_DAYS) { triggerStorm(); return; }
    startDay(G.day + 1, false);
  }

  function dayStars() {
    const list = TASK_SET[dayIndex()];
    const t = tasksNow();
    let s = 0;
    let done = 0;
    for (let i = 0; i < t.length; i++) if (t[i].done) done++;
    if (done >= 2) s = 1;
    if (done >= list.length) s = 2;
    if (done >= list.length && (G.earnedToday >= 150 || G.partsInstalled > 0)) s = 3;
    return s;
  }

  function doSummary() {
    // 第三晚不弹两次结算，直接把今天的账并进风暴简报
    if (G.day >= TOTAL_DAYS) { triggerStorm(); return; }
    const stars = dayStars();
    U.buildSummary({
      day: G.day,
      stars,
      rows: [
        ['今日进账', `${Math.round(G.earnedToday)} 金`],
        ['钓上来的', `${G.fishToday} 条`],
        ['柴堆', `${G.wood} 捆`],
        ['灯塔零件', `${G.partsInstalled} / 3`],
      ],
      note: stars >= 2
        ? '火没灭，货没白跑。岛还撑得住。'
        : '今天有点散。风暴不看人情，明天把柴备足。',
    }, G.day >= TOTAL_DAYS);
    setMode('summary');
    save();
    audio.sfx(G.day >= TOTAL_DAYS ? 'bellDusk' : 'sleep');
  }

  function triggerStorm() {
    G.storm = 0.001;
    G.stormDawn = false;
    S.hour = DAY_END;
    setWeather('rain', true);
    U.buildSummary({
      day: G.day,
      stars: dayStars(),
      rows: [
        ['今日进账', `${Math.round(G.earnedToday)} 金`],
        ['风向', '东北偏北 · 持续加强'],
        ['浪高', '涨到栈桥第二级'],
        ['灯塔零件', `${G.partsInstalled} / 3`],
      ],
      note: '云层压到屋顶上了。把三件零件装上去，或者守着营火熬到六点。',
    }, true);
    setMode('summary');
    save();
    audio.setStorm(1);
    audio.sfx('gust');
  }

  function endGame(win) {
    G.won = !!win;
    U.buildEnd(!!win, {
      rows: [
        ['撑过', `${G.day} 天`],
        ['存款', `${G.coins} 金`],
        ['鱼获纪录', G.bestFish ? `${G.bestFish.zh} ${G.bestFish.len}` : '—'],
        ['灯塔', G.partsInstalled >= 3 ? '已点亮' : '还是黑的'],
      ],
      note: win
        ? (G.partsInstalled >= 3 ? '光扫过水面，船就知道家在哪儿。' : '你没让塔灭，岛也记住了你。')
        : '潮水把人推回沙滩，明天照旧。',
    });
    setMode('end');
    save();
    audio.sfx(win ? 'win' : 'lose');
  }

  function toTitle() {
    G.mode = 'title';
    input.setEnabled(false);
    U.buildTitle(readSave());
    U.show('title');
    U.setHudVisible(false);
    player.setVisible(false);
    audio.setStorm(0);
    audio.setLowPass(0.6);
  }

  function doDown() {
    G.hp = 0;
    G.downCount++;
    const lost = Math.round(G.coins * 0.2);
    G.coins -= lost;
    rig.shake(0.9);
    audio.sfx('hurt');
    dressing.splash(_v.copy(player.pos), 1.6);
    U.buildEnd(false, {
      rows: [
        ['原因', G.warm < 20 ? '体温过低' : '力竭'],
        ['被浪卷走', `${lost} 金`],
        ['第', `${G.day} 天`],
      ],
      note: '醒来时躺在小屋门口。潮水把一半家当送走了。',
    });
    setMode('end');
    G.pendingRevive = true;
  }

  function revive() {
    G.pendingRevive = false;
    G.hp = 60;
    G.warm = 55;
    player.teleport(LAYOUT.cabin.x + 0.6, LAYOUT.cabin.z + 3.4, Math.PI);
    rig.snap(player.pos);
    rig.yaw = 0; // 机位回到南侧，正对小屋与山坡
    rig.pitch = 0.26;
    setMode('play');
    audio.sfx('heal');
    toast('在小屋门口缓过来了', 'good');
  }

  /* ---------------------------- 商店 ---------------------------- */
  function shopItems() {
    const out = [];
    for (let i = 0; i < SHOP.length; i++) {
      const s = SHOP[i];
      out.push({
        id: s.id, zh: s.zh, desc: s.desc, cost: s.cost,
        owned: has(s.id), afford: G.coins >= s.cost,
      });
    }
    return out;
  }

  function openShop() {
    U.buildShop(shopItems(), G.coins);
    setMode('shop');
    audio.sfx('uiOpen');
  }

  function buy(id) {
    const s = SHOP.find((x) => x.id === id);
    if (!s || has(id)) return;
    if (G.coins < s.cost) { audio.sfx('uiBack'); return; }
    G.coins -= s.cost;
    G.upgrades[id] = 1;
    if (id === 'basket') G.cargoMax += 3;
    if (id === 'sail') vessel.maxSpeed = 9.3;
    audio.sfx('coin', { vol: 0.9 });
    toast(`买下 ${s.zh}`, 'gold');
    U.buildShop(shopItems(), G.coins);
    save();
  }

  function sellCargo() {
    if (!G.cargo.length) { audio.sfx('uiBack'); toast('货舱是空的', 'bad'); return; }
    let sum = 0;
    for (let i = 0; i < G.cargo.length; i++) sum += G.cargo[i].value;
    sum = Math.round(sum);
    G.cargo.length = 0;
    G.coins += sum;
    G.earnedToday += sum;
    bump('sell', sum);
    audio.sfx('coin');
    dressing.spark(_v.set(LAYOUT.dock.x - 2.45, LAYOUT.dock.deckY + 1.2, LAYOUT.dock.z0 + 1.1), 1.1);
    floats.pop(`+${sum} 金`, _v.set(LAYOUT.dock.x - 2.45, LAYOUT.dock.deckY + FLOAT_Y, LAYOUT.dock.z0 + 1.1), { kind: 'gold', size: 1.15 });
    toast(`卖了 ${sum} 金`, 'gold');
    U.buildShop(shopItems(), G.coins);
  }

  /* ---------------------------- 交互 ---------------------------- */
  function onDock(x, z) {
    const d = LAYOUT.dock;
    return z > d.z0 - 1.4 && z < d.z1 + 1.2 && Math.abs(x - d.x) < d.width * 0.5 + 1.2;
  }

  function feedFire() {
    if (G.wood < 2) { audio.sfx('uiBack'); toast('柴不够，去林子里拾', 'bad'); return; }
    G.wood -= 2;
    G.fire = clamp(G.fire + 0.8, 0, 1.6);
    audio.sfx('place');
    const c = LAYOUT.campfire;
    dressing.spark(_v.set(c.x, groundHeight(c.x, c.z) + 0.7, c.z), 1.2);
    dressing.puff(_v.set(c.x, groundHeight(c.x, c.z) + 1.1, c.z), 1.1);
  }

  function chop(pile, idx) {
    const c = world.piles[idx];
    player.setBusy('lift', 0.72, () => {
      const got = (world.takePile(idx) || 2) + (has('axe') ? 1 : 0);
      G.wood += got;
      bump('wood', got);
      G.hp -= 3.2;
      audio.sfx('step', { rate: 0.7, vol: 0.8 });
      audio.sfx('pickup');
      dressing.puff(_v.copy(player.pos).setY(player.pos.y + 0.5), 0.9);
      floats.pop(`+${got} 柴`, _v.copy(player.pos).setY(player.pos.y + FLOAT_Y), { kind: 'good' });
      toast(`+${got} 柴`, 'good');
    });
    audio.sfx('reel', { rate: 1.6, vol: 0.5 });
  }

  function salvage(ci) {
    player.setBusy('lift', 0.8, () => {
      const val = world.takeCrate(ci) || 12;
      G.coins += val;
      G.earnedToday += val;
      bump('crate', 1);
      bump('sell', val);
      audio.sfx('pickup');
      dressing.ring(_v.copy(player.pos), 1.8, 0.7);
      floats.pop(`+${val} 金`, _v.copy(player.pos).setY(player.pos.y + FLOAT_Y), { kind: 'gold' });
      toast(`货箱里是干货 +${val} 金`, 'gold');
    });
    audio.sfx('hullHit', { vol: 0.6 });
  }

  function grabPart(i) {
    parts[i].taken = true;
    G.partsCarried++;
    world.lighthouse.parts[i].visible = false;
    audio.sfx('star');
    dressing.ring(_v.set(parts[i].x, parts[i].y + 0.2, parts[i].z), 2.2, 0.9, {});
    dressing.spark(_v.set(parts[i].x, parts[i].y + 0.9, parts[i].z), 1.4);
    floats.pop('+1 件', _v.set(parts[i].x, parts[i].y + FLOAT_Y, parts[i].z), { kind: 'gold', size: 1.15 });
    toast(`找到零件 · 还差 ${3 - G.partsInstalled - G.partsCarried} 件`, 'gold');
    rig.shake(0.18);
  }

  function installOne() {
    const n = G.partsInstalled + 1;
    G.partsInstalled = n;
    G.partsCarried--;
    world.installPart(n);
    world.lighthouse.layoutParts(G.slots);
    hideLooseParts();
    G.prog.install = n;
    audio.sfx('repair');
    rig.shake(0.42);
    dressing.spark(_v.set(world.peak.x, world.peak.y + 2.0, world.peak.z), 1.8);
    if (n >= 3) {
      world.lighthouse.setLamp(1);
      toast('灯塔亮了', 'gold');
      endGame(true);
    } else {
      floats.pop('+1 件', _v.copy(player.pos).setY(player.pos.y + FLOAT_Y), { kind: 'good' });
      toast(`装好第 ${n} 件`, 'good');
      save();
    }
  }

  /* ---------------------------- 钓鱼 ---------------------------- */
  const rod = {
    state: 'idle', t: 0, wait: 2, spot: null, tier: 0, fight: 0,
    zoneC: 0.5, zoneW: 0.3, mark: 0.5, mdir: 1, zdir: 1, mspeed: 0.8,
    hits: 0, need: 1, tension: 0, limit: 9.5, species: null, size: 0, value: 0,
  };

  function fishingSpot() {
    const s = world.nearestSpot(player.pos, 6.4);
    if (s) return s;
    if (player.mode === 'boat') {
      // 没靠浮标时按离岸距离给档：越远越深
      const r = Math.hypot(vessel.pos.x, vessel.pos.z);
      const sr = shoreRadius(Math.atan2(vessel.pos.z, vessel.pos.x));
      const off = r - sr;
      return { tier: off > 20 ? 2 : off > 11 ? 1 : 0, x: vessel.pos.x, z: vessel.pos.z, wild: true };
    }
    if (player.depth > 0.3) return { tier: 0, x: player.pos.x, z: player.pos.z, wild: true };
    if (onDock(player.pos.x, player.pos.z)) return { tier: 0, x: LAYOUT.dock.x + 1.8, z: player.pos.z, wild: true };
    return null;
  }

  function cast() {
    const s = fishingSpot();
    if (!s) return false;
    rod.spot = s;
    rod.tier = s.tier | 0;
    rod.state = 'cast';
    rod.t = 0;
    player.setBusy('cast', 0.86, () => {
      rod.state = 'wait';
      rod.t = 0;
      rod.wait = 1.1 + rng() * 2.4;
      audio.sfx('cast');
      const sea = evalSea(s.x, s.z, G.t, S.wind);
      dressing.ripple(_v.set(s.x, sea.h + 0.05, s.z), 0.35, 1.5);
    });
    return true;
  }

  function beginReel() {
    const f = 0.22 + rod.tier * 0.22 + rng() * 0.16;
    rod.fight = clamp(f, 0.15, 0.95);
    rod.zoneW = 0.34 - rod.fight * 0.16;
    rod.need = 1 + Math.floor(rod.fight * 2.2);
    rod.hits = 0;
    rod.tension = 0.16;
    rod.t = 0;
    rod.limit = 9.5;
    rod.mark = 0.2 + rng() * 0.6;
    rod.mdir = rng() < 0.5 ? -1 : 1;
    rod.zoneC = 0.5;
    rod.mspeed = 0.52 + rod.fight * 0.85;
    rod.state = 'reel';
    const tierZh = ['浅湾', '近礁', '深水', '外海'][clamp(rod.tier, 0, 3)];
    U.fishOpen(tierZh, rod.need, '盯住亮区，按空格收线');
    audio.sfx('uiOpen', { vol: 0.5 });
  }

  function endFishing(msg, kind, sfxName) {
    rod.state = 'idle';
    U.fishClose();
    if (msg) toast(msg, kind || 'bad');
    if (sfxName) audio.sfx(sfxName);
  }

  function landFish() {
    const hh = ((S.hour % 24) + 24) % 24;
    const sp = pickSpecies(hh, wxKey, rng, rod.tier);
    const size = rollSize(sp, rng, rod.tier * 0.07);
    const value = Math.round(fishValue(sp, size, rod.tier * 0.12));
    player.setBusy('lift', 0.55, () => {});
    if (G.cargo.length >= G.cargoMax) {
      endFishing(`${sp.zh} 太大了，货舱塞不下`, 'bad', 'release');
    } else {
      G.cargo.push({ key: sp.key, zh: sp.zh, value, size });
      G.fishToday++;
      bump('fish', 1);
      if (!G.bestFish || value > G.bestFish.value) {
        G.bestFish = { zh: sp.zh, len: (size * 100).toFixed(0) + ' cm', value };
      }
      endFishing(`${sp.zh} · ${size.toFixed(2)} m · 值 ${value} 金`, 'gold', 'catch');
      popFish(sp, size);
      floats.pop(`+${value} 金`, _v.copy(player.pos).setY(player.pos.y + FLOAT_Y), { kind: 'gold' });
    }
    const s = rod.spot || { x: player.pos.x, z: player.pos.z };
    dressing.splash(_v.set(s.x, evalSea(s.x, s.z, G.t, S.wind).h, s.z), 1.5);
    dressing.ring(_v.set(s.x, evalSea(s.x, s.z, G.t, S.wind).h + 0.04, s.z), 2.4, 0.9);
    rig.shake(0.22);
  }

  let showFish = null;
  function popFish(sp, size) {
    try {
      const m = createFishMesh(sp, size);
      scene.add(m);
      showFish = { m, t: 0 };
    } catch (e) { /* 装饰物，失败就算了 */ }
  }

  function stepFishing(dt, actPressed) {
    if (rod.state === 'idle') return;
    rod.t += dt;
    if (rod.state === 'cast') return;
    if (rod.state === 'wait') {
      setHint('浮标在动……盯紧', '');
      if (rod.t >= rod.wait) {
        rod.state = 'bite';
        rod.t = 0;
        audio.sfx('hook');
        const s = rod.spot || { x: player.pos.x, z: player.pos.z };
        dressing.splash(_v.set(s.x, evalSea(s.x, s.z, G.t, S.wind).h, s.z), 1.0);
        rig.shake(0.16);
        toast('咬钩了！', 'gold');
      }
      return;
    }
    if (rod.state === 'bite') {
      setHint('咬钩了 · 空格收线', input.isTouch ? '' : 'SPACE');
      if (actPressed) { beginReel(); return; }
      if (rod.t > 0.95) endFishing('手慢了，鱼吐钩走了', 'bad', 'release');
      return;
    }
    // reel
    const half = rod.zoneW * 0.5;
    rod.mark += rod.mdir * rod.mspeed * dt;
    if (rod.mark < 0.03) { rod.mark = 0.03; rod.mdir = 1; }
    else if (rod.mark > 0.97) { rod.mark = 0.97; rod.mdir = -1; }
    const zsp = 0.2 + rod.fight * 0.62 + rod.hits * 0.05;
    rod.zoneC += rod.zdir * zsp * dt;
    if (rod.zoneC < half + 0.03) { rod.zoneC = half + 0.03; rod.zdir = 1; }
    else if (rod.zoneC > 0.97 - half) { rod.zoneC = 0.97 - half; rod.zdir = -1; }
    rod.tension = clamp(rod.tension - dt * 0.06, 0, 1);
    if (actPressed) {
      const ok = Math.abs(rod.mark - rod.zoneC) < half;
      U.fishHit(ok);
      if (ok) {
        rod.hits++;
        rod.mspeed *= 1.13;
        rod.tension = clamp(rod.tension - 0.14, 0, 1);
        audio.sfx('reel');
        dressing.puff(_v.copy(player.pos).setY(player.pos.y + 1.1), 0.5);
        if (rod.hits >= rod.need) { landFish(); return; }
      } else {
        rod.tension = clamp(rod.tension + 0.3 - rod.fight * 0.04, 0, 1);
        rod.mspeed *= 1.04;
        audio.sfx('uiBack', { vol: 0.55 });
        rig.shake(0.12);
      }
    }
    U.fishUpdate(rod.zoneC, rod.zoneW, rod.mark, rod.hits, rod.need, rod.tension);
    if (rod.tension >= 1) { endFishing('线绷断了', 'bad', 'lose'); return; }
    if (rod.t > rod.limit) { endFishing('鱼脱钩了', 'bad', 'release'); }
  }

  /* ------------------------ 体温 / 体力 ------------------------ */
  let warnTimer = 3;
  let stepSfxTimer = 0;

  function stepLife(dt, night) {
    const p = player;
    const inWater = p.depth > 0.5;
    let cold = night * (0.8 + G.storm * 2.3);
    if (wxKey === 'rain') cold += 0.5 + G.storm * 0.9;
    if (inWater) cold += 1.3;
    const coatK = has('coat') ? 0.65 : 1;
    G.warm -= cold * 1.75 * dt * coatK;

    let gain = 0;
    if (G.fire > 0.03) {
      const fd = Math.hypot(p.pos.x - LAYOUT.campfire.x, p.pos.z - LAYOUT.campfire.z);
      if (fd < 6.2) gain = Math.max(gain, 16 * G.fire * (1 - fd / 6.2));
    }
    const cd = Math.hypot(p.pos.x - LAYOUT.cabin.x, p.pos.z - LAYOUT.cabin.z);
    if (cd < 4.4) gain = Math.max(gain, 7.5);
    if (G.lampOn) gain = Math.max(gain, 3.0 + (has('lamp') ? 3.4 : 0));
    G.warm = clamp(G.warm + gain * dt, 0, 100);

    if (G.warm < 20) G.hp -= (20 - G.warm) * (0.09 + G.storm * 0.05) * dt;
    else if (G.warm > 55 && !inWater) G.hp = Math.min(100, G.hp + 1.3 * dt);

    const moving = Math.hypot(p.vel.x, p.vel.z) > 1.2;
    if (p.sprinting) G.hp -= 3.0 * dt;
    else if (inWater) G.hp -= 1.05 * dt;
    else if (!moving && G.warm > 40) G.hp = Math.min(100, G.hp + 2.4 * dt);

    warnTimer -= dt;
    if (warnTimer <= 0 && (G.hp < 22 || G.warm < 22)) {
      warnTimer = 5.0;
      audio.sfx('lowWarn');
      toast(G.warm < 22 ? '指尖没知觉了——去火边' : '喘不上气——停下歇会儿', 'bad');
    }
    if (G.hp <= 0 && G.mode === 'play') doDown();
  }

  function toggleLamp() {
    if (G.lampOn) {
      G.lampOn = false;
      audio.sfx('uiTap', { vol: 0.6 });
      return;
    }
    if (G.lampFuel <= 0.5) {
      if (G.wood < 1) { audio.sfx('uiBack'); toast('没柴，点不着灯', 'bad'); return; }
      G.wood -= 1;
      G.lampFuel = 100;
      audio.sfx('place', { vol: 0.6 });
    }
    G.lampOn = true;
    audio.sfx('uiTap');
  }

  function stepLamp(dt) {
    if (G.lampOn) {
      G.lampFuel -= dt * 1.25;
      if (G.lampFuel <= 0) {
        G.lampFuel = 0;
        G.lampOn = false;
        toast('提灯灭了', 'bad');
        audio.sfx('uiBack');
      }
    }
    if (player.keeper && player.keeper.setLampOn) player.keeper.setLampOn(G.lampOn ? 1 : 0);
  }

  /* ---------------------------- 船 ---------------------------- */
  const vessel = {
    pos: new THREE.Vector3(LAYOUT.boat.x, 0, LAYOUT.boat.z),
    heading: Math.PI, speed: 0, maxSpeed: 6.9, lean: 0, bank: 0,
  };

  function stepBoatVisual(dt, time) {
    boat.group.position.set(vessel.pos.x, 0, vessel.pos.z);
    boat.group.rotation.y = vessel.heading;
    boat.boat.rotation.y = 0;
    applyBuoyancy(boat.boat, vessel.pos.x, vessel.pos.z, time, S.wind, 1);
    if (player.mode === 'boat') {
      dressing.wake(_v.set(
        vessel.pos.x - Math.sin(vessel.heading) * 1.5,
        evalSea(vessel.pos.x, vessel.pos.z, time, S.wind).h,
        vessel.pos.z - Math.cos(vessel.heading) * 1.5
      ), vessel.heading, Math.abs(vessel.speed) * 0.22, dt);
    }
    if (has('sail')) vessel.maxSpeed = 9.3;
  }

  /* ------------------------- 交互调度 ------------------------- */
  let bellDusk = 0;
  let bellNight = 0;

  function interact() {
    const p = player;
    if (p.mode === 'boat') {
      if (G.storm > 0) { toast('风暴里不能下船', 'bad'); audio.sfx('uiBack'); return; }
      const dep = -groundHeight(vessel.pos.x, vessel.pos.z);
      // 深水区别往海里跳：这颗按键改成下竿，外海鱼只有开船才够得着
      if (dep > 1.6) { cast(); return; }
      player.leaveBoat();
      audio.sfx('step');
      dressing.splash(_v.copy(p.pos), 0.9);
      return;
    }
    // 塔基装零件
    if (G.partsCarried > 0 && dist2(p.pos, world.peak) < 5.2 * 5.2) { installOne(); return; }
    // 栈桥卖货
    if (dist2(p.pos, _v2.set(world.sellPos.x, p.pos.y, world.sellPos.z)) < 3.4 * 3.4) { openShop(); return; }
    // 营火添柴
    const cf = LAYOUT.campfire;
    if (Math.hypot(p.pos.x - cf.x, p.pos.z - cf.z) < 3.0) { feedFire(); return; }
    // 劈柴
    const pi = world.nearestPile(p.pos, 2.6);
    if (pi >= 0) { chop(world.piles[pi], pi); return; }
    // 捞箱
    const ci = world.nearestCrate(p.pos, 3.2);
    if (ci >= 0) { salvage(ci); return; }
    // 上船
    if (dist2(p.pos, vessel.pos) < 3.0 * 3.0) {
      player.boardBoat(vessel);
      followBehind(vessel.heading, 6, 1);
      audio.sfx('boatCreak');
      return;
    }
    // 钓鱼
    cast();
  }

  function dist2(a, b) {
    const dx = a.x - b.x;
    const dz = a.z - b.z;
    return dx * dx + dz * dz;
  }

  function wrapAngle(a) {
    const t = Math.PI * 2;
    a %= t;
    return a > Math.PI ? a - t : a < -Math.PI ? a + t : a;
  }

  // 镜头跟在前进方向的反侧：机位偏移是 (sin yaw, cos yaw)，
  // 所以目标 yaw = 朝向 + π（rig.followYaw 会算成 -朝向，画面左右反，别用）
  function followBehind(heading, strength, dt) {
    const d = wrapAngle(heading + Math.PI - rig.yaw);
    rig.yaw += d * (1 - Math.exp(-strength * dt));
  }

  function updateHint() {
    const p = player;
    if (rod.state !== 'idle' || p.busy) return;
    if (p.mode === 'boat') {
      const dep = -groundHeight(vessel.pos.x, vessel.pos.z);
      setHint(dep > 1.6 ? '在外海下竿' : '下船靠岸', input.isTouch ? '' : 'E');
      return;
    }
    if (G.partsCarried > 0 && dist2(p.pos, world.peak) < 5.2 * 5.2) { setHint('装零件', '空格'); return; }
    if (dist2(p.pos, _v2.set(world.sellPos.x, p.pos.y, world.sellPos.z)) < 3.4 * 3.4) { setHint('卖货 · 商店', 'E'); return; }
    const cf = LAYOUT.campfire;
    if (Math.hypot(p.pos.x - cf.x, p.pos.z - cf.z) < 3.0) {
      setHint(G.wood >= 2 ? '给营火添柴（-2 柴）' : '柴不够，先去拾柴', '空格');
      return;
    }
    const pi = world.nearestPile(p.pos, 2.6);
    if (pi >= 0) { setHint('劈柴', '空格'); return; }
    const ci = world.nearestCrate(p.pos, 3.2);
    if (ci >= 0) { setHint('捞货箱', '空格'); return; }
    if (dist2(p.pos, vessel.pos) < 3.0 * 3.0) { setHint('上船', 'E'); return; }
    // 零件在附近就提示方向
    let np = -1;
    let nd = 9.0 * 9.0;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].taken) continue;
      const d = dist2(p.pos, parts[i]);
      if (d < nd) { nd = d; np = i; }
    }
    if (np >= 0) { setHint('零件就在这附近', ''); return; }
    if (fishingSpot()) { setHint('钓鱼', '空格'); return; }
    setHint('', '');
  }

  /* ---------------------------- 主循环 ---------------------------- */
  let quality = 'mid';
  let lastStepSfx = -1;

  const pctx = {
    time: 0,
    wind: 1,
    sprint: false,
    canRun: true,
    brake: false,
    onStep(pos, sprint, depth) {
      dressing.footprint(pos, player.heading, depth > 0.05 ? 1 : 0.55);
      if (G.t - lastStepSfx > (sprint ? 0.27 : 0.42)) {
        lastStepSfx = G.t;
        audio.sfx('step', { vol: sprint ? 0.5 : 0.32, rate: 0.9 + rng() * 0.25 });
      }
    },
    onSwimStroke(pos) {
      dressing.splash(pos, 0.45);
      dressing.ripple(pos, 0.45, 1.0);
    },
    onSwimEdge() {
      audio.sfx('lowWarn', { vol: 0.7 });
      toast('浪把船推远了——游不回去了', 'bad');
    },
    onSplash(pos, k) {
      dressing.splash(pos, 1.4 * k);
      dressing.ripple(pos, 0.7, 1.5);
      audio.sfx('splash', { vol: 0.55 * k });
    },
    onHullHit(pos, sp) {
      dressing.splash(pos, 1.1);
      audio.sfx('hullHit', { vol: clamp(sp * 0.12, 0.2, 0.9) });
      rig.shake(clamp(sp * 0.035, 0, 0.3));
    },
    onSailEdge() {
      toast('外海到头了，回岛这边来', 'bad');
    },
  };

  const camCtx = {
    pos: player.pos,
    radius: 0.7,
    height: 1.55,
    occluders: null,
    sea: true,
    wind: 1,
    time: 0,
    fovBoost: 0,
    yawLock: false,
  };

  function stepClock(dt) {
    const rate = G.storm > 0 ? STORM_RATE : HOUR_RATE;
    S.hour += dt * rate;
    if (G.storm > 0) {
      // 22:00 起风，过午夜才算进入「第二天凌晨」，六点才熬到头
      if (S.hour >= 24) { S.hour -= 24; G.stormDawn = true; }
      if (G.stormDawn && S.hour >= DAY_START) {
        G.stormDone = true;
        bump('storm', 1);
        save();
        endGame(true);
      }
      return;
    }
    if (!bellDusk && S.hour >= 18.3) {
      bellDusk = 1;
      audio.sfx('bellDusk');
      toast('天要黑了 · 把营火点上', 'bad');
    }
    if (!bellNight && S.hour >= 21.0) {
      bellNight = 1;
      audio.sfx('bellNight');
      toast('再过一会儿就得睡了', '');
    }
    if (S.hour >= DAY_END) doSummary();
  }

  function step(dt, time, env, night, wxr) {
    if (!(dt > 0)) dt = 1 / 60;
    G.t = time;

    /* 全局键：暂停 / 说明 / 静音 */
    if (input.fired('pause')) {
      if (G.mode === 'play') {
        U.buildPause(`第 ${G.day} 天 · ${Math.round(G.coins)} 金 · 灯塔 ${G.partsInstalled}/3`);
        setMode('paused');
        audio.sfx('uiOpen', { vol: 0.6 });
      } else if (G.mode === 'paused' || G.mode === 'shop' || G.mode === 'help') {
        audio.sfx('uiBack');
        setMode('play');
      }
    }
    if (input.fired('help')) {
      if (G.mode === 'help') { audio.sfx('uiBack'); setMode('play'); }
      else if (G.mode === 'play' || G.mode === 'paused' || G.mode === 'shop') { U.buildHelp(); setMode('help'); }
    }
    if (input.fired('mute')) {
      U.soundOn = !U.soundOn;
      audio.setEnabled(U.soundOn);
      audio.sfx('uiTap');
      toast(U.soundOn ? '音效开' : '音效关', '');
    }

    const playing = G.mode === 'play';

    /* 标题：镜头交给展厅，世界继续呼吸 */
    if (G.mode === 'title') {
      // 展厅里灯塔是亮的：先让玩家看见目标长什么样
      if (world.lighthouse && world.lighthouse.setShowcase) world.lighthouse.setShowcase(1);
      if (opt.ocean && opt.ocean.setBeam && world.lighthouse) {
        const lhl = world.lighthouse;
        if (_lamp.lengthSq() === 0) lhl.group.getWorldPosition(_lamp);
        opt.ocean.setBeam(lhl.beamAngle(), night * 0.7, _lamp.x, _lamp.z);
      }
      world.update(dt, time, env, S.wind, night);
      stepBoatVisual(dt, time);
      dressing.update(dt, time, camera, S.wind);
      floats.update(dt, camera);
      audio.update(dt);
      if (fx && fx.setFire) fx.setFire(0);
      input.endFrame();
      return;
    }

    /* 昼夜 / 天气 / 风 */
    if (playing) stepClock(dt);
    scheduleWeather(S.hour);
    windTarget = windFor(S.hour);
    S.wind += (windTarget - S.wind) * (1 - Math.exp(-0.5 * dt));
    if (opt.ocean && opt.ocean.setWind) opt.ocean.setWind(S.wind);
    // 灯塔光柱扫过海面的光带：跟着灯室方位转
    if (opt.ocean && opt.ocean.setBeam && world.lighthouse) {
      const lhl = world.lighthouse;
      if (_lamp.lengthSq() === 0) lhl.group.getWorldPosition(_lamp);
      const lv = lhl.level ? lhl.level() : 0;
      opt.ocean.setBeam(lhl.beamAngle(), lv * night * 0.85, _lamp.x, _lamp.z);
    }
    if (G.storm > 0 && playing) G.storm = Math.min(1, G.storm + dt * 0.045);
    audio.setStorm(G.storm);
    if (audio.setLayer) {
      // 六层里 sea 是底床，保持默认恒定；fire/night 早就接着玩法了。
      // rain/wind/gull 此前没有任何人写：user.rain 恒为 0，整套雨声引擎
      // （高通噪声床 + rainTick 滴水）在下雨的日子和风暴之夜全程静音，
      // 而海鸥不分昼夜、连风暴里都每 6~16 秒叫一次。这里把三层接到已有信号上。
      const wxRain = S.weather && S.weather.rain ? 1 : 0;
      // S.weather.rain 只有 0/1 两档，音量得由风暴定：小雨铺底，暴雨吃满
      setLayerIf('rain', wxRain ? (G.storm > 0 ? 0.62 + 0.38 * G.storm : 0.5) : 0);
      // S.wind 已经含了天候与风暴抬升（见 windFor），量程 0.3~2.0。0.26 的斜率
      // 让晴日约 0.18、雨天约 0.31，仍贴着原默认 0.35；风暴那一份留给 setStorm
      // 的 +0.34 去抬，免得同一件事被加两遍。
      // 注意 islandShape 的 clamp 没有默认上下界（audio.js 里那个才有），漏传就是 NaN
      setLayerIf('wind', clamp(S.wind * 0.26, 0, 1));
      // 海鸥是昼行性的：入夜收声，起风也不叫；0.5 对齐原默认电平，白天听不出差别
      setLayerIf('gull', (1 - night) * clamp(1 - 2.2 * G.storm, 0, 1) * 0.5);
      setLayerIf('fire', G.fire > 0.05 ? clamp(1 - Math.hypot(player.pos.x - LAYOUT.campfire.x, player.pos.z - LAYOUT.campfire.z) / 9, 0, 1) : 0);
      setLayerIf('night', clamp(night - G.storm, 0, 1) * (player.mode === 'swim' ? 0.35 : 1));
    }

    /* 输入 */
    const actPressed = playing && (input.consume('action') || input.consume('interact') || input.consume('reel'));
    if (playing && !player.busy && rod.state === 'idle' && input.consume('lamp')) toggleLamp();
    input.readMove(mv);
    if (!playing) { mv.x = 0; mv.y = 0; }

    /* 钓鱼小游戏 */
    stepFishing(dt, actPressed);
    if (rod.state !== 'idle' && rod.state !== 'cast') { mv.x = 0; mv.y = 0; }

    /* 顺路捡零件 */
    if (playing && !player.busy && player.mode === 'land') {
      for (let i = 0; i < parts.length; i++) {
        if (parts[i].taken) continue;
        if (dist2(player.pos, parts[i]) < 2.0 * 2.0) { grabPart(i); break; }
      }
    }

    /* 交互 */
    if (playing && !player.busy && rod.state === 'idle' && actPressed) interact();

    /* 玩家 */
    pctx.time = time;
    pctx.wind = S.wind;
    pctx.sprint = input.sprint && G.hp > 6;
    pctx.canRun = G.hp > 6 && G.warm > 12;
    pctx.brake = input.held('down');
    player.update(dt, mv, -rig.yaw, pctx);
    if (rod.state === 'reel') player.pose = 'reel';
    else if (rod.state !== 'idle') player.pose = 'cast';

    /* 镜头 */
    const dragging = Math.abs(input.look.x) > 0.4 || Math.abs(input.look.y) > 0.4;
    rig.orbit(input.look.x, input.look.y, input.isTouch);
    if (input.wheel) rig.zoom(input.wheel);
    if (playing && !dragging) {
      if (player.mode === 'boat') followBehind(vessel.heading, 1.5, dt);
      else if (Math.hypot(player.vel.x, player.vel.z) > 3.2) followBehind(player.heading, 1.15, dt);
    }
    camCtx.pos = player.pos;
    camCtx.radius = player.mode === 'boat' ? 1.9 : 0.7;
    camCtx.height = player.mode === 'boat' ? 1.7 : 1.55;
    camCtx.wind = S.wind;
    camCtx.time = time;
    camCtx.fovBoost = player.mode === 'boat'
      ? clamp(Math.abs(player.speed) * 1.5, 0, 9)
      : (player.sprinting ? 4.5 : 0);
    rig.update(dt, camCtx);

    /* 体温 / 体力 / 提灯 */
    if (playing) { stepLife(dt, night); stepLamp(dt); }
    G.fire = Math.max(0, G.fire - dt * 0.014);
    if (fx && fx.setFire) fx.setFire(G.fire);
    if (playing && night > 0.35 && G.fire > 0.25 && !G.prog.fire) bump('fire', 1);

    /* 世界 */
    world.update(dt, time, env, S.wind, night);
    stepBoatVisual(dt, time);
    dressing.update(dt, time, camera, S.wind);
    floats.update(dt, camera);
    audio.update(dt);
    if (opt.jetty) opt.jetty.light.intensity = night * (42 + G.storm * 30);

    /* 刚钓上来的那条 */
    if (showFish) {
      showFish.t += dt;
      const m = showFish.m;
      m.position.set(player.pos.x, player.pos.y + 1.35 + Math.sin(showFish.t * 3.4) * 0.14, player.pos.z);
      m.rotation.y += dt * 2.4;
      if (showFish.t > 1.6) { scene.remove(m); showFish = null; }
    }

    /* 提示 + UI */
    if (playing) updateHint();
    uiAcc += dt;
    if (uiAcc > 0.15) syncUI(false);
    input.endFrame();
  }

  /* ---------------------------- 画质 ---------------------------- */
  function setQuality(lvl) {
    quality = lvl === 'high' ? 'high' : lvl === 'low' ? 'low' : 'mid';
    dressing.setQuality(quality === 'high' ? 'high' : quality === 'low' ? 'low' : 'medium');
    floats.setQuality(quality === 'high' ? 'high' : quality === 'low' ? 'low' : 'medium');
    if (world.setBeamQuality) world.setBeamQuality(quality !== 'low');
    if (world.lighthouse && world.lighthouse.setShowcase) {
      world.lighthouse.setShowcase(G.mode === 'title' ? 1 : 0);
    }
    if (opt.onQuality) opt.onQuality(quality);
    syncUI(true);
  }

  function onResize() {
    dressing.setPixelRatio(opt.renderer ? opt.renderer.getPixelRatio() : 1);
  }

  /* ---------------------------- 起步 ---------------------------- */
  camCtx.occluders = [opt.island, opt.cabin ? opt.cabin.group : null, world.lighthouse.group].filter(Boolean);
  setWeather('clear', true);
  world.spawnPiles(6, 7717);
  world.spawnCrates(7, 4409);
  dressing.setPixelRatio(opt.renderer ? opt.renderer.getPixelRatio() : 1);
  U.buildTitle(readSave());
  U.show('title');
  U.setHudVisible(false);
  player.setVisible(false);
  input.setEnabled(false);
  audio.setLowPass(0.3);
  syncUI(true);

  return {
    get active() { return G.mode !== 'title'; },
    get ownsCamera() { return G.mode !== 'title'; },
    get mode() { return G.mode; },
    step,
    setQuality,
    onResize,
    toTitle,
    start: (fresh) => handlers.start(fresh),
    G, rig, world, player, dressing, floats, input, audio, U, vessel, rod, parts,
  };
}
