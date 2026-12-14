// 12-14 rain.fogMul 1.85→1.2 的 16.5h 前后对照（用户投诉场景：wide 16.5h 雨天 c4 226 vs 晴 440）。
// old()：把修复前的白天雾浓度运行时改回 1.85 再跑矩阵——state.weather 是 WEATHER[key] 的共享引用，
//        setWeather('rain') 之后改 fogMul 即改表本体，run() 每格重绑同一对象，改动对全部雨格生效。
// now()：不动表（文件里已是 1.2），跑同一组格子。clear 格两者应完全一致，可当一致性哨兵。
// 夜档不受影响（fogMulNight 单独混合），此对照只看白天时段。
export async function old() {
  const h = window.__haiyu;
  if (!h) return { ok: false, error: 'no __haiyu' };
  h.setWeather('rain');
  h.state.weather.fogMul = 1.85; // 修复前的白天雾浓度
  const m = await import('/tools/matrix.mjs');
  return m.run({ views: ['wide', 'cabin', 'dock'], hours: [16.5], wx: ['clear', 'rain'], quality: 'high', time: 12.5, cols: 3, cw: 300 });
}

export async function now() {
  const m = await import('/tools/matrix.mjs');
  return m.run({ views: ['wide', 'cabin', 'dock'], hours: [16.5], wx: ['clear', 'rain'], quality: 'high', time: 12.5, cols: 3, cw: 300 });
}