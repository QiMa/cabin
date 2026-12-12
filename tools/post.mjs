// 后处理链回归：验证「参数真的落到 renderTarget 上」，而不是「代码写过了」
//
// 用法（必须走 shot.mjs 在页面里求值，不能用 node 直接跑）：
//   $env:SHOT_SIZE='900x560'
//   node tools/shot.mjs "http://127.0.0.1:5173/?showroom=1" shot-post.png 400 `
//     "import('/tools/post.mjs').then(m=>m.run())"
//
// 查四件事：
//   1. 每档画质下 composer 的缓冲尺寸都等于 css 尺寸 × pixelRatio
//      （EffectComposer 只在构造时记一次 _pixelRatio，不 setPixelRatio 就会一直按旧尺寸算所有 RT）
//   2. 低档关掉 SMAA 后 OutputPass 必须顶上最后一棒，否则画面停在线性空间（发灰、发暗）
//   3. bloom / SMAA 开关各抓一帧真实像素来比，不看 flag
//   4. 标题页的灯塔展示灯不能漏进游戏（开局没装零件时灯应该是暗的）
export async function run() {
  const h = window.__haiyu;
  if (!h || !h.composer) return { ok: false, error: 'window.__haiyu.composer 不存在' };
  const { composer: c, renderer: r, game: G } = h;

  const steps = [];
  const add = (name, pass, info) => steps.push(info === undefined ? { name, pass: !!pass } : { name, pass: !!pass, info });
  const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
  const frames = (n = 2) => new Promise((res) => {
    let i = 0;
    const tick = () => { if (++i >= n) return res(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });

  const cssW = () => window.innerWidth;
  const cssH = () => window.innerHeight;
  const passOf = (re) => c.passes.find((p) => re.test(p.constructor.name)) || null;

  /* ---------------- 1. 缓冲尺寸 ---------------- */
  // 把对象身上挂的所有 renderTarget 挖出来（含数组里的 mip 链），版本换字段名也不会漏
  function rts(o) {
    const out = [];
    const push = (tag, v) => { if (v && v.isWebGLRenderTarget && v.width) out.push({ tag, w: v.width, h: v.height }); };
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (Array.isArray(v)) v.forEach((t, i) => push(`${k}[${i}]`, t));
      else push(k, v);
    }
    return out;
  }

  function sizing(lvl) {
    const ret = h.setQuality ? h.setQuality(lvl) : null;
    const dpr = r.getPixelRatio();
    const ew = cssW() * dpr;
    const eh = cssH() * dpr;
    const buf = [c.renderTarget1, c.renderTarget2].map((t) => ({ w: t.width, h: t.height }));
    const bufOk = buf.every((t) => near(t.w, ew) && near(t.h, eh));
    // 每个 pass 自己挂的全尺寸 RT 也必须跟着走
    const perPass = c.passes.map((p) => {
      const mine = rts(p).filter((t) => near(t.w, ew) || near(t.w, ew / 2));
      return { n: p.constructor.name, full: mine.filter((t) => near(t.w, ew)).length, half: mine.filter((t) => near(t.w, ew / 2)).length };
    });
    return {
      lvl, dpr, composerDpr: c._pixelRatio, ret,
      expect: [Math.round(ew), Math.round(eh)],
      buffers: buf.map((t) => [Math.round(t.w), Math.round(t.h)]),
      bufOk, perPass,
    };
  }

  /* ---------------- 像素测量 ---------------- */
  // readPixels 必须和 render 在同一个任务里，否则默认帧缓冲已经被合成掉了
  function grab() {
    c.render(0.016);
    const gl = r.getContext();
    const w = gl.drawingBufferWidth;
    const ht = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * ht * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, w, ht, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return { w, h: ht, buf };
  }
  function gray({ w, h, buf }) {
    const g = new Float32Array(w * h);
    for (let i = 0, p = 0; i < buf.length; i += 4, p++) {
      g[p] = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
    }
    return g;
  }
  function stat(g) {
    let sum = 0, mx = 0, arg = 0;
    for (let i = 0; i < g.length; i++) { const v = g[i]; sum += v; if (v > mx) { mx = v; arg = i; } }
    return { mean: sum / g.length, max: mx, arg };
  }
  // 平均横向梯度：抗锯齿把硬边混成过渡带，这个值会降
  function grad(g, w, h) {
    let sum = 0, n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w - 1; x++) { const i = y * w + x; sum += Math.abs(g[i + 1] - g[i]); n++; }
    }
    return sum / n;
  }
  // 最亮像素周围的光晕能量：bloom 摊开亮度，这个值会升
  function halo(g, w, h, arg, rad = 60) {
    const cx = arg % w;
    const cy = (arg / w) | 0;
    let sum = 0, n = 0;
    for (let y = Math.max(0, cy - rad); y < Math.min(h, cy + rad); y++) {
      for (let x = Math.max(0, cx - rad); x < Math.min(w, cx + rad); x++) { sum += g[y * w + x]; n++; }
    }
    return sum / n;
  }
  // 按「屏幕上方」的比例取一条横带（readPixels 的原点在左下，所以要翻）
  function band(img, y0f, y1f) {
    const { w, h } = img;
    const g = gray(img);
    const ya = Math.floor((1 - y1f) * h);
    const yb = Math.max(ya + 1, Math.floor((1 - y0f) * h));
    let sum = 0, n = 0, mn = 255, mx = 0;
    for (let y = ya; y < yb; y++) {
      for (let x = 0; x < w; x++) {
        const v = g[y * w + x];
        sum += v; n++;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    return { mean: sum / n, min: mn, max: mx, spread: mx - mn };
  }

  const bloomP = passOf(/Bloom/i);
  const smaaP = passOf(/SMAA/i);
  const outP = passOf(/Output/i);

  /* ---------------- 0. 链路清单 ---------------- */
  add('chain', c.passes.length === 4 && !!bloomP && !!smaaP && !!outP,
    c.passes.map((p) => p.constructor.name));

  /* ---------------- 4. 标题展示灯不能漏进游戏 ---------------- */
  const lh = G && G.world && G.world.lighthouse ? G.world.lighthouse : null;
  if (lh) {
    const titleLit = lh.lampMat.emissiveIntensity;
    const mode = h.play(true);
    await frames(6);
    const afterStart = lh.lampMat.emissiveIntensity;
    lh.setInstalled(3);
    await frames(8);
    const afterParts = lh.lampMat.emissiveIntensity;
    lh.setInstalled(0);
    await frames(4);
    add('lighthouse latch', titleLit > 0.5 && afterStart < afterParts && afterStart < 0.35, {
      mode, titleLit: +titleLit.toFixed(3), afterStart: +afterStart.toFixed(3), afterParts: +afterParts.toFixed(3),
    });
  } else {
    add('lighthouse latch', true, 'showroom 模式没有 GAME，跳过');
  }

  /* ---------------- 1. 各档缓冲尺寸 ---------------- */
  const tiers = [];
  for (const lvl of ['high', 'mid', 'low']) {
    const s = sizing(lvl);
    tiers.push(s);
    add(`rt sizing ${lvl}`, s.composerDpr === s.dpr && s.bufOk, s);
  }

  /* ---------------- 2. 低档 OutputPass 顶最后一棒 ---------------- */
  // 注意 EffectComposer.isLastEnabledPass(i) 只往后看，不看 pass i 自己有没有 enabled，
  // 所以被禁用的 SMAA 的 renderToScreen 会一直挂着 true——那不是 bug，断言只看 OutputPass。
  h.setQuality('mid');
  await frames(3);
  smaaP.enabled = false;
  await frames(2);
  const lowLast = { out: outP.renderToScreen, smaaEnabled: smaaP.enabled };
  smaaP.enabled = true;
  await frames(2);
  const highLast = { out: outP.renderToScreen, smaaEnabled: smaaP.enabled };
  add('output pass last', lowLast.out === true && lowLast.smaaEnabled === false && highLast.out === false && highLast.smaaEnabled === true,
    { low: lowLast, high: highLast });

  /* ---------------- 3. 真实像素 A/B ---------------- */
  h.setHour(22.4);            // 夜里，灯塔和月亮都亮点，bloom 才有东西可糊
  h.setQuality('high');
  await frames(6);

  bloomP.enabled = false;
  const a = { img: gray(grab()) };
  bloomP.enabled = true;
  const b = { img: gray(grab()) };

  const gw = r.getContext().drawingBufferWidth;
  const gh = r.getContext().drawingBufferHeight;
  const stA = stat(a.img);
  const stB = stat(b.img);
  const haloA = halo(a.img, gw, gh, stA.arg);
  const haloB = halo(b.img, gw, gh, stB.arg);
  add('bloom halo', haloB > haloA * 1.02 && stB.mean > stA.mean, {
    bloomOff: { mean: +stA.mean.toFixed(2), halo: +haloA.toFixed(2) },
    bloomOn: { mean: +stB.mean.toFixed(2), halo: +haloB.toFixed(2) },
  });

  smaaP.enabled = false;
  const s1 = { img: gray(grab()) };
  smaaP.enabled = true;
  const s2 = { img: gray(grab()) };
  const gA = grad(s1.img, gw, gh);
  const gB = grad(s2.img, gw, gh);
  add('smaa edges', gB < gA, { gradOff: +gA.toFixed(3), gradOn: +gB.toFixed(3), drop: +((1 - gB / gA) * 100).toFixed(2) + '%' });

  // 天空不能是一整片死黑/纯色（重写过的天空着色器最容易出这个问题）
  const dayImg = (async () => {
    h.setHour(12);
    await frames(6);
    return grab();
  })();
  const d1 = await dayImg;
  const skyTop = band(d1, 0.02, 0.10);
  const skyMid = band(d1, 0.30, 0.40);
  add('sky not flat', skyTop.spread > 8 && skyMid.spread > 8, {
    top: { mean: +skyTop.mean.toFixed(1), spread: +skyTop.spread.toFixed(1) },
    mid: { mean: +skyMid.mean.toFixed(1), spread: +skyMid.spread.toFixed(1) },
  });
  const dayMean = stat(gray(d1)).mean;
  h.setHour(23.2);
  await frames(6);
  const nightMean = stat(gray(grab())).mean;
  add('night darker than day', nightMean < dayMean * 0.8, { day: +dayMean.toFixed(2), night: +nightMean.toFixed(2) });

  /* ---------------- 收尾：留一个电影感的帧给截图 ---------------- */
  h.setQuality('high');
  h.setHour(18.6);
  await frames(4);

  return {
    ok: steps.every((s) => s.pass),
    failed: steps.filter((s) => !s.pass).map((s) => s.name),
    steps,
    info: { buf: [gw, gh], css: [cssW(), cssH()], dpr: r.getPixelRatio() },
  };
}