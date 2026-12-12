// 第三人称摄像机：阻尼跟随 + 遮挡收缩 + 地面/海面不穿模 + 屏幕震动，键鼠与触屏共用同一套参数。
import * as THREE from 'three';
import { clamp, groundHeight } from '../islandShape.js';
import { evalSea } from '../waves.js';

const _v = new THREE.Vector3();
const _want = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _hit = new THREE.Vector3();

export function createCameraRig(camera, opt = {}) {
  const start = opt.dist || 13;
  let curDist = start;       // 受遮挡影响的即时距离
  let showDist = start;      // 缩放目标
  const rig = {
    yaw: opt.yaw !== undefined ? opt.yaw : -2.5,
    pitch: opt.pitch !== undefined ? opt.pitch : 0.30,
    distMin: opt.distMin || 4.5,
    distMax: opt.distMax || 34,
    sens: 0.0042,          // 像素 -> 弧度（鼠标）
    sensTouch: 0.0060,     // 手指拖得更快一点才跟手
    fovBase: camera.fov,
    shakeAmt: 0,                      // 当前震动强度（方法 shake() 会累加它）
    target: new THREE.Vector3(0, 3, 6),   // 平滑后的注视点
    pos: new THREE.Vector3().copy(camera.position),

    // 距离必须做成访问器。它原本是个死字段：开机之后 zoom() 只改私有的
    // showDist/curDist，外部读 rig.dist 永远是初始值——滚轮和双指明明缩放
    // 生效了，QA 和你自己都看不出来。
    get dist() { return curDist; },
    set dist(v) { curDist = showDist = clamp(v, rig.distMin, rig.distMax); },
    get showDist() { return showDist; },
  };

  let scaleNow = 1;            // 遮挡比例：1 = 无遮挡
  const look = new THREE.Vector3().copy(rig.target);
  const ray = new THREE.Raycaster();
  // ray.set() 不会像 setFromCamera() 那样填 camera，而 Sprite.raycast 要读它 —— 不给就会抛异常
  ray.camera = camera;
  let occFrames = 0;
  let occScale = 1;
  const shakeOff = new THREE.Vector3();

  function orbit(dx, dy, touch) {
    const s = touch ? rig.sensTouch : rig.sens;
    rig.yaw -= dx * s;
    rig.pitch = clamp(rig.pitch + dy * s * 0.82, -0.42, 1.16);
  }

  function zoom(delta) {
    // 滚轮/双指：对数缩放更跟手
    showDist = clamp(showDist * Math.pow(1.0022, delta), rig.distMin, rig.distMax);
  }

  function setDistance(d) {
    showDist = clamp(d, rig.distMin, rig.distMax);
  }

  // 自动跟随已移到 core.followBehind：机位偏移是 (sin yaw, cos yaw)，
  // 目标 yaw 必须是「朝向 + π」，这里曾经的 -heading 会把左右算反。

  function shake(amount) {
    rig.shakeAmt = Math.min(1.2, rig.shakeAmt + amount);
  }

  function snap(pos) {
    rig.target.copy(pos);
    look.copy(pos);
    curDist = showDist;
    update(0.0001, { pos, radius: 0.5, height: 1.4 });
  }

  // ctx: { pos, radius, height, occluders, sea, wind, fovBoost, yawLock }
  function update(dt, ctx) {
    const pos = ctx.pos;
    const h = ctx.height === undefined ? 1.5 : ctx.height;
    _v.set(pos.x, pos.y + h, pos.z);

    // 注视点阻尼：垂直方向更快（跟台阶），水平稍慢（有惯性更好玩）
    const kk = 1 - Math.exp(-9.5 * dt);
    rig.target.x += (_v.x - rig.target.x) * kk;
    rig.target.y += (_v.y - rig.target.y) * (1 - Math.exp(-11 * dt));
    rig.target.z += (_v.z - rig.target.z) * kk;
    look.lerp(rig.target, 1 - Math.exp(-16 * dt));

    // 距离平滑 + 遮挡检测（隔帧检测，省一半射线开销）
    dist: {
      occFrames = (occFrames + 1) % 2;
      if (ctx.occluders && ctx.occluders.length && occFrames === 0) {
        _dir.set(
          Math.sin(rig.yaw) * Math.cos(rig.pitch),
          Math.sin(rig.pitch),
          Math.cos(rig.yaw) * Math.cos(rig.pitch)
        );
        ray.set(rig.target, _dir);
        ray.far = showDist + 0.6;
        const hits = ray.intersectObjects(ctx.occluders, true);
        let near = 0;
        for (let i = 0; i < hits.length; i++) {
          const o = hits[i].object;
          if (o.userData && o.userData.camIgnore) continue;
          near = hits[i].distance;
          break;
        }
        if (near > 0.9) occScale = clamp((near - 0.55) / showDist, 0.16, 1);
        else occScale = 1;
      }
      // 遇遮挡立刻收缩，离开遮挡缓慢恢复（避免镜头在墙边抖动）
      const rate = occScale < scaleNow ? 16 : 3.2;
      scaleNow += (occScale - scaleNow) * (1 - Math.exp(-rate * dt));
      curDist = clamp(showDist * scaleNow, rig.distMin, showDist);
    }

    _want.set(
      rig.target.x + Math.sin(rig.yaw) * Math.cos(rig.pitch) * curDist,
      rig.target.y + Math.sin(rig.pitch) * curDist,
      rig.target.z + Math.cos(rig.yaw) * Math.cos(rig.pitch) * curDist
    );

    // 不钻地、不下水
    const gy = groundHeight(_want.x, _want.z) + 0.7;
    let floor = gy;
    if (ctx.sea) {
      const s = evalSea(_want.x, _want.z, ctx.time || 0, ctx.wind || 1);
      floor = Math.max(floor, s.h + 0.5);
    }
    if (_want.y < floor) _want.y = floor;
    // 也允许“从上看”时不穿过小岛顶部
    if (_want.y > 46) _want.y = 46;

    const kp = 1 - Math.exp(-13 * dt);
    rig.pos.lerp(_want, dt > 0 ? kp : 1);
    camera.position.copy(rig.pos);

    // 震动：高频噪声，快速衰减
    if (rig.shakeAmt > 0.001) {
      const t = (ctx.time || 0) * 42;
      shakeOff.set(
        Math.sin(t * 1.7) * 0.09 * rig.shakeAmt,
        Math.sin(t * 2.3 + 1.1) * 0.11 * rig.shakeAmt,
        Math.sin(t * 1.31 + 2.2) * 0.09 * rig.shakeAmt
      );
      camera.position.add(shakeOff);
      rig.shakeAmt *= Math.exp(-4.6 * dt);
    }

    camera.lookAt(look);

    // FOV 随速度轻微拉伸，跑动/开船更有速度感
    const boost = ctx.fovBoost || 0;
    const wantFov = clamp(rig.fovBase + boost, 38, 62);
    if (Math.abs(camera.fov - wantFov) > 0.02) {
      camera.fov += (wantFov - camera.fov) * (1 - Math.exp(-6 * dt));
      camera.updateProjectionMatrix();
    }
  }

  return Object.assign(rig, { orbit, zoom, setDistance, shake, snap, update });
}
