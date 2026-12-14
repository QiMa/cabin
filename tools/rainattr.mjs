// 归因探针：rain 的三颗调色旋钮（mix/fogMul/haze）各自压掉了多少白天色板丰富度（c4）？
//
//   node tools/shot.mjs "http://127.0.0.1:5173/?showroom=1" shot-rainattr.png 400 `
//     "import('/tools/rainattr.mjs').then(m=>m.run({}))"
//
// 原理：setWeather 后 state.weather 直接指向 WEATHER 表的共享对象（main.js L200/L471），
// 每帧重读 wx.mix/fogMul/haze（main.js L296/L304/L315-326），在页面里改字段即改渲染。
// 口径完全复用 matrix.mjs 的 measure()——4bit/通道唯一色数、dark%、mean 定义一字未动。
//
// 时序纪律全部照抄 matrix.mjs（SwiftShader 软件渲染下靠 rAF 数帧会慢到不可用）：
//  - 天气切换用墙钟 sleep(wxWait=2400ms)，rainAmt 用真实 dt 缓入（main.js L286 dt 不被
//    frozenTime 冻结），与基线矩阵同约定 → base 变体可直接对照 baseline 的 rain 数字；
//  - 变体间字段是逐帧即时生效（无缓入），用 window.__haiyuFrames 帧计数精确等 2 帧；
//  - 渲染与 readPixels 必须同一 task（matrix.mjs L198：否则页面自己的 rAF 会盖帧），
//    手动 composer.render 后重绑 FRAMEBUFFER null 再读。
import { measure } from './matrix.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raf = () => new Promise((r) => requestAnimationFrame(r));
const waitFrames = async (n) => {
  const f0 = window.__haiyuFrames || 0;
  while ((window.__haiyuFrames || 0) < f0 + n) await raf();
};

// 每个变体必须显式写全三个字段：共享对象会被来回改，漏写 = 继承上一个变体的值。
// base 即当前 rain 行；mix04 = 只把色板混合降到 cloudy 档；fog10 = 只还原雾密度；
// haze075 = 只还原天空霾到 clear 档；soft = 三者一起松（候选修复预览）。
// opt.variants 可整体替换这张表——选 fogMul 落点时跑候选档用（见 baseline/rainattr.md）。
const VARIANTS = [
  { key: 'base', mix: 0.8, fogMul: 1.85, haze: 1.45 },
  { key: 'mix04', mix: 0.4, fogMul: 1.85, haze: 1.45 },
  { key: 'fog10', mix: 0.8, fogMul: 1.0, haze: 1.45 },
  { key: 'haze075', mix: 0.8, fogMul: 1.85, haze: 0.75 },
  { key: 'soft', mix: 0.4, fogMul: 1.0, haze: 0.75 },
];

export async function run(opt = {}) {
  const S = Object.assign({
    hours: [8, 16.5, 18.7],
    views: ['wide', 'dock'],
    time: 12.5,
    quality: 'high',
    wxWait: 2400,
    warm: 4,
  }, opt);

  const h = window.__haiyu;
  if (!h) throw new Error('no __haiyu');
  if (h.game) throw new Error('game mode owns the camera — run with ?showroom=1');

  h.setQuality(S.quality);
  h.setTime(S.time); // 钉死波浪相位，变体之间严格可比
  h.renderer.domElement.style.visibility = 'hidden';

  const gl = h.renderer.getContext();
  const W = gl.drawingBufferWidth;
  const H = gl.drawingBufferHeight;
  const px = new Uint8Array(W * H * 4);
  const t0 = performance.now();

  // 后处理链首个 shader 编译要几十秒，放在计时之外（matrix.mjs L161-165）
  for (let k = 0; k < 3; k++) h.composer.render(0.016);

  const out = [];
  // 同一 task：手动渲染一帧 → 重绑默认帧缓冲 → 读像素 → 量度
  const snap = (hour, view, label) => {
    h.composer.render(0.016);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const m = measure(px, W, H);
    out.push({
      h: hour, v: view, var: label,
      mean: m.mean, dark: m.dark, c4: m.c4, spark: m.spark,
      sky: m.sky.mean, mid: m.mid.mean, sea: m.sea.mean, seaGrad: m.sea.grad,
    });
  };

  const variants = S.variants || VARIANTS;
  let rainRef = null;
  let n = 0;
  for (const hour of S.hours) {
    h.setHour(hour);
    for (const view of S.views) {
      h.snapView(view);
      h.setWeather('rain');
      rainRef = h.state.weather; // 指向 WEATHER.rain 共享对象，结束后还原用
      await sleep(S.wxWait);
      for (let k = 0; k < S.warm; k++) await raf();
      for (const v of variants) {
        const wx = h.state.weather;
        wx.mix = v.mix; wx.fogMul = v.fogMul; wx.haze = v.haze;
        await waitFrames(2); // 字段逐帧即时生效，等页面循环写回 env
        snap(hour, view, v.key);
      }
      h.setWeather('clear'); // 参照：c4 的天花板
      await sleep(S.wxWait);
      for (let k = 0; k < S.warm; k++) await raf();
      snap(hour, view, 'clear');
      console.log(`rainattr cell ${++n}: h=${hour} v=${view} done ${((performance.now() - t0) / 1000) | 0}s`);
    }
  }
  // 还原 WEATHER.rain，避免把 soft 档字段留在表里（页面即抛即弃，这里是双保险）
  if (rainRef) { rainRef.mix = 0.8; rainRef.fogMul = 1.85; rainRef.haze = 1.45; }

  return {
    ok: true,
    head: `dpr${h.renderer.getPixelRatio()} buf${W}x${H} t=${S.time} cells=${out.length} ${((performance.now() - t0) / 1000) | 0}s`,
    rows: out,
  };
}