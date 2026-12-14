// 把按视角分开存的基线合成一份，供 compare.mjs 当同族使用。
// 12-13 的基线是 per-view 存的（pre-cabin/pre-dock/pre-wide），但 compare.mjs 只吃单个
// baseline/<label>.json，跨视角的结论就得手工拼——手工拼的数没人复核，也没法进门禁。
//   node tools/mergebase.mjs <outLabel> <inLabel...>
import fs from 'node:fs';

const [outLabel, ...ins] = process.argv.slice(2);
if (!outLabel || ins.length < 2) {
  console.error('用法: node tools/mergebase.mjs <outLabel> <inLabel...>');
  process.exit(2);
}

const rows = [];
const meta = { mergedFrom: {}, ts: new Date().toISOString() };
for (const l of ins) {
  const p = `baseline/${l}.json`;
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  const r = j.rows || [];
  if (!r.length) { console.error(`${p} 没有 rows，跳过`); continue; }
  // 同视角同天气同时刻只留一份，重复的报出来而不是悄悄平均
  for (const x of r) {
    const k = `${x.v}|${x.w}|${x.h}`;
    const dup = rows.find((y) => `${y.v}|${y.w}|${y.h}` === k);
    if (dup) { console.error(`重复格 ${k}：保留 ${l} 之前的版本`); continue; }
    rows.push(x);
  }
  meta.mergedFrom[l] = r.length;
}

// 视角集合要一致，否则「最坏格」会在合成集里被静默削弱
const byView = {};
for (const r of rows) (byView[r.v] ||= new Set()).add(`${r.w}@${r.h}`);
const sizes = Object.entries(byView).map(([v, s]) => [v, s.size]);
const uniq = [...new Set(sizes.map(([, n]) => n))];
console.log(`合并 ${rows.length} 格：` + sizes.map(([v, n]) => `${v}=${n}`).join('  '));
if (uniq.length > 1) console.log('  ! 各视角格数不一致，跨视角最坏格会偏向格多的视角');

fs.writeFileSync(`baseline/${outLabel}.json`, JSON.stringify({ ...meta, rows }));
console.log(`→ baseline/${outLabel}.json`);
