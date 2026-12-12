// 游戏 UI：全部 DOM 由本模块自建自管（含注入样式），沿用小屋的玻璃拟态 + #7fd8d0 主色。
// 只做显示和把点击/触摸转成 handler 回调，规则一律在 core.js。
const STYLE_ID = 'huy-style';

const CSS = `
#game-ui{
  --accent:#7fd8d0; --accent-2:#ffb45a; --danger:#ff7a6b;
  --glass:rgba(14,24,34,.44); --glass-strong:rgba(10,18,26,.72);
  --stroke:rgba(255,255,255,.16); --text:#eef5f7; --dim:rgba(238,245,247,.62);
  --pad:calc(14px + env(safe-area-inset-left,0px));
  position:fixed; inset:0; z-index:20; pointer-events:none; color:var(--text);
  font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  -webkit-user-select:none; user-select:none; -webkit-tap-highlight-color:transparent;
  font-size:14px; line-height:1.35; letter-spacing:.02em;
}
#game-ui *{box-sizing:border-box; -webkit-touch-callout:none;}
#game-ui .huy-card{
  background:var(--glass); backdrop-filter:blur(14px) saturate(140%);
  -webkit-backdrop-filter:blur(14px) saturate(140%);
  border:1px solid var(--stroke); border-radius:14px;
  box-shadow:0 10px 30px rgba(0,0,0,.28);
}
#game-ui .huy-top{position:absolute; top:calc(12px + env(safe-area-inset-top,0px)); display:flex; gap:8px; align-items:flex-start;}
#game-ui .huy-top.l{left:var(--pad);}
#game-ui .huy-top.r{right:var(--pad); flex-direction:column; align-items:flex-end;}
#game-ui .huy-chip{padding:7px 12px; display:flex; gap:9px; align-items:center; white-space:nowrap;}
#game-ui .huy-day{font-weight:700; font-size:15px;}
#game-ui .huy-clock{font-variant-numeric:tabular-nums; font-weight:700; color:var(--accent); font-size:17px;}
#game-ui .huy-wx{color:var(--dim);}
#game-ui .huy-res{display:grid; grid-template-columns:auto auto; gap:3px 12px; padding:9px 13px;}
#game-ui .huy-res b{font-variant-numeric:tabular-nums; text-align:right; color:var(--accent);}
#game-ui .huy-res span{color:var(--dim);}
#game-ui .huy-tasks{position:absolute; right:var(--pad); top:calc(84px + env(safe-area-inset-top,0px));
  width:210px; padding:10px 12px; display:flex; flex-direction:column; gap:7px;}
#game-ui .huy-tasks h4{margin:0 0 2px; font-size:12px; color:var(--dim); font-weight:600; letter-spacing:.16em;}
#game-ui .huy-task{display:flex; gap:8px; align-items:baseline; font-size:13px;}
#game-ui .huy-task i{width:8px; height:8px; border-radius:50%; border:1.4px solid var(--stroke); flex:0 0 auto; transform:translateY(-1px);}
#game-ui .huy-task.done i{background:var(--accent); border-color:var(--accent);}
#game-ui .huy-task.done{color:var(--dim); text-decoration:line-through;}
#game-ui .huy-task em{font-style:normal; margin-left:auto; font-variant-numeric:tabular-nums; color:var(--accent);}

#game-ui .huy-stats{position:absolute; left:var(--pad); bottom:calc(14px + env(safe-area-inset-bottom,0px));
  width:236px; padding:11px 13px; display:flex; flex-direction:column; gap:8px;}
#game-ui .huy-bar{display:grid; grid-template-columns:34px 1fr 34px; gap:8px; align-items:center; font-size:12px;}
#game-ui .huy-bar s{text-decoration:none; color:var(--dim);}
#game-ui .huy-bar u{text-decoration:none; display:block; height:7px; border-radius:99px; background:rgba(255,255,255,.13); overflow:hidden;}
#game-ui .huy-bar u i{display:block; height:100%; border-radius:99px; transition:width .18s linear;}
#game-ui .huy-bar b{font-variant-numeric:tabular-nums; font-size:11px; color:var(--dim); text-align:right;}
#game-ui .huy-hp i{background:linear-gradient(90deg,#ff8f7f,#ffd0a0);}
#game-ui .huy-warm i{background:linear-gradient(90deg,#ffb45a,#ffe3a8);}
#game-ui .huy-low{animation:huy-pulse 1.15s ease-in-out infinite;}
@keyframes huy-pulse{0%,100%{opacity:1}50%{opacity:.42}}
#game-ui .huy-hint{position:absolute; left:50%; transform:translateX(-50%); bottom:calc(86px + env(safe-area-inset-bottom,0px));
  padding:8px 15px; font-size:13px; display:flex; gap:9px; align-items:center; opacity:0; transition:opacity .16s;}
#game-ui .huy-hint.on{opacity:1;}
#game-ui .huy-key{min-width:22px; text-align:center; padding:2px 6px; border-radius:7px; background:var(--accent);
  color:#05222a; font-weight:700; font-size:12px;}

#game-ui .huy-toasts{position:absolute; left:50%; transform:translateX(-50%); top:calc(64px + env(safe-area-inset-top,0px));
  display:flex; flex-direction:column; gap:6px; align-items:center; width:max-content; max-width:min(84vw,460px);}
#game-ui .huy-toast{padding:8px 14px; font-size:13px; animation:huy-in .22s ease-out;}
#game-ui .huy-toast.good{border-color:rgba(127,216,208,.5);}
#game-ui .huy-toast.bad{border-color:rgba(255,122,107,.5);}
#game-ui .huy-toast.gold b{color:var(--accent-2);}
@keyframes huy-in{from{opacity:0; transform:translateY(-8px)}to{opacity:1; transform:none}}

#game-ui .huy-screen{position:absolute; inset:0; display:none; align-items:center; justify-content:center;
  pointer-events:auto; background:radial-gradient(120% 90% at 50% 42%,rgba(6,14,22,.4),rgba(4,9,15,.72));
  backdrop-filter:blur(5px); -webkit-backdrop-filter:blur(5px); padding:20px;}
#game-ui .huy-screen.on{display:flex;}
#game-ui .huy-box{width:min(560px,94vw); max-height:92vh; overflow:auto; padding:24px 24px 20px; text-align:center;}
/* 菜单卡片比 HUD 更实一点：幕布调亮之后，字还得压得住海面 */
#game-ui .huy-screen .huy-card{background:var(--glass-strong);}
#game-ui .huy-box h1{margin:0 0 6px; font-size:clamp(26px,6.4vw,38px); letter-spacing:.12em; font-weight:800;}
#game-ui .h-box-sub{color:var(--dim); margin:0 0 18px; font-size:13.5px;}
#game-ui .huy-box h3{margin:18px 0 8px; font-size:14px; letter-spacing:.14em; color:var(--accent);}
#game-ui .huy-btn{display:block; width:100%; margin:8px 0 0; padding:13px 16px; border-radius:12px; cursor:pointer;
  border:1px solid var(--stroke); background:rgba(255,255,255,.07); color:var(--text); font:inherit; font-size:15px;
  transition:transform .1s, background .16s, border-color .16s;}
#game-ui .huy-btn:active{transform:scale(.985); background:rgba(255,255,255,.14);}
#game-ui .huy-btn.pri{background:linear-gradient(120deg,var(--accent),#a8ecdf); color:#05222a; border-color:transparent; font-weight:700;}
#game-ui .huy-btn.ghost{background:transparent; color:var(--dim); font-size:13.5px;}
#game-ui .huy-row{display:flex; gap:8px;}
#game-ui .huy-row .huy-btn{margin-top:8px;}
#game-ui .huy-opts{display:flex; gap:6px; justify-content:center; flex-wrap:wrap; margin-top:14px;}
#game-ui .huy-opt{padding:7px 13px; border-radius:99px; border:1px solid var(--stroke); font-size:12.5px;
  color:var(--dim); cursor:pointer; background:rgba(255,255,255,.04);}
#game-ui .huy-opt.on{background:linear-gradient(120deg,var(--accent),#a8ecdf); color:#05222a; border-color:transparent; font-weight:700;}
#game-ui .huy-grid{display:grid; gap:8px; text-align:left;}
#game-ui .huy-kv{display:flex; justify-content:space-between; gap:14px; padding:9px 12px; border-radius:11px; background:rgba(255,255,255,.05);}
#game-ui .huy-kv b{font-variant-numeric:tabular-nums; color:var(--accent);}
#game-ui .huy-stars{font-size:30px; letter-spacing:.2em; color:var(--accent-2);}
#game-ui .huy-help{display:grid; grid-template-columns:auto 1fr; gap:6px 12px; text-align:left; font-size:13px; color:var(--dim);}
#game-ui .huy-help b{color:var(--text); font-weight:600;}
#game-ui .huy-scroll{max-height:min(46vh,420px); overflow:auto; -webkit-overflow-scrolling:touch;}

/* —— 钓鱼小游戏：一条移动判定带 + 一次收线时机 —— */
#game-ui .huy-fish{position:absolute; left:50%; transform:translateX(-50%); bottom:calc(120px + env(safe-area-inset-bottom,0px));
  width:min(400px,88vw); padding:12px 14px; display:none;}
#game-ui .huy-fish.on{display:block;}
#game-ui .huy-fish .h-title{display:flex; justify-content:space-between; align-items:baseline; font-size:12.5px; color:var(--dim); margin-bottom:8px;}
#game-ui .huy-fish .h-title b{color:var(--text); font-size:14px;}
#game-ui .huy-track{position:relative; height:26px; border-radius:99px; background:rgba(255,255,255,.1); overflow:hidden; border:1px solid var(--stroke);}
#game-ui .huy-zone{position:absolute; top:0; bottom:0; background:linear-gradient(180deg,rgba(127,216,208,.55),rgba(127,216,208,.2));
  border-left:1px solid rgba(127,216,208,.85); border-right:1px solid rgba(127,216,208,.85);}
#game-ui .huy-mark{position:absolute; top:-3px; bottom:-3px; width:5px; border-radius:3px; background:#fff; box-shadow:0 0 10px rgba(255,255,255,.8);}
#game-ui .huy-mark.hit{background:var(--accent); box-shadow:0 0 14px var(--accent);}
#game-ui .huy-marks{display:flex; gap:5px; margin-top:9px;}
#game-ui .huy-marks i{flex:1; height:4px; border-radius:99px; background:rgba(255,255,255,.16);}
#game-ui .huy-marks i.on{background:var(--accent);}
#game-ui .huy-tension{margin-top:8px; height:5px; border-radius:99px; background:rgba(255,255,255,.12); overflow:hidden;}
#game-ui .huy-tension i{display:block; height:100%; background:linear-gradient(90deg,#ffd0a0,#ff7a6b);}

/* —— 触屏控件：左手摇杆（input.js 建的 DOM）+ 右手按钮组 —— */
#stick{position:absolute; z-index:22; width:132px; height:132px; display:none; pointer-events:none;
  left:calc(18px + env(safe-area-inset-left,0px)); bottom:calc(24px + env(safe-area-inset-bottom,0px));}
#stick.on{display:block;}
#stick .stick-base{position:absolute; inset:0; border-radius:50%;
  background:radial-gradient(circle at 50% 50%,rgba(127,216,208,.14),rgba(10,18,26,.42));
  border:1px solid rgba(255,255,255,.2); backdrop-filter:blur(6px); -webkit-backdrop-filter:blur(6px);}
#stick .stick-knob{position:absolute; left:50%; top:50%; width:56px; height:56px; margin:-28px 0 0 -28px; border-radius:50%;
  background:radial-gradient(circle at 40% 34%,rgba(255,255,255,.9),rgba(127,216,208,.72)); box-shadow:0 6px 16px rgba(0,0,0,.34);}
#game-ui .huy-pads{position:absolute; right:calc(16px + env(safe-area-inset-right,0px));
  bottom:calc(20px + env(safe-area-inset-bottom,0px)); display:none;
  grid-template-columns:repeat(2,minmax(58px,74px)); gap:10px; pointer-events:none;}
#game-ui.touch .huy-pads.on{display:grid;}
#game-ui .huy-pad{pointer-events:auto; width:100%; aspect-ratio:1/1; border-radius:50%; display:flex; align-items:center; justify-content:center;
  font-size:13px; font-weight:700; color:var(--text); background:var(--glass); border:1px solid var(--stroke);
  backdrop-filter:blur(12px) saturate(140%); -webkit-backdrop-filter:blur(12px) saturate(140%);
  box-shadow:0 8px 20px rgba(0,0,0,.3); touch-action:none; transition:transform .08s, background .12s;}
#game-ui .huy-pad.act-down{transform:scale(.92); background:rgba(127,216,208,.34);}
#game-ui .huy-pad.big{grid-column:span 2; aspect-ratio:auto; height:52px; border-radius:99px;
  background:linear-gradient(120deg,rgba(127,216,208,.86),rgba(168,236,223,.8)); color:#05222a;}
#game-ui .huy-pad small{display:block; font-size:10px; font-weight:500; opacity:.72; margin-top:1px;}
#game-ui .huy-pad .col{display:flex; flex-direction:column; align-items:center;}
#game-ui .huy-fabs{position:absolute; right:calc(16px + env(safe-area-inset-right,0px));
  top:calc(88px + env(safe-area-inset-top,0px)); display:none; gap:8px;}
#game-ui.touch .huy-fabs.on{display:flex;}
#game-ui .huy-fab{pointer-events:auto; width:44px; height:44px; border-radius:14px; display:flex; align-items:center; justify-content:center;
  background:var(--glass); border:1px solid var(--stroke); font-size:17px;
  backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);}
#game-ui .huy-fab.act-down{background:rgba(127,216,208,.3);}

/* 桌面端提示条：显示按键而非触屏按钮 */
#game-ui .huy-keybar{position:absolute; right:var(--pad); bottom:calc(16px + env(safe-area-inset-bottom,0px));
  padding:9px 12px; display:flex; gap:10px; flex-wrap:wrap; justify-content:flex-end; max-width:44vw; font-size:11.5px; color:var(--dim);}
#game-ui.touch .huy-keybar{display:none;}
#game-ui .huy-keybar em{font-style:normal; color:var(--text);}
body.play-mode #hud, body.play-mode #title{display:none !important;}
@media (max-width:720px){
  #game-ui{font-size:13px;}
  #game-ui .huy-stats{width:min(200px,54vw); padding:9px 10px; bottom:calc(150px + env(safe-area-inset-bottom,0px));}
  #game-ui .huy-tasks{width:158px; top:calc(70px + env(safe-area-inset-top,0px)); padding:8px 9px;}
  #game-ui .huy-hint{bottom:calc(206px + env(safe-area-inset-bottom,0px)); width:max-content;}
}
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
};

export function createUI(opt = {}) {
  injectStyle();
  const H = opt.handlers || {};
  const root = el('div');
  root.id = 'game-ui';
  document.body.appendChild(root);

  const call = (name, ...a) => {
    if (typeof H[name] === 'function') return H[name](...a);
    return undefined;
  };

  /* ---------------- 顶部状态 ---------------- */
  const clock = el('div', 'huy-card huy-chip');
  clock.innerHTML = '<span class="huy-day">第 1 天</span><span class="huy-clock">06:00</span><span class="huy-wx">晴</span>';
  const resCard = el('div', 'huy-card huy-res');
  resCard.innerHTML = '<span>金币</span><b class="r-coin">0</b><span>柴</span><b class="r-wood">0</b>'
    + '<span>货物</span><b class="r-cargo">0/6</b><span>零件</span><b class="r-part">0/3</b>';
  const topL = el('div', 'huy-top l');
  topL.appendChild(clock);
  const topR = el('div', 'huy-top r');
  topR.appendChild(resCard);

  const tasks = el('div', 'huy-card huy-tasks');
  tasks.innerHTML = '<h4>今日委托</h4>';
  const taskRows = [];
  for (let i = 0; i < 3; i++) {
    const r = el('div', 'huy-task', '<i></i><span class="t"></span><em></em>');
    taskRows.push(r);
    tasks.appendChild(r);
  }

  /* ---------------- 左下状态条 ---------------- */
  const stats = el('div', 'huy-card huy-stats');
  stats.innerHTML = `
    <div class="huy-bar huy-hp"><s>体力</s><u><i></i></u><b>100</b></div>
    <div class="huy-bar huy-warm"><s>体温</s><u><i></i></u><b>100</b></div>`;
  const hpRow = stats.querySelector('.huy-hp');
  const warmRow = stats.querySelector('.huy-warm');
  const barOf = (row) => ({ fill: row.querySelector('i'), num: row.querySelector('b') });
  const bars = { hp: barOf(hpRow), warm: barOf(warmRow) };

  const hint = el('div', 'huy-card huy-hint');
  const toasts = el('div', 'huy-toasts');
  const keybar = el('div', 'huy-card huy-keybar');
  keybar.innerHTML = '<span><em>WASD</em> 移动</span><span><em>Shift</em> 跑</span><span><em>E</em> 交互</span>'
    + '<span><em>空格</em> 动作</span><span><em>F</em> 灯</span><span><em>拖拽</em> 视角</span><span><em>Esc</em> 暂停</span>';

  /* ---------------- 钓鱼小游戏 ---------------- */
  const fish = el('div', 'huy-card huy-fish');
  fish.innerHTML = `
    <div class="h-title"><b>上钩了</b><span class="f-tip">看准时机收线</span></div>
    <div class="huy-track"><div class="huy-zone"></div><div class="huy-mark"></div></div>
    <div class="huy-marks"><i></i><i></i><i></i></div>
    <div class="huy-tension"><i style="width:0%"></i></div>`;
  const fZone = fish.querySelector('.huy-zone');
  const fMark = fish.querySelector('.huy-mark');
  const fPips = [...fish.querySelectorAll('.huy-marks i')];
  const fTen = fish.querySelector('.huy-tension i');
  const fTitle = fish.querySelector('.h-title b');
  const fTip = fish.querySelector('.f-tip');

  /* ---------------- 触屏按钮 ---------------- */
  const pads = el('div', 'huy-pads');
  const mkPad = (cls, html, name) => {
    const b = el('div', `huy-pad ${cls}`, html);
    b.dataset.act = name;
    pads.appendChild(b);
    return b;
  };
  const padAction = mkPad('big', '<div class="col">动作<small>空格 / 收线</small></div>', 'action');
  const padUse = mkPad('', '<div class="col">交互<small>E</small></div>', 'interact');
  const padLamp = mkPad('', '<div class="col">提灯<small>F</small></div>', 'lamp');
  const padSprint = mkPad('', '<div class="col">疾行<small>Shift</small></div>', 'sprint');
  const fabs = el('div', 'huy-fabs');
  const fabPause = el('div', 'huy-fab', '⏸');
  fabPause.dataset.act = 'pause';
  // 手机上进游戏之后没法按 H，说明必须给个能点的入口
  const fabBag = el('div', 'huy-fab', '?');
  fabBag.dataset.act = 'help';
  fabs.appendChild(fabPause);
  fabs.appendChild(fabBag);

  /* ---------------- 通用弹层 ---------------- */
  const mkScreen = (id) => {
    const s = el('div', 'huy-screen');
    const box = el('div', 'huy-card huy-box');
    s.appendChild(box);
    root.appendChild(s);
    return { s, box };
  };
  const title = mkScreen('title');
  const pause = mkScreen('pause');
  const help = mkScreen('help');
  const shop = mkScreen('shop');
  const sum = mkScreen('sum');
  const end = mkScreen('end');

  root.append(topL, topR, tasks, stats, hint, toasts, keybar, fish, pads, fabs);

  const btn = (label, fn, cls) => {
    const b = el('button', `huy-btn ${cls || ''}`, label);
    b.type = 'button';
    b.addEventListener('click', () => {
      call('uiTap');
      fn();
    });
    return b;
  };

  const U = {
    root,
    screens: { title, pause, help, shop, sum, end },
    touch: false,
    pads: { padAction, padUse, padLamp, padSprint, fabPause, fabBag },
    current: 'none',

    setTouch(v) {
      U.touch = !!v;
      root.classList.toggle('touch', !!v);
    },
    setHudVisible(v) {
      const on = !!v;
      for (const n of [topL, topR, tasks, stats, keybar, pads, fabs]) n.style.display = on ? '' : 'none';
      if (!on) hint.classList.remove('on');
      // 触屏摇杆与按钮组：靠 .on 控制（CSS 里只在 .touch 时显示）
      pads.classList.toggle('on', on);
      fabs.classList.toggle('on', on);
      const st = document.getElementById('stick');
      if (st) st.classList.toggle('on', on);
    },
    show(name) {
      for (const k of Object.keys(U.screens)) U.screens[k].s.classList.toggle('on', k === name);
      U.current = name || 'none';
      // 帮助页叠在画面上，其余弹层遮满全屏
      U.setHudVisible(name === 'none' || name === 'help');
      if (name !== 'none') fish.classList.remove('on');
    },
    hideAll() { U.show('none'); },
    hudOn: true,

    setClock(day, hhmm, wxZh, phaseZh) {
      clock.querySelector('.huy-day').textContent = `第 ${day} 天`;
      clock.querySelector('.huy-clock').textContent = hhmm;
      const w = clock.querySelector('.huy-wx');
      w.textContent = phaseZh ? `${wxZh} · ${phaseZh}` : wxZh;
    },
    setRes(v) {
      resCard.querySelector('.r-coin').textContent = v.coins;
      resCard.querySelector('.r-wood').textContent = v.wood;
      resCard.querySelector('.r-cargo').textContent = `${v.cargo}/${v.cargoMax}`;
      resCard.querySelector('.r-part').textContent = `${v.parts}/3`;
    },
    setBar(which, ratio, text) {
      const b = bars[which];
      if (!b) return;
      const r = Math.max(0, Math.min(1, ratio));
      b.fill.style.width = `${(r * 100).toFixed(1)}%`;
      b.num.textContent = text;
      b.fill.parentElement.parentElement.classList.toggle('huy-low', r < 0.25);
    },
    setTasks(list) {
      for (let i = 0; i < taskRows.length; i++) {
        const row = taskRows[i];
        const t = list[i];
        row.style.display = t ? '' : 'none';
        if (!t) continue;
        row.classList.toggle('done', !!t.done);
        row.querySelector('.t').textContent = t.zh;
        row.querySelector('em').textContent = t.prog || '';
      }
      tasks.style.display = list.length ? '' : 'none';
    },
    setHint(text, key) {
      if (!text) {
        hint.classList.remove('on');
        return;
      }
      hint.innerHTML = `${key ? `<span class="huy-key">${key}</span>` : ''}<span>${text}</span>`;
      hint.classList.add('on');
    },
    toast(text, kind) {
      const n = el('div', `huy-card huy-toast ${kind || ''}`, text);
      toasts.appendChild(n);
      setTimeout(() => {
        n.style.transition = 'opacity .3s';
        n.style.opacity = '0';
        setTimeout(() => n.remove(), 320);
      }, kind === 'gold' ? 2200 : 1700);
      while (toasts.children.length > 4) toasts.firstChild.remove();
    },

    /* 钓鱼 */
    fishOpen(titleText, need, tip) {
      fTitle.textContent = titleText || '上钩了';
      fTip.textContent = tip || '看准时机收线';
      fPips.forEach((p) => p.classList.remove('on'));
      fTip.dataset.need = need;
      fish.classList.add('on');
    },
    fishUpdate(zoneC, zoneW, mark, hits, need, tension) {
      fZone.style.left = `${((zoneC - zoneW / 2) * 100).toFixed(2)}%`;
      fZone.style.width = `${(zoneW * 100).toFixed(2)}%`;
      fMark.style.left = `calc(${(mark * 100).toFixed(2)}% - 2.5px)`;
      for (let i = 0; i < fPips.length; i++) fPips[i].classList.toggle('on', i < hits);
      fTen.style.width = `${(Math.max(0, Math.min(1, tension)) * 100).toFixed(1)}%`;
      if (need !== undefined) fTip.dataset.need = need;
    },
    fishHit(ok) {
      fMark.classList.add('hit');
      setTimeout(() => fMark.classList.remove('hit'), 130);
      if (ok) fPips.forEach((p, i) => p.classList.toggle('on', i < Number(fTip.dataset.need || 3) && p.classList.contains('on')));
    },
    fishClose() {
      fish.classList.remove('on');
    },
  };

  /* ---------------- 标题 / 暂停 / 说明 / 商店 / 结算 / 结局 ---------------- */
  function buildTitle(save) {
    const b = title.box;
    b.innerHTML = '';
    b.appendChild(el('h1', null, '海屿 · 守灯'));
    b.appendChild(el('p', 'h-box-sub', '风暴前的三天。劈柴、钓鱼、点亮灯塔——然后在浪打过来之前回到屋里。'));
    const cont = btn(save && save.day ? `继续 · 第 ${save.day} 天` : '开始新的一局', () => call('start', false), 'pri');
    b.appendChild(cont);
    if (save && save.day) b.appendChild(btn('从头再来', () => call('start', true), 'ghost'));
    b.appendChild(btn('玩法说明', () => U.show('help')));
    const opts = el('div', 'huy-opts');
    const mkOpt = (label, on, fn) => {
      const o = el('div', `huy-opt ${on ? 'on' : ''}`, label);
      o.addEventListener('click', () => {
        call('uiTap');
        fn(o);
      });
      return o;
    };
    const q = U.quality || 'mid';
    opts.appendChild(mkOpt('画面 流畅', q === 'low', (n) => { setQ(n, 'low'); }));
    opts.appendChild(mkOpt('画面 均衡', q === 'mid', (n) => { setQ(n, 'mid'); }));
    opts.appendChild(mkOpt('画面 精细', q === 'high', (n) => { setQ(n, 'high'); }));
    U.soundOn = U.soundOn !== false;
    opts.appendChild(mkOpt('音效 开', U.soundOn, (n) => {
      U.soundOn = !U.soundOn;
      opts.querySelectorAll('.huy-opt').forEach((x) => {
        if (x.textContent.indexOf('音效') === 0) x.classList.toggle('on', U.soundOn);
      });
      call('sound', U.soundOn);
    }));
    b.appendChild(opts);
    b.appendChild(el('p', 'h-box-sub', U.touch
      ? '手机：左半屏拖动 = 走路，右半屏拖动 = 转视角，双指捏合 = 拉近。'
      : '电脑：WASD 移动 · 鼠标拖拽转视角 · 滚轮缩放 · E 交互 · 空格 动作 · Esc 暂停。'));
  }

  function setQ(n, lvl) {
    U.quality = lvl;
    const o = n.parentElement;
    o.querySelectorAll('.huy-opt').forEach((x) => {
      if (x.textContent.indexOf('画面') === 0) x.classList.remove('on');
    });
    n.classList.add('on');
    call('quality', lvl);
  }

  function buildPause(info) {
    const b = pause.box;
    b.innerHTML = '';
    b.appendChild(el('h1', null, '已暂停'));
    b.appendChild(el('p', 'h-box-sub', info || '海还在动，故事先停一下。'));
    b.appendChild(btn('继续游戏', () => { U.hideAll(); call('resume'); }, 'pri'));
    b.appendChild(btn('玩法说明', () => U.show('help')));
    b.appendChild(btn('保存并回标题', () => call('toTitle')));
    const opts = el('div', 'huy-opts');
    const t = el('div', `huy-opt ${U.soundOn ? 'on' : ''}`, U.soundOn ? '音效 开' : '音效 关');
    t.addEventListener('click', () => {
      U.soundOn = !U.soundOn;
      t.classList.toggle('on', U.soundOn);
      t.textContent = U.soundOn ? '音效 开' : '音效 关';
      call('sound', U.soundOn);
    });
    opts.appendChild(t);
    // 暂停里也要能改画质：手机上跑不动的时候，没人会退回标题再去调
    const q = U.quality || 'mid';
    const mkQ = (label, lvl) => {
      const o = el('div', `huy-opt ${q === lvl ? 'on' : ''}`, label);
      o.addEventListener('click', () => { call('uiTap'); setQ(o, lvl); });
      return o;
    };
    opts.appendChild(mkQ('画面 流畅', 'low'));
    opts.appendChild(mkQ('画面 均衡', 'mid'));
    opts.appendChild(mkQ('画面 精细', 'high'));
    b.appendChild(opts);
  }

  function buildHelp() {
    const b = help.box;
    b.innerHTML = '';
    b.appendChild(el('h1', null, '玩法说明'));
    b.appendChild(el('p', 'h-box-sub', '你的活儿：让这座岛在风暴夜里也是亮的。'));
    const g1 = el('div', 'huy-help');
    const rows = U.touch ? [
      ['左半屏', '拖动向杆走路，推到边缘疾行（耗体力）'],
      ['右半屏', '拖拽转视角，双指捏合缩放'],
      ['动作', '抛竿 / 收线 / 搬东西 / 上船下船'],
      ['交互', '柴堆、货箱、收购台、灯塔零件'],
      ['提灯', '夜里点亮，走得稳，也暖一点'],
      ['⏸', '暂停与保存'],
    ] : [
      ['WASD / ↑↓←→', '走路（相对镜头）'],
      ['Shift', '疾行（耗体力）'],
      ['鼠标拖拽 / 滚轮', '转视角 / 拉近拉远'],
      ['空格', '抛竿、收线、确认、上下船'],
      ['E', '交互：拾柴、捞货箱、卖货、装零件'],
      ['F', '提灯开关'],
      ['Esc / P', '暂停'],['H', '本说明'],
    ];
    for (const [k, v] of rows) {
      g1.appendChild(el('b', null, k));
      g1.appendChild(el('span', null, v));
    }
    b.appendChild(g1);
    b.appendChild(el('h3', null, '三天目标'));
    const g2 = el('div', 'huy-grid');
    for (const t of [
      '白天：完成委托换金币，去收购台卖鱼卖货。',
      '傍晚 18:30 前：点亮栈桥灯 + 点燃营火，否则夜里体温掉得快。',
      '攒齐 3 件灯塔零件并装上，塔亮 = 赢。',
      '最后一天夜里是风暴：待在火上或屋里，硬冲进海里会很疼。',
    ]) {
      g2.appendChild(el('div', 'huy-kv', `<span>${t}</span>`));
    }
    b.appendChild(g2);
    b.appendChild(btn('明白了', () => { U.hideAll(); call('resume'); }, 'pri'));
  }

  function buildShop(items, coins) {
    const b = shop.box;
    b.innerHTML = '';
    b.appendChild(el('h1', null, '收购台'));
    b.appendChild(el('p', 'h-box-sub', `身上 <b style="color:var(--accent)">${coins}</b> 金币 · 卖货在同一个台子`));
    const g = el('div', 'huy-grid huy-scroll');
    for (const it of items) {
      const row = el('div', 'huy-kv');
      row.style.alignItems = 'center';
      const left = el('div');
      left.innerHTML = `<b style="color:var(--text)">${it.zh}</b>
        <div style="color:var(--dim);font-size:12px;margin-top:2px">${it.desc}</div>`;
      const right = el('div');
      right.style.textAlign = 'right';
      if (it.owned) {
        right.innerHTML = `<span style="color:var(--accent)">已升级</span>`;
      } else {
        const bb = el('button', 'huy-btn' + (it.afford ? ' pri' : ''), `${it.cost} 金`);
        bb.type = 'button';
        bb.style.cssText = 'width:auto;padding:8px 14px;margin:0;font-size:13.5px;opacity:' + (it.afford ? '1' : '.45');
        bb.disabled = !it.afford;
        bb.addEventListener('click', () => {
          call('uiTap');
          call('buy', it.id);
        });
        right.appendChild(bb);
      }
      row.append(left, right);
      g.appendChild(row);
    }
    b.appendChild(g);
    b.appendChild(btn('卖掉身上的货', () => call('sellAll'), ''));
    b.appendChild(btn('离开', () => { U.hideAll(); call('resume'); }, 'ghost'));
  }

  function buildSummary(d, isLast) {
    const b = sum.box;
    b.innerHTML = '';
    b.appendChild(el('h1', null, `第 ${d.day} 天 · 收工`));
    b.appendChild(el('div', 'huy-stars', '★'.repeat(d.stars) + '<span style="color:rgba(255,255,255,.2)">' + '★'.repeat(3 - d.stars) + '</span>'));
    const g = el('div', 'huy-grid');
    for (const [k, v] of d.rows) g.appendChild(el('div', 'huy-kv', `<span>${k}</span><b>${v}</b>`));
    b.appendChild(g);
    if (d.note) b.appendChild(el('p', 'h-box-sub', d.note));
    b.appendChild(btn(isLast ? '面对风暴之夜' : `睡一觉 · 第 ${d.day + 1} 天`, () => call('nextDay'), 'pri'));
  }

  function buildEnd(win, d) {
    const b = end.box;
    b.innerHTML = '';
    b.appendChild(el('h1', null, win ? '灯塔亮了' : '被浪送回了岸上'));
    b.appendChild(el('p', 'h-box-sub', win
      ? '光柱扫过海面，最后一班船看见了你的岛。'
      : '命比面子重要。岛还在，火种也还在。'));
    const g = el('div', 'huy-grid');
    for (const [k, v] of d.rows) g.appendChild(el('div', 'huy-kv', `<span>${k}</span><b>${v}</b>`));
    b.appendChild(g);
    b.appendChild(btn(win ? '再守一次' : '继续守岛', () => call(win ? 'restart' : 'continueAfterDown'), 'pri'));
  }

  U.buildTitle = buildTitle;
  U.buildPause = buildPause;
  U.buildHelp = buildHelp;
  U.buildShop = buildShop;
  U.buildSummary = buildSummary;
  U.buildEnd = buildEnd;
  U.quality = U.quality || 'mid';
  U.soundOn = U.soundOn !== false;

  return U;
}
