// 程序化 WebAudio 音频引擎：海浪、海风、篝火、夜虫与全部交互音效均由代码合成，零外部资源、零依赖
import { mulberry32 } from './noise.js';

const LAYERS = ['sea', 'wind', 'fire', 'rain', 'night', 'gull'];
const BUSES = ['master', 'ambient', 'sfx'];
// 用户 0..1 → 绝对电平的映射表；整体混音只在这里调，免得魔法数散落到每个音色
const TRIM = { sea: 0.95, wind: 0.5, fire: 0.62, rain: 0.5, night: 1, gull: 0.7 };
// 层音量渐变时长：短于 0.5s 会被听出"突然启动"，长于 1.2s 天气切换就显得迟钝
const RAMP = 0.9;

/** 创建音频引擎。首次 resume()（须在用户手势里调用）才真正建 AudioContext。 环境没有 WebAudio 时所有方法静默返回，绝不抛错打断游戏主循环。 */
export function createAudio(opts = {}) {
  const rnd = mulberry32((opts.seed >>> 0) || 20260607);
  const AC = typeof window === 'undefined' ? null : window.AudioContext || window.webkitAudioContext;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + (b - a) * rnd();
  const warned = new Set();

  let ctx = null;
  let disposed = false;
  let enabled = opts.enabled !== false;
  let stormAmt = 0;
  let brown = null;
  let pink = null;
  let white = null;
  let masterGain = null;
  let toneLP = null;
  let comp = null;
  let ambientBus = null;
  let sfxBus = null;
  let windBP = null;
  let stormShelf = null;
  let grit = null;
  const reg = []; // 常驻节点登记，dispose 时统一断链
  const layerGain = {}; // sea/wind/... → GainNode
  const pool = []; // 共享短噪声"叮"声部
  let poolIdx = 0;
  const user = { sea: 0.7, wind: 0.35, fire: 0, rain: 0, night: 0, gull: 0.5 };
  const busVol = {
    master: clamp(opts.master === undefined ? 0.75 : opts.master),
    ambient: 0.9,
    sfx: 0.95,
  };
  // 事件计时全部挂在 update 上：setTimeout 在后台标签页会失控堆积成一串
  const clock = { fire: 0.4, rain: 0.2, gust: 7, gull: 9, thunder: 16 };

  function warnOnce(key, msg) {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(msg);
  }

  function keep(n) {
    reg.push(n);
    return n;
  }

  // ---------- 参数工具：慢变量一律 ramp / setTargetAtTime，直接赋值会出台阶咔哒 ----------

  function hold(p, t) {
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
    else p.cancelScheduledValues(t);
  }

  /** 打击型包络：线性起振 + 指数尾巴（指数到 0 非法，用 1e-4 收尾） */
  function env(p, t, peak, atk, dec) {
    hold(p, t);
    p.setValueAtTime(0.0001, t);
    p.linearRampToValueAtTime(Math.max(0.0002, peak), t + atk);
    p.exponentialRampToValueAtTime(0.0001, t + atk + Math.max(0.012, dec));
  }

  /** 有明确时长的渐变，用于总线与层音量 */
  function rampTo(p, v, dur) {
    if (!ctx) return;
    // 层音量是玩法侧算出来的浮点，一路没有兜底：任何一环出了 NaN/Infinity，
    // linearRampToValueAtTime 会直接抛错并冒泡穿整个主循环，一次算错就把音频
    // 连同画面一起带走。这里宁可停在当前值，也不让一个数污染整帧。
    if (!Number.isFinite(v) || !Number.isFinite(dur)) {
      warnOnce('rampTo', `[audio] 音量渐变收到非有限值，已忽略并保持当前值：v=${v} dur=${dur}`);
      return;
    }
    const t = ctx.currentTime;
    hold(p, t);
    p.linearRampToValueAtTime(v, t + dur);
  }

  /** 无级平滑，用于风暴、闷音这类连续手感量 */
  function glide(p, v) {
    if (!ctx) return;
    if (!Number.isFinite(v)) { warnOnce('glide', `[audio] 平滑量收到非有限值，已忽略：${v}`); return; }
    p.setTargetAtTime(v, ctx.currentTime, 0.09);
  }

  function gain(v) {
    const g = ctx.createGain();
    g.gain.value = v;
    return keep(g);
  }

  function filt(type, f, q) {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    if (q !== undefined) b.Q.value = q;
    return keep(b);
  }

  // ---------- 噪声缓冲：棕 / 粉 / 白三种颜色，开局生成一次，全程共用 ----------

  function noiseBuf(seconds, kind) {
    const sr = ctx.sampleRate;
    const n = Math.max(256, Math.floor(sr * seconds));
    const buf = ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let low = 0;
    for (let i = 0; i < n; i++) {
      const w = rnd() * 2 - 1;
      if (kind === 'white') {
        d[i] = w * 0.6;
      } else if (kind === 'pink') {
        // Paul Kellet 近似：三段一阶低通并联，1/f 能量分布最像风
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
      } else {
        // 棕噪声＝泄漏积分，能量堆在低频，是浪与雷的底座
        low = (low + 0.021 * w) / 1.021;
        d[i] = low * 3.4;
      }
    }
    // 循环接缝交叉淡化：棕噪声含直流，不淡化每 7 秒会"咚"一声
    const f = Math.floor(sr * 0.3);
    for (let i = 0; i < f; i++) {
      const k = i / f;
      d[n - f + i] = d[n - f + i] * (1 - k) + d[i] * k;
    }
    let mx = 1e-6;
    for (let i = 0; i < n; i++) if (Math.abs(d[i]) > mx) mx = Math.abs(d[i]);
    const s = 0.7 / mx;
    for (let i = 0; i < n; i++) d[i] *= s;
    return buf;
  }

  function loopSrc(buf) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    keep(s);
    s.start(0);
    return s;
  }

  // ---------- 常驻图：三条噪声源 → 六条环境层 → ambient/sfx 总线 → 压缩 → 主音量 ----------

  function build() {
    ctx = new AC({ latencyHint: 'interactive' });
    // 压缩放在总线之后、主音量之前，兜住"浪＋雨＋雷"叠加时的削波；
    // 全局闷音 toneLP 再往后一级， underwater／濒死时只削高频不动动态
    masterGain = gain(enabled ? busVol.master : 0);
    masterGain.connect(ctx.destination);
    toneLP = filt('lowpass', 20000, 0.7);
    toneLP.connect(masterGain);
    comp = keep(ctx.createDynamicsCompressor());
    comp.threshold.value = -15;
    comp.knee.value = 26;
    comp.ratio.value = 3.2;
    comp.attack.value = 0.006;
    comp.release.value = 0.25;
    comp.connect(toneLP);
    ambientBus = gain(busVol.ambient);
    ambientBus.connect(comp);
    sfxBus = gain(busVol.sfx);
    sfxBus.connect(comp);
    brown = noiseBuf(7, 'brown');
    pink = noiseBuf(7, 'pink');
    white = noiseBuf(7, 'white');
    const bs = loopSrc(brown);
    const ps = loopSrc(pink);
    const ws = loopSrc(white);
    // sea：棕噪声低通成涌浪，0.11Hz LFO 让音量像潮一样呼吸；
    // 另开一路 2200Hz 高通的"白沫"，与涌浪反相——浪头落下时泡沫才亮
    layerGain.sea = gain(user.sea * TRIM.sea);
    layerGain.sea.connect(ambientBus);
    const seaLP = filt('lowpass', 420, 0.8);
    const swell = gain(0.5);
    const seaLfo = keep(ctx.createOscillator());
    seaLfo.frequency.value = 0.11;
    const seaDepth = gain(0.45);
    seaLfo.connect(seaDepth);
    seaDepth.connect(swell.gain);
    bs.connect(seaLP);
    seaLP.connect(swell).connect(layerGain.sea);
    const foamHP = filt('highpass', 2200, 0.7);
    const foam = gain(0.16);
    const foamDepth = gain(-0.12); // 增益取负＝反相，省掉一个反相节点
    seaLfo.connect(foamDepth).connect(foam.gain);
    bs.connect(foamHP);
    foamHP.connect(foam).connect(layerGain.sea);
    seaLfo.start(0);
    // wind：粉噪声过 Q=0.7 带通，中心 520Hz；极慢 LFO 把中心在 300–900Hz 之间来回扫，
    // 听感就是"风向变了"；偶发的"呼——"由 update 排程调 gust 音色，共用同一层音量
    layerGain.wind = gain(user.wind * TRIM.wind);
    layerGain.wind.connect(ambientBus);
    windBP = filt('bandpass', 520, 0.7);
    const windLfo = keep(ctx.createOscillator());
    windLfo.frequency.value = 0.037;
    const windAmt = gain(300);
    windLfo.connect(windAmt).connect(windBP.frequency);
    ps.connect(windBP).connect(layerGain.wind);
    windLfo.start(0);
    // fire：棕噪声低通 900Hz 铺"火床"，噼啪由 ping 池打在同一个层音量上
    layerGain.fire = gain(user.fire * TRIM.fire);
    layerGain.fire.connect(ambientBus);
    const fireLP = filt('lowpass', 900, 0.9);
    bs.connect(fireLP).connect(layerGain.fire);
    // rain：白噪声高通 900Hz 是"沙沙"的雨幕，单滴水用 ping 池点缀
    layerGain.rain = gain(user.rain * TRIM.rain);
    layerGain.rain.connect(ambientBus);
    const rainHP = filt('highpass', 900, 0.7);
    ws.connect(rainHP).connect(layerGain.rain);
    // night：两只高频"蟋蟀"，共用一路 27Hz 方波颤音做 chirp 串；
    // AM 深度只有 0.012，夜虫一响过就变成电子噪音、把夜压死了
    layerGain.night = gain(user.night * TRIM.night);
    layerGain.night.connect(ambientBus);
    const trem = keep(ctx.createOscillator());
    trem.type = 'square';
    trem.frequency.value = 27;
    const tremAmt = gain(0.012);
    trem.connect(tremAmt);
    for (let i = 0; i < 2; i++) {
      const o = keep(ctx.createOscillator());
      o.type = i ? 'triangle' : 'sine';
      o.frequency.value = 4200 + i * 820 + rand(-140, 140);
      const am = gain(i ? 0.009 : 0.012);
      tremAmt.connect(am.gain);
      o.connect(am).connect(layerGain.night);
      o.start(0);
    }
    trem.start(0);
    // gull：层里只留音量节点；哨音是 6–16s 一次的瞬态，用完即弃
    layerGain.gull = gain(user.gull * TRIM.gull);
    layerGain.gull.connect(ambientBus);
    // 风暴低频隆隆：棕噪声经 lowshelf 抬低频，shelf 的 gain 就是风暴强度
    stormShelf = filt('lowshelf', 110, 0.7);
    stormShelf.gain.value = 0;
    bs.connect(stormShelf).connect(ambientBus);
    // 雷声软削波曲线，只算一次
    grit = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      grit[i] = Math.tanh(x * 2.4) * 0.86;
    }
    // 短噪声"叮"声部池：篝火噼啪与雨滴共用，避免高频触发时反复建节点
    for (let i = 0; i < 3; i++) {
      const g = gain(0.0001);
      const f = filt('bandpass', 1800, 7);
      const s = ctx.createBufferSource();
      s.buffer = white;
      s.loop = true;
      keep(s);
      s.connect(f).connect(g);
      s.start(0);
      pool.push({ g, f });
    }
  }

  /** 从池里借一路短噪声：中心频率现设，包络排程，目标层现场改接 */
  function ping(t, dur, freq, peak, dest) {
    if (!pool.length) return;
    const v = pool[poolIdx++ % pool.length];
    v.f.frequency.setValueAtTime(freq, t);
    env(v.g.gain, t, peak, 0.0015, dur);
    try { v.g.disconnect(); } catch (e) { /* 尚未接出 */ }
    v.g.connect(dest);
  }

  function pickBuf(k) {
    return k === 'brown' ? brown : k === 'pink' ? pink : white;
  }

  /** 一次性噪声声部：共享噪声缓冲 + 可选频率扫过。 只在事件里调用（绝不逐帧），结束后主动断开，整条链靠 GC 回收。 */
  function nb(t, dur, dest, o) {
    if (!ctx) return null;
    const s = ctx.createBufferSource();
    s.buffer = pickBuf(o.buf);
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = o.type || 'lowpass';
    f.Q.value = o.q === undefined ? 0.8 : o.q;
    f.frequency.setValueAtTime(Math.max(20, o.f0), t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + dur);
    const g = ctx.createGain();
    env(g.gain, t, o.peak, o.atk === undefined ? 0.004 : o.atk, dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, rand(0, 6));
    s.stop(t + dur + 0.03);
    s.onended = () => {
      try { g.disconnect(); f.disconnect(); } catch (e) { /* 已断开 */ }
    };
    return g;
  }

  /** 一次性振荡器音：f1 非空即做频率滑移 */
  function tn(type, f0, t, dur, peak, dest, p) {
    if (!ctx) return null;
    const q = p || {};
    const x = ctx.createOscillator();
    x.type = type;
    x.frequency.setValueAtTime(Math.max(1, f0), t);
    if (q.f1) x.frequency.exponentialRampToValueAtTime(Math.max(1, q.f1), t + dur);
    if (q.detune) x.detune.value = q.detune;
    const g = ctx.createGain();
    env(g.gain, t, peak, q.atk === undefined ? Math.min(0.012, dur * 0.25) : q.atk, dur);
    x.connect(g).connect(dest);
    x.start(t);
    x.stop(t + dur + 0.03);
    x.onended = () => {
      try { g.disconnect(); } catch (e) { /* 已断开 */ }
    };
    return g;
  }

  /** 旋律小工具：等间隔排几颗音；bell=true 补一颗极短高频"点评"，得到木铃感 */
  function melody(t, out, o, freqs, gap, dur, peak, bellOn) {
    for (let i = 0; i < freqs.length; i++) {
      const t0 = t + i * gap;
      const f = freqs[i] * o.rate;
      tn('triangle', f, t0, dur, peak * o.vol, out);
      tn('sine', f * 2, t0, dur * 0.5, peak * 0.34 * o.vol, out);
      if (bellOn) {
        nb(t0, 0.014, out, { type: 'bandpass', f0: f * 3.1, q: 2, peak: 0.05 * o.vol, atk: 0.001 });
      }
    }
  }

  /** 钟：基频 + 1 / 2.0 / 2.7 / 4.1 倍分音。非整数比才是寺钟，整数比听着像音叉 */
  function bell(t, out, o, base, dec, body, bright) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = bright;
    lp.connect(out);
    const parts = [1, 2, 2.7, 4.1];
    const lvl = [1, 0.4, 0.3, 0.15];
    let last = null;
    for (let i = 0; i < parts.length; i++) {
      const d = dec * (1 - i * 0.15);
      const x = ctx.createOscillator();
      x.type = i ? 'sine' : 'triangle';
      x.frequency.setValueAtTime(base * parts[i] * o.rate, t);
      const og = ctx.createGain();
      env(og.gain, t, body * lvl[i] * o.vol, 0.005, d);
      x.connect(og).connect(lp);
      x.start(t);
      x.stop(t + d + 0.05);
      last = x;
    }
    nb(t, 0.05, lp, { type: 'bandpass', f0: base * 4.6 * o.rate, q: 1.4, peak: 0.05 * o.vol, atk: 0.001 });
    // 挂到最长的那颗分音上收尾，整条钟链一起断掉
    if (last) {
      last.onended = () => {
        try { lp.disconnect(); } catch (e) { /* 已断开 */ }
      };
    }
  }

  // 火噼啪 / 雨滴：都从 ping 池借声部，音量再乘各层自身的电平
  function crackle(t, lvl) {
    ping(t + rand(0, 0.012), rand(0.018, 0.06), rand(900, 3400), 0.24 * lvl * rand(0.5, 1), layerGain.fire);
  }

  function rainTick(t, lvl) {
    ping(t, rand(0.02, 0.05), rand(1700, 4300), 0.11 * lvl * rand(0.5, 1), layerGain.rain);
  }

  /** 海鸥：2–3 次下滑哨音（约 1900→900Hz）叠一点颤音，才不像示波器叫 */
  function gullCall(t, lvl) {
    const n = rnd() < 0.45 ? 3 : 2;
    for (let c = 0; c < n; c++) {
      const t0 = t + c * rand(0.24, 0.36);
      const dur = rand(0.26, 0.42);
      const k = rand(0.9, 1.12);
      const x = ctx.createOscillator();
      x.type = 'triangle';
      x.frequency.setValueAtTime(1900 * k, t0);
      x.frequency.exponentialRampToValueAtTime(900 * k, t0 + dur);
      const vib = ctx.createOscillator();
      vib.frequency.value = rand(14, 21);
      const vd = ctx.createGain();
      vd.gain.value = 48;
      vib.connect(vd);
      vd.connect(x.frequency);
      const g = ctx.createGain();
      env(g.gain, t0, 0.09 * lvl * rand(0.7, 1), 0.03, dur);
      x.connect(g).connect(layerGain.gull);
      x.start(t0);
      x.stop(t0 + dur + 0.03);
      vib.start(t0);
      vib.stop(t0 + dur + 0.03);
      x.onended = () => {
        try { g.disconnect(); vd.disconnect(); } catch (e) { /* 已断开 */ }
      };
    }
  }

  // ---------- 音效表：全部现场合成，t 为起始时刻，out 已含声道处理 ----------

  const FX = {
    uiTap(t, out, o) {
      tn('sine', 1180 * o.rate, t, 0.035, 0.15 * o.vol, out, { f1: 820 * o.rate, atk: 0.001 });
      nb(t, 0.026, out, { type: 'bandpass', f0: 2600, q: 1.2, peak: 0.08 * o.vol, atk: 0.001 });
    },
    uiBack(t, out, o) {
      melody(t, out, o, [560, 396], 0.055, 0.1, 0.09, false);
    },
    uiOpen(t, out, o) {
      melody(t, out, o, [587, 880], 0.07, 0.2, 0.09, false);
    },
    uiWin(t, out, o) {
      melody(t, out, o, [784, 1176], 0.09, 0.45, 0.09, true);
    },
    step(t, out, o) {
      nb(t, 0.05, out, { buf: 'brown', f0: 180, f1: 110, q: 0.7, peak: 0.3 * o.vol, atk: 0.002 });
      nb(t, 0.02, out, { type: 'bandpass', f0: 2400 * o.rate, q: 1.1, peak: 0.05 * o.vol, atk: 0.001 });
    },
    splash(t, out, o) {
      nb(t, 0.4, out, { type: 'bandpass', f0: 3000, f1: 420, q: 0.9, peak: 0.42 * o.vol, atk: 0.004 });
      tn('sine', 130 * o.rate, t, 0.18, 0.22 * o.vol, out, { f1: 62 });
    },
    dive(t, out, o) {
      nb(t, 0.85, out, { type: 'bandpass', f0: 3600, f1: 210, q: 0.8, peak: 0.44 * o.vol, atk: 0.006 });
      tn('sine', 96 * o.rate, t, 0.6, 0.3 * o.vol, out, { f1: 38, atk: 0.01 });
      for (let i = 0; i < 3; i++) {
        nb(t + 0.3 + i * rand(0.08, 0.16), 0.04, out, { type: 'bandpass', f0: rand(900, 1800), f1: rand(1900, 2900), q: 4, peak: 0.06 * o.vol, atk: 0.002, });
      }
    },
    cast(t, out, o) {
      nb(t, 0.3, out, { buf: 'pink', type: 'bandpass', f0: 420, f1: 3200, q: 1.4, peak: 0.3 * o.vol, atk: 0.09 });
    },
    hook(t, out, o) {
      bell(t, out, o, 1568, 0.5, 0.12, 6500);
    },
    reel(t, out, o) {
      tn('square', 1180 * o.rate, t, 0.028, 0.07 * o.vol, out, { f1: 780, atk: 0.001 });
      nb(t, 0.03, out, { f0: 900, f1: 500, q: 1, peak: 0.16 * o.vol, atk: 0.001 });
    },
    catch(t, out, o) {
      melody(t, out, o, [523, 659, 784], 0.075, 0.3, 0.09, true);
      nb(t + 0.16, 0.3, out, { type: 'bandpass', f0: 2400, f1: 500, q: 1, peak: 0.2 * o.vol, atk: 0.01 });
    },
    release(t, out, o) {
      nb(t, 0.5, out, { f0: 1300, f1: 280, q: 0.9, peak: 0.24 * o.vol, atk: 0.03 });
      tn('sine', 520 * o.rate, t + 0.05, 0.3, 0.09 * o.vol, out, { f1: 330 });
    },
    pickup(t, out, o) {
      nb(t, 0.06, out, { type: 'bandpass', f0: 950, f1: 700, q: 1.6, peak: 0.28 * o.vol, atk: 0.001 });
      tn('triangle', 300 * o.rate, t, 0.1, 0.14 * o.vol, out, { f1: 240 });
    },
    coin(t, out, o) {
      tn('triangle', 1046 * o.rate, t, 0.09, 0.12 * o.vol, out);
      tn('triangle', 1568 * o.rate, t + 0.05, 0.4, 0.1 * o.vol, out);
      tn('sine', 3136 * o.rate, t + 0.05, 0.22, 0.04 * o.vol, out);
    },
    place(t, out, o) {
      nb(t, 0.11, out, { buf: 'brown', f0: 420, f1: 200, q: 0.9, peak: 0.34 * o.vol, atk: 0.002 });
      tn('sine', 186 * o.rate, t, 0.16, 0.16 * o.vol, out, { f1: 140 });
    },
    repair(t, out, o) {
      nb(t, 0.03, out, { f0: 1100, f1: 700, q: 1.2, peak: 0.2 * o.vol, atk: 0.001 });
      nb(t + 0.11, 0.03, out, { f0: 1400, f1: 800, q: 1.2, peak: 0.16 * o.vol, atk: 0.001 });
      tn('triangle', 2100 * o.rate, t + 0.11, 0.3, 0.05 * o.vol, out, { f1: 1700 });
    },
    bellDusk(t, out, o) {
      bell(t, out, o, 392, 4, 0.16, 5200); // 黄昏：亮分音多留一点，隔海也听得见
    },
    bellNight(t, out, o) {
      bell(t, out, o, 240, 5, 0.14, 1300); // 夜里低通压住高频，只剩胸腔里的那口钟
    },
    fireLight(t, out, o) {
      nb(t, 0.55, out, { buf: 'brown', f0: 260, f1: 1500, q: 0.9, peak: 0.4 * o.vol, atk: 0.08 });
      for (let i = 0; i < 3; i++) {
        nb(t + 0.2 + i * rand(0.12, 0.22), rand(0.02, 0.05), out, { type: 'bandpass', f0: rand(1100, 3200), q: 6, peak: 0.14 * o.vol, atk: 0.001, });
      }
    },
    boatCreak(t, out, o) {
      // 木头受力：低频折返拧两下，再叠一层窄带噪声的"吱"
      const dur = rand(0.7, 1.05);
      const b = 92 * o.rate;
      const x = ctx.createOscillator();
      x.type = 'triangle';
      x.frequency.setValueAtTime(b, t);
      x.frequency.linearRampToValueAtTime(b * 1.35, t + dur * 0.3);
      x.frequency.linearRampToValueAtTime(b * 0.86, t + dur * 0.62);
      x.frequency.linearRampToValueAtTime(b * 1.12, t + dur);
      const g = ctx.createGain();
      env(g.gain, t, 0.11 * o.vol, dur * 0.3, dur * 0.6);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 420;
      bp.Q.value = 2.4;
      x.connect(g).connect(bp).connect(out);
      x.start(t);
      x.stop(t + dur + 0.05);
      nb(t + rand(0, 0.15), dur * 0.5, out, { type: 'bandpass', f0: 700, f1: 380, q: 5, peak: 0.09 * o.vol, atk: 0.1, });
      x.onended = () => {
        try { g.disconnect(); bp.disconnect(); } catch (e) { /* 已断开 */ }
      };
    },
    hullHit(t, out, o) {
      tn('sine', 72 * o.rate, t, 0.34, 0.36 * o.vol, out, { f1: 42, atk: 0.003 });
      nb(t, 0.14, out, { buf: 'brown', f0: 280, f1: 140, q: 0.9, peak: 0.3 * o.vol, atk: 0.002 });
    },
    gust(t, out, o) {
      const dur = rand(1, 1.6) / o.rate;
      // 起振比衰减慢，才是"风来了—又过去"的纺锤形
      nb(t, dur, out, { buf: 'pink', type: 'bandpass', f0: 320, f1: 900, q: 1.1, peak: 0.3 * o.vol, atk: dur * 0.45 });
      nb(t + dur * 0.4, dur * 0.6, out, { buf: 'pink', type: 'bandpass', f0: 900, f1: 380, q: 1.3, peak: 0.18 * o.vol, atk: dur * 0.2, });
    },
    thunder(t, out, o) {
      const dur = rand(3, 6) / clamp(o.rate, 0.6, 1.6);
      const s = ctx.createBufferSource();
      s.buffer = brown;
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = 0.9;
      // 300→80Hz：高频先跑掉，剩下的隆隆越拖越低，像雷在远处滚走
      f.frequency.setValueAtTime(300, t);
      f.frequency.exponentialRampToValueAtTime(80, t + dur);
      const ws = ctx.createWaveShaper();
      ws.curve = grit; // 一点点软削波：纯滤波的雷太"棉"，加了谐波才有砂感
      ws.oversample = '2x';
      const g = ctx.createGain();
      env(g.gain, t, 0.55 * o.vol, 0.14, dur);
      s.connect(f).connect(ws).connect(g).connect(out);
      s.start(t, rand(0, 5));
      s.stop(t + dur + 0.06);
      tn('sine', 58, t + rand(0, 0.3), dur * 0.8, 0.3 * o.vol, out, { f1: 32, atk: 0.2 });
      s.onended = () => {
        try { g.disconnect(); ws.disconnect(); f.disconnect(); } catch (e) { /* 已断开 */ }
      };
    },
    hurt(t, out, o) {
      tn('square', 300 * o.rate, t, 0.14, 0.11 * o.vol, out, { f1: 130 });
      tn('sawtooth', 214 * o.rate, t, 0.18, 0.06 * o.vol, out, { f1: 96, detune: 18 });
      nb(t, 0.1, out, { buf: 'brown', f0: 520, f1: 180, q: 0.9, peak: 0.24 * o.vol, atk: 0.002 });
    },
    heal(t, out, o) {
      tn('sine', 660 * o.rate, t, 0.55, 0.1 * o.vol, out, { f1: 792 });
      tn('sine', 990 * o.rate, t + 0.06, 0.5, 0.06 * o.vol, out, { f1: 1188 });
      nb(t + 0.02, 0.4, out, { type: 'bandpass', f0: 5200, q: 1.6, peak: 0.05 * o.vol, atk: 0.1 });
    },
    sleep(t, out, o) {
      tn('sine', 392 * o.rate, t, 1.4, 0.13 * o.vol, out, { f1: 196, atk: 0.25 });
      nb(t, 1.3, out, { buf: 'brown', f0: 700, f1: 220, q: 0.8, peak: 0.22 * o.vol, atk: 0.5 });
    },
    wake(t, out, o) {
      tn('sine', 262 * o.rate, t, 0.8, 0.11 * o.vol, out, { f1: 392, atk: 0.1 });
      tn('sine', 523 * o.rate, t + 0.28, 0.5, 0.06 * o.vol, out);
      nb(t + 0.3, 0.03, out, { type: 'bandpass', f0: 4200, q: 2, peak: 0.05 * o.vol, atk: 0.002 });
    },
    star(t, out, o) {
      bell(t, out, o, 2093, 1.1, 0.08, 9000);
      nb(t + 0.02, 0.6, out, { type: 'bandpass', f0: 6200, q: 3, peak: 0.04 * o.vol, atk: 0.05 });
    },
    win(t, out, o) {
      // 六音五声（D 宫）：没有半音，怎么排都不难听
      melody(t, out, o, [587, 659, 740, 880, 988, 1175], 0.115, 0.5, 0.09, true);
      tn('sine', 147, t, 1.6, 0.09 * o.vol, out, { atk: 0.05 });
    },
    lose(t, out, o) {
      melody(t, out, o, [440, 392, 349, 330], 0.17, 0.7, 0.08, false);
      nb(t, 1.4, out, { buf: 'brown', f0: 240, f1: 90, q: 0.8, peak: 0.26 * o.vol, atk: 0.3 });
    },
    taskDone(t, out, o) {
      const f = [349, 440, 523];
      for (let i = 0; i < f.length; i++) {
        tn('triangle', f[i] * o.rate, t + i * 0.045, 1.1, 0.08 * o.vol, out);
        tn('sine', f[i] * 2 * o.rate, t + i * 0.045, 0.5, 0.03 * o.vol, out);
      }
    },
    lowWarn(t, out, o) {
      // 血量低的提示：低、闷、两下，不能抢海风和 UI
      for (let i = 0; i < 2; i++) {
        tn('sine', (200 - i * 18) * o.rate, t + i * 0.17, 0.16, 0.13 * o.vol, out, { atk: 0.02 });
        nb(t + i * 0.17, 0.07, out, { buf: 'brown', f0: 380, q: 0.8, peak: 0.12 * o.vol, atk: 0.004 });
      }
    },
  };

  // ---------- 控制面 ----------

  const pans = []; // 声道节点池：循环复用，既不每帧建节点，也不越攒越多
  let panIdx = 0;
  let muffle = 1;

  function outFor(o) {
    // pan=0 直接落总线，一个节点都不多；老浏览器没有 StereoPanner 就忽略声道
    if (!o.pan || !ctx.createStereoPanner) return sfxBus;
    if (pans.length < 4) {
      const p = keep(ctx.createStereoPanner());
      p.pan.value = o.pan;
      p.connect(sfxBus);
      pans.push(p);
      return p;
    }
    const q = pans[panIdx++ % pans.length];
    glide(q.pan, o.pan);
    return q;
  }

  /** 触发音效。未 resume 或已挂起时直接丢弃：排在冻结的时间轴上会攒成一坨 */
  function sfx(name, o = {}) {
    if (!ctx || disposed || ctx.state !== 'running') return;
    const fn = FX[name];
    if (!fn) {
      warnOnce('sfx:' + name, '[audio] 未知音效名：' + name);
      return;
    }
    const p = {
      vol: clamp(o.vol === undefined ? 1 : o.vol, 0, 3),
      rate: clamp(o.rate === undefined ? 1 : o.rate, 0.25, 4),
      pan: clamp(o.pan === undefined ? 0 : o.pan, -1, 1),
    };
    fn(ctx.currentTime + 0.008, outFor(p), p);
  }

  function applyMaster() {
    if (!ctx) return;
    // 关闭只做淡出，节点一律留着：重建图的代价和爆音都比省这点内存贵
    rampTo(masterGain.gain, enabled ? busVol.master : 0, enabled ? 0.3 : 0.6);
  }

  function setEnabled(v) {
    enabled = !!v;
    applyMaster();
  }

  function setBus(name, v) {
    if (BUSES.indexOf(name) < 0) {
      warnOnce('bus:' + name, '[audio] 未知总线名：' + name);
      return;
    }
    busVol[name] = clamp(v);
    if (!ctx) return;
    if (name === 'ambient') glide(ambientBus.gain, busVol.ambient);
    else if (name === 'sfx') glide(sfxBus.gain, busVol.sfx);
    else applyMaster();
  }

  function applyLayer(name) {
    if (!ctx || !layerGain[name]) return;
    let v = user[name];
    // 风暴只抬风声（gust 也落在这一层），其余层不被天气抢戏
    if (name === 'wind') v = clamp(v + 0.34 * stormAmt);
    rampTo(layerGain[name].gain, v * TRIM[name], RAMP);
  }

  function setLayer(name, v) {
    if (LAYERS.indexOf(name) < 0) {
      warnOnce('layer:' + name, '[audio] 未知环境层名：' + name);
      return;
    }
    user[name] = clamp(v);
    applyLayer(name);
  }

  /** 风暴：抬低频隆隆、抬风层、把风带通中心推高，同时打开自动雷声 */
  function setStorm(v) {
    stormAmt = clamp(v);
    if (!ctx) return;
    glide(stormShelf.gain, 15 * stormAmt * stormAmt);
    glide(stormShelf.frequency, 100 + 70 * stormAmt);
    glide(windBP.frequency, 520 + 260 * stormAmt);
    applyLayer('wind');
  }

  function applyMuffle() {
    if (!ctx) return;
    // 1＝全开，0＝闷在水下；指数映射让"开始发闷"这一段更容易捏准
    const nyq = Math.max(1200, ctx.sampleRate / 2 - 200);
    glide(toneLP.frequency, Math.min(nyq, 240 * Math.pow(84, muffle)));
  }

  function setLowPass(v) {
    muffle = clamp(v);
    applyMuffle();
  }

  /** 首次必须在用户手势里调：否则浏览器不给 AudioContext 进 running */
  async function resume() {
    if (disposed || !AC) return;
    if (!ctx) {
      try { build(); } catch (e) { console.warn('[audio] AudioContext 初始化失败，已静默降级'); return; }
      applyMuffle();
    }
    try { if (ctx.state !== 'running') await ctx.resume(); } catch (e) { /* 手势之外被拒，下次再试就是 */ }
  }

  /** 每帧调用：驱动噼啪、雨滴、gust、海鸥与自动雷声的计时 */
  function update(dt) {
    if (!ctx || disposed || ctx.state !== 'running') return;
    if (typeof dt !== 'number' || !(dt > 0)) return;
    const d = dt > 0.25 ? 0.25 : dt; // 切回后台别把一串事件一起补响
    const t = ctx.currentTime + 0.02;
    clock.fire -= d;
    if (clock.fire <= 0) {
      clock.fire = rand(0.12, 0.9);
      if (user.fire > 0.02 && enabled) crackle(t, user.fire); // 没生火就完全不排程
    }
    clock.rain -= d;
    if (clock.rain <= 0) {
      clock.rain = rand(0.05, 0.25);
      if (user.rain > 0.02 && enabled) rainTick(t, user.rain);
    }
    clock.gust -= d;
    if (clock.gust <= 0) {
      clock.gust = rand(9, 20) * (1 - 0.62 * stormAmt);
      if ((user.wind > 0.05 || stormAmt > 0.2) && enabled) {
        FX.gust(t, layerGain.wind, { vol: 0.5 + 0.8 * stormAmt, rate: 1, pan: 0 });
      }
    }
    clock.gull -= d;
    if (clock.gull <= 0) {
      clock.gull = rand(6, 16);
      if (user.gull > 0.05 && enabled) gullCall(t, user.gull);
    }
    // 自动雷：风暴够强才落，间隔 12–28s，远处滚雷才有"天气在移动"的感觉
    clock.thunder -= d;
    if (clock.thunder <= 0) {
      clock.thunder = rand(12, 28);
      if (stormAmt > 0.35 && enabled) {
        sfx('thunder', { vol: rand(0.45, 0.95), pan: rand(-0.75, 0.75) });
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (let i = 0; i < reg.length; i++) {
      const n = reg[i];
      try { if (n.stop) n.stop(); } catch (e) { /* 没启动或已结束 */ }
      try { n.disconnect(); } catch (e) { /* 已断开 */ }
    }
    reg.length = 0;
    pool.length = 0;
    pans.length = 0;
    const c = ctx;
    ctx = null;
    if (c) {
      try { c.close(); } catch (e) { /* 已关闭 */ }
    }
  }

  /**
   * 环境层电平快照（只读），给 tools/audioprobe.mjs 用。
   * user 是"这层有没有源"，level 是算上 TRIM 与风暴抬风之后的实际增益目标；
   * 两者的关系跟 applyLayer 完全一致，别在这儿另算一套。
   * 事件层（雨滴、海鸥）由 user 直接把关——rainTick 要求 user.rain > 0.02，
   * 所以这组数字就是"到底响不响"的代理，不必真的接上声卡去测。
   */
  function layers() {
    const out = {};
    for (const n of LAYERS) {
      let v = user[n];
      if (n === 'wind') v = clamp(v + 0.34 * stormAmt);
      out[n] = { user: user[n], level: v * TRIM[n] };
    }
    return out;
  }

  return {
    get ready() {
      return !!ctx && ctx.state === 'running';
    },
    resume,
    get enabled() {
      return enabled;
    },
    setEnabled,
    setBus,
    setLayer,
    layers,
    setStorm,
    sfx,
    setLowPass,
    update,
    dispose,
  };
}
