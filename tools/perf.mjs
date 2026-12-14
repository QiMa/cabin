// 渲染预算探针：把「draw call / 几何体 / 纹理」从「感觉有点多」变成可门禁的数。
//
// 为什么不测 FPS 当主指标：无头 Chrome 走 swiftshader 软件光栅化，帧率由 CPU 模拟决定，
// 和真机 GPU 差着一两个数量级，拿它当判据会得出完全错误的结论（改一行着色器就可能
// 「帧率暴跌」，而真机毫无影响）。这里只收**确定性**的量：draw call、三角形、
// 几何体/材质/纹理/着色器程序的去重数量、灯光与阴影开销——这些和硬件无关，
// 同样的场景图必然得到同样的数，可以放心进门禁。
//
// 两个必须绕开的坑：
// 1) renderer.info 默认 autoReset，每次 render() 开头清零。游戏挂了 EffectComposer，
//    一帧里 renderer.render 被调很多次，帧间读到的只是**最后那个全屏 quad**——
//    实测就是 calls=1/tris=1。所以关掉 autoReset、reset 后累跑 N 帧再除以 N。
// 2) 场景普查（几何体/材质/纹理/灯光数）遍历的是整棵场景，与机位无关；
//    只有 calls/tris 受 frustum culling 影响、随机位变。两类指标分开存，别混着比。
//
// 用法：
//   node tools/perf.mjs save <label>                 测量并存基线
//   node tools/perf.mjs show <label>                 打印一份基线
//   node tools/perf.mjs gate <label> <baseLabel>     与基线比，超预算 exit 1
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.SHOT_PORT || 9411);
const [VW, VH] = (process.env.SHOT_SIZE || '1280x720').split(/[x,]/).map(Number);
const VIEWS = (process.env.PERF_VIEWS || 'cabin,dock,wide').split(',');
const ACC = Number(process.env.PERF_ACC || 20);   // 累跑帧数，用于摊平每帧 draw call

const EXPR = `(async () => {
  const h = window.__haiyu;
  if (!h) return { err: 'no __haiyu' };
  const R = h.renderer;
  h.play(true);
  h.setHour(17.5);            // 固定时刻：阴影长度、光照强度都跟着 hour 走
  h.setWeather('clear');
  h.setTime(1234.5);          // 冻结动画时间，保证 wave/foam 相位一致
  const frames = (n) => new Promise((res) => {
    let i = 0;
    const t = () => (++i >= n ? res() : requestAnimationFrame(t));
    requestAnimationFrame(t);
  });

  // ---- 场景普查：遍历整棵场景，与机位无关 ----
  const geo = new Set(), mat = new Set(), tex = new Set();
  let mesh = 0, points = 0, line = 0, sprite = 0, inst = 0;
  let lights = 0, shadowCasters = 0, shadowPx = 0, invisible = 0;
  h.scene.traverse((o) => {
    if (!o.visible) invisible++;
    if (o.isInstancedMesh) inst++;
    else if (o.isMesh) mesh++;
    else if (o.isPoints) points++;
    else if (o.isLine) line++;
    else if (o.isSprite) sprite++;
    if (o.geometry) geo.add(o.geometry.uuid);
    const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of ms) {
      if (!m) continue;
      mat.add(m.uuid);
      for (const slot of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap','alphaMap','bumpMap','specularMap','envMap']) {
        if (m[slot] && m[slot].isTexture) tex.add(m[slot].uuid);
      }
    }
    if (o.isLight) {
      lights++;
      if (o.castShadow) {
        shadowCasters++;
        const s = o.shadow && o.shadow.map;
        if (s) shadowPx += s.width * s.height;
      }
    }
  });
  const scene = {
    uniqGeo: geo.size, uniqMat: mat.size, uniqTex: tex.size,
    mesh, points, line, sprite, inst, invisible,
    lights, shadowCasters, shadowPx,
    geoMem: R.info.memory.geometries, texMem: R.info.memory.textures,
    programs: R.info.programs ? R.info.programs.length : -1,
  };

  // ---- 每视角 draw call / 三角形：关 autoReset，累跑 N 帧摊平 ----
  R.info.autoReset = false;
  const views = {};
  for (const k of ${JSON.stringify(VIEWS)}) {
    h.snapView(k);
    await frames(6);                       // 让 frustum culling 与阴影贴图落到稳定状态
    R.info.reset();
    await frames(${ACC});
    views[k] = {
      calls: +(R.info.render.calls / ${ACC}).toFixed(1),
      tris: Math.round(R.info.render.triangles / ${ACC}),
      lines: Math.round(R.info.render.lines / ${ACC}),
      pts: Math.round(R.info.render.points / ${ACC}),
    };
  }
  R.info.autoReset = true;                 // 还原，别影响游戏自己的统计

  const quality = {};
  for (const q of ['low', 'mid', 'high']) {
    const r = h.setQuality(q);
    await frames(4);
    R.info.autoReset = false;
    R.info.reset();
    await frames(${ACC});
    quality[q] = { dpr: r.dpr, composerDpr: r.composerDpr, calls: +(R.info.render.calls / ${ACC}).toFixed(1), tris: Math.round(R.info.render.triangles / ${ACC}) };
    R.info.autoReset = true;
  }
  h.setQuality('mid');
  return { scene, views, quality };
})()`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measure() {
  const profile = mkdtempSync(path.join(tmpdir(), 'haiyu-perf-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--hide-scrollbars',
    `--window-size=${VW},${VH}`, '--force-device-scale-factor=1',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 120 && !page; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
        page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      } catch {}
      if (!page) await sleep(250);
    }
    if (!page) throw new Error('CDP 未就绪');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      }
    };
    const send = (method, params = {}) => {
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    };
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'http://127.0.0.1:5173/' });
    for (let i = 0; i < 200; i++) {
      if (await evalJs('!!window.__haiyuReady').catch(() => false)) break;
      await sleep(300);
    }
    const raw = await evalJs(EXPR);
    ws.close();
    if (!raw || raw.err) throw new Error(String(raw && raw.err));
    return raw;
  } finally {
    chrome.kill('SIGTERM');
  }
}

/* ------------------------- 预算判据 -------------------------
   阈值不是凭空拍的：取当前实测值向上取整留一档余量，
   这样「又悄悄多了一批 draw call」会被拦下，而合理的正常增长不会被噪音打断。
   每条都写明它拦的是什么退化。 */
const BUDGET = {
  // 场景级（与机位无关）
  uniqGeo: [360, '去重几何体数超预算：同类物件应共享 geometry 而不是各建一份'],
  uniqMat: [200, '去重材质数超预算：材质越杂，状态切换与着色器变体越多'],
  texMem: [40, '驻留纹理数超预算：纹理预算应收敛到图集'],
  programs: [80, '着色器程序数超预算：材质组合爆炸会拖慢首帧编译'],
  lights: [14, '灯光数超预算：每盏灯都进 uniform 与阴影预算'],
  shadowCasters: [6, '投影灯光数超预算：阴影贴图是逐盏叠加的显存与 fill 成本'],
  // 视角级（受 frustum culling 影响）
  // 阈值按实测值留一档余量。此前这里写的 200 是错的：那时采样协议还没修，
  // composer 最后一个全屏 pass 把 info.render 冲掉了，读数恒为 1，于是照着
  // 假数字拍了个「看起来很远」的预算。修好协议后实测单视角 601~621，
  // 200 会让 gate 在未改动的场景上直接 FAIL。680 ≈ 实测峰值 +9%。
  calls: [680, '单视角 draw call 超预算：多半是新的独立小 mesh 没合批'],
  tris: [500000, '单视角三角形超预算：几何体细分或实例数涨上去了'],
};
// 两类指标作用在不同对象上：场景级的看 scene，视角级的取各机位最坏值
const SCENE_KEYS = new Set(['uniqGeo', 'uniqMat', 'texMem', 'programs', 'lights', 'shadowCasters']);

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const worstView = (doc, key) => {
  let m = 0;
  for (const v of VIEWS) if (doc.views[v]) m = Math.max(m, num(doc.views[v][key]));
  return m;
};
const pick = (doc, key) => (SCENE_KEYS.has(key) ? num(doc.scene[key]) : worstView(doc, key));

function gateNow(cur, base) {
  const bad = [];
  const rows = [];
  for (const [k, [cap, why]] of Object.entries(BUDGET)) {
    const val = pick(cur, k);
    rows.push({ k, val, cap, over: val > cap });
    if (val > cap) bad.push(`${k}=${val} > ${cap}（${why}）`);
  }
  // 与基线比：任何一项涨过 15% 且绝对增量 >=4 就报出来（预算是绝对闸，这是趋势闸）
  const grew = [];
  for (const [k] of Object.entries(BUDGET)) {
    const av = pick(cur, k);
    const bv = pick(base, k);
    if (bv > 0 && av > bv * 1.15 && av - bv >= 4) grew.push(`${k}: ${bv}→${av}`);
  }
  return { bad, grew, rows };
}

const [cmd, a1, a2] = process.argv.slice(2);
const writeDoc = (label, r) => {
  const doc = { ts: new Date().toISOString(), scene: r.scene, views: r.views, quality: r.quality, size: `${VW}x${VH}`, acc: ACC };
  fs.writeFileSync(`baseline/perf-${label}.json`, JSON.stringify(doc, null, 2));
  return doc;
};
const report = (doc) => {
  const s = doc.scene;
  console.log(`场景  geo=${s.uniqGeo} mat=${s.uniqMat} tex=${s.uniqTex}/${s.texMem} prog=${s.programs} lights=${s.lights}(shadow ${s.shadowCasters}) mesh=${s.mesh} inst=${s.inst} invisible=${s.invisible}`);
  for (const [k, v] of Object.entries(doc.views)) {
    console.log(`  ${k.padEnd(6)} calls=${String(v.calls).padStart(6)} tris=${String(v.tris).padStart(7)} pts=${v.pts}`);
  }
  for (const [q, v] of Object.entries(doc.quality)) {
    console.log(`  ${q.padEnd(6)} dpr=${v.dpr}/${v.composerDpr} calls=${v.calls} tris=${v.tris}`);
  }
};

if (cmd === 'save') {
  if (!a1) { console.error('用法: node tools/perf.mjs save <label>'); process.exit(2); }
  const doc = writeDoc(a1, await measure());
  console.log(`→ baseline/perf-${a1}.json`);
  report(doc);
} else if (cmd === 'show') {
  const p = `baseline/perf-${a1}.json`;
  if (!fs.existsSync(p)) { console.error(`没有 ${p}`); process.exit(2); }
  report(JSON.parse(fs.readFileSync(p, 'utf8')));
} else if (cmd === 'gate') {
  const [label, baseLabel] = [a1, a2];
  if (!label || !baseLabel) { console.error('用法: node tools/perf.mjs gate <label> <baseLabel>'); process.exit(2); }
  const bp = `baseline/perf-${baseLabel}.json`;
  if (!fs.existsSync(bp)) { console.error(`没有基线 ${bp}`); process.exit(2); }
  const base = JSON.parse(fs.readFileSync(bp, 'utf8'));
  const cur = writeDoc(label, await measure());
  const { bad, grew, rows } = gateNow(cur, base);
  console.log('指标    当前 / 预算');
  for (const r of rows) console.log(`  ${r.k.padEnd(13)} ${String(r.val).padStart(6)} / ${String(r.cap).padEnd(6)}${r.over ? '  ← 超' : ''}`);
  if (grew.length) console.log('较基线上涨 >15%：\n  ' + grew.join('\n  '));
  if (bad.length) console.log('超预算：\n  ' + bad.join('\n  '));
  console.log(bad.length ? `PERF GATE FAIL (${bad.length})` : 'PERF GATE PASS');
  process.exit(bad.length ? 1 : 0);
} else {
  console.error('用法: node tools/perf.mjs save|show|gate ...');
  process.exit(2);
}