// 把 rainattr 探针的 EXPR JSON 解析成归因表。
// 用法：node tools/rainattr-report.mjs [rainattr.out.txt]
//
// 归因逻辑：base 是当前 rain 行；每个单旋钮变体只把一颗旋钮拧向 clear 档的值。
//   单旋钮释放量 = c4(变体) - c4(base)          —— 该旋钮单独拧开换回的丰富度
//   总缺口       = c4(clear) - c4(base)          —— 与晴天天花板的全部差距
//   缺口占比     = 释放量 / 总缺口               —— 该旋钮在缺口中占多少（>100% 说明有交互）
//   soft 释放量  ≈ 三者之和则说明近似可加；明显小于之和则存在负交互（拧开一颗掩盖另一颗）。
import { readFileSync } from 'node:fs';

const file = process.argv[2] || 'rainattr.out.txt';
const txt = readFileSync(file, 'utf8');
const i = txt.indexOf('EXPR => ');
if (i < 0) { console.error('no EXPR line in', file, '— probe still running?'); process.exit(1); }
let line = txt.slice(i + 'EXPR => '.length);
line = line.slice(0, line.indexOf('\n'));
const { ok, head, rows } = JSON.parse(line);
console.log('head:', head, ' ok:', ok, ' rows:', rows.length);

const ORDER = ['base', 'mix04', 'fog10', 'haze075', 'soft', 'clear'];
const KEY = { mix04: 'mix', fog10: 'fogMul', haze075: 'haze' };

const cells = new Map();
for (const r of rows) {
  const k = `${r.h}h/${r.v}`;
  if (!cells.has(k)) cells.set(k, {});
  cells.get(k)[r.var] = r;
}

const pad = (s, n) => String(s).padEnd(n);
const f1 = (x) => x.toFixed(1).padStart(6);
const pct = (x) => (x >= 0 ? '+' : '') + (x * 100).toFixed(0) + '%';

console.log('\n== per-cell c4 (4bit/channel unique colors; higher = richer) ==');
console.log(pad('cell', 14) + ORDER.map((o) => pad('c4:' + o, 11)).join('') + pad('mean', 7) + pad('dark%', 7));
for (const [k, c] of cells) {
  const b = c.base;
  console.log(pad(k, 14) + ORDER.map((o) => pad(c[o] ? c[o].c4 : '-', 11)).join('') + pad(b.mean.toFixed(1), 7) + pad(b.dark.toFixed(1), 7));
}

console.log('\n== knob attribution: richness released toward clear ceiling, per cell ==');
console.log(pad('cell', 14) + pad('gap', 8) + ['mix', 'fogMul', 'haze', 'sum3', 'soft'].map((s) => pad(s, 16)).join(''));
const acc = { mix: [], fogMul: [], haze: [], sum: [], soft: [], gap: [] };
for (const [k, c] of cells) {
  const gap = c.clear.c4 - c.base.c4;
  const rel = {};
  let sum = 0;
  for (const v of ['mix04', 'fog10', 'haze075']) {
    rel[KEY[v]] = c[v].c4 - c.base.c4;
    sum += rel[KEY[v]];
  }
  const soft = c.soft.c4 - c.base.c4;
  console.log(pad(k, 14) + pad(gap, 8)
    + pad(`${rel.mix} (${pct(rel.mix / gap)})`, 16)
    + pad(`${rel.fogMul} (${pct(rel.fogMul / gap)})`, 16)
    + pad(`${rel.haze} (${pct(rel.haze / gap)})`, 16)
    + pad(`${sum} (${pct(sum / gap)})`, 16)
    + pad(`${soft} (${pct(soft / gap)})`, 16));
  acc.mix.push(rel.mix / gap); acc.fogMul.push(rel.fogMul / gap); acc.haze.push(rel.haze / gap);
  acc.sum.push(sum / gap); acc.soft.push(soft / gap); acc.gap.push(gap);
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log('\nmean share of gap: mix', pct(mean(acc.mix)), ' fogMul', pct(mean(acc.fogMul)), ' haze', pct(mean(acc.haze)),
  ' sum3', pct(mean(acc.sum)), ' soft', pct(mean(acc.soft)), ' mean gap(c4)', mean(acc.gap).toFixed(1));

console.log('\n== band detail (sky/mid/sea means + sea grad) for base vs soft vs clear ==');
console.log(pad('cell', 14) + pad('var', 8) + pad('sky', 7) + pad('mid', 7) + pad('sea', 7) + pad('seaGrad', 8) + pad('spark', 7));
for (const [k, c] of cells) {
  for (const v of ['base', 'soft', 'clear']) {
    const r = c[v];
    console.log(pad(k, 14) + pad(v, 8) + pad(r.sky.toFixed(1), 7) + pad(r.mid.toFixed(1), 7) + pad(r.sea.toFixed(1), 7) + pad(r.seaGrad.toFixed(3), 8) + pad(r.spark.toFixed(3), 7));
  }
}