// 特效：炊烟、篝火与火星、萤火虫、雨、云、海鸥
import * as THREE from 'three';
import { sparkTexture, rainTexture } from './textures.js';
import { mulberry32 } from './noise.js';
import { groundHeight } from './islandShape.js';
import { windUniforms } from './materials.js';
import { nightFactor } from './env.js';

const _white = new THREE.Color('#ffffff');
const _smokeTint = new THREE.Color('#d7dbe0');
const _fireA = new THREE.Color('#ff8a34');
const _fireB = new THREE.Color('#ffd08a');

/** 通用粒子材质：逐粒子尺寸 / 透明度 */
function pointsMaterial(tex, { blending = THREE.NormalBlending, color = '#ffffff', opacity = 1 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uScale: { value: 320 },
      uFogD: { value: 0 },
      uFogCol: { value: new THREE.Color('#000000') },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      varying float vAlpha;
      varying float vDist;
      uniform float uScale;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDist = -mv.z;
        gl_PointSize = aSize * uScale / max(vDist, 0.4);
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uFogD;
      uniform vec3 uFogCol;
      varying float vAlpha;
      varying float vDist;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        float a = t.a * vAlpha * uOpacity;
        if (a < 0.004) discard;
        vec3 c = uColor * t.rgb;
        float f = 1.0 - exp(-uFogD * uFogD * vDist * vDist);
        c = mix(c, uFogCol, clamp(f, 0.0, 1.0) * 0.85);
        gl_FragColor = vec4(c, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending,
    fog: false,
  });
}

/** 粒子池：Points + 数据数组 */
function makePool(count, mat, { renderOrder = 5 } = {}) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const alpha = new Float32Array(count);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 4000);
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = renderOrder;
  const parts = [];
  for (let i = 0; i < count; i++) {
    parts.push({ seed: i, x: 0, y: -9999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, s0: 1, s1: 2, a: 1 });
  }
  return { pts, pos, size, alpha, parts, count };
}

function flush(pool) {
  pool.pts.geometry.attributes.position.needsUpdate = true;
  pool.pts.geometry.attributes.aSize.needsUpdate = true;
  pool.pts.geometry.attributes.aAlpha.needsUpdate = true;
}

function smoothPulse(t) {
  const c = Math.min(1, Math.max(0, t));
  return Math.sin(c * Math.PI) * (1 - c * 0.35);
}

/* ------------------------------- 火焰材质 ------------------------------- */
function flameMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPhase: { value: 0 }, uTint: { value: new THREE.Color('#ff8a2b') } },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPhase;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float t = uv.y;
        float wob = sin(uTime * 7.3 + uPhase + t * 5.2) * 0.09 + sin(uTime * 12.7 + uPhase * 2.0) * 0.045;
        float taper = mix(1.0, 0.16, pow(t, 0.75));
        p.x = p.x * taper + wob * t * 1.6;
        p.z = p.z * taper + cos(uTime * 6.1 + uPhase * 1.7 + t * 4.0) * 0.075 * t * 1.6;
        p.y *= 1.0 + sin(uTime * 9.0 + uPhase) * 0.09;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        float base = smoothstep(0.0, 0.14, vUv.y);
        float tip = 1.0 - smoothstep(0.42, 1.0, vUv.y);
        float core = 1.0 - smoothstep(0.0, 0.55, abs(vUv.x - 0.5) * 2.0);
        vec3 col = mix(vec3(1.0, 0.88, 0.45), uTint, smoothstep(0.02, 0.62, vUv.y));
        col = mix(col, vec3(1.0, 0.32, 0.08), smoothstep(0.6, 1.0, vUv.y));
        float a = base * tip * (0.34 + core * 0.66);
        gl_FragColor = vec4(col * (0.9 + core * 1.4), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
}

/* --------------------------------- 云 --------------------------------- */
function makeCloud(seed) {
  const rnd = mulberry32(seed);
  const blobs = [];
  const n = 5 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    const r = 3.2 + rnd() * 4.4;
    blobs.push({ r, x: (i - n * 0.5) * 4.4 + rnd() * 3, y: (rnd() - 0.5) * 2.2, z: (rnd() - 0.5) * 6, seed: rnd() });
  }
  // 逐块展开为三角形，合并成一个非索引几何
  const tmp = [];
  let total = 0;
  for (const b of blobs) {
    const g = new THREE.IcosahedronGeometry(b.r, 1);
    const ng = g.index ? g.toNonIndexed() : g;
    g.dispose();
    const p = ng.attributes.position;
    for (let v = 0; v < p.count; v++) {
      const k = 0.9 + (b.seed * (v + 7)) % 0.45;
      p.setXYZ(v, p.getX(v) * k, p.getY(v) * (0.4 + b.seed * 0.3), p.getZ(v) * k);
    }
    ng.translate(b.x, b.y, b.z);
    tmp.push(ng);
    total += p.count;
  }
  const pos = new Float32Array(total * 3);
  let off = 0;
  for (const g of tmp) {
    pos.set(g.attributes.position.array, off);
    off += g.attributes.position.count * 3;
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/* -------------------------------- 海鸥 -------------------------------- */
const GULL_GEO = (() => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(0.95, 0.22);
  shape.lineTo(1.55, 0.02);
  shape.lineTo(0.9, -0.14);
  shape.lineTo(0, -0.06);
  return new THREE.ShapeGeometry(shape, 3);
})();

function makeGull(mat) {
  const g = new THREE.Group();
  const wingL = new THREE.Mesh(GULL_GEO, mat);
  const wingR = new THREE.Mesh(GULL_GEO, mat);
  wingR.scale.x = -1;
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.42, 3, 6), mat);
  body.rotation.z = Math.PI / 2;
  g.add(body, wingL, wingR);
  g.userData.wingL = wingL;
  g.userData.wingR = wingR;
  return g;
}

/* ------------------------------ 总装模块 ------------------------------ */
export function createEffects({ smokeAt, fireAt }) {
  const group = new THREE.Group();
  group.name = 'fx';

  const rnd = mulberry32(20260);

  // 炊烟
  const smokeMat = pointsMaterial(sparkTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), {
    color: '#c9cdd3',
    opacity: 0.5,
  });
  const smoke = makePool(220, smokeMat);
  group.add(smoke.pts);

  // 火星
  const emberMat = pointsMaterial(sparkTexture('rgba(255,236,190,1)', 'rgba(255,120,20,0)'), {
    blending: THREE.AdditiveBlending,
    color: '#ffb45a',
  });
  const embers = makePool(150, emberMat);
  group.add(embers.pts);

  // 萤火虫
  const flyMat = pointsMaterial(sparkTexture('rgba(230,255,180,1)', 'rgba(140,255,90,0)'), {
    blending: THREE.AdditiveBlending,
    color: '#d8ff92',
  });
  const flies = makePool(120, flyMat);
  for (const p of flies.parts) {
    const a = rnd() * Math.PI * 2;
    const r = 5 + rnd() * 12;
    p.hx = Math.cos(a) * r;
    p.hz = Math.sin(a) * r + 3;
    p.hy = groundHeight(p.hx, p.hz) + 0.6 + rnd() * 1.7;
    p.speed = 0.25 + rnd() * 0.5;
    p.radius = 0.6 + rnd() * 1.5;
    p.phase = rnd() * Math.PI * 2;
  }
  group.add(flies.pts);

  // 雨
  const rainMat = pointsMaterial(rainTexture(), { color: '#cfe2f2', opacity: 0.8 });
  rainMat.uniforms.uScale.value = 190;
  const rain = makePool(1400, rainMat, { renderOrder: 20 });
  const rainBox = new THREE.Group();
  rainBox.add(rain.pts);
  for (const p of rain.parts) {
    p.x = (rnd() - 0.5) * 90;
    p.y = rnd() * 52;
    p.z = (rnd() - 0.5) * 90;
    p.vy = -22 - rnd() * 14;
  }
  group.add(rainBox);

  // 篝火火焰 + 点光源
  const flames = [];
  for (let i = 0; i < 4; i++) {
    const h = i === 3 ? 1.55 : 0.85 + i * 0.22;
    const r = i === 3 ? 0.16 : 0.34 - i * 0.05;
    const geo = new THREE.ConeGeometry(r, h, 7, 4, true);
    geo.translate(0, h / 2, 0);
    const mat = flameMaterial();
    mat.uniforms.uPhase.value = i * 1.7;
    if (i === 3) mat.uniforms.uTint.value = new THREE.Color('#ffd07a');
    const m = new THREE.Mesh(geo, mat);
    m.rotation.y = rnd() * Math.PI;
    m.renderOrder = 6;
    m.castShadow = false;
    flames.push(m);
    group.add(m);
  }
  // 营火的光要「围得住一圈人」就够了：给太远会把整片山坡染成橙色，夜里反而看不出是夜
  const fireLight = new THREE.PointLight(new THREE.Color('#ff9040'), 0, 12, 2);
  fireLight.position.set(fireAt.x, fireAt.y + 0.6, fireAt.z);
  group.add(fireLight);

  // 云
  const cloudMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    roughness: 1,
    metalness: 0,
    flatShading: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const clouds = [];
  for (let i = 0; i < 11; i++) {
    const m = new THREE.Mesh(makeCloud(81 + i * 13), cloudMat);
    m.position.set((rnd() - 0.5) * 340, 34 + rnd() * 20, (rnd() - 0.5) * 340);
    m.rotation.y = rnd() * Math.PI;
    m.renderOrder = -5;
    m.frustumCulled = false;
    m.visible = false;
    clouds.push(m);
    group.add(m);
  }

  // 海鸥
  const gullMat = new THREE.MeshStandardMaterial({
    color: '#eef3f8',
    roughness: 0.85,
    side: THREE.DoubleSide,
    flatShading: true,
  });
  const gulls = [];
  for (let i = 0; i < 5; i++) {
    const g = makeGull(gullMat);
    g.userData.radius = 24 + rnd() * 20;
    g.userData.speed = 0.09 + rnd() * 0.07;
    g.userData.phase = rnd() * Math.PI * 2;
    g.userData.y = 13 + rnd() * 9;
    g.userData.flap = 5 + rnd() * 3;
    gulls.push(g);
    group.add(g);
  }

  let rainAmt = 0;
  let rainTarget = 0;
  let fireAmt = 1;
  let smokeAcc = 0;
  let emberAcc = 0;

  function spawnSmoke(p) {
    p.x = smokeAt.x + (Math.random() - 0.5) * 0.24;
    p.y = smokeAt.y + 0.1;
    p.z = smokeAt.z + (Math.random() - 0.5) * 0.24;
    p.vx = (Math.random() - 0.5) * 0.25;
    p.vy = 0.55 + Math.random() * 0.4;
    p.vz = (Math.random() - 0.5) * 0.25;
    p.max = 5.5 + Math.random() * 3.5;
    p.life = p.max;
    p.rose = 0;
    p.s0 = 0.14 + Math.random() * 0.09;
    p.s1 = 1.1 + Math.random() * 1.0;
    p.a = 0.45 + Math.random() * 0.45;
  }

  function spawnEmber(p) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 0.3;
    p.x = fireAt.x + Math.cos(a) * r;
    p.y = fireAt.y + 0.15;
    p.z = fireAt.z + Math.sin(a) * r;
    p.vx = (Math.random() - 0.5) * 0.5;
    p.vy = 1.6 + Math.random() * 2.1;
    p.vz = (Math.random() - 0.5) * 0.5;
    p.max = 0.9 + Math.random() * 1.3;
    p.life = p.max;
    p.s0 = 0.03 + Math.random() * 0.026;
    p.s1 = 0.006;
    p.a = 0.7 + Math.random() * 0.3;
  }

  function update(dt, time, env, camera, windLevel) {
    const wd = windUniforms.uWindDir.value;
    const driftX = wd.x * (0.5 + windLevel * 0.9);
    const driftZ = wd.y * (0.5 + windLevel * 0.9);

    /* --- 炊烟 --- */
    smokeAcc += dt * 24 * (1 + windLevel * 0.25);
    for (const p of smoke.parts) {
      const i = p.seed;
      if (p.life > 0) {
        p.life -= dt;
        p.rose += p.vy * dt;
        p.vx += (Math.random() - 0.5) * dt * 0.9;
        p.vz += (Math.random() - 0.5) * dt * 0.9;
        const k = Math.min(1, p.rose * 0.35);
        p.x += (p.vx + driftX * k) * dt;
        p.y += p.vy * dt;
        p.z += (p.vz + driftZ * k) * dt;
        p.vy *= 1 - dt * 0.22;
        const t = 1 - p.life / p.max;
        smoke.pos[i * 3] = p.x;
        smoke.pos[i * 3 + 1] = p.y;
        smoke.pos[i * 3 + 2] = p.z;
        smoke.size[i] = p.s0 + (p.s1 - p.s0) * t;
        smoke.alpha[i] = p.a * smoothPulse(t);
      } else if (smokeAcc >= 1) {
        smokeAcc -= 1;
        spawnSmoke(p);
      } else {
        smoke.alpha[i] = 0;
      }
    }
    flush(smoke);
    smokeMat.uniforms.uFogD.value = env.fogD;
    smokeMat.uniforms.uFogCol.value.copy(env.fog);
    smokeMat.uniforms.uColor.value.copy(env.cloud).lerp(_smokeTint, 0.35);

    /* --- 火星 + 火焰 --- */
    const fire = fireAmt * (env.star > 0.35 ? 1 : 0.5);
    emberAcc += dt * 20 * fire;
    for (const p of embers.parts) {
      const i = p.seed;
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= dt * 1.1;
        p.x += (p.vx + driftX * 0.3) * dt;
        p.y += p.vy * dt;
        p.z += (p.vz + driftZ * 0.3) * dt;
        const t = 1 - p.life / p.max;
        embers.pos[i * 3] = p.x;
        embers.pos[i * 3 + 1] = p.y;
        embers.pos[i * 3 + 2] = p.z;
        embers.size[i] = p.s0 + (p.s1 - p.s0) * t;
        embers.alpha[i] = p.a * (1 - t) * (1 - t) * fire;
      } else if (emberAcc >= 1) {
        emberAcc -= 1;
        spawnEmber(p);
      } else {
        embers.alpha[i] = 0;
      }
    }
    flush(embers);

    const flick =
      0.82 + Math.sin(time * 11.3) * 0.08 + Math.sin(time * 23.7 + 1.3) * 0.06 + Math.random() * 0.05;
    for (let i = 0; i < flames.length; i++) {
      const m = flames[i];
      m.material.uniforms.uTime.value = time;
      m.scale.set(0.9 + i * 0.06, (0.75 + i * 0.12) * flick * fire, 0.9 + i * 0.06);
      m.position.set(fireAt.x + Math.sin(i * 2.1) * 0.22, fireAt.y - 0.05, fireAt.z + Math.cos(i * 2.7) * 0.22);
      m.visible = fire > 0.02;
    }
    fireLight.intensity = 25 * fire * flick;
    fireLight.color.copy(_fireA).lerp(_fireB, 0.25 + Math.sin(time * 7) * 0.1);

    /* --- 萤火虫 --- */
    const nightK = THREE.MathUtils.clamp((env.star - 0.25) / 0.55, 0, 1);
    flies.pts.visible = nightK > 0.01;
    if (flies.pts.visible) {
      for (const p of flies.parts) {
        const i = p.seed;
        const t = time * p.speed + p.phase;
        flies.pos[i * 3] = p.hx + Math.cos(t) * p.radius;
        flies.pos[i * 3 + 1] = p.hy + Math.sin(t * 1.7) * 0.42;
        flies.pos[i * 3 + 2] = p.hz + Math.sin(t * 0.83) * p.radius;
        const blink = Math.max(0, Math.sin(t * 2.6 + p.phase));
        flies.alpha[i] = Math.pow(blink, 2.2) * nightK;
        flies.size[i] = 0.02 + blink * 0.026;
      }
      flush(flies);
    }

    /* --- 雨 --- */
    rainAmt += (rainTarget - rainAmt) * Math.min(1, dt * 1.4);
    rainBox.visible = rainAmt > 0.01;
    if (rainBox.visible) {
      rainBox.position.set(camera.position.x, 0, camera.position.z);
      for (const p of rain.parts) {
        const i = p.seed;
        p.y += p.vy * dt * (0.55 + rainAmt * 0.6);
        p.x += driftX * 4.2 * dt;
        p.z += driftZ * 4.2 * dt;
        if (p.y < groundHeight(p.x + rainBox.position.x, p.z + rainBox.position.z) - 1.5 || p.y < -3) {
          p.y = 44 + Math.random() * 10;
          p.x = (Math.random() - 0.5) * 90;
          p.z = (Math.random() - 0.5) * 90;
        }
        rain.pos[i * 3] = p.x;
        rain.pos[i * 3 + 1] = p.y;
        rain.pos[i * 3 + 2] = p.z;
        rain.size[i] = 0.95;
        rain.alpha[i] = rainAmt * (0.3 + (i % 7) * 0.055);
      }
      flush(rain);
    }

    /* --- 云 --- */
    // 云只该被天光照亮。原先拿 env.glow（灯火强度）当自发光系数，
    // 而 glow 在深夜是最高的，于是云成了悬在头顶自发光的灰白块，把星星和月亮全洗掉。
    const cloudLit = 1 - nightFactor(env);
    const cloudAmt = THREE.MathUtils.clamp(env.cloudE * 3.0 + rainAmt * 0.9, 0, 1);
    const cloudOn = cloudAmt > 0.02;
    cloudMat.opacity = cloudAmt * 0.88;
    cloudMat.visible = cloudOn;
    cloudMat.color.copy(env.cloud).lerp(_white, 0.45 * (0.12 + cloudLit * 0.88));
    cloudMat.emissive.copy(env.cloud).multiplyScalar(0.22 + (env.glow || 0) * 0.8 * (0.1 + cloudLit * 0.9));
    for (const c of clouds) {
      c.visible = cloudOn;
      if (!cloudOn) continue;
      c.position.x += (1.1 + windLevel * 2.2) * dt;
      if (c.position.x > 230) c.position.x = -230;
    }

    /* --- 海鸥 --- */
    const gullAmt = THREE.MathUtils.clamp(1 - env.star * 1.6, 0, 1) * (1 - rainAmt * 0.8);
    for (let i = 0; i < gulls.length; i++) {
      const g = gulls[i];
      g.visible = gullAmt > 0.05;
      if (!g.visible) continue;
      const t = time * g.userData.speed + g.userData.phase;
      const r = g.userData.radius;
      const px = Math.cos(t) * r;
      const pz = Math.sin(t) * r * 0.82 + 6;
      const py = g.userData.y + Math.sin(t * 2.1) * 1.4;
      const nx = Math.cos(t + 0.05) * r;
      const nz = Math.sin(t + 0.05) * r * 0.82 + 6;
      g.position.set(px, py, pz);
      g.rotation.y = Math.atan2(nx - px, nz - pz) + Math.PI;
      const flap = Math.sin(time * g.userData.flap + i) * 0.62;
      g.userData.wingL.rotation.z = flap;
      g.userData.wingR.rotation.z = -flap;
      g.rotation.z = Math.sin(t * 1.3) * 0.12;
    }
  }

  return {
    group,
    fireLight,
    setRain(v) {
      rainTarget = THREE.MathUtils.clamp(v, 0, 1);
    },
    get rainAmount() {
      return rainAmt;
    },
    setFire(v) {
      fireAmt = THREE.MathUtils.clamp(v, 0, 1);
    },
    update,
  };
}
