// 程序化 Canvas 贴图：不需要任何外部资源
import * as THREE from 'three';
import { mulberry32, fbm } from './noise.js';

function canvas(size = 256) {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  return cv;
}

function finish(cv, { srgb = true, repeat = [1, 1] } = {}) {
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 木板墙 / 甲板 */
export function woodPlankTexture({ rows = 8, base = '#8a5a34', dark = '#5c3a20', light = '#b08256', repeat = [1, 1] } = {}) {
  const S = 512;
  const cv = canvas(S);
  const g = cv.getContext('2d');
  const rnd = mulberry32(4242);
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  const ph = S / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * ph;
    const tint = 0.82 + rnd() * 0.36;
    g.fillStyle = shade(base, tint);
    g.fillRect(0, y + 1, S, ph - 2);
    // 木纹
    for (let i = 0; i < 90; i++) {
      const ly = y + 3 + rnd() * (ph - 6);
      g.strokeStyle = `rgba(${rnd() > 0.5 ? '255,235,205' : '40,22,10'},${0.02 + rnd() * 0.07})`;
      g.lineWidth = 0.6 + rnd() * 1.6;
      g.beginPath();
      let x = -10;
      g.moveTo(x, ly);
      while (x < S + 10) {
        x += 24 + rnd() * 40;
        g.lineTo(x, ly + (rnd() - 0.5) * 3.2);
      }
      g.stroke();
    }
    // 板缝
    g.fillStyle = 'rgba(20,10,5,0.55)';
    g.fillRect(0, y, S, 2);
    g.fillStyle = shade(light, 1.05) + '';
    g.globalAlpha = 0.18;
    g.fillRect(0, y + 2, S, 1.5);
    g.globalAlpha = 1;
    // 钉孔
    for (let k = 0; k < 2; k++) {
      const nx = 18 + rnd() * (S - 36);
      g.fillStyle = 'rgba(30,18,8,0.5)';
      g.beginPath();
      g.arc(nx, y + ph * 0.5, 2.2, 0, Math.PI * 2);
      g.fill();
    }
  }
  return finish(cv, { repeat });
}

/** 屋顶瓦片 */
export function roofTexture({ rows = 9, base = '#8e4a39', repeat = [1, 1] } = {}) {
  const S = 512;
  const cv = canvas(S);
  const g = cv.getContext('2d');
  const rnd = mulberry32(99);
  g.fillStyle = shade(base, 0.55);
  g.fillRect(0, 0, S, S);
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const cols = 7;
    const cw = S / cols;
    const off = (r % 2) * cw * 0.5;
    for (let cI = -1; cI <= cols; cI++) {
      const x = cI * cw + off;
      const tint = 0.75 + rnd() * 0.5;
      g.fillStyle = shade(base, tint);
      roundShingle(g, x + 1.5, y, cw - 3, rh * 1.12, rh * 0.32);
      g.fill();
      // 下缘阴影
      const grd = g.createLinearGradient(0, y + rh * 0.55, 0, y + rh * 1.12);
      grd.addColorStop(0, 'rgba(0,0,0,0)');
      grd.addColorStop(1, 'rgba(0,0,0,0.42)');
      g.fillStyle = grd;
      roundShingle(g, x + 1.5, y, cw - 3, rh * 1.12, rh * 0.32);
      g.fill();
    }
  }
  // 整体斑驳
  for (let i = 0; i < 2200; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '255,240,220' : '20,10,8'},${rnd() * 0.05})`;
    g.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 5, 2 + rnd() * 5);
  }
  return finish(cv, { repeat });
}

function roundShingle(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + w, y);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - w * 0.12, y + h);
  g.lineTo(x + w * 0.12, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.closePath();
}

/** 石头 */
export function stoneTexture({ base = '#9a9186', repeat = [1, 1], seed = 7 } = {}) {
  const S = 512;
  const cv = canvas(S);
  const g = cv.getContext('2d');
  const rnd = mulberry32(seed);
  g.fillStyle = shade(base, 0.5);
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 150; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const w = 26 + rnd() * 76;
    const h = 20 + rnd() * 46;
    g.fillStyle = shade(base, 0.7 + rnd() * 0.62);
    g.beginPath();
    const pts = 7;
    for (let p = 0; p < pts; p++) {
      const a = (p / pts) * Math.PI * 2;
      const rr = 0.5 + rnd() * 0.28;
      const px = x + Math.cos(a) * w * 0.5 * rr;
      const py = y + Math.sin(a) * h * 0.5 * rr;
      if (p === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(25,22,18,0.35)';
    g.lineWidth = 2;
    g.stroke();
  }
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '255,255,245' : '20,18,15'},${rnd() * 0.06})`;
    g.fillRect(rnd() * S, rnd() * S, 2, 2);
  }
  return finish(cv, { repeat });
}

/** 地形细节（灰度，用作 map 与 bumpMap） */
export function terrainDetailTexture() {
  const S = 256;
  const cv = canvas(S);
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = fbm(x * 0.13, y * 0.13, 4, 555);
      const v = 175 + n * 140;
      const i = (y * S + x) * 4;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = finish(cv, { srgb: false, repeat: [26, 26] });
  return tex;
}

/** 圆形柔光粒子（烟 / 萤火虫 / 火星） */
export function sparkTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const S = 128;
  const cv = canvas(S);
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, inner);
  grd.addColorStop(0.35, inner.replace(/[\d.]+\)$/, '0.55)'));
  grd.addColorStop(1, outer);
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return finish(cv, {});
}

/** 雨丝 */
export function rainTexture() {
  const W = 16;
  const H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, 'rgba(190,215,235,0)');
  grd.addColorStop(0.5, 'rgba(210,232,250,0.9)');
  grd.addColorStop(1, 'rgba(190,215,235,0)');
  g.fillStyle = grd;
  g.fillRect(W * 0.4, 0, W * 0.2, H);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 世界空间飘字要用的字集：数字 + 正负号 + 三种资源单位。4×4 = 16 格，够用还有余量。
const GLYPHS = '0123456789+-金柴件';
const GCOLS = 4, GROWS = 4, GCELL = 128;

/**
 * 飘字字形图集：把 15 个字画进一张 512×512 的图（4×4 格，每格 128px）。
 * 这样任意一条「+3 柴」都只是一串三角形取自同一张贴图，
 * 不必为每条文字单独建纹理——纹理预算里只多这一张。
 * 字格四周留 16px 透明沟槽，采样时再往里缩一个像素，mipmap 就不会把邻格糊进来。
 */
export function glyphAtlas() {
  const cv = canvas(GCOLS * GCELL);
  cv.height = GROWS * GCELL;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 88px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif';
  g.lineJoin = 'round';
  g.miterLimit = 2;
  for (let i = 0; i < GLYPHS.length; i++) {
    const cx = (i % GCOLS) * GCELL + GCELL * 0.5;
    const cy = ((i / GCOLS) | 0) * GCELL + GCELL * 0.54;
    g.lineWidth = 16;
    g.strokeStyle = 'rgba(26,17,11,0.96)';
    g.strokeText(GLYPHS[i], cx, cy);
    g.fillStyle = '#ffffff';
    g.fillText(GLYPHS[i], cx, cy);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  return {
    tex,
    cols: GCOLS,
    rows: GROWS,
    cell: GCELL,
    /** 字符 → 字格序号；不在字集里返回 -1（调用方跳过该字符） */
    glyphOf(ch) { return GLYPHS.indexOf(ch); },
  };
}

function shade(hex, mul) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * mul));
  const gg = Math.min(255, Math.round(((n >> 8) & 255) * mul));
  const b = Math.min(255, Math.round((n & 255) * mul));
  return `rgb(${r},${gg},${b})`;
}
