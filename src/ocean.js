// 海面：极坐标网格（近处密、远处疏）+ 自定义波浪着色器
// 半透明水体可看清水下沙床，岸边有随波浪呼吸的浪花带。
import * as THREE from 'three';
import { GLSL_NOISE, GLSL_SHAPE } from './islandShape.js';
import { GLSL_WAVES, waveUniformArrays, WAVES } from './waves.js';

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

vec3 skyLike(vec3 d){
  float y = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uHorizon, uTop, pow(y, 0.5));
  float sd = max(dot(normalize(d), uSunDir), 0.0);
  c += uSpecCol * (pow(sd, 60.0) * 0.45 + pow(sd, 8.0) * 0.10);
  return c;
}

void main(){
  vec3 N = normalize(vN);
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

  float alpha = mix(0.30, 0.955, smoothstep(0.0, 2.9, vDepth));
  alpha = clamp(alpha + foam * 0.6, 0.0, 1.0);

  float fogF = 1.0 - exp(-uFogD * uFogD * vDist * vDist);
  col = mix(col, uFogCol, fogF);

  gl_FragColor = vec4(col, alpha);
}
`;

export function createOcean() {
  const { a, b } = waveUniformArrays();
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
    },
    setWind(w) {
      uniforms.uWind.value = w;
    },
  };
}
