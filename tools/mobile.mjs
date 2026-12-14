// 手机视口验证：触屏摇杆、镜头拖拽、按钮、HUD 尺寸，以及真实帧率采样。
// 只在无头 QA 时用，游戏本体不会 import 它。
//
//   $env:SHOT_MOBILE='1'; $env:SHOT_SIZE='390x844'
//   node tools/shot.mjs http://127.0.0.1:5173/ shot-m.png 400 "import('/tools/mobile.mjs').then(m=>m.run())"
//
import { LAYOUT } from '../src/islandShape.js';

const frames = (n) => new Promise((res) => {
  let i = 0;
  const t = () => { if (++i >= n) res(); else requestAnimationFrame(t); };
  requestAnimationFrame(t);
});

const pev = (type, id, x, y) => new PointerEvent(type, {
  pointerId: id,
  pointerType: 'touch',
  isPrimary: true,
  clientX: x,
  clientY: y,
  buttons: type === 'pointerup' ? 0 : 1,
  bubbles: true,
  cancelable: true,
});

const disp = (sel) => {
  const e = document.querySelector(sel);
  return e ? getComputedStyle(e).display : 'missing';
};

const box = (sel) => {
  const e = document.querySelector(sel);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
};

export async function run() {
  const h = window.__haiyu;
  const g = h.game;
  const P = g.player;
  const dom = h.renderer.domElement;
  const out = { ok: true, why: [] };
  const bad = (w) => { out.ok = false; out.why.push(w); };

  g.audio.setEnabled(false);
  h.play(true);
  await frames(4);

  const W = window.innerWidth;
  const H = window.innerHeight;

  // 合成指针不受真实 capture 影响，先把这两个调用垫掉，免得报无关的异常
  const cap0 = dom.setPointerCapture;
  const rel0 = dom.releasePointerCapture;
  dom.setPointerCapture = () => {};
  dom.releasePointerCapture = () => {};

  /* 1. 触屏识别 + 控件可见性 */
  const ui = document.getElementById('game-ui');
  out.env = {
    vw: W, vh: H, dpr: +window.devicePixelRatio.toFixed(2),
    coarse: matchMedia('(pointer: coarse)').matches,
    noFine: !matchMedia('(pointer: fine)').matches,
    isTouch: g.input.isTouch,
    touchCls: ui.classList.contains('touch'),
    pads: disp('.huy-pads'), fabs: disp('.huy-fabs'),
    keybar: disp('.huy-keybar'),
  };
  if (!out.env.isTouch) bad('isTouch=false');
  if (!out.env.touchCls) bad('no .touch class');
  if (out.env.pads === 'none') bad('pads hidden');
  if (out.env.fabs === 'none') bad('fabs hidden');
  if (out.env.keybar !== 'none') bad('keybar should be hidden on touch');

  /* 2. 左下拇指区推动 = 走路 */
  const p0 = { x: P.pos.x, z: P.pos.z };
  const stickX = Math.round(W * 0.18);
  const stickY = Math.round(H * 0.80);
  dom.dispatchEvent(pev('pointerdown', 11, stickX, stickY));
  dom.dispatchEvent(pev('pointermove', 11, stickX, stickY - 90));
  await frames(30);
  const st = g.input.stick;
  out.stick = [+st.x.toFixed(2), +st.y.toFixed(2), +st.mag.toFixed(2), disp('#stick')];
  const moved = Math.hypot(P.pos.x - p0.x, P.pos.z - p0.z);
  out.walk = +moved.toFixed(2);
  if (st.mag < 0.3) bad('stick mag weak');
  if (moved < 1.0) bad('stick did not move keeper');
  dom.dispatchEvent(pev('pointerup', 11, stickX, stickY - 90));
  await frames(2);

  /* 3. 右侧拖拽 = 转视角 */
  const y0 = g.rig.yaw;
  dom.dispatchEvent(pev('pointerdown', 12, Math.round(W * 0.75), Math.round(H * 0.5)));
  dom.dispatchEvent(pev('pointermove', 12, Math.round(W * 0.75) + 120, Math.round(H * 0.5)));
  await frames(6);
  out.yawDelta = +(((g.rig.yaw - y0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI).toFixed(3);
  dom.dispatchEvent(pev('pointerup', 12, Math.round(W * 0.75) + 120, Math.round(H * 0.5)));
  if (Math.abs(out.yawDelta) < 0.05) bad('drag-look dead');

  /* 4. 触屏按钮：? = 玩法说明，⏸ = 暂停 */
  g.input.endFrame();
  const fabHelp = document.querySelector('.huy-fab[data-act="help"]');
  const fabPause = document.querySelector('.huy-fab[data-act="pause"]');
  out.fabActs = [...document.querySelectorAll('.huy-fab')].map((n) => n.dataset.act);
  if (fabHelp) fabHelp.dispatchEvent(pev('pointerdown', 21, 1, 1));
  await frames(3);
  out.afterHelp = g.mode;
  if (fabHelp) fabHelp.dispatchEvent(pev('pointerup', 21, 1, 1));
  if (out.afterHelp !== 'help') bad('help fab dead');
  const back = [...document.querySelectorAll('#game-ui .huy-screen.on .huy-btn')]
    .find((n) => n.textContent.indexOf('明白') >= 0);
  if (back) back.click();
  await frames(3);
  if (g.mode !== 'play') bad('help close failed');

  if (fabPause) fabPause.dispatchEvent(pev('pointerdown', 22, 1, 1));
  await frames(3);
  out.afterPause = g.mode;
  out.pauseScr = g.U.current;
  if (fabPause) fabPause.dispatchEvent(pev('pointerup', 22, 1, 1));
  if (out.afterPause !== 'paused') bad('pause fab dead');
  // 模式变了但屏幕没弹出来 = 手机上按暂停就是一片黑，这里必须抓住
  if (out.pauseScr !== 'pause') bad('pause screen not shown:' + out.pauseScr);

  /* 5. 暂停面板里的设置：音效 + 画质三档（只量当前显示出来的那一屏） */
  const vis = () => document.querySelector('#game-ui .huy-screen.on');
  const optNodes = () => (vis() ? [...vis().querySelectorAll('.huy-opts .huy-opt')] : []);
  const btnNodes = () => (vis() ? [...vis().querySelectorAll('.huy-btn')] : []);
  const opts = optNodes().map((n) => n.textContent.trim());
  out.pauseOpts = opts;
  if (opts.filter((s) => s.indexOf('画面') === 0).length !== 3) bad('no quality row in pause');
  if (opts.filter((s) => s.indexOf('音效') === 0).length !== 1) bad('no sound row in pause');
  const qLow = optNodes().find((n) => n.textContent.indexOf('流畅') >= 0);
  if (qLow) qLow.click();
  await frames(3);
  out.quality = g.U.quality;
  if (out.quality !== 'low') bad('quality switch failed');
  const qHigh = optNodes().find((n) => n.textContent.indexOf('精细') >= 0);
  if (qHigh) qHigh.click();
  await frames(3);
  const resume = btnNodes().find((n) => n.textContent.indexOf('继续') >= 0);
  if (!resume) bad('no resume button in pause');
  if (resume) resume.click();
  await frames(3);
  if (g.mode !== 'play') bad('resume failed');
  if (g.U.current !== 'none') bad('menu still shown after resume:' + g.U.current);

  /* 6. 动作按钮：走到柴堆旁按「动作」应该劈柴 */
  const W2 = g.world;
  const pi = W2.nearestPile(P.pos, 999);
  if (pi >= 0) {
    const pl = W2.piles[pi];
    P.teleport(pl.x, pl.z, Math.PI);
    await frames(3);
    const wood0 = g.G.wood;
    const pad = document.querySelector('.huy-pad[data-act="action"]');
    out.padBox = box('.huy-pad[data-act="action"]');
    if (pad) { pad.dispatchEvent(pev('pointerdown', 31, 1, 1)); await frames(12); pad.dispatchEvent(pev('pointerup', 31, 1, 1)); }
    await frames(20);
    out.chop = `${wood0}->${g.G.wood}`;
    if (g.G.wood <= wood0) bad('action pad did not chop');
  } else bad('no pile to chop');

  /* 7. 双指捏合 = 缩放 */
  // 两根手指都要落在「看视角」区域：isStickZone 按整屏宽高百分比把左下划给摇杆
  // （x < W*0.46 且 y > H*0.34），锚点必须避开那块，否则会被摇杆吃掉一根，
  // lookPtr 永远攒不到两根，捏合静默失效。写死竖屏像素在横屏就会整片落进摇杆区
  // ——曾据此误判成相机缩放坏了，其实是锚点撞了摇杆区。所以按 W/H 取点，
  // 并把「没撞进摇杆区」也断言出来：换个视口再翻车时能一眼看懂，不用重查一遍。
  const zoneX = W * 0.46, zoneY = H * 0.34;
  const py = Math.round(H * 0.30);
  const ax = Math.round(W * 0.60), bx = Math.round(W * 0.82);
  out.stickZone = [Math.round(zoneX), Math.round(zoneY)];
  if (ax - 40 < zoneX && py > zoneY) bad('pinch anchors inside stick zone');
  const d0 = g.rig.dist;
  dom.dispatchEvent(pev('pointerdown', 41, ax, py));
  dom.dispatchEvent(pev('pointerdown', 42, bx, py));
  dom.dispatchEvent(pev('pointermove', 41, ax, py));        // 先立基准间距
  dom.dispatchEvent(pev('pointermove', 42, bx, py));
  dom.dispatchEvent(pev('pointermove', 41, ax - 40, py));   // 张开 80px
  dom.dispatchEvent(pev('pointermove', 42, bx + 40, py));
  await frames(12);
  out.zoomDelta = +(g.rig.dist - d0).toFixed(2);
  dom.dispatchEvent(pev('pointerup', 41, ax - 40, py));
  dom.dispatchEvent(pev('pointerup', 42, bx + 40, py));
  await frames(2);
  if (out.zoomDelta > -0.4) bad('pinch zoom dead:' + out.zoomDelta);

  /* 8. HUD 字号 / 触控热区尺寸 */
  const cs = (sel) => {
    const e = document.querySelector(sel);
    return e ? parseFloat(getComputedStyle(e).fontSize) : 0;
  };
  out.fonts = {
    clock: cs('.huy-clock'),
    pad: cs('.huy-pad .col'),
    btn: cs('.huy-btn'),
  };
  out.padBoxAll = [...document.querySelectorAll('.huy-pad')].map((n) => {
    const r = n.getBoundingClientRect();
    return [Math.round(r.width), Math.round(r.height)];
  });
  if (out.fonts.clock < 12) bad('clock too small');
  if (out.padBoxAll.some((s) => s[0] < 40 || s[1] < 40)) bad('tap target < 40px');
  // 标题屏此刻是隐藏的，量它只会量到 0×0，所以临时把它显示出来再量
  g.U.show('title');
  await frames(3);
  const btn = document.querySelector('#game-ui .huy-screen.on .huy-btn');
  if (btn) {
    const r = btn.getBoundingClientRect();
    out.btnBox = [Math.round(r.width), Math.round(r.height)];
    out.titleOpts = [...document.querySelectorAll('#game-ui .huy-screen.on .huy-opt')].map((n) => n.textContent.trim());
    if (r.height < 40) bad('menu button height < 40px');
  } else bad('no visible menu button');
  g.U.hideAll();
  await frames(3);

  dom.setPointerCapture = cap0;
  dom.releasePointerCapture = rel0;

  /* 9. 帧率：真实 rAF，分别在平静与风暴两种画面下采样 */
  const sample = async (ms) => {
    const t0 = performance.now();
    let raf = 0;
    await new Promise((res) => {
      const t = () => { raf++; if (performance.now() - t0 > ms) res(); else requestAnimationFrame(t); };
      requestAnimationFrame(t);
    });
    return +(raf / ((performance.now() - t0) / 1000)).toFixed(1);
  };
  P.teleport(LAYOUT.dock.x, LAYOUT.dock.z0 + 2, Math.PI);
  await frames(6);
  out.stormBefore = g.G.storm;
  out.fpsCalm = await sample(2500);
  g.G.storm = 1;
  g.G.warm = 100;
  await frames(10);
  out.fpsStorm = await sample(2500);
  out.textures = h.renderer.info.memory.textures;
  out.geometries = h.renderer.info.memory.geometries;
  out.mode = g.mode;
  return out;
}
