// 世界空间飘字的像素探针。
//
//   $env:SHOT_DSF='2'; node tools/shot.mjs http://127.0.0.1:5173/ shot-float.png 1200 ^
//     "import('/tools/floatprobe.mjs').then(m=>m.run())"
//
// 做法：在同一个任务里连做两次「渲染 + gl.readPixels」，一次清空飘字当基线，一次弹出标签，
// 然后逐像素相减。差出来的就是飘字真正落在屏幕哪、长什么样——把差值区域打成 ASCII，
// 不用肉眼看图也能确认字形。readPixels 必须紧跟 render 在同一个同步任务里，否则帧缓冲会被清。
//
// 只在无头 QA 时用，游戏本体不 import 它。
import { sampleEnv } from '../src/env.js';
import { FLOAT_Y } from '../src/game/core.js';
import * as THREE from 'three';

const ENV = sampleEnv(0);
const RAMP = ' .:-=+*#%@';

// 五条标签各自的 dy **偏移**，围绕上线锚点 FLOAT_Y 展开。展开是为了让五条在屏幕上
// 互不重叠、能逐条量；基准取 FLOAT_Y 是为了测的就是上线那个高度——core.js 改了锚点，
// 探针跟着走，不用两头手抄。
const CASE_OFFSETS = [-0.5, 0, 0.3, 0.8, 1.3];

export function run(opts = {}) {
  // 遮挡是**瞬时的**：字在上升，所以「某一帧被挡」不等于「整条读不到」。
  // 用 frames 在寿命的不同阶段取样，就能看出遮挡窗口有多长。默认 8 帧（t≈0.23）。
  const advFrames = opts.frames || 8;
  // lift 把五条一起上下平移，用来回答「竖向高度到底是不是遮挡的杠杆」——
  // 逐条试没意义，因为逐帧抖动比锚点差值还大。默认 0，即上线锚点。
  const lift = opts.lift || 0;
  const h = window.__haiyu;
  if (!h || !h.game) return { error: 'no game' };
  const g = h.game;
  const F = g.floats;
  const P = g.player;
  const cam = h.camera;
  const gl = h.renderer.getContext();

  if (g.mode !== 'play') h.play(false);
  // 光照必须在取样前钉死：开局时辰是随存档/随局的（实测同一份代码两次跑到 17:40 和
  // 07:00），而「变亮了多少」是拿像素差当字形的——底色一亮一暗，同一批字能测出完全不同的
  // occluded。之前那组「抬锚点没用的」对比就是这么废掉的。时辰和天气每步都钉，
  // 因为 g.step 会按 rate 往前推 S.hour。
  const pinHour = opts.hour ?? 17.6, pinWeather = opts.weather || 'clear';
  h.state.hour = pinHour; h.state.weather = pinWeather;
  // 镜头是缓动的：开局后先跑几秒，否则相机还在岛外绕，飘字全被 FAR_B 裁掉
  let t = 0;
  for (let i = 0; i < 90; i++) {
    t += 0.05;
    h.state.hour = pinHour; h.state.weather = pinWeather;
    g.step(0.05, t, sampleEnv(h.state.hour, ENV), 0, h.state.weather);
  }
  const camDist = +cam.position.distanceTo(P.pos).toFixed(2);
  // 机位方位角是遮挡的自变量：同一批字，正南看和正东看，被屋梁挡的程度完全不同。
  // 只在默认那一个角度上量出「+1.5 通治」是不成立的结论，所以把 yaw 开成可测参数。
  // followBehind 只在移动（速度>3.2）或船上才拽 yaw，站立时不会把这里设的值抢回去。
  const yawIn = opts.yaw;
  if (yawIn !== undefined) {
    g.rig.yaw = yawIn;
    // snap(pos) 要传位置，裸调会在 _v.set(pos.x) 上炸；传玩家坐标才是它本来的语义
    if (g.rig.snap) g.rig.snap(P.pos);
    for (let i = 0; i < 12; i++) {
      t += 0.05;
      h.state.hour = pinHour; h.state.weather = pinWeather;
      g.step(0.05, t, sampleEnv(h.state.hour, ENV), 0, h.state.weather);
    }
  }
  const camYaw = +g.rig.yaw.toFixed(3);

  const realUpdate = F.update;
  const freeze = () => { F.update = () => {}; };   // core.step 每帧查表取 update，换掉就停住
  freeze();

  const cv = h.renderer.domElement;
  const dw = cv.width, dh = cv.height;   // 即绘制缓冲尺寸（含 pixelRatio）

  // 两种回读方式都试：直连 RT（绕开 composer，纯粹验网格画没画）和默认帧缓冲。
  // readPixels 必须紧跟 render 在同一个同步任务里，否则帧缓冲已经被合成掉了。
  const rt = new THREE.WebGLRenderTarget(dw, dh);
  const blank = () => new Uint8Array(dw * dh * 4);
  const grabPlain = () => {
    h.renderer.setRenderTarget(rt);
    h.renderer.render(h.scene, cam);
    h.renderer.setRenderTarget(null);
    const b = blank();
    h.renderer.readRenderTargetPixels(rt, 0, 0, dw, dh, b);
    return b;
  };
  const grabScreen = () => {
    h.composer.render(0.016);
    const b = blank();
    gl.readPixels(0, 0, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, b);
    return b;
  };
  const lum = (b) => { let s = 0; for (let i = 0; i < b.length; i += 4) s += b[i] + b[i + 1] + b[i + 2]; return Math.round(s / (b.length / 4 * 3)); };

  // 基线：池子清空
  F.clear(); realUpdate.call(F, 0.0001, cam);
  const basePlain = grabPlain(), baseScreen = grabScreen();

  const y0 = P.pos.y;
  const cases = [
    ['+3 柴', 0.0, 'good'],
    ['+12 金', 2.2, 'gold'],
    ['+128 件', -2.4, 'gold'],
    ['+1 件', 0.9, 'good'],
    ['0123456789+-', -1.0, 'good'],
  ].map(([text, dx, kind], i) => [text, dx, FLOAT_Y + CASE_OFFSETS[i] + lift, kind]);
  let drawn = 0;
  const anchors = [];
  // 每个实例**应该**是什么色调：从用例表记下来，不从 aCol 反推。
  // 反推的话「游戏把 gold 全写成 good」这种串色会自己给自己盖章，验不出来。
  const instKind = [];
  for (const [text, dx, dy, kind] of cases) {
    const p = { x: P.pos.x + dx, y: y0 + dy, z: P.pos.z };
    const n = F.pop(text, p, { kind });
    for (let k = 0; k < n; k++) instKind.push(kind);
    drawn += n;
    anchors.push({ text, p, kind });
  }
  // 前 9% 寿命是淡入（a = t/0.09），dt 给太小会让 alpha 停在 ~0.001，
  // 被 FS 的 `a < 0.01 discard` 全部丢掉 —— 那不是渲染坏了，是探针没推进时间。
  // 用真实帧长推进到 alpha 满格再取像。
  for (let f = 0; f < advFrames; f++) {
    h.state.hour = pinHour; h.state.weather = pinWeather;
    realUpdate.call(F, 0.04, cam);
  }
  const nowPlain = grabPlain(), nowScreen = grabScreen();
  freeze();

  // 相减：只关心变亮的像素（白填充的字形）
  const diff = (base, now) => {
    let n = 0, bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
    const mask = new Uint8Array(dw * dh);
    for (let y = 0; y < dh; y++) {
      for (let x = 0; x < dw; x++) {
        const i = (y * dw + x) * 4;
        const lumA = (base[i] + base[i + 1] + base[i + 2]) / 3;
        const lumB = (now[i] + now[i + 1] + now[i + 2]) / 3;
        if (lumB - lumA > 28) {
          mask[y * dw + x] = 1;
          n++;
          if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
          if (y < by0) by0 = y; if (y > by1) by1 = y;
        }
      }
    }
    return { mask, changed: n, bbox: n ? [bx0, by0, bx1, by1] : null };
  };

  const d = diff(basePlain, nowPlain);
  const dScreen = diff(baseScreen, nowScreen);
  const { mask, changed } = d;
  const [x0, ymin, x1, y1] = d.bbox || [0, 0, 0, 0];

  // 差值区域打成 ASCII（readPixels 自下而上，这里翻正）
  let art = null, cw = 0, chh = 0;
  if (changed > 0) {
    const bw = x1 - x0 + 1, bh = y1 - ymin + 1;
    const sx = Math.max(1, Math.round(bw / 190)), sy = Math.max(1, Math.round(bh / 58));
    cw = Math.ceil(bw / sx); chh = Math.ceil(bh / sy);
    const rows = [];
    for (let ry = 0; ry < chh; ry++) {
      const yTop = y1 - ry * sy;                            // mask 行号本就从下往上，最大的 y 即图像最上
      let line = '';
      for (let rx = 0; rx < cw; rx++) {
        let n = 0, l = 0;
        for (let dy = 0; dy < sy; dy++) {
          const yy = yTop - dy;
          if (yy < 0 || yy >= dh) continue;
          for (let dx = 0; dx < sx; dx++) {
            const x = x0 + rx * sx + dx; if (x >= dw) break;
            const i = (yy * dw + x) * 4;
            if (mask[yy * dw + x]) n++;
            l += (nowPlain[i] * 3 + nowPlain[i + 1] * 5 + nowPlain[i + 2]) / 9;
          }
        }
        line += n > (sx * sy) / 2.6 ? RAMP[Math.min(9, 4 + Math.round(n / (sx * sy) * 5))] : (n > 0 ? '.' : ' ');
      }
      rows.push(line);
    }
    art = rows;
  }

  // 逐字形按顶点着色器同一套算式还原屏幕位置：iPos → view，再按 iAdv/iSize 做视空间偏移。
  // 世界锚点本身不动（上升是视空间的事），所以必须这样算才和画面一致。
  const pe = cam.projectionMatrix.elements;
  cam.updateMatrixWorld(true);
  cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  const ve = cam.matrixWorldInverse.elements;
  const grp = h.scene.getObjectByName('float-text');
  const mesh = grp && grp.children[0];
  const aPos = mesh.geometry.getAttribute('iPos'), aAdv = mesh.geometry.getAttribute('iAdv');
  const aSize = mesh.geometry.getAttribute('iSize'), aAlpha = mesh.geometry.getAttribute('iAlpha');
  const aUv = mesh.geometry.getAttribute('iUv'), aCol = mesh.geometry.getAttribute('iCol');
  const CH = '0123456789+-金柴件';
  // 亮度高的字形的平均颜色 → 用通道大小关系判断色相，绕开 RT 的色彩空间问题
  const s2 = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const glyphs = [];
  for (let i = 0; i < mesh.geometry.instanceCount; i++) {
    const i3 = i * 3, i2 = i * 2;
    const vx = ve[0] * aPos.array[i3] + ve[4] * aPos.array[i3 + 1] + ve[8] * aPos.array[i3 + 2] + ve[12];
    const vy = ve[1] * aPos.array[i3] + ve[5] * aPos.array[i3 + 1] + ve[9] * aPos.array[i3 + 2] + ve[13];
    const vz = ve[2] * aPos.array[i3] + ve[6] * aPos.array[i3 + 1] + ve[10] * aPos.array[i3 + 2] + ve[14];
    const d = Math.max(0.001, -vz);
    const s = aSize.array[i] * d / pe[5];
    const ox = vx + aAdv.array[i2] * s, oy = vy + aAdv.array[i2 + 1] * s;
    const cwx = pe[0] * ox + pe[4] * oy + pe[8] * vz + pe[12];
    const cyw = pe[1] * ox + pe[5] * oy + pe[9] * vz + pe[13];
    const cww = pe[3] * ox + pe[7] * oy + pe[11] * vz + pe[15];
    const ndcX = cwx / cww, ndcY = cyw / cww;
    const px = (ndcX * 0.5 + 0.5) * dw, py = (0.5 - ndcY * 0.5) * dh;
    const halfPx = aSize.array[i] * 0.5 * dh * 0.5;
    const gi = Math.round(aUv.array[i2] * 4) + (4 - 1 - Math.round((aUv.array[i2 + 1] + 1 / 512) * 4)) * 4;
    // mask 的行号来自 readPixels，是「从下往上」的；py 是「从上往下」，取像素前必须翻过来
    const pyFlip = dh - 1 - py;
    // 这个字形框内实际亮起来的像素数与颜色
    let n = 0, sr = 0, sg = 0, sb = 0;
    const bx0 = Math.max(0, Math.floor(px - halfPx)), bx1 = Math.min(dw - 1, Math.ceil(px + halfPx));
    const by0 = Math.max(0, Math.floor(pyFlip - halfPx)), by1 = Math.min(dh - 1, Math.ceil(pyFlip + halfPx));
    for (let y = by0; y <= by1; y++) {
      for (let x = bx0; x <= bx1; x++) {
        if (!mask[y * dw + x]) continue;
        const b = (y * dw + x) * 4;
        n++; sr += s2(nowPlain[b] / 255); sg += s2(nowPlain[b + 1] / 255); sb += s2(nowPlain[b + 2] / 255);
      }
    }
    glyphs.push({
      ch: CH[gi] || `?${gi}`, kind: aCol.array[i3 + 1] > 0.8 && aCol.array[i3] < 0.7 ? 'good' : 'gold',
      wantKind: instKind[i] || null,
      attrCol: [+aCol.array[i3].toFixed(3), +aCol.array[i3 + 1].toFixed(3), +aCol.array[i3 + 2].toFixed(3)],
      x: Math.round(px), y: Math.round(py), halfPx: +halfPx.toFixed(1), dist: +d.toFixed(2),
      alpha: +aAlpha.array[i].toFixed(3), inkInBox: n,
      col: n ? [+ (sr / n).toFixed(3), +(sg / n).toFixed(3), +(sb / n).toFixed(3)] : null,
      onScreen: d > 0 && Math.abs(ndcX) < 1 && Math.abs(ndcY) < 1,
    });
  }
  // 没落墨的字形：从镜头往那个像素发射线，点名是谁挡在前面。
  // 飘字是 depthTest:true，被屋梁/道具挡住是本来的行为，不算渲染坏了。
  const rc = new THREE.Raycaster();
  const isFloat = (o) => { for (let p = o; p; p = p.parent) if (p === grp) return true; return false; };
  const blocked = [];
  for (const q of glyphs) {
    if (q.inkInBox > 0 || !q.onScreen) continue;
    rc.setFromCamera({ x: (q.x / dw) * 2 - 1, y: -((q.y / dh) * 2 - 1) }, cam);
    rc.far = 400;
    const hit = rc.intersectObject(h.scene, true)
      .find((x) => x.object.visible && !isFloat(x.object) && x.object.layers.test(cam.layers));
    // 「无名 Mesh」光靠 type 认不出是谁。把祖先链、几何类型、世界位姿、材质一起记下来，
    // 才能判断这个遮挡物到底该不该挡字。
    const what = hit ? (() => {
      const chain = [];
      for (let p = hit.object; p && chain.length < 5; p = p.parent) chain.push(p.name || p.type);
      const w = new THREE.Vector3(), sc = new THREE.Vector3();
      hit.object.getWorldPosition(w); hit.object.getWorldScale(sc);
      const m = Array.isArray(hit.object.material) ? hit.object.material[0] : hit.object.material;
      return {
        chain: chain.join(' < '),
        geom: hit.object.geometry ? hit.object.geometry.type : null,
        worldPos: [+w.x.toFixed(2), +w.y.toFixed(2), +w.z.toFixed(2)],
        scale: [+sc.x.toFixed(2), +sc.y.toFixed(2), +sc.z.toFixed(2)],
        mat: m ? `${m.name || m.type}${m.color ? ' #' + m.color.getHexString() : ''}` : null,
      };
    })() : null;
    blocked.push({
      ch: q.ch, kind: q.kind, x: q.x, y: q.y, labelAt: q.dist,
      hit: hit ? (hit.object.name || hit.object.type) : null,
      hitAt: hit ? +hit.distance.toFixed(2) : null,
      what,
    });
  }
  // 按用例表给的期望色调判，而不是按 aCol 反推出来的 kind 判。
  // 青色 good #7fd8d0 是 G>B>R，琥珀 gold #ffb45a 是 R>G>B，两档在这三个通道上正好互斥，
  // 所以「串成另一档」一定翻车；再单独比一次实例属性和期望值，属性写错也能抓到。
  const hue = (c) => (c[1] > c[0] && c[1] >= c[2]) ? 'good' : (c[0] > c[1] && c[1] > c[2] ? 'gold' : null);

  // 逐字形的像素色是「框内亮起像素」的平均值，所以**框一重叠，隔壁 label 的墨就混进来**。
  // CASE_OFFSETS 相邻两行只差 0.5 个世界单位（本距离下约 15px），而字形框高约 28px：
  // 东西机位下相邻两行框会重叠近一半，量到的平均色被邻行污染，按通道排序就翻成了邻行的色相。
  // 证据是两组不同 label 的字形拿到了逐位相同的小计 —— 它们平均的是同一簇像素。
  // 所以：像素色相只在框不重叠的字形上才可判；实例属性与遮挡、重叠都无关，永远可判。
  const boxes = glyphs.map((q) => [q.x - q.halfPx, q.x + q.halfPx, q.y - q.halfPx, q.y + q.halfPx]);
  for (const q of glyphs) q.amb = false;
  for (let i = 0; i < glyphs.length; i++) {
    for (let j = i + 1; j < glyphs.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ix = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
      const iy = Math.min(a[3], b[3]) - Math.max(a[2], b[2]);
      if (ix <= 0 || iy <= 0) continue;
      const side = 2 * glyphs[i].halfPx;
      // 同一行内相邻字形只差 28px 中心距，重叠不到 1%，不算污染；跨行重叠才计
      if ((ix * iy) / (side * side) > 0.2) { glyphs[i].amb = true; glyphs[j].amb = true; }
    }
  }
  const tinted = glyphs.filter((gl) => gl.wantKind && gl.col);
  const clean = glyphs.filter((gl) => gl.wantKind && gl.col && !gl.amb);
  const attrBad = glyphs.filter((gl) => gl.wantKind && hue(gl.attrCol) !== gl.wantKind);
  const hueBad = clean.filter((gl) => hue(gl.col) !== gl.wantKind);
  // 「两档都在」要看**实例属性**，不能看墨：墨会被遮挡吃掉，那是几何问题，
  // 混进色调断言里就会因为遮挡而报色调故障，是假阳性。
  const attrSeen = [...new Set(glyphs.map((gl) => gl.wantKind).filter(Boolean))];
  const inkSeen = [...new Set(tinted.map((gl) => gl.wantKind))];
  // 像素断言样本太少（全被遮挡或全被重叠吃掉）就报「没判」，不报「判过了」
  const pixChecked = clean.length >= 3;
  const tintOk = attrSeen.length === 2 && instKind.length === drawn
    && attrBad.length === 0 && (!pixChecked || hueBad.length === 0);

  const misplaced = glyphs.filter((gl) => gl.onScreen && gl.inkInBox === 0).length;
  // 没落墨又找不到遮挡物的，才是真丢了；被场景挡住的是 depthTest 的正常结果
  const broken = blocked.filter((b) => !b.hit).length;
  const occluded = blocked.filter((b) => b.hit).length;
  const tiny = glyphs.filter((gl) => gl.halfPx < 3).length;

  // 字形图集墨量：三个中文字如果墨量完全相同，就是字体没加载、画的是 tofu 方框
  const CHARS = '0123456789+-金柴件';
  let cjk = null, empty = null;
  const img = mesh && mesh.material.uniforms.uMap.value.image;
  if (img && img.getContext) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    const ink = {};
    for (let i = 0; i < 16; i++) {
      const d = cx.getImageData((i % 4) * 128, ((i / 4) | 0) * 128, 128, 128).data;
      let n = 0;
      for (let k = 3; k < d.length; k += 4) if (d[k] > 8) n++;
      ink[CHARS[i] || `cell${i}`] = n;
    }
    cjk = [ink['金'], ink['柴'], ink['件']];
    empty = Object.keys(ink).filter((k) => ink[k] === 0);
  }

  return {
    ok: drawn > 0 && F.count > 0 && changed > 200 && tintOk && tiny === 0 && broken === 0,
    mode: g.mode, camDist, drawn, count: F.count, limit: F.limit,
    visible: !!(mesh && mesh.visible), instanceCount: mesh && mesh.geometry.instanceCount,
    renderOrder: mesh && mesh.renderOrder, castsShadow: !!(mesh && mesh.castShadow),
    buf: [dw, dh], cellPx: Math.round(0.075 * dh * 0.5),
    readback: { plainLum: lum(basePlain), screenLum: lum(baseScreen) },
    changed, changedScreen: dScreen.changed, bbox: d.bbox,
    artCols: cw, artRows: chh, art,
    atlas: { w: img && img.width, h: img && img.height, cjk, empty },
    inkedOk: attrBad.length === 0 && (!pixChecked || hueBad.length === 0),
    tint: { attrSeen, inkSeen, attrBad: attrBad.length, hueBad: hueBad.length,
      pixChecked, cleanN: clean.length, ambN: glyphs.filter((gl) => gl.amb).length,
      attrBadSample: attrBad.slice(0, 3).map((gl) => ({ ch: gl.ch, want: gl.wantKind, got: gl.attrCol })),
      hueBadSample: hueBad.slice(0, 3).map((gl) => ({ ch: gl.ch, want: gl.wantKind, got: gl.col })) },
    misplaced, tiny, broken, occluded, tintOk, glyphs, blocked,
    advFrames, anchorY: FLOAT_Y, lift, yaw: camYaw, hour: pinHour, weather: pinWeather,
  };
}
