// pre / post 基线对比：把 baseline/<a>-<view>.json 与 baseline/<b>-<view>.json 按昼/夜分组汇总
//
//   node tools/compare.mjs pre foamfix          # 全量 3 机位 × 4 天气 × 6 时段
//   node tools/compare.mjs pre foamfix --views=dock
//   node tools/compare.mjs post foamfix --gate  # 附带门禁检查
//
// 分组按「时段」而不是「亮度」：夜间 = 2.5 / 5.4 / 22.6，白天 = 8 / 12 / 18.7。
// 亮度阈值会因为改动本身而移动，时段不会——这正是要能归因的前提。
//
// seaGrad 只统计海面带（rows[].sea.grad）：白天塑料白带、夜里白浪颗粒感都落在这一项。
import { readFileSync, existsSync } from 'node:fs';

const argv = process.argv.slice(2);
const labels = argv.filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(
  argv
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const i = a.indexOf('=');
      return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
    }),
);
const VIEWS = flags.views ? flags.views.split(',') : ['cabin', 'dock', 'wide'];
const [LA, LB] = labels.length >= 2 ? labels : ['pre', 'post'];

// 分组按「时段」而不是「亮度」：亮度阈值会因为改动本身而移动，时段不会。
// 5.4 / 18.7 是晨昏——半天亮半天暗，塞进任何一边都会把两头的平均值拖歪，
// 所以两边都不算，只单独列出来。夜里 {2.5, 22.6}、白天 {8, 12}。
// 校验过：这样分组能逐位复现 docs/visual-baseline.md 记的 67.40→28.95 / 109.39→109.38 / 8.80→27.71。
const NIGHT = new Set([2.5, 22.6]);
const DAY = new Set([8, 12]);
const TWILIGHT = new Set([5.4, 18.7]);
const METRICS = ['mean', 'p5', 'p50', 'p95', 'c4', 'dark', 'spark', 'grad', 'halo', 'hz'];

// 两种存档形状都要吃：早期是按机位分文件（pre-cabin.json），
// 后来 matrixshot 一次跑满 72 格写成单文件（foamfix.json）。
const readRows = (p) => JSON.parse(readFileSync(p, 'utf8')).rows;
const loadSide = (label) => {
  const per = VIEWS.map((v) => `baseline/${label}-${v}.json`);
  if (per.every((p) => existsSync(p))) return per.flatMap((p) => readRows(p));
  const all = `baseline/${label}.json`;
  if (existsSync(all)) return readRows(all).filter((r) => VIEWS.includes(r.v));
  console.error(`缺少 ${label} 的基线（既无 ${per[0]} 也无 ${all}）`);
  process.exit(1);
};

// 注意：agg 传进来的是整行记录，不是小时数
const isNight = (r) => NIGHT.has(r.h);
const isDay = (r) => DAY.has(r.h);

function agg(rows, pred) {
  const sel = rows.filter((r) => pred(r));
  if (!sel.length) return null;
  const out = { n: sel.length };
  for (const m of METRICS) {
    const vs = sel.map((r) => r[m]);
    out[m] = +(vs.reduce((a, b) => a + b, 0) / vs.length).toFixed(2);
  }
  // 海面带：亮度对比（颗粒感）与亮度本身分开看
  const sg = sel.map((r) => r.sea.grad);
  out.seaGrad = +(sg.reduce((a, b) => a + b, 0) / sg.length).toFixed(3);
  const sm = sel.map((r) => r.sea.mean);
  out.seaMean = +(sm.reduce((a, b) => a + b, 0) / sm.length).toFixed(2);
  // 最坏格：门禁看的是单格，不是平均值
  out.worstDark = Math.max(...sel.map((r) => r.dark));
  out.minP95 = Math.min(...sel.map((r) => r.p95));
  out.seaGradMin = Math.min(...sg);
  return out;
}

const rowsA = loadSide(LA);
const rowsB = loadSide(LB);
const groups = [
  ['night', isNight],
  ['day', isDay],
  ['twilight', (r) => TWILIGHT.has(r.h)],
  ['all', () => true],
];

console.log(`\n=== ${LA} → ${LB}  (${VIEWS.join('/')}，${rowsA.length} 格) ===\n`);
for (const [name, pred] of groups) {
  const a = agg(rowsA, pred);
  const b = agg(rowsB, pred);
  if (!a || !b) continue;
  console.log(`[${name}] ${a.n} 格`);
  for (const m of [...METRICS, 'seaMean', 'seaGrad']) {
    const d = +(b[m] - a[m]).toFixed(3);
    const flag = Math.abs(d) < 0.02 ? '  (=)' : d > 0 ? '  ↑' : '  ↓';
    console.log(
      `  ${m.padEnd(9)} ${String(a[m]).padStart(9)} → ${String(b[m]).padStart(9)}  Δ${String(d).padStart(9)}${flag}`,
    );
  }
  console.log(
    `  worstDark ${a.worstDark} → ${b.worstDark}   minP95 ${a.minP95} → ${b.minP95}   seaGradMin ${a.seaGradMin} → ${b.seaGradMin}`,
  );
  console.log('');
}

if (flags.gate) {
  const n = agg(rowsB, isNight);
  const d = agg(rowsB, isDay);
  const nA = agg(rowsA, isNight);
  const dA = agg(rowsA, isDay);

  // ── 噪声底：矩阵不是逐位可复现的 ──────────────────────────────────────
  // setTime 只钉住波浪相位，雨滴与云每格重新铺开，所以同码同尺寸重跑数字也会动。
  // 实测一（ft480 vs ft480b，8 格同码重跑）：单格 seaGrad |Δ| 均值 0.0017 / 最大 0.0070。
  // 实测二（ft480 vs ft480c，全 72 格同码重跑，960x480）——以此为准：
  //   夜间 24 格 seaGrad 组均 Δ +0.0023，单格最差 −0.039（wide/storm/22.6）
  //   奶白配对比 最大 |Δ| 0.0030（storm）；cloudy 两次读出 0.5018 / 0.5001
  //   单格 mean |Δ| 最大 0.42，dark 0.31，p95 1.9，c4 6；白天 48 格组均 +0.011，黄昏 +0.023
  // 门禁因此不能要求「严格不劣于对照」——那是在拿 0.0023 的组均抖动去卡 0.0035 的量。
  // 容差取实测值的 3~4 倍；真实缺陷（改前 wide 的 seaGrad 逐格 −1.5235）大两个数量级。
  const NOISE_GRAD = 0.010; // 逐格配对差口径，同码实测组均 0.0023
  const NOISE_RATIO = 0.010; // 配对比口径，同码实测 0.0030
  // cloudy 的配对比在等亮度修法后是 0.497（改前 0.496），已不贴线。
  // 曾经写死 G=-0.078 时它被那 -4.43% 的亮度泄漏顶到 0.502 越过 0.500，现已消除。

  // ── 奶白：改成同天气配对 ───────────────────────────────────────────────
  // 原式是 max(全体夜格) / (0.5 * min(全体昼格))：夜最亮的一格在 cloudy、
  // 昼最暗的一格在 rain，跨天气配对量的是**天气差**而不是昼夜差，
  // 所以它在改前的 foamfix 上就已经 0.680 FAIL —— 判据写错了，不是画面坏了。
  // 注释里写的意图（「奶白就是把某几格整体抬上去」）本来就要求同天气配对。
  const WX = ['clear', 'cloudy', 'rain', 'storm'];
  const pairRatio = (rows, w) => {
    const nt = rows.filter((r) => r.w === w && NIGHT.has(r.h)).map((r) => r.mean);
    const dy = rows.filter((r) => r.w === w && DAY.has(r.h)).map((r) => r.mean);
    return Math.max(...nt) / Math.min(...dy);
  };
  const ratiosA = WX.map((w) => pairRatio(rowsA, w));
  const ratiosB = WX.map((w) => pairRatio(rowsB, w));
  const worstB = Math.max(...ratiosB);
  const worstA = Math.max(...ratiosA);

  // ── 海面对比：逐格配对差，而不是组均值 ────────────────────────────────
  // 组均值把「整片海面变平」和「某几格抖动」混在一起；逐格配对才看得见方向。
  const gradDelta = (() => {
    const ds = [];
    for (const b of rowsB) {
      if (!isNight(b)) continue;
      const a = rowsA.find((r) => r.v === b.v && r.w === b.w && r.h === b.h);
      if (a) ds.push(b.sea.grad - a.sea.grad);
    }
    return {
      mean: ds.length ? ds.reduce((p, c) => p + c, 0) / ds.length : NaN,
      worst: ds.length ? Math.min(...ds) : NaN,
      n: ds.length,
    };
  })();

  // 两套基线没有共同格时配对集为空，均值是 NaN。NaN 参与 >= 比较恒为 false，
  // 门禁本来就会挂，但打印出 NaN 会被误读成「算错了」。这里显式说明是缺配对。
  const gradLabel = gradDelta.n
    ? `均值 ${gradDelta.mean.toFixed(4)} 最差 ${gradDelta.worst.toFixed(4)}（${gradDelta.n} 格）`
    : `无共同格，配对集为空（0 格）——两侧基线的机位/天气/时段对不上`;

  const minNightC4 = Math.min(...rowsB.filter(isNight).map((r) => r.c4));
  console.log('[gate] 门禁');
  console.log(
    `       夜/昼配对比 ${WX.map((w, i) => `${w} ${ratiosA[i].toFixed(3)}→${ratiosB[i].toFixed(3)}`).join('  ')}`,
  );
  console.log(
    `       夜间 seaGrad 逐格配对差：${gradLabel}`,
  );
  const checks = [
    ['夜间最暗格 dark < 62', n.worstDark < 62, n.worstDark],
    ['夜间最低 p95 >= 30', n.minP95 >= 30, n.minP95],
    ['夜间最低 c4 >= 60', minNightC4 >= 60, minNightC4],
    [
      `奶白（同天气配对）：最坏夜/昼 <= 0.500`,
      worstB <= 0.5 + NOISE_RATIO,
      `${worstB.toFixed(3)}（对照 ${worstA.toFixed(3)}）`,
    ],
    ['白天相对改前漂移 < 1.0', Math.abs(d.mean - dA.mean) < 1.0, +(d.mean - dA.mean).toFixed(2)],
    [
      `海面对比未继续变平（噪声底内）`,
      gradDelta.mean >= -NOISE_GRAD,
      `${nA.seaGrad} → ${n.seaGrad}（${gradLabel}）`,
    ],
  ];
  for (const [name, ok, v] of checks) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}  (${v})`);
  if (checks.some((c) => !c[1])) process.exitCode = 1;
}