# 用文本方式“看”截图：亮度 ASCII 图 + 色相分类图 + 统计
import sys
from PIL import Image

path = sys.argv[1] if len(sys.argv) > 1 else 'shot.png'
mode = sys.argv[2] if len(sys.argv) > 2 else 'grid'
cols = 78 if mode == 'rect' else int(mode)

im = Image.open(path).convert('RGB')
W, H = im.size

RAMP = ' .:-=+*#%@'


def classify(r, g, b):
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    mx, mn = max(r, g, b), min(r, g, b)
    sat = 0 if mx == 0 else (mx - mn) / mx
    if lum < 18:
        return 'K'
    if lum > 235 and sat < 0.18:
        return 'W'
    if sat < 0.13:
        return 'g' if lum > 140 else 'd'
    if b >= r and b >= g:
        return 'B' if b - g > 22 else 'c'
    if r >= g and r >= b:
        return 'O' if g - b > 18 else 'R'
    return 'G'


def sample(x, y, w, h, label=''):
    box = (max(0, x), max(0, y), min(W, x + w), min(H, y + h))
    m = im.crop(box).resize((24, 16), Image.BOX)
    d = list(m.getdata())
    k = len(d)
    r = sum(p[0] for p in d) / k
    g = sum(p[1] for p in d) / k
    b = sum(p[2] for p in d) / k
    lums = sorted(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2] for p in d)
    sat = 0 if max(r, g, b) == 0 else (max(r, g, b) - min(r, g, b)) / max(r, g, b)
    print(f'{label or box} mean=({r:.0f},{g:.0f},{b:.0f}) lum={lums[k // 2]:.0f} '
          f'p10={lums[int(k * 0.1)]:.0f} p90={lums[int(k * 0.9)]:.0f} sat={sat:.2f} '
          f'hue={classify(int(r), int(g), int(b))}')


if mode == 'rect':
    for spec in sys.argv[3:]:
        parts = spec.split(':')
        xywh = [int(v) for v in parts[0].split(',')]
        label = parts[1] if len(parts) > 1 else ''
        if len(xywh) == 4:
            sample(*xywh, label)
        else:
            print(f'bad rect {spec}')
    sys.exit(0)

rows = max(1, int(cols * H / W * 0.5))
small = im.resize((cols, rows), Image.BOX)
px = small.load()

lum_lines, cls_lines = [], []
for y in range(rows):
    lrow, crow = [], []
    for x in range(cols):
        r, g, b = px[x, y]
        lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        lrow.append(RAMP[min(9, int(lum / 256 * 10))])
        crow.append(classify(r, g, b))
    lum_lines.append(''.join(lrow))
    cls_lines.append(''.join(crow))

print(f'== {path}  {W}x{H}  grid {cols}x{rows} ==')
print('-- luminance --')
print('\n'.join(lum_lines))
print('-- hue class  K=black d=dark-gray g=light-gray W=white B=blue c=cyan O=orange R=red G=green --')
print('\n'.join(cls_lines))

full = im.resize((64, 64), Image.BOX)
data = list(full.getdata())
n = len(data)
mr = sum(p[0] for p in data) / n
mg = sum(p[1] for p in data) / n
mb = sum(p[2] for p in data) / n
lums = sorted(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2] for p in data)
black = sum(1 for L in lums if L < 12) / n
white = sum(1 for L in lums if L > 243) / n
uniq = len(set(im.resize((160, 100), Image.BOX).getdata()))
print(f'-- stats -- mean=({mr:.0f},{mg:.0f},{mb:.0f}) '
      f'p5={lums[int(n*0.05)]:.0f} p50={lums[n//2]:.0f} p95={lums[int(n*0.95)]:.0f} '
      f'black={black*100:.1f}% white={white*100:.1f}% colors={uniq}')

bands = {'sky-top': (0.02, 0.18), 'horizon': (0.34, 0.44), 'sea': (0.5, 0.66), 'island': (0.62, 0.82)}
for name, (a, bnd) in bands.items():
    box = (0, int(H * a), W, int(H * bnd))
    m = im.crop(box).resize((40, 8), Image.BOX)
    d = list(m.getdata())
    k = len(d)
    print(f'{name:8s} mean=({sum(p[0] for p in d)/k:.0f},{sum(p[1] for p in d)/k:.0f},{sum(p[2] for p in d)/k:.0f})')
