// 无头截图调试工具：CDP 打开页面 → 抓控制台 → 可选执行脚本 → 截图 + 屏幕包围盒
// 用法：node tools/shot.mjs [url] [out.png] [等待毫秒] [截图前执行的 JS 表达式]
// 环境变量：SHOT_PORT 调试端口；SHOT_SIZE 视口（默认 1600x1000）；SHOT_DSF 缩放；SHOT_MOBILE=1 触屏模拟
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.SHOT_PORT || 9333);
const MOBILE = process.env.SHOT_MOBILE === '1';
const [VW, VH] = (process.env.SHOT_SIZE || '1600x1000').split(/[x,]/).map(Number);
const DSF = Number(process.env.SHOT_DSF || 1);
const url = process.argv[2] || 'http://127.0.0.1:5173/';
const out = process.argv[3] || 'shot.png';
const waitMs = Number(process.argv[4] || 24000);
const expr = process.argv[5] || '';
const NOISE = /GPU stall|already non-indexed|favicon|Automatic fallback to software WebGL/i;

const profile = mkdtempSync(path.join(tmpdir(), 'haiyu-shot-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--hide-scrollbars',
  `--window-size=${VW},${VH}`,
  `--force-device-scale-factor=${DSF}`,
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: 'ignore', detached: false });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForTarget() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error('CDP 未就绪');
}

const page = await waitForTarget();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

let seq = 0;
const pending = new Map();
const logs = [];
const seen = new Map();

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    return;
  }
  let line = null;
  if (msg.method === 'Runtime.consoleAPICalled') {
    line = `[${msg.params.type}] ${(msg.params.args || []).map(fmt).join(' ')}`;
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    line = `[exception] ${d.exception?.description || d.text}`;
  } else if (msg.method === 'Log.entryAdded') {
    const e = msg.params.entry;
    line = `[${e.level}] ${e.source} ${e.text} ${e.url || ''}`;
  }
  if (!line) return;
  line = line.split('\n').slice(0, 6).join('\n    ');
  if (NOISE.test(line)) return;
  const n = (seen.get(line) || 0) + 1;
  seen.set(line, n);
  if (n === 1) logs.push(line);
  else logs[logs.lastIndexOf(line)] = `${line}  ×${n}`;
};

function fmt(a) {
  if (a.value !== undefined) return String(a.value);
  if (a.description) return a.description;
  return a.type || '';
}

function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  }
  return r.result?.value;
}

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: VW, height: VH, deviceScaleFactor: DSF, mobile: MOBILE,
});
if (MOBILE) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url });

// 等着色器编译完、首帧渲染出来（软件渲染可能要十几秒）
const t0 = Date.now();
let ready = false;
for (let i = 0; i < 200; i++) {
  ready = await evalJs('!!window.__haiyuReady').catch(() => false);
  if (ready) break;
  await sleep(300);
}
console.log('READY', ready, `(${((Date.now() - t0) / 1000).toFixed(1)}s poll)`);

if (expr) {
  try {
    const r = await evalJs(expr);
    console.log('EXPR =>', typeof r === 'string' ? r : JSON.stringify(r));
  } catch (e) {
    console.log('EXPR FAILED =>', String(e));
  }
}
await sleep(waitMs);

const state = await evalJs(`JSON.stringify({
  ready: !!window.__haiyuReady,
  fps: (document.querySelector('#fps')||{}).textContent,
  clock: (document.querySelector('#clock')||{}).textContent,
  msg: (document.querySelector('#boot-msg')||{}).textContent,
  frames: window.__haiyuFrames || 0,
  probe: window.__haiyu ? window.__haiyu.probe() : null,
})`).catch((e) => String(e));

const shot = await send('Page.captureScreenshot', { format: 'png' });
await writeFile(out, Buffer.from(shot.data, 'base64'));

chrome.kill('SIGTERM');
console.log('STATE', state);
console.log(logs.length ? logs.slice(0, 200).join('\n') : '(no console output)');
console.log('SHOT', path.resolve(out));
