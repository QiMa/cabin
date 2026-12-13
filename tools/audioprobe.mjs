// 环境声分层回归：把游戏快进到指定的（日子，时刻，风暴）格点，读回六层电平，
// 断言「这时候该响的在响、不该响的闭嘴」。只在无头 QA 时用，游戏本体不会 import 它。
//
//   node tools/shot.mjs http://127.0.0.1:5173/ shot-audio.png 500 ^
//     "import('/tools/audioprobe.mjs').then(m=>m.run())"
//
// 为什么读电平而不是录声音：事件层由 user 直接把关——rainTick 要求 user.rain > 0.02，
// gullCall 要求 user.gull > 0.05（src/audio.js update）。所以 user 为 0 就等于这一层
// 一声不出，用不着真接声卡。连续声床则是 gain = user * TRIM，同一组数字。
//
// 坑（第一版踩过）：core.step(dt, time, env, night, wx) 的第 4 个参数就是 night，
// qa.mjs 为了跑玩法一直传 0。这里必须传真的 nightFactor(env)，否则昼夜这一维根本没被驱动，
// 「夜里海鸥闭嘴」会假通过。
import { sampleEnv, nightFactor } from '../src/env.js';

const EPS = 1e-6;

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
  const AU = g.audio;
  if (!AU || !AU.layers) return { ok: false, error: 'audio.layers() 不可用' };

  if (g.mode !== 'play') g.start(true);

  // 回归哨兵：旁听每一次 setLayer，记下任何非有限的层值和当时的世界状态。
  // 纯观察，不改写入参——否则 NaN 被悄悄换成 0，这条断言就永远过了。
  const diag = [];
  const origSet = AU.setLayer;
  AU.setLayer = function (n, v) {
    if (diag.length < 4 && !Number.isFinite(v)) {
      diag.push({
        layer: n, value: String(v),
        wind: S.wind, Gt: G.t, day: G.day, storm: G.storm, fire: G.fire,
        hour: S.hour, wx: S.weatherKey, wxr: S.weather && S.weather.rain,
      });
    }
    return origSet.call(AU, n, v);
  };

  let t = 0;

  // AU.layers() 返回的是活的引用，后面的测试（钉 S.wind、传送到深海）会继续改写它，
  // 早先格点的读数就会跟着变。当场拷成普通数字，断言才测的是它自己那一刻的值。
  const snap = () => JSON.parse(JSON.stringify(AU.layers()));

  // 传真实 night，别学 qa.mjs 传 0
  const tick = (sec) => {
    const n = Math.max(1, Math.round(sec / 0.05));
    for (let i = 0; i < n; i++) {
      t += 0.05;
      const env = sampleEnv(S.hour);
      g.step(0.05, t, env, nightFactor(env), S.weather);
    }
  };

  // 格点：先把世界摆到 (day, hour, storm)，再跑半秒让 scheduleWeather 与去抖都落定
  const at = (day, hour, storm = 0) => {
    G.mode = 'play';
    G.day = day;
    S.hour = hour;
    G.storm = storm;
    G.stormDawn = false;
    G.stormDone = false;
    tick(0.5);
    return snap();
  };

  const r3 = (v) => Math.round(v * 1000) / 1000;

  /* ---- 1. 下雨的日子必须有雨声（回归的主案）---- */
  const rainDay = at(2, 14, 0);          // 第二天午后：scheduleWeather 给 rain
  const clearDay = at(1, 10, 0);         // 第一天上午：clear
  add('雨天雨层开（user.rain > 0.02 才会下滴雨）', rainDay.rain.user > 0.02, {
    rain: r3(rainDay.rain.user), level: r3(rainDay.rain.level), wx: S.weatherKey,
  });

  /* ---- 2. 晴天必须安静，别把雨声当底噪常驻 ---- */
  add('晴天雨层关', clearDay.rain.user < EPS, { rain: r3(clearDay.rain.user), wx: S.weatherKey });

  /* ---- 3. 暴雨比小雨响，雨要有挡位 ---- */
  const stormy = at(3, 14, 1);
  add('暴雨雨层压过小雨', stormy.rain.user > rainDay.rain.user + 0.05, {
    storm: r3(stormy.rain.user), rain: r3(rainDay.rain.user),
  });

  /* ---- 4. 海鸥是昼行性的 ---- */
  const noon = at(1, 12, 0);
  const midnight = at(2, 2.0, 0);
  add('正午海鸥在叫', noon.gull.user > 0.3, { gull: r3(noon.gull.user), night: r3(nightFactor(sampleEnv(12))) });
  add('凌晨海鸥闭嘴', midnight.gull.user < 0.02, {
    gull: r3(midnight.gull.user), night: r3(nightFactor(sampleEnv(2))),
  });

  /* ---- 5. 风暴里海鸥也不该叫，风声得抬上去 ---- */
  add('风暴静音海鸥', stormy.gull.user < 0.02, { gull: r3(stormy.gull.user) });
  add('风暴风声高于晴天', stormy.wind.level > clearDay.wind.level + 0.05, {
    storm: r3(stormy.wind.level), clear: r3(clearDay.wind.level),
  });

  /* ---- 6. 风层就是 S.wind 的线性映射（斜率 0.26，夹到 [0,1]）---- */
  // S.wind 的时间常数是 2 秒（core.js:1189），而格点窗口只有 0.5s，
  // 「雨天 vs 晴天」比出来的是滞后不是天气。所以这里直接钉住映射关系本身：
  // 设定 S.wind 后跑一步，用「那一步之后的」S.wind 当期望值，误差应当为 0。
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const windMap = [];
  for (const w of [0.3, 0.75, 1.4, 2.0, 4.0]) {
    G.storm = 0;
    S.wind = w;
    tick(0.05);
    const got = AU.layers().wind.user;
    windMap.push({ set: w, got: r3(got), exp: r3(clamp01(S.wind * 0.26)) });
  }
  add('风层 = S.wind × 0.26，超界夹到 1', windMap.every((r) => Math.abs(r.got - r.exp) < 1e-3), windMap);
  add('风层随 S.wind 单调抬升', windMap[3].got > windMap[1].got && windMap[1].got > windMap[0].got, {
    low: r3(windMap[0].got), mid: r3(windMap[1].got), high: r3(windMap[3].got),
  });

  /* ---- 7. 电平不许越过 TRIM 的天花板（TRIM.wind = 0.5）---- */
  add('风层电平不超 TRIM', stormy.wind.level <= 0.5 + EPS, { level: r3(stormy.wind.level) });

  /* ---- 8. 被搬动的两行不许退化：night 层与游泳阻尼 ---- */
  add('正午 night 层归零', noon.night.user < 0.02, { night: r3(noon.night.user) });
  const nightLanded = at(2, 2.0, 0);
  add('深夜 night 层抬起', nightLanded.night.user > 0.8, { night: r3(nightLanded.night.user) });

  // mode 是 player.update 每步按 surf.kind/depth 重算的（player.js:337/340），
  // 直接赋值下一 tick 就被冲掉；必须真的把人泡进深水里等浮力沉降切到 swim。
  const deep = g.world.spots[g.world.spots.length - 1];
  g.player.teleport(deep.x, deep.z, 0);
  let swimTicks = 0;
  while (g.player.mode !== 'swim' && swimTicks < 100) { tick(0.05); swimTicks++; }
  add('人真的漂到了 swim 态（否则这条没在测东西）', g.player.mode === 'swim', {
    mode: g.player.mode, depth: r3(g.player.depth), ticks: swimTicks,
  });
  // step 里音频块跑在 player.update 之前，所以「刚切到 swim」那一步的层值还是旧 mode，
  // 再走一步才能读到 swim 的 night 层。
  tick(0.1);
  const swimming = snap();
  add('潜水时 night 层压到三成半', swimming.night.user < nightLanded.night.user * 0.5, {
    swim: r3(swimming.night.user), land: r3(nightLanded.night.user),
  });

  /* ---- 9. 去抖：稳定态下不许每帧重下渐变 ---- */
  // setLayer 内部是 cancelAndHold + 0.9s 斜坡，每帧重下会把渐变掐在半路并刷满 automation 事件
  at(1, 12, 0);
  let calls = 0;
  const orig = AU.setLayer;
  AU.setLayer = function (n, v) { calls++; return orig.call(AU, n, v); };
  tick(5);
  AU.setLayer = orig;
  const frames = Math.round(5 / 0.05);
  add('稳定态 5 秒内 setLayer 调用远少于每帧一次', calls < frames, {
    calls, frames, ceiling: frames, // 无去抖时约 5 层 × 100 帧 = 500
  });

  /* ---- 10. 未知层名仍然只警告不抛错 ---- */
  let threw = false;
  try { AU.setLayer('nope', 0.5); } catch (e) { threw = true; }
  add('未知层名不抛错', !threw);

  AU.setLayer = origSet;
  add('没有非有限的层值喂给音频', diag.length === 0, diag);

  out.info.diag = diag;
  out.info.wind = { clear: r3(clearDay.wind.user), rain: r3(rainDay.wind.user), storm: r3(stormy.wind.user) };
  out.info.gull = { noon: r3(noon.gull.user), midnight: r3(midnight.gull.user), storm: r3(stormy.gull.user) };
  out.info.rain = { clear: r3(clearDay.rain.user), rain: r3(rainDay.rain.user), storm: r3(stormy.rain.user) };
  return out;
}
