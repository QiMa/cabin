// 海面：极坐标网格（近处密、远处疏）+ 自定义波浪着色器
// 半透明水体可看清水下沙床，岸边有随波浪呼吸的浪花带。
import * as THREE from 'three';
import { GLSL_NOISE, GLSL_SHAPE } from './islandShape.js';
import { GLSL_WAVES, waveUniformArrays, WAVES } from './waves.js';
import { nightFactor } from './env.js';

const TOTAL_AMP = WAVES.reduce((s, w) => s + w.amp, 0);

function buildWaterGeometry() {
  const SEG = 384;
  const rings = [];
  for (let r = 0; r <= 40; r += 0.35) rings.push(r);
  for (let r = 41.6; r <= 120; r += 1.7) rings.push(r);
  let r = 122;
  while (r < 1150) {
    rings.push(r);
    r *= 1.085;
  }
  rings.push(1150);

  const n = rings.length;
  const pos = new Float32Array((n + 1) * (SEG + 1) * 3);
  let p = 0;
  for (let i = 0; i < n; i++) {
    const rad = rings[i];
    for (let j = 0; j <= SEG; j++) {
      const a = (j / SEG) * Math.PI * 2;
      pos[p++] = Math.cos(a) * rad;
      pos[p++] = 0;
      pos[p++] = Math.sin(a) * rad;
    }
  }
  const index = [];
  const stride = SEG + 1;
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < SEG; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // 由上方观察为逆时针，保证正面朝上
      index.push(a, b, d, a, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

const VERT = /* glsl */ `
${GLSL_NOISE}
${GLSL_SHAPE}
${GLSL_WAVES}
varying vec3 vW;
varying vec3 vN;
varying float vH;
varying float vDepth;
varying float vDist;

void main(){
  vec3 pos = position;
  float r = length(pos.xz);
  float th = atan(pos.z, pos.x);
  float damp = shoreDamp(r, th);
  vec3 sea = seaSurface(pos.xz, damp);
  pos.y = sea.x;
  vN = normalize(vec3(-sea.y, 1.0, -sea.z));
  vH = sea.x;
  vDepth = max(0.0, -baseLand(r, th));
  vec4 world = modelMatrix * vec4(pos, 1.0);
  vW = world.xyz;
  vDist = length(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAG = /* glsl */ `
${GLSL_NOISE}
varying vec3 vW;
varying vec3 vN;
varying float vH;
varying float vDepth;
varying float vDist;

uniform float uTime;
uniform float uWind;
uniform vec3 uSeaDeep;
uniform vec3 uSeaShallow;
uniform vec3 uFoamCol;
uniform vec3 uSpecCol;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uFogCol;
uniform vec3 uSunDir;
uniform float uFogD;
uniform float uSpec;
uniform float uAmpRef;
uniform vec3 uLampPos;
uniform vec3 uBeamCol;
uniform float uBeamA;
uniform float uBeamOn;

vec3 skyLike(vec3 d){
  float y = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uHorizon, uTop, pow(y, 0.5));
  float sd = max(dot(normalize(d), uSunDir), 0.0);
  c += uSpecCol * (pow(sd, 60.0) * 0.45 + pow(sd, 8.0) * 0.10);
  return c;
}

void main(){
  // 高频细波：顶点网格只到厘米级不够用，在片元里再叠一层廉价正弦法线，
  // 让高光碎成鳞片，而不是一片糊掉的塑料。
  vec2 q = vW.xz;
  float rx = sin(q.x * 1.71 + uTime * 1.93)
           + 0.62 * sin(q.x * 0.83 - q.y * 1.19 - uTime * 1.41)
           + 0.40 * sin(q.y * 3.37 + uTime * 2.60);
  float rz = sin(q.y * 1.63 - uTime * 1.71)
           + 0.62 * sin(q.y * 0.91 + q.x * 1.13 + uTime * 1.55)
           + 0.40 * sin(q.x * 3.11 - uTime * 2.20);
  vec3 N = normalize(vN + vec3(rx, 0.0, rz) * (0.026 + 0.034 * uWind));
  vec3 V = normalize(cameraPosition - vW);
  float fres = 0.025 + 0.975 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);

  vec3 body = mix(uSeaShallow, uSeaDeep, smoothstep(0.15, 3.4, vDepth));
  // 近岸浅水透亮
  body += uSeaShallow * 0.42 * exp(-vDepth * 1.35);

  vec3 R = reflect(-V, N);
  R.y = abs(R.y) * 0.92 + 0.02;
  vec3 col = mix(body, skyLike(normalize(R)), clamp(fres * 1.15, 0.0, 0.9));

  // 阳光 / 月光高光
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float sparkle = smoothstep(0.42, 0.86, fbm2(vW.xz * 3.1 + vec2(uTime * 0.55, -uTime * 0.42)));
  float spec = pow(ndh, 320.0) * 3.2 + pow(ndh, 46.0) * 0.4;
  spec *= mix(0.3, 1.15, sparkle);
  col += uSpecCol * spec * uSpec;

  // 波峰白浪
  float crest = smoothstep(0.42, 0.92, vH / max(0.25, uAmpRef * uWind)) * (0.30 + 0.7 * smoothstep(0.7, 1.6, uWind));

  // 岸边浪花：随潮汐呼吸的花边
  float wash = vDepth - vH * 0.95;
  float edge = exp(-pow(max(wash, 0.0) / 1.35, 1.35)) * smoothstep(-1.35, -0.1, wash);
  float laceA = fbm2(vW.xz * 0.85 - vec2(uTime * 0.20, uTime * 0.13));
  float laceB = fbm2(vW.xz * 2.35 + vec2(uTime * 0.38, -uTime * 0.21));
  float lace = smoothstep(0.30, 0.72, laceA * 0.7 + laceB * 0.45);
  float swash = exp(-pow((wash - 0.1 - 0.42 * sin(uTime * 0.62 + length(vW.xz) * 0.42)) / 0.34, 2.0));
  float foam = clamp(crest * 0.6 + edge * lace * 0.95 + swash * 0.55 * edge, 0.0, 1.0);
  col = mix(col, uFoamCol, foam * 0.92);

  // 灯塔扫过海面的光带：一条随方位角转的扇形，被碎浪与细波切成断续的反光
  if (uBeamOn > 0.002) {
    vec2 to = vW.xz - uLampPos.xz;
    float d2 = length(to);
    float ang = atan(to.y, to.x) - uBeamA;
    ang = mod(ang + 3.14159265, 6.28318531) - 3.14159265;
    float off = min(abs(ang), abs(abs(ang) - 3.14159265));   // 两束对转的光柱都算进来
    float halfw = 0.062 + 3.2 / max(10.0, d2);        // 远处收敛到锥体的真实张角
    float band = exp(-pow(off / halfw, 2.0));
    band *= exp(-d2 * 0.010);
    band *= smoothstep(4.5, 12.0, d2);               // 塔基本身不刷光
    band *= 0.5 + 0.5 * fbm2(vW.xz * 1.35 + vec2(uTime * 0.5, -uTime * 0.3));
    col += uBeamCol * band * uBeamOn * (0.3 + 1.45 * sparkle) * 0.9;
  }

  float alpha = mix(0.30, 0.955, smoothstep(0.0, 2.9, vDepth));
  alpha = clamp(alpha + foam * 0.6, 0.0, 1.0);

  float fogF = 1.0 - exp(-uFogD * uFogD * vDist * vDist);
  col = mix(col, uFogCol, fogF);

  gl_FragColor = vec4(col, alpha);
}
`;

export function createOcean() {
  const { a, b } = waveUniformArrays();
  const FOAM_DAY = new THREE.Color('#eef7f6');
  const FOAM_NIGHT = new THREE.Color('#5e6f8c');   // 月光下的泡沫：约为夜海面的 4~20 倍，仍能读出浪花
  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: 1 },
    uWaveA: { value: a },
    uWaveB: { value: b },
    uSeaDeep: { value: new THREE.Color('#0d5276') },
    uSeaShallow: { value: new THREE.Color('#39b6bb') },
    uFoamCol: { value: new THREE.Color('#eef7f6') },
    uSpecCol: { value: new THREE.Color('#ffffff') },
    uTop: { value: new THREE.Color('#2f74cc') },
    uHorizon: { value: new THREE.Color('#c8e0f2') },
    uFogCol: { value: new THREE.Color('#b3cfe4') },
    uSunDir: { value: new THREE.Vector3(0.3, 0.6, 0.5) },
    uFogD: { value: 0.004 },
    uSpec: { value: 2.0 },
    uAmpRef: { value: TOTAL_AMP },
    uLampPos: { value: new THREE.Vector3(0, 12.1, 0) },
    uBeamCol: { value: new THREE.Color('#ffd9a4') },
    uBeamA: { value: 0 },
    uBeamOn: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    fog: false,
  });

  const mesh = new THREE.Mesh(buildWaterGeometry(), mat);
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  mesh.name = 'ocean';

  return {
    mesh,
    uniforms,
    update(env, sunDir, time) {
      uniforms.uTime.value = time;
      uniforms.uSeaDeep.value.copy(env.seaDeep);
      uniforms.uSeaShallow.value.copy(env.seaShallow);
      uniforms.uSpecCol.value.copy(env.specCol);
      uniforms.uTop.value.copy(env.top);
      uniforms.uHorizon.value.copy(env.hor);
      uniforms.uFogCol.value.copy(env.fog);
      uniforms.uFogD.value = env.fogD;
      uniforms.uSpec.value = env.spec;
      uniforms.uSunDir.value.copy(sunDir);
      // 泡沫是被天光照亮的白色漫反射面，不是自发光贴图。原先写死 #eef7f6，
      // 深夜的海面亮度只有它的百分之一，岸边那道浪花就像刷了荧光漆，把夜的层次全顶掉了。
      uniforms.uFoamCol.value.copy(FOAM_DAY).lerp(FOAM_NIGHT, nightFactor(env));
    },
    setWind(w) {
      uniforms.uWind.value = w;
    },
    // 灯塔光带：angle 为 atan2(z, x) 世界方位，amount 0..1，位置可省略（塔不会动）
    setBeam(angle, amount, px, pz) {
      uniforms.uBeamA.value = angle;
      uniforms.uBeamOn.value = amount > 0 ? amount : 0;
      if (px !== undefined) {
        uniforms.uLampPos.value.set(px, uniforms.uLampPos.value.y, pz);
      }
    },
  };
}
