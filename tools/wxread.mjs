// 从 shot.mjs 的日志里取出 matrix 的 EXPR 结果，按天气汇总夜间可读性四轴。
// 用法：node tools/wxread.mjs baseline/night-wx-before.log [after.log ...]
import fs from 'node:fs';

const AXIS = [
  ['dark%', (r) => r.dark],
  ['midP95', (r) => r.mid.p95],
  ['midGrad', (r) => r.mid.grad],
  ['seaGrad', (r) => r.sea.grad],
];

function rowsOf(file) {
  const t = fs.readFileSync(file, 'utf8');
  const i = t.indexOf('EXPR');
  if (i < 0) throw new Error(`${file}: no EXPR result`);
  const line = t.slice(t.indexOf('{', i)).split('\n')[0];
  return JSON.parse(line).rows;
}

const avg = (a, f) => +(a.reduce((s, r) => s + f(r), 0) / a.length).toFixed(2);

const files = process.argv.slice(2);
for (const f of files) {
  const rows = rowsOf(f);
  const byWx = {};
  for (const r of rows) (byWx[r.w] ??= []).push(r);
  console.log(`\n=== ${f}  (cells=${rows.length}) ===`);
  console.log('wx'.padEnd(8) + AXIS.map(([n]) => n.padStart(9)).join('') + '   mean'.padStart(8));
  for (const w of ['clear', 'cloudy', 'rain', 'storm']) {
    const a = byWx[w];
    if (!a) continue;
    const cells = AXIS.map(([, f]) => String(avg(a, f)).padStart(9)).join('');
    console.log(w.padEnd(8) + cells + String(avg(a, (r) => r.mean)).padStart(8));
  }
  // 反序检查：雨比风暴更暗/更平就是 bug（风暴当年专门做过可读性补偿，雨漏了）
  const rain = byWx.rain, storm = byWx.storm;
  if (rain && storm) {
    const worse = [];
    if (avg(rain, (r) => r.dark) > avg(storm, (r) => r.dark)) worse.push('dark%');
    if (avg(rain, (r) => r.mid.p95) < avg(storm, (r) => r.mid.p95)) worse.push('midP95');
    if (avg(rain, (r) => r.mid.grad) < avg(storm, (r) => r.mid.grad)) worse.push('midGrad');
    if (avg(rain, (r) => r.sea.grad) < avg(storm, (r) => r.sea.grad)) worse.push('seaGrad');
    console.log(worse.length ? `\n  INVERSION: rain worse than storm on ${worse.join(', ')}` : '\n  ok: rain >= storm on all four axes');
  }
}