// 带风摆的材质工具（草、花、灌木、棕榈叶共用）
import * as THREE from 'three';

export const windUniforms = {
  uTime: { value: 0 },
  uWindStrength: { value: 1 },
  uWindDir: { value: new THREE.Vector2(0.86, 0.5) },
};

/**
 * 给 MeshStandardMaterial 打补丁：按世界坐标相位 + 局部高度做摆动。
 * instanced 与普通网格通用（借助 three 自动注入的 USE_INSTANCING）。
 */
export function windMaterial(color, opts = {}) {
  const {
    sway = 0.14,
    stiffness = 1.0,
    instanced = false,
    flatShading = false,
    roughness = 0.95,
    metalness = 0,
    map = null,
    side = THREE.FrontSide,
    vertexColors = false,
    emissive = null,
    refH = 1.0,
  } = opts;

  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    map,
    side,
    flatShading,
    vertexColors,
    emissive: emissive || 0x000000,
  });
  mat.customProgramCacheKey = () =>
    `wind-${sway}-${stiffness}-${refH}-${instanced ? 'i' : 'm'}-${side}-${flatShading ? 'f' : 's'}`;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.uniforms.uWindDir = windUniforms.uWindDir;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec2 uWindDir;
        #define WIND_SWAY ${sway.toFixed(3)}
        #define WIND_STIFF ${stiffness.toFixed(3)}
        #define WIND_REF ${refH.toFixed(3)}
        float windPhase(vec3 p){
          return uTime * 1.35 + p.x * 0.42 + p.z * 0.31 + sin(p.x * 0.11) * 2.0;
        }`
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 wOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          #else
            vec3 wOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          #endif
          float bend = pow(clamp(transformed.y, 0.0, WIND_REF) / WIND_REF, WIND_STIFF);
          float ph = windPhase(wOrigin);
          float s1 = sin(ph);
          float s2 = sin(ph * 2.13 + 1.7);
          float amp = (s1 * 0.8 + s2 * 0.3) * WIND_SWAY * uWindStrength;
          transformed.x += uWindDir.x * amp * bend;
          transformed.z += uWindDir.y * amp * bend;
          transformed.y -= abs(amp) * bend * 0.28;
        }`
      );
  };
  return mat;
}
