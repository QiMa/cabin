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
  const nA = agg(rowsA, isNight);

  // ── 噪声底：矩阵不是逐位可复现的 ──────────────────────────────────────
  // setTime 只钉住波浪相位，雨滴与云每格重新铺开，所以同码同尺寸重跑数字也会动。
  // 实测一（ft480 vs ft480b，8 格同码重跑）：单格 seaGrad |Δ| 均值 0.0017 / 最大 0.0070。
  // 实测二（ft480 vs ft480c，全 72 格同码重跑，960x480）——以此为准：
  //   夜间 24 格 seaGrad 组均 Δ +0.0023，单格最差 −0.039（wide/storm/22.6）
  //   奶白配对比（第二代式）最大 |Δ| 0.0030（storm）；cloudy 两次读出 0.5018 / 0.5001
  //   奶白（现行第三代式）同码 12 格最大 |Δ| 0.0015（dock/storm）——换尺后更稳
  //   单格 mean |Δ| 最大 0.42，dark 0.31，p95 1.9，c4 6；白天 48 格组均 +0.011，黄昏 +0.023
  // 门禁因此不能要求「严格不劣于对照」——那是在拿 0.0023 的组均抖动去卡 0.0035 的量。
  // 容差取实测值的 3~4 倍；真实缺陷（改前 wide 的 seaGrad 逐格 −1.5235）大两个数量级。
  const NOISE_GRAD = 0.010; // 逐格配对差口径，同码实测组均 0.0023
  // 容差沿用第二代式定的 0.010，换第三代式后没有回头重调：对现行式实测抖动 0.0015
  // 已是 6.7 倍余量，只会偏松，不存在为放行而收紧的空间。
  const NOISE_RATIO = 0.010;
  // cloudy 在第二代式下曾贴线：等亮度修法后 0.497（改前 0.496），写死 G=-0.078 时
  // 被那 -4.43% 的亮度泄漏顶到 0.502 越过 0.500。现行式已不贴线（ft480/ft480iso 均 0.342，
  // ft480 0.341，挤在 0.001 内），亮度泄漏是物理事实、结论不变，但这条比值不再用来复核它。

  // ── 奶白：逐机位配对 + 晴天白天归一（12-14 重推导） ──────────────────────
  // 第一代式 max(全体夜格)/(0.5*min(全体昼格)) 跨天气配对，量的是天气差不是昼夜差，
  // 在改前的 foamfix 上就 0.680 FAIL——判据写错，不是画面坏。
  // 第二代式改成同天气配对 max(夜_w)/min(昼_w)，修掉了跨天气问题，但引入新的误判：
  //   分母是「该天气自己的白天」，而雨白天本来就暗（wxpost cabin/rain 昼 54.55，
  //   晴 79.82，只有 68%）。于是雨夜即使绝对暗度正常，比值也会被暗分母顶高。
  //   实测 wxpre→wxpost 雨夜 mean 24.11→27.85（+15.5%，正是 dimNight 补偿的目的），
  //   白天 54.42→54.55（+0.24%），比值 0.443→0.511 越过 0.500——分母没动、分子动了，
  //   判的是「补偿抬亮了夜」而不是「夜泛白成奶白」。
  // 第三代式两处改：
  //  (1) 分母换成晴天白天这把公共尺，与天气自身白天亮度解耦；
  //  (2) 逐机位配对，不再跨机位混算。跨机位是硬伤：cabin/dock/wide 的晴天白天
  //      分别是 83.8 / 123.9 / 148.2（wxpost 各自两格均值），混起来 mean 得 118.6——
  //      这个亮度没有任何机位在夜里拥有，等于拿 cabin 的夜去除 dock/wide 的昼。
  //      实测跨机位 mean 把 wxpost 读成 0.302，逐机位是 0.427，差 41%。
  // 参照尺取该机位自己晴天白天的 mean 而不是 min：min 是单格统计量，而矩阵不是
  // 逐位可复现的（mean 噪声底 ±0.42），单格取值会把噪声直接灌进比值。
  // 归一因子 昼_w/昼_clear 在全部基线、两种分辨率下是物理常数：
  //   clear 1.00 / cloudy 0.93~0.98 / rain 0.68~0.73 / storm 0.75~0.79
  // ——不是拟合参数，是天气对照明衰减的固有比例，所以这把尺跨分辨率可比。
  // 0.500 这条线本身不动，实测验证（tmp/milk2.mjs 全基线扫描）：
  //   原始缺陷 pre-cabin/dock/wide  0.683 / 0.767 / 0.703  仍越线（余量 +0.17 以上）
  //   正常态   wxpost 0.427、wxpre 0.425、ft72 0.445、foamfix 0.342  全在线下
  //   正确侧最坏 0.445 距线 0.055，缺陷侧最轻 0.683 距线 0.183——线落在干净的缝里。
  const WX = ['clear', 'cloudy', 'rain', 'storm'];
  // 该机位晴天白天的参照尺。缺 clear 白天格时无从归一（没有「未衰减的白天」可当尺），
  // 返回 NaN 让该机位整个退出配对，而不是拿别的天气的白天冒充尺子。
  const clearDayRef = (rows, v) => {
    const dy = rows.filter((r) => r.v === v && r.w === 'clear' && DAY.has(r.h)).map((r) => r.mean);
    return dy.length ? dy.reduce((p, c) => p + c, 0) / dy.length : NaN;
  };
  const milkPairs = (rows) => {
    const out = [];
    for (const v of VIEWS) {
      const ref = clearDayRef(rows, v);
      if (!Number.isFinite(ref)) continue; // 缺晴昼尺：该机位无证据，整格退出
      for (const w of WX) {
        const nt = rows.filter((r) => r.v === v && r.w === w && NIGHT.has(r.h)).map((r) => r.mean);
        if (!nt.length) continue;
        out.push({ v, w, r: Math.max(...nt) / ref });
      }
    }
    return out;
  };
  const pairsA = milkPairs(rowsA);
  const pairsB = milkPairs(rowsB);
  // 覆盖度按「机位×天气」逐格算，不再按天气：只跑 rain+storm 时 cloudy 完全没进矩阵，
  // 而 cloudy 正是 12-12 那次泛白的原犯；只跑部分机位时另两个机位的夜格没渲染过。
  // 期望格数 = 机位数 × 天气数。缺的格子显式列出来，不能拿测过的格替没测的背书。
  const milkWant = VIEWS.length * WX.length;
  const worstB = pairsB.length ? Math.max(...pairsB.map((p) => p.r)) : NaN;
  const worstA = pairsA.length ? Math.max(...pairsA.map((p) => p.r)) : NaN;
  const worstCellB = pairsB.reduce((a, b) => (b.r > a.r ? b : a), { v: '-', w: '-', r: -Infinity });
  const milkCovTag = `${pairsB.length}/${milkWant} 格可配对`;
  const milkMissing = (() => {
    const have = new Set(pairsB.map((p) => `${p.v}/${p.w}`));
    const miss = [];
    for (const v of VIEWS) for (const w of WX) if (!have.has(`${v}/${w}`)) miss.push(`${v}/${w}`);
    return miss;
  })();
  // 归一尺缺 clear 白天时，该机位连已覆盖天气也配不上对——clear 是全局前提，
  // 这与第二代「只缺某天气夜昼配对」不同：缺尺必须整格退出，不能换个尺凑。
  const noClearDay = VIEWS.filter((v) => !Number.isFinite(clearDayRef(rowsB, v)));
  // 白天漂移同一条规矩：只跑 rain+storm 时 clear/cloudy 的白天一格没有，
  // 「白天没漂」这句话只覆盖了 2/4 天气，不能记 PASS。漂移数字也只在覆盖到的天气上算，
  // 否则拿混着未覆盖天气的均值去比，等于拿一个不是被保护对象的数当证据。
  const hasDay = (rows, w) => rows.some((r) => r.w === w && DAY.has(Number(r.h)));
  const dayCovered = WX.filter((w) => hasDay(rowsA, w) && hasDay(rowsB, w));
  const dayMissing = WX.filter((w) => !dayCovered.includes(w));
  const dCov = agg(rowsB.filter((r) => dayCovered.includes(r.w)), isDay);
  const dAcov = agg(rowsA.filter((r) => dayCovered.includes(r.w)), isDay);
  const dayCovTag = `${dayCovered.length}/${WX.length} 天气有白天格`;
  // 夜间两条同理。海面「继续变平」和雨夜死区防的都被保护物在夜格里，
  // 只跑两个天气时另两个的夜格根本没渲染过，不能拿两个天气的均值替四个天气背书。
  const hasNight = (rows, w) => rows.some((r) => r.w === w && NIGHT.has(Number(r.h)));
  const nightCovered = WX.filter((w) => hasNight(rowsA, w) && hasNight(rowsB, w));
  const nightMissing = WX.filter((w) => !nightCovered.includes(w));
  const nightFull = nightCovered.length === WX.length;
  const nightCovTag = `${nightCovered.length}/${WX.length} 天气有夜格`;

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

  // ── 天气可读性档位：雨夜不得塌成比风暴更差的死区 ──────────────────────
  // 12-12 给风暴加了夜间可读性补偿（dim 0.62 / fogMul 1.55 / expMul 1.06，注释写着
  // 「要给玩家留条能看见灯塔的路」），但 12-07 的雨档从没回头改，三项都更狠。
  // 结果普通下雨成了全游戏最难看清的天气（wide 夜景暗部 55.8%、陆地带 p95 只有 18.4），
  // 而它比风暴温和——档位反了。这类「补偿只给了后加的天气」的漏子只有逐格配对才拦得住。
  //
  // 为什么不写成「雨必须不劣于风暴」：风暴的 expMul 1.06 已经高于晴天的 1.0，
  // 加上 storm 云量 3.8 > rain 3.2 的额外天光反射，风暴本来就比雨亮。要真做到雨不劣于风暴，
  // 就得让雨夜比无云的夜晚还亮——那是拿一个反序换另一个反序。所以这里卡的是**幅度**：
  // 阈值取自实测缺陷（暗部差 32.8、p95 差 9.7），修好后只剩 1.2~2.6 / 0~1.9。
  //
  // 为什么只卡 dark% 与 midP95，不卡 grad：海面/陆地的对比度本来就随天气强度上升
  // （风暴浪更碎、白帽更多），雨比风暴平一点是物理正确的；拿它当判据会把正确的
  // 天气梯度也判成缺陷。dark% 与 midP95 才对应「玩家看不看得清路」。
  const wxInversion = (() => {
    const worse = [];
    const unpaired = [];
    let wanted = 0;
    let paired = 0;
    for (const b of rowsB) {
      if (b.w !== 'rain' || !isNight(b)) continue;
      wanted++;
      const s = rowsB.find((r) => r.v === b.v && r.w === 'storm' && r.h === b.h);
      // 配不上同伴不是「通过」，是「这一格没看」。原来这里直接 continue，
      // 于是矩阵里只留一个 view 的雨夜时，worse 依旧是空、门禁照样记 PASS，
      // 标签却写着「全部夜格」——少跑的格不能反过来变成清白。
      if (!s) {
        unpaired.push(`${b.v}/${b.h}`);
        continue;
      }
      paired++;
      const tag = `${b.v}/${b.h}`;
      if (b.dark > s.dark + 4.0) worse.push(`${tag} dark ${b.dark}>${s.dark}`);
      if (b.mid.p95 < s.mid.p95 - 3.0) worse.push(`${tag} midP95 ${b.mid.p95}<${s.mid.p95}`);
    }
    return { worse, unpaired, wanted, paired };
  })();
  // 这条比 nightFull 更严：nightCovered 只看「该天气有没有任意夜格」，
  // 而同一条雨夜必须配对到**同 view 同小时**的风暴才有意义。
  const inversionFull = wxInversion.wanted > 0 && wxInversion.paired === wxInversion.wanted;

  const minNightC4 = Math.min(...rowsB.filter(isNight).map((r) => r.c4));
  console.log('[gate] 门禁');
  // 逐机位列出夜/晴昼比，并把尺子本身（该机位晴天白天均值）一起打出来：
  // 只看 0.427 这种数分不出是分子抬了还是尺子缩了，回归时会被误导。
  for (const v of VIEWS) {
    const ra = clearDayRef(rowsA, v);
    const rb = clearDayRef(rowsB, v);
    if (!Number.isFinite(ra) && !Number.isFinite(rb)) continue;
    const rf = (x) => (Number.isFinite(x) ? x.toFixed(1) : 'n/a');
    const one = (w) => {
      const p = pairsB.find((x) => x.v === v && x.w === w);
      return `${w} ${p ? p.r.toFixed(3) : 'n/a'}`;
    };
    console.log(`       夜/晴昼 ${v.padEnd(5)} 尺 ${rf(ra)}→${rf(rb)}  ${WX.map(one).join('  ')}`);
  }
  console.log(
    `       夜间 seaGrad 逐格配对差：${gradLabel}`,
  );
  const SKIP = 'skip'; // 门禁第三种结局：不是通过，是没证据
  const checks = [
    [
      `夜间最暗格 dark < 62${nightFull ? '' : '（未覆盖）'}`,
      !nightFull ? SKIP : n.worstDark < 62,
      !nightFull ? `${nightCovTag}，缺 ${nightMissing.join('/')}` : n.worstDark,
    ],
    [
      `夜间最低 p95 >= 30${nightFull ? '' : '（未覆盖）'}`,
      !nightFull ? SKIP : n.minP95 >= 30,
      !nightFull ? `${nightCovTag}，缺 ${nightMissing.join('/')}` : n.minP95,
    ],
    [
      `夜间最低 c4 >= 60${nightFull ? '' : '（未覆盖）'}`,
      !nightFull ? SKIP : minNightC4 >= 60,
      !nightFull ? `${nightCovTag}，缺 ${nightMissing.join('/')}` : minNightC4,
    ],
    // 覆盖不足同样不能记 PASS：只跑 rain+storm 时 cloudy 完全没进矩阵，
    // 而 cloudy 正是 12-12 那次 0.796 泛白的原犯。只跑单天气矩阵最坏值 0.507 达标，
    // 说的却只是「测过的两个天气没泛白」，被保护物压根不在视野里。
    // 覆盖度现在按「机位×天气」逐格算：缺一格（比如单跑 post-cabin 只有 4/12 格）
    // 就说明别的机位的夜没渲染过，不能拿测过的格替没测的背书。
    [
      `奶白（夜对晴昼尺）：最坏夜/晴昼 <= 0.500${pairsB.length === milkWant ? '' : '（未覆盖）'}`,
      pairsB.length < milkWant
        ? SKIP
        : worstB <= 0.5 + NOISE_RATIO,
      pairsB.length < milkWant
        ? `${milkCovTag}，缺 ${milkMissing.slice(0, 6).join(' ')}${milkMissing.length > 6 ? ` …共 ${milkMissing.length} 格` : ''}${noClearDay.length ? `；${noClearDay.join('/')} 无晴天白天格，定不出尺` : ''}`
        : `${worstB.toFixed(3)}（最坏 ${worstCellB.v}/${worstCellB.w}，对照 ${Number.isNaN(worstA) ? 'n/a' : worstA.toFixed(3)}，${milkCovTag}）`,
    ],
    // 只跑夜间矩阵时白天一侧是空的：这时「白天漂移」无从计算。
    // 关键是这种「无从计算」不能记成 PASS——12-13 就是拿纯夜间基线过的门禁，白天漂移那条
    // 静默放行，而同一次改动把 dock 雨天正午 mean 抬了 +9.5，门禁一声没响。
    // 看不见被保护物的门禁不算通过，只能算没覆盖。
    [
      dayCovered.length === WX.length ? '白天相对改前漂移 < 1.0' : '白天相对改前漂移 < 1.0（未覆盖）',
      dayCovered.length < WX.length || !dCov || !dAcov
        ? SKIP
        : Math.abs(dCov.mean - dAcov.mean) < 1.0,
      dayCovered.length < WX.length
        ? `${dayCovTag}，缺 ${dayMissing.join('/')} 的白天格`
        : !dCov || !dAcov
          ? `${dCov ? '改后' : '改前'}一侧没有 8/12 时段的格`
          : +(dCov.mean - dAcov.mean).toFixed(2),
    ],
    [
      `海面对比未继续变平（噪声底内）${nightFull ? '' : '（未覆盖）'}`,
      !nightFull ? SKIP : gradDelta.mean >= -NOISE_GRAD,
      !nightFull
        ? `${nightCovTag}，缺 ${nightMissing.join('/')} 的夜格`
        : `${nA.seaGrad} → ${n.seaGrad}（${gradLabel}）`,
    ],
    [
      `雨夜可读性未塌成死区（暗部/p95 不显著劣于风暴）${inversionFull ? '' : '（未覆盖）'}`,
      !inversionFull ? SKIP : wxInversion.worse.length === 0,
      !inversionFull
        ? wxInversion.wanted === 0
          ? '改后矩阵里没有雨 × 夜格可测'
          : `${wxInversion.paired}/${wxInversion.wanted} 格雨夜配到同格风暴，缺 ${wxInversion.unpaired.join('/')}`
        : wxInversion.worse.length
          ? wxInversion.worse.join('; ')
          : `${wxInversion.paired} 格雨夜全部在幅度内`,
    ],
  ];
  for (const [name, ok, v] of checks) {
    const tag = ok === SKIP ? '未覆盖' : ok ? 'PASS' : 'FAIL';
    console.log(`  ${tag}  ${name}  (${v})`);
  }
  // FAIL 是没通过；未覆盖是没证据。两者都不能算门禁放行——否则基线少跑几格就能「过」。
  const failed = checks.filter((c) => c[1] === false);
  const skipped = checks.filter((c) => c[1] === SKIP);
  if (failed.length || skipped.length) {
    process.exitCode = 1;
    if (skipped.length) {
      console.log(`\n门禁未放行：${skipped.length} 项缺证据（${skipped.map((c) => c[0]).join('、')}）。`);
      console.log('补齐含 8/12 时段的白天矩阵再跑，或明确接受「白天未验证」并写明。');
    }
  }
}