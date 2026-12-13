// 飘字不显示时的二分定位：只回答两个问题，不做截图。
//   1) 图集贴图到 GPU 上了没有 —— 把 uMap 贴到一个正交四边形的 RT 上再读回来数墨量。
//      画布上有字、但读回来全透明 = CanvasTexture 没上传，FS 里 a<0.01 直接 discard，一个像素都不会画。
//   2) draw call 到底发生了没有 —— 对比 instanceCount 0/27 时的 renderer.info 三角形数。
// 顺带把每条实例的实际 view 空间坐标算出来，看是不是被算到屏幕外或小到看不见。
import { sampleEnv } from '../src/env.js';
import * as THREE from 'three';

const ENV = sampleEnv(0);

export function run() {
  const h = window.__haiyu;
  if (!h || !h.game) return { error: 'no game' };
  const g = h.game;
  const F = g.floats;
  const P = g.player;
  const cam = h.camera;

  if (g.mode !== 'play') h.play(false);
  let t = 0;
  for (let i = 0; i < 90; i++) { t += 0.05; g.step(0.05, t, sampleEnv(h.state.hour, ENV), 0, h.state.weather); }

  const grp = h.scene.getObjectByName('float-text');
  const mesh = grp && grp.children[0];
  const geo = mesh.geometry, mat = mesh.material;
  const out = { found: !!mesh, visible: mesh.visible, order: mesh.renderOrder };
  if (!mesh) return out;

  // ---- 2) draw call 有没有发生 ----
  F.clear();
  const realUpdate = F.update;
  F.update = () => {};
  out.info0 = { calls: h.renderer.info.render.calls, tris: h.renderer.info.render.triangles };
  h.renderer.setRenderTarget(new THREE.WebGLRenderTarget(4, 4));
  h.renderer.render(h.scene, cam);
  out.info0b = { calls: h.renderer.info.render.calls, tris: h.renderer.info.render.triangles };
  h.renderer.setRenderTarget(null);

  const y0 = P.pos.y;
  F.clear();
  F.pop('+3 柴', { x: P.pos.x, y: y0 + 1.6, z: P.pos.z }, { kind: 'good' });
  F.pop('+128 件', { x: P.pos.x + 2, y: y0 + 2.2, z: P.pos.z }, { kind: 'gold' });
  realUpdate.call(F, 0.0001, cam);
  out.count = F.count;
  out.instanceCount = geo.instanceCount;
  h.renderer.info.reset();
  const rt = new THREE.WebGLRenderTarget(4, 4);
  h.renderer.setRenderTarget(rt);
  h.renderer.render(h.scene, cam);
  h.renderer.setRenderTarget(null);
  out.info1 = { calls: h.renderer.info.render.calls, tris: h.renderer.info.render.triangles };

  // 只画这一个网格（其余场景临时藏掉），彻底排除遮挡
  const hidden = [];
  h.scene.traverse((o) => { if (o.isMesh && o !== mesh && o.visible) { o.visible = false; hidden.push(o); } });
  h.renderer.info.reset();
  h.renderer.setRenderTarget(rt);
  h.renderer.render(h.scene, cam);
  h.renderer.setRenderTarget(null);
  out.infoOnly = { calls: h.renderer.info.render.calls, tris: h.renderer.info.render.triangles };
  for (const o of hidden) o.visible = true;
  rt.dispose();

  // ---- 实例属性到底是什么 ----
  const n = Math.min(6, geo.instanceCount);
  const inst = {};
  for (const name of ['iPos', 'iUv', 'iAdv', 'iSize', 'iAlpha', 'iCol']) {
    const a = geo.getAttribute(name);
    if (!a) { inst[name] = 'MISSING'; continue; }
    inst[name] = Array.from(a.array.slice(0, n * a.itemSize)).map((v) => +v.toFixed(4));
  }
  out.inst = inst;
  out.attrNames = Object.keys(geo.attributes);
  out.uniforms = { uCell: mat.uniforms.uCell.value, uInset: mat.uniforms.uInset.value };

  // ---- 1) 贴图到 GPU 了没有 ----
  const tex = mat.uniforms.uMap.value;
  out.tex = { isTexture: !!tex.isTexture, w: tex.image && tex.image.width, h: tex.image && tex.image.height, version: tex.version, needsUpdate: tex.needsUpdate };
  const N = 256;
  const ort = new THREE.WebGLRenderTarget(N, N);
  const qs = new THREE.Scene();
  const qm = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  qs.add(qm);
  const qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  h.renderer.setRenderTarget(ort);
  h.renderer.render(qs, qcam);
  h.renderer.setRenderTarget(null);
  const px = new Uint8Array(N * N * 4);
  h.renderer.readRenderTargetPixels(ort, 0, 0, N, N, px);
  let ink = 0, opaque = 0, maxR = 0;
  for (let i = 0; i < px.length; i += 4) { if (px[i + 3] > 8) { ink++; if (px[i + 3] > 240) opaque++; if (px[i] > maxR) maxR = px[i]; } }
  out.texReadback = { ink, opaque, maxR };
  ort.dispose();

  out.glError = h.renderer.getContext().getError();
  out.frozen = true;
  return out;
}
