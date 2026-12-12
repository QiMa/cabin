// 玩法回归测试：在页面里用固定步长快进游戏逻辑，逐个验证交互闭环。
// 只在无头 QA 时用，游戏本体不会 import 它。
//
//   $env:SHOT_SIZE='900x560'; node tools/shot.mjs http://127.0.0.1:5173/ shot-qa.png 500 ^
//     "import('/tools/qa.mjs').then(m=>m.run())"
//
// 返回 { ok, steps:[{name,pass,info}] }，由 shot.mjs 打印成 EXPR => ...
//
// 关键约束（第二版踩过的坑）：core 把 action / interact / reel 合成同一个边缘信号，
// 而且 interact() 还要求 !player.busy && rod.state==='idle'。所以每个用例前必须
// waitIdle()，并且把附近的柴堆/货箱/船清开，否则按下去的是上一个动作。
import { sampleEnv } from '../src/env.js';
import { LAYOUT, groundHeight, shoreRadius } from '../src/islandShape.js';

const kd = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
const ku = (code) => window.dispatchEvent(new KeyboardEvent('keyup', { code }));

export function run(opt = {}) {
  const out = { ok: true, steps: [], info: {} };
  const add = (name, pass, info) => {
    const row = { name, pass: !!pass };
    if (info !== undefined) row.info = info;
    out.steps.push(row);
    if (!pass) out.ok = false;
  };

  const h = window.__haiyu;
  if (!h) return { ok: false, error: 'no __haiyu' };
  if (!h.game) return { ok: false, error: 'showroom mode: no game' };

  const g = h.game;
  const S = h.state;
  const G = g.G;
  const W = g.world;
  const P = g.player;
  const R = g.rod;
  const UI = g.U;
  const V = g.vessel;
  const CF = LAYOUT.campfire;

  const env = sampleEnv(0);
  let t = 0;
  const tick = (sec) => {
    const n = Math.max(1, Math.round(sec / 0.05));
    for (let i = 0; i < n; i++) {
      t += 0.05;
      g.step(0.05, t, sampleEnv(S.hour, env), 0, S.weather);
    }
  };
  // 按下再松开：held 只留一帧，fired 留给下一次 step 消费
  const tap = (code, sec = 0.15) => { kd(code); ku(code); tick(sec); };
  const btn = (re) => {
    const list = [...document.querySelectorAll('#game-ui button, #game-ui .huy-btn')];
    return list.find((b) => re.test(b.textContent || '') && b.offsetParent !== null) || null;
  };
  const click = (re) => {
    const b = btn(re);
    if (b && !b.disabled) { b.click(); tick(0.15); return true; }
    return false;
  };
  const buyRow = (zh) => {
    const row = [...document.querySelectorAll('#game-ui .huy-kv')]
      .find((r) => (r.textContent || '').includes(zh));
    const bb = row && row.querySelector('button');
    if (bb && !bb.disabled) { bb.click(); tick(0.15); return true; }
    return false;
  };
  const near = (x, z, yaw = Math.PI) => {
    P.teleport(x, z, yaw);
    // 栈桥甲板不在 groundHeight 里：手动落到木板上，否则传送到桥位其实是站在水里
    const D = LAYOUT.dock;
    if (Math.abs(x - D.x) <= D.width * 0.5 + 0.35 && z >= D.z0 - 0.2 && z <= D.z1 + 0.9) {
      P.pos.y = D.deckY + 0.06;
    }
    tick(0.15);
  };
  // 失败时把当前真正可见的按钮打出来，省得再猜是哪层幕布没弹
  const visBtns = () => [...document.querySelectorAll('#game-ui button, #game-ui .huy-btn')]
    .filter((b) => b.offsetParent !== null)
    .map((b) => (b.textContent || '').trim())
    .filter(Boolean).join('|');
  const off = (x, z) => Math.hypot(x, z) - shoreRadius(Math.atan2(z, x));
  const waitIdle = (max = 8) => {
    for (let i = 0; i < Math.round(max / 0.05); i++) {
      if (!P.busy && R.state === 'idle') return true;
      tick(0.05);
    }
    return !P.busy && R.state === 'idle';
  };
  // 把柴堆和货箱挪远，保证 E/空格 只落到想测的动作上
  const hideProps = () => {
    for (const pl of W.piles) { pl.x += 300; pl.z += 300; }
    for (const c of W.crates) { c.x += 300; c.z += 300; }
  };
  // 完整一次钓鱼：抛竿 → 等咬钩 → 0.95s 内提竿 → 盯亮区收线直到上岸
  const fishOnce = (maxWait = 14) => {
    const res = { cast: false, bite: false, reel: false, landed: false, note: '' };
    waitIdle();
    const cargo0 = G.cargo.length;
    kd('Space'); ku('Space'); tick(0.05);
    res.cast = R.state === 'cast';
    if (!res.cast) { res.note = '没抛竿 st=' + R.state; return res; }
    for (let i = 0; i < Math.round(maxWait / 0.05); i++) {
      if (R.state === 'bite') { res.bite = true; kd('Space'); ku('Space'); tick(0.05); break; }
      if (R.state === 'idle') { res.note = '咬钩前就断了'; return res; }
      tick(0.05);
    }
    if (!res.bite) { res.note = '没等到咬钩 st=' + R.state; return res; }
    res.reel = R.state === 'reel';
    if (!res.reel) { res.note = '提竿失败 st=' + R.state; return res; }
    let guard = 0;
    while (R.state === 'reel' && guard++ < 460) {
      // 预测下一步的标记位置再按，命中窗口只有 zoneW*0.5
      const next = R.mark + R.mdir * R.mspeed * 0.05;
      if (Math.abs(next - R.zoneC) < R.zoneW * 0.34) { kd('Space'); ku('Space'); }
      tick(0.05);
    }
    res.landed = G.cargo.length > cargo0;
    res.hits = R.hits;
    res.note = (res.landed ? '上鱼 ' : '没收上来 ') + R.state + ' need=' + R.need;
    return res;
  };

  g.audio.setEnabled(false); // 快进会打出上千个音节点，先静音
  h.play(true);
  tick(0.3);

  /* 1. 开局 */
  add('start', g.mode === 'play' && G.day === 1, {
    mode: g.mode, day: G.day, hp: Math.round(G.hp), coins: G.coins, wood: G.wood,
    pos: [P.pos.x.toFixed(1), P.pos.y.toFixed(1), P.pos.z.toFixed(1)],
    h: +groundHeight(P.pos.x, P.pos.z).toFixed(2),
  });

  /* 1b. 触屏控件：必须在 play 模式下量，菜单模式本来就该藏起来 */
  UI.setTouch(true);
  const disp = (sel) => {
    const e = document.querySelector(sel);
    return e ? getComputedStyle(e).display : 'none';
  };
  const touchInfo = {
    isTouchCls: document.getElementById('game-ui').classList.contains('touch'),
    pads: disp('.huy-pads'), fabs: disp('.huy-fabs'), mode: g.mode,
  };
  UI.setTouch(g.input.isTouch);
  add('touchUI', touchInfo.isTouchCls
    && touchInfo.pads !== 'none' && touchInfo.fabs !== 'none', touchInfo);

  /* 2. 键盘移动 */
  const p0 = [P.pos.x, P.pos.z];
  kd('KeyW'); tick(1.0); ku('KeyW'); tick(0.2);
  const moved = Math.hypot(P.pos.x - p0[0], P.pos.z - p0[1]);
  add('move W', moved > 2.5, { moved: +moved.toFixed(2), mode: P.mode });

  /* 2b. 从沙滩直走过桥：判定带太窄会一路滑进桥两边的海里 */
  waitIdle();
  g.rig.yaw = Math.PI;          // 让 W 指向 +z，也就是桥的方向
  P.teleport(LAYOUT.dock.x, 13.2, 0);
  tick(0.2);
  const beachY = +P.pos.y.toFixed(2);
  kd('KeyW');
  let deckYMax = -9;
  for (let i = 0; i < 120 && P.pos.z < 19.6; i++) { tick(0.05); deckYMax = Math.max(deckYMax, P.pos.y); }
  ku('KeyW'); tick(0.2);
  add('walk onto dock', P.mode === 'land' && P.pos.z > 19.4 && Math.abs(P.pos.y - LAYOUT.dock.deckY) < 0.3, {
    beachY, z: +P.pos.z.toFixed(1), y: +P.pos.y.toFixed(2), deckYMax: +deckYMax.toFixed(2), mode: P.mode,
  });

  /* 3. 全局键：暂停 / 说明 / 静音 —— 模式变了还不算，屏幕必须真的有一块显示出来 */
  tap('Escape'); const paused = g.mode; const pScr = UI.current;
  tap('Escape'); const resumed = g.mode;
  add('pause', paused === 'paused' && pScr === 'pause' && resumed === 'play', { paused, pScr, resumed });
  tap('KeyH'); const helped = g.mode; const hScr = UI.current;
  tap('KeyH'); const back = g.mode;
  add('help', helped === 'help' && hScr === 'help' && back === 'play', { helped, hScr, back });
  const snd0 = UI.soundOn; tap('KeyM');
  add('mute', UI.soundOn !== snd0, { before: snd0, after: UI.soundOn });
  tap('KeyM'); g.audio.setEnabled(false);

  /* 4. 劈柴 */
  waitIdle();
  if (W.piles.length) {
    const pile = W.piles[0];
    const before = G.wood;
    near(pile.x, pile.z);
    const got = waitIdle(6);
    tap('Space', 1.4);
    waitIdle(4);
    add('chop', G.wood > before && got, {
      wood: `${before}->${G.wood}`, piles: W.piles.length, pose: P.pose,
    });
  } else add('chop', false, 'no piles');

  /* 5. 捞漂流货箱（挑一个离岛最近的，游得到） */
  if (W.crates.length) {
    let c = W.crates[0]; let bd = 1e9;
    for (const cr of W.crates) { const d = off(cr.x, cr.z); if (d < bd) { bd = d; c = cr; } }
    if (bd > 2.6) { // 太远的箱子挪到岸边浪线上，模拟被浪推回来
      const th = Math.atan2(c.z, c.x);
      const r = shoreRadius(th) + 2.2;
      c.x = Math.cos(th) * r; c.z = Math.sin(th) * r;
    }
    waitIdle();
    const before = G.coins;
    near(c.x, c.z);
    tap('Space', 1.4);
    waitIdle(3);
    add('salvage', G.coins > before, { coins: `${before}->${Math.round(G.coins)}`, mode: P.mode });
  } else add('salvage', false, 'no crates');

  hideProps();

  /* 6. 浅水钓鱼（游泳位，档位 0） */
  const sp0 = W.spots[0];
  near(sp0.x, sp0.z);
  const f0 = fishOnce();
  add('fish shallow', f0.landed, { mode: P.mode, depth: +P.depth.toFixed(2), tier: R.tier, note: f0.note });

  /* 7. 深海钓鱼（船上，档位 2） */
  const sp2 = W.spots[W.spots.length - 1];
  waitIdle();
  near(V.pos.x - 2.2, V.pos.z);
  tap('KeyE', 0.4);
  const boarded = P.mode === 'boat';
  let f2 = { landed: false, note: '上不了船' };
  if (boarded) {
    V.pos.set(sp2.x, 0, sp2.z); V.speed = 0;
    P.pos.set(sp2.x, P.pos.y, sp2.z);
    tick(0.4);
    f2 = fishOnce(16);
    f2.tier = R.tier;
    // 深水按 E 是「下竿」不是「下船」，收尾直接调 leaveBoat 并把船泊回原位
    P.leaveBoat();
    V.pos.set(LAYOUT.boat.x, 0, LAYOUT.boat.z);
    V.speed = 0; V.heading = Math.PI;
    tick(0.5);
    f2.left = P.mode;
  }
  add('fish deep (boat)', boarded && f2.landed && f2.tier >= 2, f2);

  /* 8. 提灯 */
  waitIdle();
  G.lampOn = false; G.lampFuel = 0; G.wood = 10;
  tap('KeyF', 0.3);
  const lit = G.lampOn && G.lampFuel > 90;
  tap('KeyF', 0.3);
  add('lamp', lit && !G.lampOn, { lit, fuel: Math.round(G.lampFuel), wood: G.wood });

  /* 9. 收购台：开界面 → 卖鱼 → 买钢斧 → 离开 */
  waitIdle();
  G.coins = 200;               // 先给够钱，界面才买得起
  if (P.mode === 'boat') P.leaveBoat();
  near(W.sellPos.x + 1.35, W.sellPos.z - 0.2); // 站在收货台右侧的木板上
  tap('KeyE', 0.3);
  const shopOpen = g.mode === 'shop' && UI.current === 'shop';
  const hadCargo = G.cargo.length;
  const coins0 = G.coins;
  const sold = hadCargo > 0 && click(/卖掉/);   // sellCargo 会带新钱数重build列表
  const gained = Math.round(G.coins - coins0);
  const axe = buyRow('钢斧');
  const left = click(/离开/);
  add('shop', shopOpen && sold && gained > 0 && axe && !!G.upgrades.axe && left && g.mode === 'play', {
    open: shopOpen, cargo: hadCargo, gained, axe, left, mode: g.mode, coins: Math.round(G.coins),
    pmode: P.mode, pos: [P.pos.x.toFixed(1), P.pos.y.toFixed(1), P.pos.z.toFixed(1)], btns: visBtns(),
  });

  /* 10. 喂营火 */
  waitIdle();
  G.fire = 0.1; G.wood = 20;
  near(CF.x + 1.3, CF.z + 0.4);
  tap('KeyE', 0.4);
  add('feedFire', G.fire > 0.5 && G.wood === 18, { fire: +G.fire.toFixed(2), wood: G.wood });

  /* 11. 开船 / 靠岸 */
  waitIdle();
  near(V.pos.x - 2.2, V.pos.z);
  tap('KeyE', 0.4);
  const inBoat = P.mode === 'boat';
  const b0 = [V.pos.x, V.pos.z];
  kd('KeyW'); tick(2.2); ku('KeyW'); tick(0.2);
  const sailed = Math.hypot(V.pos.x - b0[0], V.pos.z - b0[1]);
  const shallow = shoreRadius(Math.atan2(V.pos.z, V.pos.x)) + 2.4;
  const thV = Math.atan2(V.pos.z, V.pos.x);
  V.pos.set(Math.cos(thV) * shallow, 0, Math.sin(thV) * shallow);
  tick(0.3);
  tap('KeyE', 0.8);
  add('boat', inBoat && sailed > 3 && P.mode !== 'boat', {
    inBoat, sailed: +sailed.toFixed(2), speed: +V.speed.toFixed(2), after: P.mode,
  });

  /* 12. 力竭倒下 → 醒来 */
  waitIdle();
  const coinsB = G.coins;
  G.hp = -30;
  tick(0.25);
  const downMode = g.mode;
  const revived = click(/继续守岛/);
  add('down', downMode === 'end' && revived && g.mode === 'play' && G.hp > 50, {
    downMode, hp: Math.round(G.hp), coins: `${Math.round(coinsB)}->${Math.round(G.coins)}`,
  });

  /* 13. 第 3 天 22:00 → 风暴简报 → 熬到早上六点 = 赢 */
  waitIdle();
  G.day = 3; G.earnedToday = 120;
  S.hour = 21.95;
  tick(0.6);
  const brief = g.mode;
  const briefBtns = visBtns();
  const goStorm = click(/面对风暴之夜/);
  const stormLive = g.mode === 'play' && G.storm > 0;
  G.upgrades.coat = true; G.wood = 90; G.fire = 1.6; G.warm = 100; G.hp = 100;
  near(CF.x + 1.5, CF.z + 0.5);
  let midMode = ''; let wrapped = -1; let warmMin = 100; let fireFeeds = 0;
  for (let i = 0; i < 2400 && g.mode === 'play'; i++) {
    if (i % 50 === 0) { near(CF.x + 1.5, CF.z + 0.5); if (G.fire < 1.1) { G.fire += 0.8; fireFeeds++; } }
    tick(0.05);
    if (i === 300) midMode = g.mode;
    if (wrapped < 0 && G.stormDawn) wrapped = +S.hour.toFixed(2);
    warmMin = Math.min(warmMin, G.warm);
  }
  add('storm finale', brief === 'summary' && goStorm && stormLive
    && midMode === 'play' && wrapped > 0 && g.mode === 'end' && G.won && G.stormDone, {
    brief, stormLive, midMode, wrapped, hour: +S.hour.toFixed(2),
    briefBtns,
    mode: g.mode, won: G.won, warmMin: Math.round(warmMin), feeds: fireFeeds,
    btns: visBtns(),
  });
  add('save written', readRaw());

  /* 14. 三件灯塔零件 → 点亮灯塔 = 赢 */
  h.play(true);
  tick(0.3);
  const partLog = [];
  let installOk = true;
  for (let i = 0; i < 3; i++) {
    const pt = g.parts[i];
    waitIdle();
    near(pt.x + 0.8, pt.z + 0.8);
    for (let k = 0; k < 40 && !pt.taken; k++) tick(0.05);
    const carried = G.partsCarried;
    const pk = W.peak;
    const th = Math.atan2(P.pos.z - pk.z, P.pos.x - pk.x);
    near(pk.x + Math.cos(th) * 3.6, pk.z + Math.sin(th) * 3.6);
    tap('KeyE', 0.5);
    partLog.push(`${carried}->${G.partsInstalled}${pt.taken ? '' : '!'}`);
    if (!pt.taken || G.partsInstalled !== i + 1) installOk = false;
  }
  add('lighthouse win', installOk && G.partsInstalled === 3 && g.mode === 'end' && G.won, {
    log: partLog.join(' '), mode: g.mode, won: G.won,
  });

  /* 15. 触屏可见性已在 1b 量过，这里只收尾 */
  out.info = {
    day: G.day, coins: Math.round(G.coins), wood: G.wood, parts: G.partsInstalled,
    mode: g.mode, hour: +S.hour.toFixed(2), wind: +S.wind.toFixed(2), colliders: W.colliders.length,
    spots: W.spots.length, won: G.won, down: G.downCount, cargoMax: G.cargoMax,
  };
  return out;
}

function readRaw() {
  try { return !!localStorage.getItem('haiyu.lamp.save.v2'); } catch (e) { return false; }
}
