// 天空穹顶：渐变 + 太阳 / 月亮 + 星空 + 地平线雾融合
import * as THREE from 'three';
import { GLSL_NOISE } from './islandShape.js';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uFog;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uStar;
uniform float uTime;
uniform float uHaze;
uniform float uNight;

${GLSL_NOISE}

float hash31(vec3 p){
  p = fract(p * 0.3183099 + vec3(0.11, 0.27, 0.43));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float starLayer(vec3 d, float scale, float t){
  vec3 p = d * scale;
  vec3 id = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash31(id);
  float exists = step(0.974, h);
  vec3 off = vec3(hash31(id + 11.1), hash31(id + 27.7), hash31(id + 41.3)) - 0.5;
  float dd = length(f - off * 0.68);
  float tw = 0.5 + 0.5 * sin(t * 1.9 + h * 120.0);
  return exists * smoothstep(0.085, 0.0, dd) * (0.45 + 0.75 * tw);
}

float moonCraters(vec2 uv){
  float c = 1.0;
  c *= 1.0 - 0.5 * smoothstep(0.10, 0.03, length(uv - vec2(0.22, 0.3)));
  c *= 1.0 - 0.42 * smoothstep(0.08, 0.02, length(uv + vec2(0.28, -0.12)));
  c *= 1.0 - 0.3 * smoothstep(0.07, 0.02, length(uv - vec2(-0.05, -0.4)));
  return c;
}

// 银河：沿一条大圆铺开的尘埃带，内部再叠暗尘带制造断层
float milkyWay(vec3 d, float t){
  vec3 axis = normalize(vec3(0.38, 0.34, -0.86));
  float band = clamp(1.0 - abs(dot(d, axis)), 0.0, 1.0);
  band = pow(band, 22.0);
  vec2 uv = vec2(atan(d.z, d.x) * 2.6, d.y * 5.0) + vec2(t * 0.004, 0.0);
  float dust = 0.45 + 0.55 * fbm2(uv * 2.4);
  float lanes = 0.35 + 0.65 * smoothstep(0.28, 0.62, fbm2(uv * 5.1 + 7.3));
  return band * dust * lanes;
}

void main(){
  vec3 d = normalize(vDir);
  float up = clamp(d.y, 0.0, 1.0);

  // 基础渐变（风格化：贴海一条窄雾带，往上迅速转饱和）
  vec3 col = mix(uHorizon, uTop, pow(up, 0.16));
  // 低空薄雾
  col = mix(col, uHorizon, exp(-max(d.y, 0.0) * 13.0) * 0.26 * uHaze);

  float sd = dot(d, uSunDir);

  // 星空（只在上半球，靠地平线淡出）
  float starMask = smoothstep(-0.02, 0.28, d.y);
  float stars = starLayer(d, 260.0, uTime) + starLayer(d, 130.0, uTime * 0.7) * 0.7
    + starLayer(d, 430.0, uTime * 0.35) * 0.4 * uNight;
  col += vec3(0.85, 0.9, 1.0) * stars * uStar * starMask;

  // 银河（只在夜里、且星星已浮现时出现）
  float mw = milkyWay(d, uTime) * uNight * uStar * smoothstep(0.0, 0.22, d.y);
  col += mix(vec3(0.26, 0.34, 0.58), vec3(0.60, 0.56, 0.70), mw) * mw * 0.55;

  // 太阳
  float above = smoothstep(-0.06, 0.06, uSunDir.y);
  float disc = smoothstep(0.99965, 0.99982, sd);
  float halo = pow(max(sd, 0.0), 220.0) * 0.55 + pow(max(sd, 0.0), 14.0) * 0.22 + pow(max(sd, 0.0), 3.0) * 0.09;
  col += uSunCol * (disc * 3.4 + halo) * (0.25 + above);

  // 月亮（与太阳相反方向）
  vec3 mDir = -uSunDir;
  float md = dot(d, mDir);
  float moonUp = smoothstep(-0.05, 0.12, mDir.y);
  float mDisc = smoothstep(0.99946, 0.99962, md);
  // 以月亮为极点的切平面坐标，让陨坑真正落在月面上
  vec3 mUp = normalize(mix(vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), step(0.95, abs(mDir.y))));
  vec3 mT = normalize(cross(mUp, mDir));
  vec3 mB = cross(mDir, mT);
  vec2 muv = vec2(dot(d, mT), dot(d, mB)) / 0.033;
  vec3 moonCol = vec3(0.92, 0.94, 1.0);
  col += moonCol * mDisc * 2.3 * moonCraters(muv) * moonUp;
  col += moonCol * pow(max(md, 0.0), 900.0) * 0.5 * moonUp;
  col += moonCol * pow(max(md, 0.0), 26.0) * 0.06 * moonUp * uStar;

  // 夜气辉：地平线上方一层极淡冷光，把夜空和雾接起来
  col += vec3(0.05, 0.09, 0.15) * uNight * uStar * exp(-max(d.y, 0.0) * 7.0) * 0.6;

  // 地平线与雾完全融合，避免出现海天交界断层
  float toFog = smoothstep(0.14, -0.06, d.y);
  col = mix(col, uFog, toFog * 0.92);

  // 轻微抖动，消除色带
  float dither = (hash21(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col + dither, 1.0);
}
`;

export function createSky() {
  const geo = new THREE.SphereGeometry(1200, 48, 32);
  const uniforms = {
    uTop: { value: new THREE.Color('#2f74cc') },
    uHorizon: { value: new THREE.Color('#c8e0f2') },
    uFog: { value: new THREE.Color('#b3cfe4') },
    uSunDir: { value: new THREE.Vector3(0.3, 0.6, 0.5) },
    uSunCol: { value: new THREE.Color('#fff6e6') },
    uStar: { value: 0 },
    uTime: { value: 0 },
    uHaze: { value: 1 },
    uNight: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  return {
    mesh,
    uniforms,
    update(env, sunDir, time, haze = 1) {
      uniforms.uTop.value.copy(env.top);
      uniforms.uHorizon.value.copy(env.hor);
      uniforms.uFog.value.copy(env.fog);
      uniforms.uSunCol.value.copy(env.lightCol);
      uniforms.uSunDir.value.copy(sunDir);
      uniforms.uStar.value = env.star;
      uniforms.uTime.value = time;
      uniforms.uHaze.value = haze;
      uniforms.uNight.value = env.glow;
    },
  };
}
