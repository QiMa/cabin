// 统一输入层：把键盘+鼠标、触屏（左手摇杆 + 右手按钮）归一化成同一套语义，游戏逻辑只读这一套。
import { clamp } from '../islandShape.js';

// 逻辑动作名 -> 键盘按键（大小写无关）。用 e.code 以兼容非英文键盘布局。
const KEY_ACTION = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  ShiftLeft: 'sprint', ShiftRight: 'sprint',
  Space: 'action',
  KeyE: 'interact',
  KeyF: 'lamp',
  KeyR: 'reel',
  KeyQ: 'dash',
  Escape: 'pause',
  KeyP: 'pause',
  KeyM: 'mute',
  KeyH: 'help',
  Enter: 'confirm',
};

// 触屏摇杆死区与曲线：小范围不响应，避免拇指抖动导致角色漂移
const DEAD = 0.14;
const MAXR = 52;

export function createInput(opt = {}) {
  const dom = opt.dom || document.body;
  const fine = typeof matchMedia === 'function' ? matchMedia('(pointer: fine)').matches : true;
  // 只有“没有精确指针”才判定为触屏设备；带触摸屏的笔记本仍按键鼠优先，
  // 但一旦真的用手指点过画面（lastTouchAt），UI 会自动浮出触屏控件。
  const isTouch = !fine;

  const held = new Set();      // 当前按住的逻辑动作
  const fired = new Set();     // 本帧刚触发（边沿）
  const pressedOrder = [];
  const axes = { x: 0, y: 0 }; // 归一化移动：键盘数字输入 + 摇杆取较大者
  const look = { x: 0, y: 0 }; // 本帧累计视角增量（像素）
  const stickEl = { active: false, id: -1, x: 0, y: 0, mag: 0, sprintFull: true };
  let wheel = 0;
  let pinchPrev = 0;      // 上一帧两指间距，0 = 当前不在捏合
  let enabled = true;
  let lastTouchAt = -999;
  let stickNode = null;
  let stickBase = null;
  let stickKnob = null;
  const cleanups = [];

  // 触摸拖拽看视角：记录每个参与看视角的指针
  const lookPtr = new Map();
  // 摇杆指针（只允许一个）
  let stickPtr = -1;
  let tapMove = 0;             // 触屏“点地走”目标（本帧点击的位置）
  const tapTarget = { x: 0, y: 0, active: false, at: -9 };

  function fire(name) {
    if (held.has(name)) return;
    held.add(name);
    fired.add(name);
    pressedOrder.push(name);
  }

  function release(name) {
    held.delete(name);
  }

  function onKey(e, downState) {
    const act = KEY_ACTION[e.code];
    if (!act) return;
    // 暂停与静音即使在菜单里也要可用
    if (act === 'pause' || act === 'mute' || act === 'help' || act === 'confirm') e.preventDefault();
    if (!enabled && act !== 'pause' && act !== 'mute' && act !== 'confirm' && act !== 'help') return;
    if (downState) fire(act);
    else release(act);
  }

  const kd = (e) => onKey(e, true);
  const ku = (e) => onKey(e, false);
  window.addEventListener('keydown', kd);
  window.addEventListener('keyup', ku);
  // 失焦时清空按键，防止 Alt+Tab 之后角色一直往前跑
  const blur = () => { held.clear(); lookPtr.clear(); stickPtr = -1; if (stickEl.active) resetStick(); };
  window.addEventListener('blur', blur);

  function onWheel(e) {
    if (!enabled) return;
    e.preventDefault();
    wheel += clamp(e.deltaY, -60, 60);
  }
  dom.addEventListener('wheel', onWheel, { passive: false });

  /* --------------------------- 触屏摇杆（DOM） --------------------------- */
  function ensureStick() {
    if (stickNode || !isTouch) return;
    stickNode = document.createElement('div');
    stickNode.id = 'stick';
    stickBase = document.createElement('div');
    stickBase.className = 'stick-base';
    stickKnob = document.createElement('div');
    stickKnob.className = 'stick-knob';
    stickBase.appendChild(stickKnob);
    stickNode.appendChild(stickBase);
    // 这个节点是第一次按屏幕时才建的，那时候 HUD 已经开过了，
    // 所以 .on 必须在这里自己补上，否则摇杆环永远不显示（手机上是隐形摇杆）。
    stickNode.classList.add('on');
    document.body.appendChild(stickNode);
  }

  function resetStick() {
    stickEl.active = false;
    stickEl.x = 0;
    stickEl.y = 0;
    stickEl.mag = 0;
    if (stickKnob) stickKnob.style.transform = 'translate(-50%,-50%)';
    if (stickBase) stickBase.style.opacity = '0';
  }

  function moveStick(cx, cy) {
    const rect = stickBase.getBoundingClientRect();
    const ox = rect.left + rect.width / 2;
    const oy = rect.top + rect.height / 2;
    let dx = cx - ox;
    let dy = cy - oy;
    const d = Math.hypot(dx, dy);
    const k = d > MAXR ? MAXR / d : 1;
    stickKnob.style.transform = `translate(calc(-50% + ${dx * k}px), calc(-50% + ${dy * k}px))`;
    const nx = dx / MAXR;
    const ny = dy / MAXR;
    const m = Math.hypot(nx, ny);
    if (m < DEAD) {
      stickEl.x = 0;
      stickEl.y = 0;
      stickEl.mag = 0;
      return;
    }
    // 死区后再归一，保证满推 = 1.0
    const s = clamp((m - DEAD) / (1 - DEAD), 0, 1) / m;
    stickEl.x = nx * s;
    stickEl.y = ny * s;
    stickEl.mag = clamp((m - DEAD) / (1 - DEAD), 0, 1);
  }

  function showStick(x, y) {
    ensureStick();
    if (!stickNode) return;
    stickBase.style.left = `${x}px`;
    stickBase.style.top = `${y}px`;
    stickBase.style.opacity = '1';
  }

  /* ------------------------------ 指针事件 ------------------------------ */
  function isStickZone(e) {
    // 屏幕左下半区按下 = 摇杆；其余 = 看视角。UI 元素自己会吞掉事件（pointer-events:auto）
    if (e.pointerType !== 'touch') return false;
    return e.clientX < window.innerWidth * 0.46 && e.clientY > window.innerHeight * 0.34;
  }

  function onDown(e) {
    lastTouchAt = performance.now();
    if (!enabled) return;
    if (isStickZone(e)) {
      stickPtr = e.pointerId;
      stickEl.active = true;
      showStick(e.clientX, e.clientY);
      moveStick(e.clientX, e.clientY);
      dom.setPointerCapture && dom.setPointerCapture(e.pointerId);
      return;
    }
    // 其余位置拖拽 = 转视角；触屏上单击（未拖动）= 走到那点
    lookPtr.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: 0 });
    dom.setPointerCapture && dom.setPointerCapture(e.pointerId);
  }

  function onMove(e) {
    if (e.pointerId === stickPtr) {
      moveStick(e.clientX, e.clientY);
      return;
    }
    const p = lookPtr.get(e.pointerId);
    if (!p || !enabled) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    p.moved += Math.abs(dx) + Math.abs(dy);
    // 双指 = 捏合缩放。捏合时两根手指是反向移动的，各算各的 dy 会正负抵消，
    // 所以这里量的是两指间距的变化：张开 = 拉近，收拢 = 推远。
    if (lookPtr.size >= 2) {
      const it = lookPtr.values();
      const a = it.next().value;
      const b = it.next().value;
      const spread = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchPrev > 0) wheel -= (spread - pinchPrev) * 0.9;
      pinchPrev = spread;
    } else {
      pinchPrev = 0;
      look.x += dx;
      look.y += dy;
    }
  }

  function onUp(e) {
    if (e.pointerId === stickPtr) {
      stickPtr = -1;
      resetStick();
      return;
    }
    const p = lookPtr.get(e.pointerId);
    lookPtr.delete(e.pointerId);
    pinchPrev = 0;          // 少了一根手指，下一帧重新取基准间距
    if (!p) return;
    const dt = performance.now() - p.t;
    // 轻点（短、几乎没移动）：设为自动行走目标；也用作触屏“动作”兜底
    if (dt < 260 && p.moved < 14 && e.pointerType === 'touch') {
      tapTarget.x = e.clientX;
      tapTarget.y = e.clientY;
      tapTarget.active = true;
      tapTarget.at = performance.now();
      tapMove++;
    }
  }

  dom.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);

  // 阻止双指缩放页面、长按选中文字（游戏画面里这些都是误操作）
  const prevent = (e) => e.preventDefault();
  dom.addEventListener('gesturestart', prevent);
  dom.addEventListener('contextmenu', prevent);
  dom.addEventListener('selectstart', prevent);
  cleanups.push(() => {
    window.removeEventListener('keydown', kd);
    window.removeEventListener('keyup', ku);
    window.removeEventListener('blur', blur);
    dom.removeEventListener('wheel', onWheel);
    dom.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    dom.removeEventListener('gesturestart', prevent);
    dom.removeEventListener('contextmenu', prevent);
    dom.removeEventListener('selectstart', prevent);
    if (stickNode && stickNode.parentNode) stickNode.parentNode.removeChild(stickNode);
  });

  /* --------------------------- DOM 按钮绑定 --------------------------- */
  // 供 UI 层调用：把一个 DOM 元素变成逻辑按钮（按住 = held，按下瞬间 = fired）
  function bindButton(el, name, optBtn = {}) {
    if (!el) return () => {};
    const once = !!optBtn.once;
    el.setAttribute('data-act', name);
    const dn = (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.classList.add('act-down');
      fire(name);
      if (once) {
        // 单发型按钮：立刻补一个 up，避免逻辑以为一直按着
        setTimeout(() => { release(name); el.classList.remove('act-down'); }, 40);
      }
    };
    const up = () => {
      if (once) return;
      release(name);
      el.classList.remove('act-down');
    };
    el.addEventListener('pointerdown', dn);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
    return () => {
      el.removeEventListener('pointerdown', dn);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('pointerleave', up);
    };
  }

  return {
    isTouch,
    axes,
    look,
    stick: stickEl,
    tapTarget,

    get wheel() { return wheel; },
    get sprint() { return held.has('sprint') || stickEl.mag > 0.92; },
    get lastTouchAt() { return lastTouchAt; },

    // 每帧结尾调用：清掉这一帧的边沿与增量。
    // 注意不能放在帧首——按键是在两次 rAF 之间到达的，帧首清会把这一帧刚按下的键吃掉。
    endFrame() {
      fired.clear();
      pressedOrder.length = 0;
      look.x = 0;
      look.y = 0;
      wheel = 0;
      pinchPrev = 0;
      tapTarget.active = false;
    },

    // 归一化移动向量（键盘与摇杆取绝对值更大的那一路，避免互相抵消）
    readMove(out) {
      let kx = 0;
      let ky = 0;
      if (held.has('up')) ky -= 1;
      if (held.has('down')) ky += 1;
      if (held.has('left')) kx -= 1;
      if (held.has('right')) kx += 1;
      const km = Math.hypot(kx, ky);
      if (km > 0) { kx /= km; ky /= km; }
      const sm = Math.hypot(stickEl.x, stickEl.y);
      if (sm > km) { out.x = stickEl.x; out.y = stickEl.y; }
      else { out.x = kx; out.y = ky; }
      return out;
    },

    held(name) { return held.has(name); },
    fired(name) { return fired.has(name); },
    // 只消费一次（防止同一帧里多个系统重复响应）
    consume(name) {
      if (!fired.has(name)) return false;
      fired.delete(name);
      return true;
    },
    anyFired() { return pressedOrder.length > 0; },
    bindButton,
    setEnabled(v) {
      enabled = !!v;
      if (!enabled) { held.clear(); resetStick(); lookPtr.clear(); }
    },
    // 摇杆满推等同于冲刺（UI 可选开启）
    setSprintOnFull(v) { stickEl.sprintFull = !!v; },
    dispose() {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
    },
  };
}
