// 夜间泡沫分档扫描：在已冻结的夜里逐格改 uFTSpread / uFTScale，量泡沫带的颗粒落在哪个尺度上。
// 只改 uniform，不重编译 shader，所以一组配置很便宜；uTime 被 setTime 钉住，配置之间波浪相位严格一致。
//
//   $env:SHOT_PORT='9371'; $env:SHOT_SIZE='960x480'; $env:SHOT_DSF='1'
//   node tools/shot.mjs "http://127.0.0.1:5173/?showroom=1" shot-foam.png 400 `
//     "import('/tools/foamprobe.mjs').then(m=>m.run({}))"
//
// 判据（上一轮白干就是栽在这里）：增益必须落在 g4/g8/g16 上，只抬 g1 就是 1 像素抖动，
// 再往上就是闪烁。同时 sea.mean / dark 必须钉住——均值不变是分档的前提，不是事后补救。
const LUM = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function measure(px, W, H) {
  const n = W * H;
  const lum = new Float32Array(n);
  const quant = new Set();
  let dark = 0;
  let sum = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const l = LUM(px[p], px[p + 1], px[p + 2]);
    lum[i] = l;
    sum += l;
    if (l < 12) dark++;
    quant.add(((px[p] >> 4) << 8) | ((px[p + 1] >> 4) << 4) | (px[p + 2] >> 4));
  }
  const sorted = Float32Array.from(lum).sort();

  // 海面带：和 matrix.mjs 同一口径（自上而下 0.62~0.98），readPixels 底朝上要换算
  const r0 = Math.floor(H * (1 - 0.98));
  const r1 = Math.floor(H * (1 - 0.62));
  const rows = r1 - r0;
  let bs = 0;
  let cnt = 0;
  const g = { 1: 0, 4: 0, 8: 0, 16: 0 };
  const bl = [];
  for (let y = r0; y < r1; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = row + x;
      bs += lum[i];
      bl.push(lum[i]);
      cnt++;
    }
    for (const k of [1, 4, 8, 16]) {
      let s = 0;
      for (let x = 0; x + k < W; x++) s += Math.abs(lum[row + x + k] - lum[row + x]);
      g[k] += s;
    }
  }
  bl.sort((a, b) => a - b);
  const q = (f) => +bl[Math.round((bl.length - 1) * f)].toFixed(1);
  return {
    mean: +(sum / n).toFixed(2),
    p95: +sorted[Math.round((n - 1) * 0.95)].toFixed(1),
    dark: +((dark / n) * 100).toFixed(2),
    c4: quant.size,
    seaMean: +(bs / cnt).toFixed(2),
    seaP5: q(0.05),
    seaP95: q(0.95),
    // 「层次」的直接代理：平涂的奶白漆 seaSpread 很窄，分档后同一份均值铺开就该变宽。
    // grad 只看相邻像素，量不到「亮的一端和暗的一端拉开了多少」——这次要的就是那个。
    seaSpread: +(q(0.95) - q(0.05)).toFixed(1),
    // grad 用 matrix.mjs 的分母，好和 baseline/*.json 里的 sea.grad 直接对表
    grad: +(g[1] / (cnt - W)).toFixed(3),
    g4: +(g[4] / (rows * (W - 4))).toFixed(3),
    g8: +(g[8] / (rows * (W - 8))).toFixed(3),
    g16: +(g[16] / (rows * (W - 16))).toFixed(3),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raf = () => new Promise((r) => requestAnimationFrame(r));

export async function run(opt = {}) {
  const h = window.__haiyu;
  if (!h) return { ok: false, error: 'no __haiyu' };
  if (h.game) return { ok: false, error: 'game mode owns the camera — run with ?showroom=1' };
  if (!h.ocean || !h.ocean.uniforms) return { ok: false, error: 'no ocean.uniforms' };

  const S = Object.assign({
    views: ['cabin', 'dock', 'wide'],
    hours: [22.6],
    wx: ['clear', 'rain'],
    quality: 'high',
    time: 12.5,
    // 第一轮扫 1.0/1.7/3.0 全是白工：fbm2 的基础倍频一个 vnoise 胞元就是 1 个单位 p，而水面是
    // 扫 uFTSpread（色相调制强度）。上一轮按「离岸远近」重排亮度的那条路已经量完撤掉了
    // （原因记在 src/ocean.js 的注释里），所以这里回到单轴。spreads 的零点必须有，否则没有对照。
    scale: 0.85,
    spreads: [0, 2, 4, 6, 8],
    warm: 3,
    wxWait: 2400,
    hourWait: 320,
  }, opt);

  h.setQuality(S.quality);
  h.setTime(S.time);
  h.renderer.domElement.style.visibility = 'hidden';

  const gl = h.renderer.getContext();
  // 后处理链首次编译要几十秒，先烧掉，别算进某一组配置
  for (let k = 0; k < 3; k++) h.composer.render(0.016);

  const cells = [];
  for (const v of S.views) for (const w of S.wx) for (const hr of S.hours) cells.push({ view: v, wx: w, hour: hr });

  const raw = [];
  let lastWx = null;
  for (const c of cells) {
    h.snapView(c.view);
    h.setWeather(c.wx);
    h.setHour(c.hour);
    await sleep(lastWx === c.wx ? S.hourWait : S.wxWait);
    lastWx = c.wx;
    for (let k = 0; k < S.warm; k++) await raf();

    for (const sp of S.spreads) {
      h.ocean.uniforms.uFTScale.value = S.scale;
      h.ocean.uniforms.uFTSpread.value = sp;
      h.setTime(S.time);          // 重新钉一次，保证每组配置相位一致
      for (let k = 0; k < S.warm; k++) await raf();
      const st0 = performance.now();
      h.composer.render(0.016);
      const st1 = performance.now();
      const W = gl.drawingBufferWidth;
      const H = gl.drawingBufferHeight;
      const px = new Uint8Array(W * H * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      raw.push(Object.assign({ view: c.view, wx: c.wx, hour: c.hour, spread: sp }, measure(px, W, H), {
        ms: +(st1 - st0).toFixed(1),
        night: +h.ocean.uniforms.uNight.value.toFixed(3),
      }));
    }
  }

  // 按配置聚合：比值一律相对「同一格、spread=0」的对照，逐格归一后再平均
  // （每格亮度差一倍，绝对值没法跨格平均；对照必须锁在同一格上，否则比的是构图不是分档）
  const cellOf = (r) => `${r.view}|${r.wx}|${r.hour}`;
  const keyOf = (r) => `${r.spread}`;
  const ctl = new Map();
  for (const r of raw) if (r.spread === 0) ctl.set(cellOf(r), r);

  const acc = new Map();
  for (const r of raw) {
    const c = ctl.get(cellOf(r));
    if (!c) continue;
    const k = keyOf(r);
    let a = acc.get(k);
    if (!a) acc.set(k, a = { n: 0, grad: 0, g4: 0, g8: 0, g16: 0, sm: 0, dk: 0, c4: 0, sp: 0, p9: 0, ms: 0 });
    a.n++;
    a.grad += r.grad / c.grad;
    a.g4 += r.g4 / c.g4;
    a.g8 += r.g8 / c.g8;
    a.g16 += r.g16 / c.g16;
    a.sm += r.seaMean - c.seaMean;
    a.dk += r.dark - c.dark;
    a.c4 += r.c4 - c.c4;
    a.sp += r.seaSpread - c.seaSpread;
    a.p9 += r.seaP95 - c.seaP95;
    a.ms += r.ms;
  }

  const rows = [];
  for (const sp of S.spreads) {
    const a = acc.get(`${sp}`);
    if (!a || !a.n) continue;
    const d = a.n;
    rows.push({
      spread: sp,
      grad: +(a.grad / d).toFixed(3),
      g4: +(a.g4 / d).toFixed(3),
      g8: +(a.g8 / d).toFixed(3),
      g16: +(a.g16 / d).toFixed(3),
      seaMean: +(a.sm / d).toFixed(3),
      dark: +(a.dk / d).toFixed(3),
      seaSpread: +(a.sp / d).toFixed(2),
      c4: +(a.c4 / d).toFixed(1),
      seaP95: +(a.p9 / d).toFixed(2),
      ms: +(a.ms / d).toFixed(1),
    });
  }

  h.ocean.uniforms.uFTSpread.value = 0;
  h.ocean.uniforms.uFTScale.value = 0.85;
  const out = { ok: true, buf: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`, cells: cells.length, rows };
  // raw 只回对照组：那几行的绝对值要能和 baseline/nf-base 的 sea 数字直接对表，
  // 对得上才说明这个探针可信，否则整张聚合表都是废数
  if (S.raw) out.raw = raw.filter((r) => r.spread === 0);
  return out;
}