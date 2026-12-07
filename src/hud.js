// 界面交互：把 DOM 控件接到场景回调
const WIND_WORDS = [
  [0.25, '无风'],
  [0.7, '微风'],
  [1.2, '中等'],
  [1.65, '大风'],
  [99, '风暴'],
];

export function createHud(handlers) {
  const $ = (s) => document.querySelector(s);
  const timeEl = $('#time');
  const timeOut = $('#time-out');
  const windEl = $('#wind');
  const windOut = $('#wind-out');
  const wxtOut = $('#wxt-out');
  const viewOut = $('#view-out');
  const fpsEl = $('#fps');
  const clockEl = $('#clock');
  const loader = $('#loader');

  function syncGroup(nodes, active) {
    for (const n of nodes) n.classList.toggle('on', n === active);
  }

  // 时间
  timeEl.addEventListener('input', () => {
    const h = parseFloat(timeEl.value);
    timeOut.textContent = handlers.onFormat(h);
    handlers.onTime(h);
  });
  const hourChips = [...document.querySelectorAll('[data-hour]')];
  for (const c of hourChips) {
    c.addEventListener('click', () => {
      const h = parseFloat(c.dataset.hour);
      timeEl.value = String(h);
      timeOut.textContent = handlers.onFormat(h);
      syncGroup(hourChips, c);
      handlers.onTime(h);
    });
  }

  // 天气
  const wxChips = [...document.querySelectorAll('[data-weather]')];
  for (const c of wxChips) {
    c.addEventListener('click', () => {
      syncGroup(wxChips, c);
      wxtOut.textContent = c.textContent;
      handlers.onWeather(c.dataset.weather);
    });
  }

  // 风
  windEl.addEventListener('input', () => {
    const w = parseFloat(windEl.value);
    windOut.textContent = (WIND_WORDS.find((v) => w <= v[0]) || WIND_WORDS[4])[1];
    handlers.onWind(w);
  });

  // 视角
  const viewChips = [...document.querySelectorAll('[data-view]')];
  for (const c of viewChips) {
    c.addEventListener('click', () => {
      syncGroup(viewChips, c);
      viewOut.textContent = c.textContent;
      handlers.onView(c.dataset.view);
    });
  }

  // 开关
  const toggleChips = [...document.querySelectorAll('[data-toggle]')];
  for (const c of toggleChips) {
    c.addEventListener('click', () => {
      const on = !c.classList.contains('on');
      c.classList.toggle('on', on);
      handlers.onToggle(c.dataset.toggle, on);
    });
  }

  // 键盘
  window.addEventListener('keydown', (e) => {
    if (e.target && /input|textarea/i.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === ' ') {
      e.preventDefault();
      handlers.onFlow();
    } else if (k === 'r') {
      handlers.onView('wide');
      syncGroup(viewChips, document.querySelector('[data-view="wide"]'));
      viewOut.textContent = '全景';
    } else if (k === 'h') {
      const hidden = document.body.classList.toggle('nohud');
      for (const id of ['hud', 'title', 'hint', 'stat']) $(`#${id}`).style.display = hidden ? 'none' : '';
    } else if (handlers.onKey) {
      handlers.onKey(k);
    }
  });

  return {
    setClock(s) {
      clockEl.textContent = s;
      timeOut.textContent = s;
    },
    setFps(n) {
      fpsEl.textContent = String(n);
    },
    setHour(h) {
      timeEl.value = String(h);
      const s = handlers.onFormat(h);
      timeOut.textContent = s;
      clockEl.textContent = s;
    },
    hideLoader() {
      loader.classList.add('hide');
      setTimeout(() => loader.remove(), 1200);
    },
    fail(msg) {
      if (window.__haiyuFail) window.__haiyuFail(msg);
    },
  };
}
