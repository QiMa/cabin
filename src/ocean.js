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
uniform float uNight;
uniform float uFTSpread;
uniform float uFTScale;
uniform vec3 uFTChroma;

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

  // 波峰白浪。crest 是波高的平滑函数，同一条波带上的波峰会一起发白（白天那条塑料白带）。
  // 试过在这里乘一层噪声把波峰打碎成颗粒：白天不受影响，夜里也确实是泡沫主导海面——
  // 把 uFoamCol 强制成黑，海面亮度掉 55%、相邻像素梯度掉 3.4 倍。但噪声本身换不回颗粒感：
  // 同相位扫描 10 组（scale 2.15~22 × amp 0.4/0.7），最好的也只把 g1 抬 11%、g8 抬 1%，
  // 而奶白改前到改后是 2.216 → 1.329（-40%）。增益全落在 1 像素抖动上，再往上就是闪烁。
  // 夜间海面的层次由 uFoamCol 决定，想再抬只能重新提亮泡沫，那正是「荧光漆」的成因，不再动。
  float crest = smoothstep(0.42, 0.92, vH / max(0.25, uAmpRef * uWind)) * (0.30 + 0.7 * smoothstep(0.7, 1.6, uWind));

  // 岸边浪花：随潮汐呼吸的花边
  float wash = vDepth - vH * 0.95;
  float edge = exp(-pow(max(wash, 0.0) / 1.35, 1.35)) * smoothstep(-1.35, -0.1, wash);
  float laceA = fbm2(vW.xz * 0.85 - vec2(uTime * 0.20, uTime * 0.13));
  float laceB = fbm2(vW.xz * 2.35 + vec2(uTime * 0.38, -uTime * 0.21));
  float lace = smoothstep(0.30, 0.72, laceA * 0.7 + laceB * 0.45);
  float swash = exp(-pow((wash - 0.1 - 0.42 * sin(uTime * 0.62 + length(vW.xz) * 0.42)) / 0.34, 2.0));
  float foam = clamp(crest * 0.6 + edge * lace * 0.95 + swash * 0.55 * edge, 0.0, 1.0);
  // 夜间泡沫只动色相，不动亮度（试过给亮度分档，量完撤了，见下）。
  // 试过按「离岸远近」把亮度重新铺开——外海碎白压暗、贴岸浪沫提亮，物理上很像样，
  // 九组配对扫下来还是不成立，原因不是参数没调对，是面积权重站在对面：
  //   off=0.5/on=1.5  seaMean +0.05  dark +0.74  seaSpread +1.57  grad 1.011
  //   off=1.0/on=1.0  seaMean -0.48  dark +2.11  seaSpread +0.67  grad 0.982
  //   off=1.0/on=0.0  seaMean -0.90  dark +2.54  seaSpread -1.18  grad 0.957
  // 深水占了海面的绝大部分，offshore 一压暗就把整片海面拖下去，dark 立刻涨（夜里最暗那格
  // 58.06，门槛 62，余量只有 3.94）。想把均值拉回来就得把贴岸那一端抬得很高，而「贴岸一条
  // 高亮白边」正是荧光漆本身。最好的均值中性点只把 seaSpread 撑开 1.57——基准是 40~90，
  // 也就是 2~4%，肉眼看不见。所以：亮度不动，只拆色相。
  // 这一条是真的有增益：上一轮实测 c4 237→271（+34）而 mean 和 dark 都不动，
  // 顺手把「夜面唯一单色」那条已知遗留拆掉。DEV 是等亮度的，但「等亮度」必须对
  // 当前这个泡沫色算，不是对白色算——见 uFTChroma 的推导。
  vec3 foamCol = uFoamCol;
  if (uNight > 0.002) {
    // 与 foam 去相关的高频噪声：crest 决定哪里发白，这层决定那片白偏暖还是偏冷，
    // 两者不同相，波峰就不会整条一起变白。
    float n = fbm2(vW.xz * uFTScale + vec2(uTime * 0.07, -uTime * 0.055)) / 0.9375;
    foamCol = uFoamCol * (1.0 + uFTSpread * (n - 0.5) * uFTChroma);
  }
  col = mix(col, foamCol, foam * 0.92);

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
    uNight: { value: 0 },
    // 4 是扫出来的上限，不是调出来的手感：乘子 = 1 ± spread*0.5*0.400，
    // spread>5 会把 R/B 打成负数、被截成青绿色偏——c4 到 8 还在涨（+58）但那是伪影不是增益。
    // spread=4 实测 c4 +33.7、grad 1.004 / g16 1.001、seaMean +0.03、dark -0.11，六格全绿。
    uFTSpread: { value: 4 },
    // 0.85 是扫出来的：>=1.7 完全惰性（一个 fbm2 胞元只有 0.6 世界单位，落在亚像素），
    // <=0.4 会把 g4/g8/g16 拉平（低频调制稀释了原有结构）。
    uFTScale: { value: 0.85 },
    // R/B 固定 ±0.400，G 在 setEnv 里按当前 uFoamCol 反解，使色度轴对「这个颜色」等亮度。
    // 常量向量写死成 vec3(0.4,-0.078,-0.4) 是错的：0.2126*0.4+0.7152*(-0.078)+0.0722*(-0.4)
    // = +0.0004 只对 (1,1,1) 消掉，乘子实际作用在线性 uFoamCol 上，真实权重是
    // Σ wᵢ·foamColᵢ·cᵢ。对 #5e6f8c（0.11193/0.15896/0.26225）算出来是 -0.006923，
    // = 泡沫自身亮度 0.15642 的 -4.43%，spread=4 时带出 ±8.9% 的峰值亮度摆动。
    // 均值确实守住了（(n-0.5) 均值≈0，实测 seaMean +0.08），但那是均值中性不是逐点等亮度——
    // 噪声波谷压暗、波峰提亮，等价于偷偷给夜间海面加了对比度。
    uFTChroma: { value: new THREE.Vector3(0.4, 0, -0.4) },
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
      const night = nightFactor(env);
      uniforms.uFoamCol.value.copy(FOAM_DAY).lerp(FOAM_NIGHT, night);
      uniforms.uNight.value = night;

      // 色度轴的 G 必须对「当前这个泡沫色」等亮度，不能对白色算。
      // 乘子作用在线性 uFoamCol 上（THREE.ColorManagement 已把 sRGB 转进工作空间），
      // 逐点亮度变化 = Σ wᵢ·foamColᵢ·cᵢ·spread·(n-0.5)，要它不偏亮度就令点积为 0：
      //   wR·fR·cR + wG·fG·cG + wB·fB·cB = 0   →  cG = -(wR·fR·cR + wB·fB·cB)/(wG·fG)
      // 对 #5e6f8c 解出 cG = -0.01711，比原先写死的 -0.078 小 4.6 倍。
      // 每次 setEnv 重解是因为 uFoamCol 随夜因子连续插值，白天到深夜颜色一直在走，
      // 写死任何一个数都会在插值途中失准。fG 退化（接近黑）时点积本来就无关紧要，钳住防爆。
      const f = uniforms.uFoamCol.value;
      const cR = 0.4, cB = -0.4;
      const g = (0.2126 * f.r * cR + 0.0722 * f.b * cB) / (0.7152 * Math.max(f.g, 1e-4));
      uniforms.uFTChroma.value.set(cR, -Math.min(Math.max(g, -1), 1), cB);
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
