// 玩家控制器：全解析式（零射线）——地形高度场 + 木栈桥甲板 + 海面三态（走 / 涉 / 游）+ 开船。
// 只做“怎么动、怎么不穿模、给动画喂什么姿态”，体力/温度/任务这些规则交给 core.js。
import * as THREE from 'three';
import { LAYOUT, groundHeight, shoreRadius, ISLAND_R, clamp, smoothstep } from '../islandShape.js';
import { evalSea } from '../waves.js';
import { createKeeper } from './keeper.js';

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();

export const WALK = 4.35;
export const RUN = 7.35;
export const SWIM = 2.75;
const SWIM_EDGE = 52;         // 离岸多远的泳道尽头
const STEP_H = 0.42;          // 可自动跨上的台阶高度
const D = LAYOUT.dock;

export function createPlayer(opt = {}) {
  const scene = opt.scene;
  const keeper = opt.keeper || createKeeper({ palette: opt.palette });
  if (scene) scene.add(keeper.group);

  const p = {
    group: keeper.group,
    pos: new THREE.Vector3(LAYOUT.cabin.x - 1.6, 0, LAYOUT.cabin.z - 5.0),
    vel: new THREE.Vector3(),
    heading: Math.PI,          // 朝向（弧度，+Z 为 0）
    mode: 'land',              // land | swim | boat | busy
    speed: 0,
    sprinting: false,
    wet: 0,
    bob: 0,
    stepAcc: 0,                // 累计步幅，用于脚步声
    groundY: 0,
    onDeck: false,
    inWater: false,
    depth: 0,
    pose: 'idle',
    work: 0,
    busy: null,                // { pose, t, dur, done }
    boat: null,
    colliders: opt.colliders || [],
    radius: 0.42,
    visible: true,
  };

  // 木栈桥：一个显式矩形甲板（groundHeight 里没有它）
  function deckAt(x, z) {
    if (z < D.z0 - 0.4 || z > D.z1 + 0.9) return null;
    if (Math.abs(x - D.x) > D.width * 0.5 + 0.35) return null;
    return D.deckY;
  }

  // 船体甲板（登船后随船移动）
  function boatDeckAt(x, z) {
    if (!p.boat) return null;
    const b = p.boat;
    const dx = x - b.pos.x;
    const dz = z - b.pos.z;
    const c = Math.cos(-b.heading);
    const s = Math.sin(-b.heading);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    if (Math.abs(lx) > 1.05 || lz > 2.1 || lz < -1.7) return null;
    return b.pos.y + 0.52;
  }

  function surfaceAt(x, z, curY) {
    const g = groundHeight(x, z);
    // 甲板优先级：站在甲板上时，只要没往下跳就仍是甲板（避免下楼梯时抖）
    const dk = deckAt(x, z);
    // 桥面比滩涂高约 1 米：判定带放宽到一步能跨上的高度，
    // 否则从沙滩走向栈桥会直接滑进两边的海里
    if (dk !== null && curY > dk - 1.2) return { y: dk, kind: 'deck' };
    const bd = boatDeckAt(x, z);
    if (bd !== null && curY > bd - 0.7) return { y: bd, kind: 'boat' };
    return { y: g, kind: g > -0.34 ? 'land' : 'sea' };
  }

  // 圆形碰撞：把速度在接触面上切掉，滑动而不卡死
  function resolveXZ(nx, nz) {
    const list = p.colliders;
    let x = nx;
    let z = nz;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || c.r <= 0) continue;
      // 只在该障碍高度范围内生效（甲板下的柱子可以穿过去）
      if (c.y !== undefined) {
        if (p.pos.y > c.y + (c.h || 3)) continue;
        if (p.pos.y < c.y - (c.under || 0)) continue;
      }
      const dx = x - c.x;
      const dz = z - c.z;
      const rr = c.r + p.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr || d2 < 1e-9) continue;
      const d = Math.sqrt(d2);
      const push = (rr - d) / d;
      x += dx * push;
      z += dz * push;
    }
    return { x, z };
  }

  // 越界保护：岛外是深海，游泳有硬性边界
  function clampWorld() {
    const r = Math.hypot(p.pos.x, p.pos.z);
    const th = Math.atan2(p.pos.z, p.pos.x);
    // 开船时人是跟着船坐标的：船自己有 96 米的出航边界，这里再拽一下会抖镜头
    if (p.mode === 'boat') return false;
    if (p.mode === 'swim') {
      const lim = shoreRadius(th) + SWIM_EDGE;
      if (r > lim) {
        const k = lim / r;
        p.pos.x *= k;
        p.pos.z *= k;
        p.vel.multiplyScalar(0.4);
        return true;    // 触到泳道边界
      }
      return false;
    }
    const lim = shoreRadius(th) + 3.2;
    // 栈桥是伸到岸线之外的人工甲板：站在木板上不该被「泳道边界」拽回沙滩，
    // 否则桥尾、船和雾灯全都走不到
    const dk = deckAt(p.pos.x, p.pos.z);
    if (dk !== null && p.pos.y > dk - 0.8) return false;
    if (r > lim && groundHeight(p.pos.x, p.pos.z) < -0.6) {
      const k = lim / r;
      p.pos.x *= k;
      p.pos.z *= k;
    }
    return false;
  }

  function setBusy(pose, dur, done) {
    p.busy = { pose, t: 0, dur: dur || 1, done: done || null };
    p.mode = 'busy';
    p.vel.set(0, 0, 0);
    p.pose = pose;
  }

  function boardBoat(boat) {
    p.boat = boat;
    p.mode = 'boat';
    boat.riding = true;
    keeper.group.visible = false;   // 船太小，藏进船舱比挤在上面好看
  }

  function leaveBoat() {
    const b = p.boat;
    if (!b) return;
    b.riding = false;
    p.boat = null;
    p.mode = 'land';
    keeper.group.visible = true;
    // 落到栈桥头旁边的地面/浅水
    const side = 1.6;
    p.pos.set(b.pos.x + side, b.pos.y, b.pos.z - 1.2);
  }

  let time = 0;

  // mv: 归一化输入 {x,y}（相对镜头）；camYaw: 镜头 yaw；dt 秒
  function update(dt, mv, camYaw, ctx) {
    time = (ctx && ctx.time) || time + dt;
    if (!opt.frozen) {
      if (p.busy) stepBusy(dt, ctx);
      else if (p.mode === 'boat') stepBoat(dt, mv, ctx);
      else stepMove(dt, mv, camYaw, ctx);
    }
    if (clampWorld() && ctx && ctx.onSwimEdge) ctx.onSwimEdge();

    // 潮湿：在水里迅速打湿，岸上缓慢晾干（夜里冷得更快由 core 结算）
    const target = p.inWater ? 1 : (p.depth > 0.05 ? 0.7 : 0);
    p.wet += (target - p.wet) * (1 - Math.exp(-(target > p.wet ? 2.4 : 0.16) * dt));

    keeper.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    keeper.group.rotation.y = p.heading;
    keeper.update(dt, {
      time,
      speed: p.speed,
      sprint: p.sprinting,
      pose: p.pose,
      ground: p.groundY,
      wet: p.wet,
      lean: clamp(-p.vel.length() * 0.02, -0.16, 0.16),
      pitch: p.mode === 'swim' ? 0.5 : 0,
      heading: p.heading,
      workPhase: p.work,
    });
    keeper.setWet(p.wet);

    // 步幅事件：每走满一步回调一次（脚步声 / 水花）
    if (p.mode === 'land' && p.speed > 0.6) {
      p.stepAcc += p.speed * dt;
      const stride = p.sprinting ? 2.05 : 1.5;
      if (p.stepAcc >= stride) {
        p.stepAcc -= stride;
        if (ctx && ctx.onStep) ctx.onStep(p.pos, p.sprinting, p.depth);
      }
    } else if (p.mode === 'swim') {
      p.stepAcc += dt * 1.7;
      if (p.stepAcc >= 1) {
        p.stepAcc -= 1;
        if (ctx && ctx.onSwimStroke) ctx.onSwimStroke(p.pos);
      }
    }
    return p;
  }

  function stepBusy(dt, ctx) {
    const b = p.busy;
    b.t += dt;
    p.work = clamp(b.t / b.dur, 0, 1);
    p.speed = 0;
    const g = groundHeight(p.pos.x, p.pos.z);
    const dk = deckAt(p.pos.x, p.pos.z);
    const floor = dk !== null ? dk : g;
    p.pos.y += (floor - p.pos.y) * (1 - Math.exp(-9 * dt));
    p.groundY = p.pos.y;
    if (b.t >= b.dur) {
      const fn = b.done;
      p.busy = null;
      // 站甲板上干完活不能变成「游泳」——栈桥钓鱼是最常见的动作
      const surf = surfaceAt(p.pos.x, p.pos.z, p.pos.y);
      p.mode = surf.kind === 'sea' && p.depth > 0.5 ? 'swim' : 'land';
      p.work = 0;
      p.pose = p.mode === 'swim' ? 'swim' : 'idle';
      if (fn) fn();
    }
  }

  function stepBoat(dt, mv, ctx) {
    const b = p.boat;
    // 油门 / 舵：靠风帆惯性做“慢启动、慢停止”，用舵时船会倾
    const thr = -mv.y;
    b.speed += (thr * b.maxSpeed - b.speed) * (1 - Math.exp(-(thr > 0 ? 0.55 : 0.9) * dt));
    if (ctx && ctx.brake) b.speed *= Math.exp(-2.2 * dt);
    const steer = mv.x * (0.55 + 0.45 * clamp(Math.abs(b.speed) / b.maxSpeed, 0, 1));
    b.heading -= steer * dt * 1.15 * (b.speed >= 0 ? 1 : -1);
    b.lean += (-steer * 0.34 - b.lean) * (1 - Math.exp(-3.4 * dt));
    const nx = b.pos.x + Math.sin(b.heading) * b.speed * dt;
    const nz = b.pos.z + Math.cos(b.heading) * b.speed * dt;
    // 撞岛：算出陆地高度，撞到就把船推回去并减速
    const gh = groundHeight(nx, nz);
    if (gh > -0.55) {
      b.speed *= -0.22;
      if (ctx && ctx.onHullHit) ctx.onHullHit(b.pos, Math.abs(b.speed));
    } else {
      b.pos.x = nx;
      b.pos.z = nz;
    }
    // 出航边界
    const r = Math.hypot(b.pos.x, b.pos.z);
    if (r > 96) {
      const k = 96 / r;
      b.pos.x *= k;
      b.pos.z *= k;
      b.speed *= 0.5;
      if (ctx && ctx.onSailEdge) ctx.onSailEdge();
    }
    const sea = evalSea(b.pos.x, b.pos.z, time, ctx ? ctx.wind : 1);
    b.pos.y = sea.h + 0.06;
    b.bank = b.lean;
    p.pos.set(b.pos.x, b.pos.y, b.pos.z);
    p.speed = Math.abs(b.speed);
    p.inWater = false;
    p.depth = 0;
    p.groundY = b.pos.y;
    p.pose = 'row';
  }

  function stepMove(dt, mv, camYaw, ctx) {
    const swimming = p.mode === 'swim';
    // 输入向量按镜头 yaw 旋到世界空间
    const cy = Math.cos(camYaw);
    const sy = Math.sin(camYaw);
    let wx = mv.x * cy - mv.y * sy;
    let wz = mv.x * sy + mv.y * cy;
    const mag = Math.hypot(wx, wz);
    if (mag > 1) { wx /= mag; wz /= mag; }
    const wantMag = clamp(mag, 0, 1);

    const canRun = !swimming && ctx && ctx.canRun;
    p.sprinting = !!ctx && !!ctx.sprint && wantMag > 0.25 && canRun;
    const top = swimming ? SWIM : (p.sprinting ? RUN : WALK);
    const acc = swimming ? 5.0 : 15.5;
    const desiredX = wx * top * wantMag;
    const desiredZ = wz * top * wantMag;
    p.vel.x += (desiredX - p.vel.x) * (1 - Math.exp(-acc * dt));
    p.vel.z += (desiredZ - p.vel.z) * (1 - Math.exp(-acc * dt));
    // 无输入时把残余速度抹掉，避免在斜坡上无限滑行
    if (wantMag < 0.02) {
      const damp = Math.exp(-(swimming ? 2.6 : 11) * dt);
      p.vel.x *= damp;
      p.vel.z *= damp;
    }

    let nx = p.pos.x + p.vel.x * dt;
    let nz = p.pos.z + p.vel.z * dt;
    const solved = resolveXZ(nx, nz);
    if (solved.x !== nx || solved.z !== nz) {
      // 被挡住：把速度里指向障碍的分量去掉，形成贴墙滑动
      p.vel.x *= 0.42;
      p.vel.z *= 0.42;
    }
    nx = solved.x;
    nz = solved.z;

    const here = surfaceAt(nx, nz, p.pos.y);
    let floorY = here.y;
    if (here.kind === 'sea') {
      const sea = evalSea(nx, nz, time, ctx ? ctx.wind : 1);
      floorY = Math.max(here.y, sea.h - 0.42);   // 涉/游时身体浮在水面下一点
    }

    const dy = floorY - p.pos.y;
    if (dy > 0 && dy <= STEP_H) {
      p.pos.y = floorY;                            // 自动上台阶
    } else if (dy > STEP_H) {
      p.pos.y += (floorY - p.pos.y) * Math.min(1, 3.4 * dt);  // 下落
    } else {
      p.pos.y += dy * (1 - Math.exp(-13 * dt));    // 下坡跟随
    }

    p.pos.x = nx;
    p.pos.z = nz;
    p.groundY = floorY;
    p.depth = Math.max(0, -groundHeight(p.pos.x, p.pos.z));
    const wasWater = p.inWater;
    // 甲板/船上永远算干：depth 是地形深度，栈桥上是海水深度，不能用它判湿
    p.inWater = here.kind === 'sea';

    // 走/游模式切换：越过硬门槛再加缓冲，避免在浪线反复横跳
    if (p.mode !== 'swim' && here.kind === 'sea' && p.depth > 0.75) {
      p.mode = 'swim';
      if (ctx && ctx.onSplash) ctx.onSplash(p.pos, 1);
    } else if (p.mode === 'swim' && (here.kind !== 'sea' || p.depth < 0.4)) {
      p.mode = 'land';
      if (wasWater && ctx && ctx.onSplash) ctx.onSplash(p.pos, 0.6);
    }

    p.speed = Math.hypot(p.vel.x, p.vel.z);
    if (p.speed > 0.15) {
      const want = Math.atan2(p.vel.x, p.vel.z);
      let d = want - p.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      p.heading += d * (1 - Math.exp(-13 * dt));
    }
    p.pose = p.mode === 'swim' ? 'swim' : (p.speed > 6.0 ? 'run' : (p.speed > 0.4 ? 'walk' : 'idle'));
    // 深水自动漂着，浅水继续走
    if (p.mode === 'swim' && p.speed < 0.2) p.pose = 'swim';
  }

  keeper.group.position.set(p.pos.x, p.pos.y, p.pos.z);

  return Object.assign(p, {
    keeper,
    update,
    setBusy,
    boardBoat,
    leaveBoat,
    setColliders(list) { p.colliders = list || []; },
    teleport(x, z, yaw) {
      p.pos.x = x;
      p.pos.z = z;
      p.pos.y = Math.max(groundHeight(x, z), 0);
      p.vel.set(0, 0, 0);
      if (yaw !== undefined) p.heading = yaw;
    },
    setVisible(v) {
      p.visible = !!v;
      keeper.group.visible = !!v && p.mode !== 'boat';
    },
    _tmp: _v,
    _fwd,
  });
}
