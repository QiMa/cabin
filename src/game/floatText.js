// 世界空间飘字：把「刚拿到了什么」钉回它发生的地方。
// HUD 的 toast 挂在屏幕上方，离砍倒的那棵树、拾起的那个货箱都很远；
// 飘字负责补上这段空间对应关系，是手感里最容易被省掉、也最容易被感觉到的一环。
//
// 成本：一个 InstancedBufferGeometry + glyphAtlas() 的那一张图 = 一次 draw call，
// 不投影、不透明排序参与。所有状态预分配，update() 里不 new、不建字面量。
import * as THREE from 'three';
import { glyphAtlas } from '../textures.js';

const QUALITY = { low: { cap: 0.3, life: 0.85 }, medium: { cap: 0.65, life: 1.05 }, high: { cap: 1, life: 1.2 } };
const BASE_CAP = 112; // 字形实例上限（满画质）
const BASE = 0.075;   // 一个字格占视口高度的比例（NDC 高度跨度）
const SPACING = 0.06; // 字距，单位 = 字格宽
const LIFT = 2.1;     // 上升总高度，单位 = 字格高
const FAR_A = 26, FAR_B = 36; // 超过这个距离淡出、消失（米）
const FAR_A2 = FAR_A * FAR_A, FAR_B2 = FAR_B * FAR_B;
const FAR_INV = 1 / (FAR_B2 - FAR_A2);

// 与 HUD 同一套强调色，避免屏幕上下两种说法
const TINT = {
  good: [0.498, 0.847, 0.816], // #7fd8d0
  gold: [1.0, 0.706, 0.353],   // #ffb45a
  bad: [1.0, 0.478, 0.42],     // #ff7a6b
};

// 视-space 里偏移 + 定尺寸：投影之后就是固定的屏幕占比，不随远近忽大忽小，
// 所以飘字既不用 JS 算相机基向量，也不会自动跟着相机转——一次写入，全程贴着镜头。
const VS = /* glsl */ `
  attribute vec3 iPos;
  attribute vec2 iUv;
  attribute vec2 iAdv; // x = 行内位置（字格宽的倍数），y = 抬升（字格高的倍数）
  attribute float iSize;
  attribute float iAlpha;
  attribute vec3 iCol;
  uniform float uCell;
  uniform float uInset;
  varying vec2 vUv; varying float vA; varying vec3 vCol;
  void main() {
    vUv = iUv + uInset + uv * (uCell - 2.0 * uInset);
    vA = iAlpha; vCol = iCol;
    vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
    float d = max(0.001, -mv.z);
    float s = iSize * d / projectionMatrix[1][1];
    mv.xy += iAdv * s;
    mv.xy += position.xy * s;
    gl_Position = projectionMatrix * mv;
  }`;

const FS = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv; varying float vA; varying vec3 vCol;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    float a = t.a * vA;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vCol * t.rgb, a);
  }`;

function level(nq) {
  const v = QUALITY[nq];
  return v ? { cap: Math.max(0.2, v.cap), life: v.life } : null;
}

export function createFloatText(opt = {}) {
  const atlas = opt.atlas || glyphAtlas();
  const q0 = level(opt.quality) || QUALITY.medium;

  const cap = BASE_CAP;
  const V3 = () => new Float32Array(cap * 3);
  const V2 = () => new Float32Array(cap * 2);
  const A = () => new Float32Array(cap);
  const at = (arr, n) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);

  const pos = V3(), col = V3(), uv = V2(), adv = V2();
  const posA = at(pos, 3), colA = at(col, 3), uvA = at(uv, 2), advA = at(adv, 2);
  const sizeA = at(A(), 1), alphaA = at(A(), 1);
  const size = sizeA.array, alpha = alphaA.array;
  const life = A(), max = A(), s0 = A(), lift = A();
  const vecs = [pos, col];
  const pairs = [uv, adv];
  const scal = [size, alpha, life, max, s0, lift];
  let colDirty = false;
  const run = new Int16Array(cap); // pop() 里暂存字形序号，复用不分配

  const group = new THREE.Group();
  group.name = 'float-text';

  const geo = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geo.index = quad.index;
  geo.attributes.position = quad.attributes.position;
  geo.attributes.uv = quad.attributes.uv;
  geo.setAttribute('iPos', posA);
  geo.setAttribute('iCol', colA);
  geo.setAttribute('iUv', uvA);
  geo.setAttribute('iAdv', advA);
  geo.setAttribute('iSize', sizeA);
  geo.setAttribute('iAlpha', alphaA);
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4000);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: atlas.tex },
      uCell: { value: 1 / atlas.cols },
      uInset: { value: 1 / (atlas.cols * atlas.cell) }, // 往里缩一个纹素，mipmap 不会把邻格糊进来
    },
    vertexShader: VS, fragmentShader: FS,
    transparent: true, depthTest: true, depthWrite: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9; // 在粒子（8）之后，字压在所有特效上面
  mesh.visible = false;
  group.add(mesh);

  let limit = Math.max(16, Math.round(BASE_CAP * q0.cap));
  let lifeMul = q0.life;

  /** 整条或整条不要：凑不齐一整条就一条都不画，半截「+3 」比没有更难读 */
  function pop(text, pos3, o = {}) {
    const s = text == null ? '' : String(text);
    let k = 0;
    for (let i = 0; i < s.length && k < cap; i++) {
      const gi = atlas.glyphOf(s[i]);
      if (gi >= 0) run[k++] = gi;
    }
    if (k === 0 || P.n + k > limit) return 0;
    const c = TINT[o.kind] || TINT.good;
    const base = (o.size || 1) * BASE;
    const lf = (o.life || 1) * lifeMul;
    const half = (k - 1) * 0.5 * (1 + SPACING);
    const jit = Math.random() * 0.7 - 0.35;      // 连着拾取时错开一点，不叠成一团
    const yj = Math.random() * 0.36 - 0.18;
    const cols = atlas.cols, rows = atlas.rows;
    for (let j = 0; j < k; j++) {
      const i = P.n++;
      const i3 = i * 3, i2 = i * 2;
      pos[i3] = pos3.x; pos[i3 + 1] = pos3.y + yj; pos[i3 + 2] = pos3.z;
      col[i3] = c[0]; col[i3 + 1] = c[1]; col[i3 + 2] = c[2];
      const gi = run[j];
      uv[i2] = (gi % cols) / cols;
      uv[i2 + 1] = 1 - ((gi / cols | 0) + 1) / rows; // 画布 y 向下，贴图 v 向上
      adv[i2] = (j - half) + jit;
      adv[i2 + 1] = 0;
      size[i] = s0[i] = base;
      lift[i] = LIFT + jit * 0.4;
      life[i] = max[i] = lf;
      alpha[i] = 0;
    }
    colDirty = true;
    return k;
  }
  const P = { n: 0 };

  function kill(i) {
    const last = --P.n;
    if (i === last) return;
    const i3 = i * 3, l3 = last * 3, i2 = i * 2, l2 = last * 2;
    for (let k = 0; k < 3; k++) { const v = vecs[0]; v[i3 + k] = v[l3 + k]; }
    for (let k = 0; k < 3; k++) { const v = vecs[1]; v[i3 + k] = v[l3 + k]; }
    for (let k = 0; k < 2; k++) { const v = pairs[0]; v[i2 + k] = v[l2 + k]; }
    for (let k = 0; k < 2; k++) { const v = pairs[1]; v[i2 + k] = v[l2 + k]; }
    for (let k = 0; k < scal.length; k++) { const a = scal[k]; a[i] = a[last]; }
  }

  function upl(a, n) {
    a.needsUpdate = true;
    a.clearUpdateRanges();
    a.addUpdateRange(0, n * a.itemSize);
  }

  function flush() {
    geo.instanceCount = P.n;
    mesh.visible = P.n > 0;
    if (P.n === 0) return;
    upl(posA, P.n); upl(uvA, P.n); upl(advA, P.n); upl(sizeA, P.n); upl(alphaA, P.n);
    if (colDirty) { upl(colA, P.n); colDirty = false; }
  }

  return {
    group,

    /**
     * 弹一条飘字。text 里不在字集内的字符会被跳过；装不下就整条放弃。
     * @param {string} text
     * @param {{x:number,y:number,z:number}} p 世界坐标锚点
     * @param {{kind?:'good'|'gold'|'bad', size?:number, life?:number}} o
     * @returns {number} 实际画出的字形数
     */
    pop,

    /** 每帧推进：上升、弹出、淡入淡出、远处消失 */
    update(dt, camera) {
      if (P.n === 0) { if (mesh.visible) { mesh.visible = false; geo.instanceCount = 0; } return; }
      const cp = camera.position;
      let i = 0;
      while (i < P.n) {
        life[i] -= dt;
        if (life[i] <= 0) { kill(i); continue; }
        const t = 1 - life[i] / max[i];
        const e = 1 - (1 - t) * (1 - t); // easeOut：先快后慢
        adv[i * 2 + 1] = lift[i] * e;
        // 头 16% 从 1.26 缩到 1，给一下「弹」的手感
        size[i] = t < 0.16 ? s0[i] * (1.26 - 1.63 * t) : s0[i];
        let a = t < 0.09 ? t / 0.09 : 1;
        if (t > 0.5) a *= 1 - (t - 0.5) * 2;
        const i3 = i * 3;
        const dx = pos[i3] - cp.x, dy = pos[i3 + 1] - cp.y, dz = pos[i3 + 2] - cp.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= FAR_B2) { kill(i); continue; }
        if (d2 > FAR_A2) a *= 1 - (d2 - FAR_A2) * FAR_INV;
        alpha[i] = a;
        i++;
      }
      flush();
    },

    /** 'low' | 'medium' | 'high' */
    setQuality(nq) {
      const v = level(nq);
      if (!v) return;
      limit = Math.max(16, Math.round(BASE_CAP * v.cap));
      lifeMul = v.life;
      if (P.n > limit) P.n = limit; // 数组内容不动，instanceCount 之外不会被画
    },

    /** 清场：活跃数归零，缓冲区保留 */
    clear() {
      P.n = 0;
      geo.instanceCount = 0;
      mesh.visible = false;
      colDirty = false;
    },

    get count() { return P.n; },
    get limit() { return limit; },
  };
}