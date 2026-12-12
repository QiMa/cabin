// 画面基线一键跑：把 tools/matrix.mjs 的矩阵结果既存成 JSON 也打成表格
//
//   node tools/matrixshot.mjs pre                       # 全量：3 机位 × 4 天气 × 8 时段
//   node tools/matrixshot.mjs night --views=cabin --wx=clear,storm --hours=21.2,22.6
//   node tools/matrixshot.mjs sea --views=dock --hours=12,18.7 --wx=clear --quality=high
//
// 输出：baseline/<label>.json（原样，供跨轮 diff）、baseline/<label>.md（人读）、shot-matrix.png
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const label = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'run';
const flags = Object.fromEntries(
  argv.filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }),
);
const list = (k, d) => (flags[k] ? String(flags[k]).split(',') : d);

const port = flags.port || '9370';
const size = flags.size || '1280x900';
const dsf = flags.dsf || '1';
const url = flags.url || 'http://127.0.0.1:5173/?showroom=1';
const opts = {
  views: list('views', ['cabin']),
  hours: list('hours', [2.5, 5.4, 8.0, 12.0, 16.5, 18.7, 19.9, 22.6]).map(Number),
  wx: list('wx', ['clear', 'rain']),
  quality: flags.quality || 'high',
  time: flags.time === undefined ? 12.5 : Number(flags.time),
  cols: Number(flags.cols || 4),
  cw: Number(flags.cw || 300),
};
const expr = `import('/tools/matrix.mjs').then(m=>m.run(${JSON.stringify(opts)}))`;

const out = `shot-matrix.png`;
const r = await new Promise((resolve) => {
  const ch = spawn(process.execPath, ['tools/shot.mjs', url, out, '400', expr], {
    env: { ...process.env, SHOT_PORT: port, SHOT_SIZE: size, SHOT_DSF: dsf },
    cwd: path.resolve(import.meta.dirname, '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let buf = '';
  ch.stdout.on('data', (d) => { process.stdout.write(d); buf += d; });
  ch.stderr.on('data', (d) => process.stderr.write(d));
  ch.on('close', (code) => resolve({ code, buf }));
});

const line = r.buf.split('\n').find((l) => l.startsWith('EXPR => '));
if (!line) {
  console.log('no EXPR line — 见上面的输出');
  process.exit(r.code || 1);
}
let data;
try {
  data = JSON.parse(line.slice('EXPR => '.length));
} catch (e) {
  console.log('JSON parse failed:', e.message);
  process.exit(1);
}
if (!data.ok) {
  console.log('MATRIX FAILED:', data.error);
  process.exit(1);
}

mkdirSync('baseline', { recursive: true });
writeFileSync(`baseline/${label}.json`, JSON.stringify(data, null, 1));

const rows = data.rows;
const md = [];
md.push(`# 画面基线 ${label}`);
md.push('');
md.push(`> ${data.head}  ·  sheet ${data.sheet.w}x${data.sheet.h} @${data.sheet.sc}`);
md.push('');
md.push('| 时段 | 天气 | 机位 | mean | p5 | p50 | p95 | c4 | dark% | spark% | halo | hz | sky | mid | sea | seaGrad | grad | calls | tris | prog | tex | geo |');
md.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const c of rows) {
  md.push(`| ${c.h} | ${c.w} | ${c.v} | ${c.mean} | ${c.p5} | ${c.p50} | ${c.p95} | ${c.c4} | ${c.dark} | ${c.spark} | ${c.halo} | ${c.hz} | ${c.sky.mean} | ${c.mid.mean} | ${c.sea.mean} | ${c.sea.grad} | ${c.grad} | ${c.calls} | ${c.tris} | ${c.prog} | ${c.tex} | ${c.geo} |`);
}
md.push('');
writeFileSync(`baseline/${label}.md`, md.join('\n'));
console.log(`\nBASELINE ${label}: baseline/${label}.json · baseline/${label}.md · ${out}`);
