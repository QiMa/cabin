// 截图定位器：给一个机位预设，把游戏摆到那个画面，再由 shot.mjs 拍照。
// 用法： node tools/shot.mjs "http://127.0.0.1:5173/#at=dock-dusk" out.png 2600 "import('/tools/photo.mjs').then(m=>m.go())"
import { LAYOUT, groundHeight } from '../src/islandShape.js';

const SHOTS = {
  'cabin-day': { p: [1.2, 20.5], deck: 1, look: [-1.5, 4.5], hour: 9.4, wx: 'clear', pit: -0.045, d: 17.0, pose: 'lift' },
  'beach-dawn': { boat: [-7.0, 27.0], look: [0.0, 7.0], hour: 6.9, wx: 'clear', pit: 0.05, d: 13.5, expMul: 1.14 },
  'dock-dusk': { p: [0.5, 19.6], deck: 1, look: [-9.0, 9.5], hour: 18.6, wx: 'clear', pit: -0.01, d: 9.5, pose: 'cast' },
  'fire-night': { p: [-6.5, 12.4], look: [-14.0, 16.0], hour: 21.4, wx: 'clear', pit: 0.06, d: 9.5, pose: 'sit', fire: 1.35 },
  'storm-peak': { p: [0.5, 22.0], deck: 1, look: [4.6, 6.0], hour: 23.4, wx: 'storm', storm: 1, pit: 0.0, d: 10.5, pose: 'idle', lamp: 1, expMul: 1.18 },
  'sea-boat': { boat: [-7.0, 27.0], look: [0.0, 7.0], hour: 12.4, wx: 'cloudy', pit: 0.04, d: 13.5 },
  // 夜景基线：同一机位换到入夜、灯塔点亮，用来判断夜色与光束的读感
  'night-lamp': { boat: [-7.0, 27.0], look: [0.0, 7.0], hour: 21.2, wx: 'clear', pit: 0.03, d: 13.5, lamp: 1 },
  // 破晓前最后一蓝：海上无陆地遮挡，用来验证海面高光与天光过渡
  'sea-dawnblue': { boat: [-7.0, 27.0], look: [0.0, 7.0], hour: 6.2, wx: 'clear', pit: 0.03, d: 13.5 },
  'reef-cloudy': { p: [7.5, 12.6], look: [-2.0, 15.0], hour: 15.2, wx: 'cloudy', pit: 0.02, d: 11.5, pose: 'reel' },
  'ui-title': { screen: 'title' },
  'ui-help': { p: [2.0, 10.0], hour: 10.0, wx: 'clear', d: 9.0, screen: 'help' },
  'ui-shop': { p: [LAYOUT.dock.x + 1.6, LAYOUT.dock.z0 + 2.4], hour: 16.0, wx: 'clear', d: 7.5, deck: 1, screen: 'shop' },
};

export function go() {
  const h = window.__haiyu;
  const q = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
  const name = q.get('at') || 'cabin-day';
  const s = SHOTS[name];
  if (!s) return { ok: false, why: 'no preset ' + name, have: Object.keys(SHOTS) };

  const g = h.game;
  const S = h.state;
  const G = g.G;
  const P = g.player;
  g.start(true);

  const num = (k, def) => (q.has(k) ? parseFloat(q.get(k)) : def);
  const hour = num('h', s.hour === undefined ? 12 : s.hour);
  const wx = q.get('wx') || s.wx || 'clear';
  S.hour = hour;
  if (h.setHour) h.setHour(hour);
  h.setWeather(wx);

  // 拍照用的曝光补偿：main.js 每帧都会重写 toneMappingExposure，
  // 所以把它换成一个会自动乘系数的 setter，而不是试着去覆盖那一帧的值。
  if (s.expMul && s.expMul !== 1) {
    let ev = h.renderer.toneMappingExposure;
    Object.defineProperty(h.renderer, 'toneMappingExposure', {
      configurable: true,
      get() { return ev; },
      set(x) { ev = x * s.expMul; },
    });
  }

  G.hp = 100;
  G.warm = 100;
  G.wood = Math.max(G.wood, 14);
  G.coins = Math.max(G.coins, 140);
  G.storm = s.storm || 0;
  G.fire = s.fire === undefined ? 0.7 : s.fire;
  if (s.lamp) { G.lampOn = true; G.fuel = 100; }
  S.wind = s.storm ? 1.9 : S.wind;

  const anchor = s.boat ? s.boat
    : s.p ? s.p
      : s.peak ? [g.world.peak.x + s.peak[0], g.world.peak.z + s.peak[1]]
        : [LAYOUT.cabin.x, LAYOUT.cabin.z + 4];
  const yaw = s.yaw !== undefined ? s.yaw
    : Math.atan2(-(s.look[0] - anchor[0]), -(s.look[1] - anchor[1]));

  if (s.boat) {
    g.vessel.pos.set(s.boat[0], 0, s.boat[1]);
    g.vessel.speed = 0;
    g.vessel.heading = Math.atan2(s.look[0] - s.boat[0], s.look[1] - s.boat[1]);
    P.boardBoat(g.vessel);
    P.pos.set(g.vessel.pos.x, g.vessel.pos.y, g.vessel.pos.z);
  } else {
    const x = anchor[0];
    const z = anchor[1];
    P.teleport(x, z, Math.PI - yaw);
    const D = LAYOUT.dock;
    const onDeck = s.deck && Math.abs(x - D.x) <= D.width * 0.5 + 0.35 && z >= D.z0 - 0.4 && z <= D.z1 + 0.9;
    P.pos.y = onDeck ? D.deckY + 0.06 : Math.max(groundHeight(x, z), 0);
    if (s.pose) P.setBusy(s.pose, 600);
  }

  g.rig.yaw = yaw;
  g.rig.pitch = s.pit === undefined ? 0.12 : s.pit;
  const d = s.d === undefined ? 10.5 : s.d;
  if (g.rig.setDistance) {
    // 玩法里每帧都会自己拉一次距离，拍照时把上下限锁死才说了算
    g.rig.distMin = d;
    g.rig.distMax = d;
    g.rig.setDistance(d);
  } else g.rig.dist = d;
  g.rig.snap(P.pos);

  if (s.screen === 'shop') {
    g.input.setEnabled(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
  } else if (s.screen && s.screen !== 'none') {
    g.U.show(s.screen);
  }

  const base = {
    ok: true, at: name, hour: +S.hour.toFixed(2), wx: S.weatherKey, storm: +G.storm.toFixed(2),
    mode: g.mode, screen: s.screen || '-', pose: P.pose,
    pos: [+P.pos.x.toFixed(1), +P.pos.y.toFixed(1), +P.pos.z.toFixed(1)],
    yaw: +g.rig.yaw.toFixed(2), fire: +G.fire.toFixed(2), lamp: !!G.lampOn,
  };
  // 等一两帧再回报真实机位：遮挡收缩会把镜头拉近，光看预设发现不了
  return new Promise((res) => setTimeout(() => {
    const c = h.camera;
    res(Object.assign(base, {
      cam: [+c.position.x.toFixed(1), +c.position.y.toFixed(1), +c.position.z.toFixed(1)],
      camDist: +Math.hypot(c.position.x - P.pos.x, c.position.y - P.pos.y - 1.3, c.position.z - P.pos.z).toFixed(2),
      yaw2: +g.rig.yaw.toFixed(2), pit2: +g.rig.pitch.toFixed(2), want: +g.rig.dist.toFixed(2),
      pose2: P.pose, mode2: P.mode, pos2: [+P.pos.x.toFixed(1), +P.pos.y.toFixed(1), +P.pos.z.toFixed(1)],
    }));
  }, 1200));
}
