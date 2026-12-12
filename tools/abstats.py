"""对 A/B 合成图做左右两半的量化对比，确认差异真的来自后处理链。"""
import sys
import numpy as np
from PIL import Image

path = sys.argv[1] if len(sys.argv) > 1 else "shot-ab-post.png"
im = Image.open(path).convert("L")
a = np.asarray(im, dtype=np.float32)
H, W = a.shape
half = W // 2
# 顶部 30px 是标签条，去掉避免标签文字污染统计
body = a[34:, :]


def stats(x):
    gray = x
    gx = np.abs(np.diff(gray, axis=1))[:-1, :].mean()
    v = gray.max()
    yy, xx = np.unravel_index(np.argmax(gray), gray.shape)
    yy, xx = int(yy), int(xx)
    y0, y1 = max(0, yy - 40), min(gray.shape[0], yy + 40)
    x0, x1 = max(0, xx - 40), min(gray.shape[1], xx + 40)
    win = gray[y0:y1, x0:x1]
    ring = win[win < v - 12]
    return {
        "mean": round(float(gray.mean()), 2),
        "grad": round(float(gx), 4),
        "halo": round(float(ring.mean()) if ring.size else 0.0, 2),
        "max": round(float(v), 1),
        "halo_over_ring": round(
            float((win[win >= v - 12].mean() if (win >= v - 12).any() else 0.0) - (ring.mean() if ring.size else 0.0)), 2
        ),
    }


on = stats(body[:, :half])
off = stats(body[:, half:])
print(f"image {W}x{H}  panel {half}x{body.shape[0]}")
print(f"ON  (bloom+SMAA) : {on}")
print(f"OFF (render only): {off}")
print()
print(f"mean  delta: {on['mean'] - off['mean']:+.2f}")
print(f"halo  ratio: {on['halo'] / off['halo']:.2f}x" if off["halo"] else "halo: off=0")
print(f"grad  delta: {(on['grad'] - off['grad']) / off['grad'] * 100:+.2f}%" if off["grad"] else "grad: off=0")