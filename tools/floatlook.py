# 飘字像素核对：按探针回报的 NDC 位置裁出每条标签，判定有没有墨、颜色对不对，
# 再打成 ASCII，让人不用看图也能认出字形是不是真的中文。
#
#   python tools/floatlook.py shot-float.png '<probe json>'
import json
import sys
from PIL import Image

png, payload = sys.argv[1], json.loads(sys.argv[2])
im = Image.open(png).convert('RGB')
W, H = im.size
sx, sy = W / payload['viewW'], H / payload['viewH']
cell = payload['cellPx'] * sy

TINT = {'good': (127, 216, 208), 'gold': (255, 180, 90), 'bad': (255, 122, 107)}
RAMP = ' .:-=+*#%@'
report = []

for p in payload['proj']:
    cx, cy = (p['ndc'][0] * 0.5 + 0.5) * W, (0.5 - p['ndc'][1] * 0.5) * H
    n = len(p['text'])
    w = int(cell * 1.06 * n * 0.62) + 6          # 半角数字占 0.62 个字格宽
    box = (int(cx - w / 2), int(cy - cell * 1.15), int(cx + w / 2), int(cy + cell * 1.15))
    crop = im.crop(box)
    px = list(crop.getdata())
    cw, ch = crop.size

    # 期望色：白填充 × vCol（sRGB 值），软件光栅下允许偏差
    tr, tg, tb = TINT[p['kind']]
    ink = 0
    near = 0
    for r, g, b in px:
        lum = (r + g + b) / 3
        if lum > 120 and max(r, g, b) - min(r, g, b) > 18:  # 亮且有色彩 = 字形
            ink += 1
            if abs(r - tr) < 95 and abs(g - tg) < 95 and abs(b - tb) < 95:
                near += 1
        elif lum < 60:                                       # 深色描边
            ink += 1

    # ASCII：按亮度铺字，让字形肉眼可辨
    art = []
    for y in range(ch):
        row = []
        for x in range(cw):
            r, g, b = crop.getpixel((x, y))
            lum = (r * 3 + g * 5 + b) / 9
            row.append(RAMP[min(9, int(lum / 256 * 10))])
        art.append(''.join(row))

    report.append({
        'text': p['text'], 'kind': p['kind'], 'box': box,
        'inkPct': round(ink / len(px) * 100, 1),
        'tintMatchPct': round(near / len(px) * 100, 1),
        'w': cw, 'h': ch,
    })
    print(f"=== {p['text']}  kind={p['kind']}  ink={report[-1]['inkPct']}%  tint={report[-1]['tintMatchPct']}%  {cw}x{ch}")
    print('\n'.join(art))

print(json.dumps(report, ensure_ascii=False))
