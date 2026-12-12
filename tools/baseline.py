#!/usr/bin/env python3
# 基线对照：把两次 tools/matrixshot.mjs 的 JSON 逐格对齐比较
#
#   python tools/baseline.py table pre-cabin
#   python tools/baseline.py diff pre-cabin post-cabin
#   python tools/baseline.py gate pre post            # 跨三个机位汇总判定，回归即退出码 1
#
# gate 判的是「改动有没有把画面弄坏」，不是「有没有变好」——变好由人看 contact sheet。
import json, sys, glob, os

KEY = lambda r: (r['v'], r['w'], r['h'])

def load(label):
    """label 可以是 pre（自动展开 pre-cabin/pre-dock/pre-wide）或单个文件标签"""
    rows = {}
    pats = [f'baseline/{label}.json'] if '-' in label or os.path.exists(f'baseline/{label}.json') \
           else sorted(glob.glob(f'baseline/{label}-*.json'))
    if not pats:
        pats = sorted(glob.glob(f'baseline/{label}-*.json')) or [f'baseline/{label}.json']
    for p in pats:
        if not os.path.exists(p):
            continue
        d = json.load(open(p, encoding='utf-8'))
        for r in d['rows']:
            rows[KEY(r)] = r
    if not rows:
        sys.exit(f'no rows for {label}')
    return rows

COLS = ['mean','p5','p50','p95','c4','dark','spark','halo','hz']

def table(label):
    rows = load(label)
    print(f'== {label}  ({len(rows)} cells) ==')
    hdr = f"{'view':6} {'wx':7} {'hr':>5} " + ' '.join(f'{c:>6}' for c in COLS) + f" {'sky':>6} {'mid':>6} {'sea':>6} {'seaGrad':>7} {'calls':>6} {'tris':>7} {'tex':>4} {'geo':>4}"
    print(hdr)
    for k in sorted(rows, key=lambda k: (k[0], k[1], k[2])):
        r = rows[k]
        print(f'{r["v"]:6} {r["w"]:7} {r["h"]:>5} ' + ' '.join(f'{r[c]:>6}' for c in COLS) +
              f' {r["sky"]["mean"]:>6} {r["mid"]["mean"]:>6} {r["sea"]["mean"]:>6} {r["sea"]["grad"]:>7} '
              f'{r["calls"]:>6} {r["tris"]:>7} {r["tex"]:>4} {r["geo"]:>4}')

def diff(a, b):
    A, B = load(a), load(b)
    ks = sorted(set(A) & set(B), key=lambda k: (k[0], k[1], k[2]))
    only = set(A) ^ set(B)
    print(f'== {a} -> {b}  ({len(ks)} common cells{"  !缺格 " + str(sorted(only)) if only else ""}) ==')
    print(f"{'view':6} {'wx':7} {'hr':>5} {'dmean':>7} {'dp50':>7} {'dc4':>5} {'ddark':>6} {'dspark':>7} {'dhalo':>7} {'dsky':>6} {'dsea':>6} {'dseaGrad':>8} {'dcalls':>7}")
    for k in ks:
        x, y = A[k], B[k]
        d = lambda f: y[f] - x[f]
        print(f'{k[0]:6} {k[1]:7} {k[2]:>5} {d("mean"):>7.2f} {d("p50"):>7.1f} {d("c4"):>5} {d("dark"):>6.2f} '
              f'{d("spark"):>7.2f} {d("halo"):>7.2f} {y["sky"]["mean"]-x["sky"]["mean"]:>6.1f} '
              f'{y["sea"]["mean"]-x["sea"]["mean"]:>6.1f} {y["sea"]["grad"]-x["sea"]["grad"]:>8.3f} {d("calls"):>7}')
    # 平均位移，正负抵消不了的才叫风格变了
    for f in ('mean','c4','spark','halo','grad'):
        v = sum(B[k][f] - A[k][f] for k in ks) / len(ks)
        print(f'  avg {f:<6} {v:+.3f}')
    for f in ('calls','tris','tex','geo'):
        v = sum(B[k][f] - A[k][f] for k in ks) / len(ks)
        print(f'  avg {f:<6} {v:+.1f}')
    return ks

DAY = (7.0, 16.6)
NIGHT = (21.0, 24.0)

def is_day(h): return DAY[0] <= h <= DAY[1]
def is_night(h): return h >= NIGHT[0] or h <= 3.2
# 「光很弱」的格子：非白天即含黄昏与黎明，画面对比天然就低，不能套白天的标尺
def is_dark(h): return not is_day(h)

def gate(a, b):
    A, B = load(a), load(b)
    ks = sorted(set(A) & set(B), key=lambda k: (k[0], k[1], k[2]))
    bad = []
    chk = lambda cond, msg: None if cond else bad.append(msg)

    for k in ks:
        y = B[k]
        tag = f'{k[0]}/{k[1]}/{k[2]}h'
        # 画面不能整幅糊成一片：色数与对比都要留
        chk(y['c4'] >= 60, f'{tag} 色数崩了 c4={y["c4"]}')
        chk(y['mean'] > 8, f'{tag} 全黑 mean={y["mean"]}')
        chk(y['mean'] < 215, f'{tag} 全白 mean={y["mean"]}')
        # 白天和夜里不能用同一把尺子。白天本来就该有明暗结构，对比和死黑都卡紧；
        # 夜里画面天然大片偏暗，硬卡 dark<45 会把“合法的黑夜”当成坏图。
        # 实测（wide, high/dpr1/960x480）：夜里 rain 2.5/22.6 的 dark 57.1/58.6、p95 42.5/42.2
        # （远海这一侧没有近处光源），而 cloudy 22.6 dark 仅 13.4、dock/clear 22.6 dark 24.4；
        # 白天最亮一格 p95 都在 120 以上。所以夜里改问“还有东西亮着吗”，而不是问“够不够亮”。
        if is_dark(k[2]):
            chk(y['dark'] < 62, f'{tag} 死黑成矩形 dark={y["dark"]}%')
            chk(y['p95'] >= 30, f'{tag} 夜里没有能读的光 p95={y["p95"]}')
        else:
            chk(y['p95'] - y['p5'] >= 40, f'{tag} 对比塌了 p95-p5={y["p95"]-y["p5"]:.1f}')
            chk(y['dark'] < 45, f'{tag} 死黑过多 dark={y["dark"]}%')
        # 三段带必须分得开：天空/陆域/海面不能是一个亮度（否则等于丢了景深）
        chk(abs(y['sky']['mean'] - y['sea']['mean']) >= 3.0 or y['w'] != 'clear',
            f'{tag} 天空与海面同色 sky={y["sky"]["mean"]} sea={y["sea"]["mean"]}')

    # 昼夜顺序不能被改动抹平
    for v in {k[0] for k in ks}:
        for w in {k[1] for k in ks}:
            d = [B[k]['mean'] for k in ks if k[0] == v and k[1] == w and is_day(k[2])]
            n = [B[k]['mean'] for k in ks if k[0] == v and k[1] == w and is_night(k[2])]
            if d and n:
                chk(min(d) - max(n) > 5, f'{v}/{w} 昼夜层次丢失 day_min={min(d):.1f} night_max={max(n):.1f}')
                # 夜里还得“真的暗”：只查顺序太松——阴雨天的灰调云能把夜间顶到白天的 0.72~0.80 倍，
                # 画面糊成一片奶白却仍然“夜 < 昼”。修好后全部收到 0.15~0.39，卡 0.5 既挡回归又有余量。
                chk(max(n) <= 0.5 * min(d),
                    f'{v}/{w} 夜不够暗 night_max={max(n):.1f} day_min={min(d):.1f} 比值 {max(n) / min(d):.2f}')

    # 性能预算：draw call / 三角面 / 纹理不能悄悄涨
    for f, tol in (('calls', 1.02), ('tris', 1.02), ('tex', 1.05), ('geo', 1.03)):
        m0 = max(A[k][f] for k in ks); m1 = max(B[k][f] for k in ks)
        chk(m1 <= m0 * tol + 2, f'{f} 超预算 {m0} -> {m1} (容差 {tol})')

    print(f'== gate {a} -> {b}  ({len(ks)} cells) ==')
    for f in ('calls','tris','tex','geo'):
        print(f'  {f:<6} max {max(A[k][f] for k in ks)} -> {max(B[k][f] for k in ks)}')
    if bad:
        print('FAIL')
        for m in bad: print('  -', m)
        sys.exit(1)
    print('GATE OK')

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'help'
    if cmd == 'table': table(sys.argv[2])
    elif cmd == 'diff': diff(sys.argv[2], sys.argv[3])
    elif cmd == 'gate': gate(sys.argv[2], sys.argv[3])
    else: print(__doc__)
