// A/B：完整后处理链 vs 绕过后处理，同一帧同一相机，拼成一张图
//
//   $env:SHOT_SIZE='1500x820'; $env:SHOT_DSF='1'
//   node tools/shot.mjs "http://127.0.0.1:5173/?showroom=1" shot-ab-post.png 600 `
//     "import('/tools/ab.mjs').then(m=>m.run())"
//
// 左边 = HDR render → bloom → SMAA → output
// 右边 = 同一帧只留 RenderPass + OutputPass（色彩管理保留，效果全关）
// 这样比出来的差异只可能来自 bloom / SMAA 本身，不是色彩空间差异。
export async function run() {
  const h = window.__haiyu;
  if (!h || !h.composer) return { ok: false, error: 'window.__haiyu.composer 不存在' };
  const { composer: c, renderer: r, scene, camera } = h;
  const frames = (n) => new Promise((res) => {
    let i = 0;
    const tick = () => { if (++i >= n) return res(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });

  h.setQuality('high');
  h.setHour(18.55);
  await frames(10);

  const passOf = (re) => c.passes.find((p) => re.test(p.constructor.name));
  const bloomP = passOf(/Bloom/i);
  const smaaP = passOf(/SMAA/i);
  const gl = r.getContext();
  const w = gl.drawingBufferWidth;
  const ht = gl.drawingBufferHeight;
  const buf = new Uint8Array(w * ht * 4);

  // readPixels 和 render 必须在同一个任务里，不然默认帧缓冲已经被合成掉了
  function shoot() {
    c.render(0.016);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, w, ht, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = ht;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(w, ht);
    // readPixels 原点在左下，翻到左上
    for (let y = 0; y < ht; y++) {
      const src = (ht - 1 - y) * w * 4;
      const dst = y * w * 4;
      for (let x = 0; x < w * 4; x++) img.data[dst + x] = buf[src + x];
    }
    ctx.putImageData(img, 0, 0);
    return { cv, ctx };
  }

  const on = shoot();
  const bOff = bloomP.enabled;
  const sOff = smaaP.enabled;
  bloomP.enabled = false;
  smaaP.enabled = false;
  const off = shoot();
  bloomP.enabled = bOff;
  smaaP.enabled = sOff;

  function label(ctx, x, y, text, cw) {
    ctx.fillStyle = 'rgba(8,12,18,0.72)';
    ctx.fillRect(x, y, cw, 30);
    ctx.fillStyle = '#e8eef5';
    ctx.font = '600 17px system-ui, sans-serif';
    ctx.fillText(text, x + 10, y + 21);
  }

  // 拼成一张视口尺寸的合成图：左半边完整链，右半边绕过链，各自等比缩放居中，不裁切
  const CW = window.innerWidth;
  const CH = window.innerHeight;
  const out = document.createElement('canvas');
  out.width = CW;
  out.height = CH;
  const octx = out.getContext('2d');
  octx.fillStyle = '#000';
  octx.fillRect(0, 0, CW, CH);
  const sc = Math.min(CW / 2 / w, CH / ht);
  const pw = Math.round(w * sc);
  const ph = Math.round(ht * sc);
  const px = Math.round((CW / 2 - pw) / 2);
  const py = Math.round((CH - ph) / 2);
  octx.drawImage(on.cv, px, py, pw, ph);
  octx.drawImage(off.cv, px + CW / 2, py, pw, ph);
  octx.strokeStyle = 'rgba(255,255,255,0.35)';
  octx.beginPath();
  octx.moveTo(CW / 2, 0);
  octx.lineTo(CW / 2, CH);
  octx.stroke();
  label(octx, px, py, 'ON   bloom + SMAA', pw);
  label(octx, px + CW / 2, py, 'OFF  render only', pw);

  out.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99999;display:block';
  document.body.appendChild(out);
  r.domElement.style.visibility = 'hidden';

  return {
    ok: true,
    buf: [w, ht],
    hour: h.state.hour,
    note: '两格来自同一次相机状态的连续两帧，只切换了 bloom / SMAA 的 enabled',
  };
}