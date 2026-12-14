// 画面基线：多时段 × 多天气一次跑完，输出 contact sheet + 每格像素/性能数值
// 必须在 ?showroom=1 下跑：游戏模式镜头由玩法接管，构图不可复现
// 钉住动画时间（setTime）+ 固定机位（snapView）→ 同一格每次跑波浪相位一致，改动前后才是严格可比
//
// 用法（DSF=1 + high 档：bloom/SMAA 都开，读像素尺寸等于 CSS 尺寸）：
//   $env:SHOT_PORT='9370'; $env:SHOT_SIZE='1280x900'; $env:SHOT_DSF='1'
//   node tools/shot.mjs "http://127.0.0.1:5173/?showroom=1" shot-matrix.png 400 `
//     "import('/tools/matrix.mjs').then(m=>m.run({views:['cabin'],hours:[2.5,12,22.6]}))"
//
// 数值口径（跨轮次固定，别改定义，改了历史数字作废）：
//   mean/p5/p50/p95  Rec.709 亮度（0-255）
//   c4               量化到 4bit/通道后的唯一色数（色带/色阶丰富度）
//   dark/spark       亮度 <12 的死黑占比、≥200 的高光占比（%）
//   grad             水平方向平均亮度差（万分位）——海浪碎高光、SMAA 都体现在这里
//   sky/mid/sea      三段带（天空 / 地平线与陆域 / 海面）各自的 mean、p50、p95、grad
//   hz               检测到的地平线所在行（自上而下比例），用来确认构图没有漂
//   halo             最亮点周围 ±40px 的能量（bloom 强度可测）
//   calls/tris/prog  renderer.info，性能预算基线
const LUM = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function pct(sorted, p) {
  const i = Math.round((sorted.length - 1) * p);
  return sorted[i];
}

/** 一帧 RGBA（左下原点）→ 全部基线数值（export 供 tools/rainattr.mjs 等探针复用，定义未变） */
export function measure(px, W, H) {
  const n = W * H;
  const lum = new Float32Array(n);
  const quant = new Set();
  let dark = 0;
  let spark = 0;
  let sum = 0;
  let maxV = -1;
  let maxX = 0;
  let maxY = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = px[p];
    const g = px[p + 1];
    const b = px[p + 2];
    const l = LUM(r, g, b);
    lum[i] = l;
    sum += l;
    if (l < 12) dark++;
    if (l >= 200) spark++;
    if (l > maxV) { maxV = l; maxX = i % W; maxY = (i / W) | 0; }
    quant.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
  }
  const sorted = Float32Array.from(lum).sort();

  // 行带：readPixels 是底朝上，传入自上而下的比例，这里换算回缓冲行
  const band = (f0, f1) => {
    const r0 = Math.floor(H * (1 - f1));
    const r1 = Math.floor(H * (1 - f0));
    let bs = 0;
    let bg = 0;
    let cnt = 0;
    let br = 0;
    let bgg = 0;
    let bb = 0;
    const bl = [];
    for (let y = r0; y < r1; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const i = row + x;
        bs += lum[i];
        bl.push(lum[i]);
        const p = i * 4;
        br += px[p];
        bgg += px[p + 1];
        bb += px[p + 2];
        cnt++;
      }
      for (let x = 0; x < W - 1; x++) bg += Math.abs(lum[row + x + 1] - lum[row + x]);
    }
    bl.sort((a, b) => a - b);
    return {
      mean: +(bs / cnt).toFixed(1),
      p50: +pct(Float32Array.from(bl), 0.5).toFixed(1),
      p95: +pct(Float32Array.from(bl), 0.95).toFixed(1),
      grad: +(bg / (cnt - W)).toFixed(3),
      rgb: [Math.round(br / cnt), Math.round(bgg / cnt), Math.round(bb / cnt)],
    };
  };

  // 地平线：中段行距内平均亮度差最大的那一行
  let hzBest = 0;
  let hzRow = 0;
  for (let y = Math.floor(H * 0.15); y < Math.floor(H * 0.85); y++) {
    let d = 0;
    const row = y * W;
    for (let x = 0; x < W; x += 2) d += Math.abs(lum[row + W + x] - lum[row + x]);
    d /= W / 2;
    if (d > hzBest) { hzBest = d; hzRow = y; }
  }

  // 光晕：最亮点周围 ±40px 环带能量
  const R = 40;
  let halo = 0;
  let hn = 0;
  const x0 = Math.max(0, maxX - R);
  const x1 = Math.min(W - 1, maxX + R);
  const y0 = Math.max(0, maxY - R);
  const y1 = Math.min(H - 1, maxY + R);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const l = lum[y * W + x];
      if (l < maxV - 12) { halo += l; hn++; }
    }
  }

  return {
    mean: +(sum / n).toFixed(2),
    p5: +pct(sorted, 0.05).toFixed(1),
    p50: +pct(sorted, 0.5).toFixed(1),
    p95: +pct(sorted, 0.95).toFixed(1),
    c4: quant.size,
    dark: +((dark / n) * 100).toFixed(2),
    spark: +((spark / n) * 100).toFixed(2),
    grad: 0,
    halo: hn ? +(halo / hn).toFixed(2) : 0,
    hz: +(1 - hzRow / H).toFixed(3),
    sky: band(0.02, 0.34),
    mid: band(0.4, 0.56),
    sea: band(0.62, 0.98),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raf = () => new Promise((r) => requestAnimationFrame(r));

export async function run(opt = {}) {
  const h = window.__haiyu;
  if (!h) return { ok: false, error: 'no __haiyu' };
  if (h.game) return { ok: false, error: 'game mode owns the camera — run with ?showroom=1' };

  const S = Object.assign({
    views: ['cabin'],
    hours: [2.5, 5.4, 8.0, 12.0, 16.5, 18.7, 19.9, 22.6],
    wx: ['clear', 'rain'],
    quality: 'high',
    time: 12.5,
    cols: 4,
    cw: 300,
    warm: 4,
    wxWait: 2400,
    hourWait: 320,
  }, opt);

  h.setQuality(S.quality);
  h.setTime(S.time);
  h.renderer.domElement.style.visibility = 'hidden';

  const gl = h.renderer.getContext();
  const src = document.createElement('canvas');
  const sheet = document.createElement('canvas');

  // 默认 autoReset：每次 render() 前清零，而 composer 一帧里跑好几个 pass，
  // 读到的就只剩最后一个全屏 quad（calls:1）。自己接管 reset，才能拿到整帧的真实开销。
  h.renderer.info.autoReset = false;
  // 后处理链的首个 shader 编译要几十秒，放在计时之外，别污染每格耗时
  for (let k = 0; k < 3; k++) {
    h.renderer.info.reset();
    h.composer.render(0.016);
  }

  const cells = [];
  for (const v of S.views) {
    for (const w of S.wx) {
      for (const hr of S.hours) cells.push({ view: v, wx: w, hour: hr });
    }
  }

  const cw = S.cw;
  const ch = Math.round(cw * 0.62);
  const lab = 30;
  const cols = S.cols;
  const rows = Math.ceil(cells.length / cols);
  sheet.width = cols * (cw + 4) + 4;
  sheet.height = rows * (ch + lab + 4) + 40;
  const sctx = sheet.getContext('2d');
  sctx.fillStyle = '#0b0f14';
  sctx.fillRect(0, 0, sheet.width, sheet.height);

  const out = [];
  let lastWx = null;
  let t0 = performance.now();

  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    h.snapView(c.view);
    h.setWeather(c.wx);
    h.setHour(c.hour);
    await sleep(lastWx === c.wx ? S.hourWait : S.wxWait);
    lastWx = c.wx;
    for (let k = 0; k < S.warm; k++) await raf();

    // 渲染与读像素必须在同一个 task 里，否则 rAF 会把别的画面盖进来
    const st0 = performance.now();
    h.renderer.info.reset();
    h.composer.render(0.016);
    const st1 = performance.now();
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    if (src.width !== W || src.height !== H) { src.width = W; src.height = H; }
    const px = new Uint8Array(W * H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const msFrame = st1 - st0;
    const msRead = performance.now() - st1;

    const m = measure(px, W, H);
    // 整幅水平梯度：sea 带梯度的加权更有意义，这里保留全局值做 SMAA 断言用
    let gsum = 0;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W - 1; x++) gsum += Math.abs(LUM(px[(row + x + 1) * 4], px[(row + x + 1) * 4 + 1], px[(row + x + 1) * 4 + 2]) - LUM(px[(row + x) * 4], px[(row + x) * 4 + 1], px[(row + x) * 4 + 2]));
    }
    m.grad = +(gsum / (H * (W - 1))).toFixed(3);

    const info = h.renderer.info;
    m.calls = info.render.calls;
    m.tris = info.render.triangles;
    m.prog = info.programs ? info.programs.length : -1;
    m.tex = info.memory.textures;
    m.geo = info.memory.geometries;
    m.ms = +msFrame.toFixed(1);
    m.read = +msRead.toFixed(1);

    // 贴进 contact sheet
    const sctx2 = src.getContext('2d');
    const img = sctx2.createImageData(W, H);
    img.data.set(px);
    sctx2.putImageData(img, 0, 0);
    const col = i % cols;
    const row = (i / cols) | 0;
    const ox = 4 + col * (cw + 4);
    const oy = 40 + row * (ch + lab + 4);
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(src, ox, oy, cw, ch);
    sctx.fillStyle = '#0b0f14';
    sctx.fillRect(ox, oy + ch, cw, lab);
    sctx.fillStyle = '#dfe7ee';
    sctx.font = '10px ui-monospace, Consolas, monospace';
    sctx.fillText(`${String(c.hour).padStart(4, ' ')}h ${c.wx.padEnd(6)} ${c.view}`, ox + 2, oy + ch + 10);
    sctx.fillStyle = '#8fb4d0';
    sctx.fillText(`m${m.mean} p5 ${m.p5} p95 ${m.p95} c4 ${m.c4}`, ox + 2, oy + ch + 20);
    sctx.fillText(`sky ${m.sky.mean} mid ${m.mid.mean} sea ${m.sea.mean} hz ${m.hz}`, ox + 2, oy + ch + 29);

    out.push({ v: c.view, w: c.wx, h: c.hour, ...m });
  }

  const env = h.renderer.info;
  const head = `${S.quality} dpr${h.renderer.getPixelRatio()} buf${gl.drawingBufferWidth}x${gl.drawingBufferHeight} t=${S.time} cells=${cells.length} ${(performance.now() - t0) / 1000 | 0}s`;
  sctx.fillStyle = '#f0c674';
  sctx.font = '14px ui-monospace, Consolas, monospace';
  sctx.fillText(head, 6, 24);

  sheet.id = 'matrix-sheet';
  const sc = Math.min(1, window.innerWidth / sheet.width, window.innerHeight / sheet.height);
  sheet.style.cssText = `position:fixed;left:0;top:0;z-index:99999;transform:scale(${sc});transform-origin:top left;background:#0b0f14`;
  for (const el of document.body.children) if (el !== sheet) el.style.visibility = 'hidden';
  document.body.appendChild(sheet);
  h.renderer.info.autoReset = true;

  return { ok: true, head, sheet: { w: sheet.width, h: sheet.height, sc: +sc.toFixed(3) }, rows: out };
}
