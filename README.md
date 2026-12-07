# 海屿·小屋 · Haiyu Xiaowu

一个纯前端、零资源文件的低多边形海岛小屋场景：全部几何体、贴图、动画都由代码在运行时生成，只有一个依赖 —— [three.js](https://threejs.org/)。

包含完整的昼夜循环、三种天气、程序化海洋、篝火与灯火、以及五个预设机位。

| 小屋黄昏 | 全岛黄昏 |
| --- | --- |
| ![小屋黄昏](gallery/01-cabin-dusk.png) | ![全岛黄昏](gallery/02-island-dusk.png) |
| **清晨日出** | **正午** |
| ![清晨](gallery/03-dawn.png) | ![正午](gallery/04-noon.png) |
| **夜晚** | **雨天** |
| ![夜晚](gallery/05-night.png) | ![雨天](gallery/06-rain.png) |
| **阴天** | **俯视** |
| ![阴天](gallery/07-cloudy.png) | ![俯视](gallery/08-top.png) |

## 运行

```bash
npm install
npm start          # http://127.0.0.1:5173/
```

`server.mjs` 是一个零依赖的静态服务器（`importmap` 直接指向 `node_modules/three`，所以 `npm install` 是必需的）。
想用 Vite 也可以：`npx vite`，或 `npx vite build` 产出 `dist/`。

## 交互

页面内的 HUD 提供：

- **时间**：滑块拖动到任意时刻，或按播放让整天流动起来；
- **天气**：晴 / 阴 / 雨，会实时改变光照、云量、雾密度、海面高光与色调；
- **风力**：控制树丛与草丛的摆动幅度；
- **辉光**：开关 `UnrealBloomPass`；
- **机位**：`wide` 全景 / `cabin` 小屋近景 / `dock` 栈桥 / `fire` 篝火 / `top` 俯视，带补间过渡；
- 鼠标：拖拽环绕、滚轮推拉、右键平移。

## 技术要点

- **程序化海洋**：解析波形求法线的自定义 shader，菲涅尔反射天空/地平线颜色，因此海面颜色随时间与天气自动变化，近岸还有浅水变色。
- **环境关键帧系统**（`src/env.js`）：一天里 10 个关键帧（凌晨 → 日出 → 上午 → 正午 → 下午 → 日落 → 暮光 → 夜晚）插值出太阳角度、各色光照强度、雾、曝光、辉光、海面深浅色、云色等 24 个场量，所有模块共用一份采样结果。
- **天气分级**：在环境采样之上再叠一层乘法/插值分级（`src/main.js` 的 `WEATHER` 表），雨天会把天空、海面、云一起推向冷灰并加浓雾、压低曝光。
- **受控补光**：一盏 `distance`/`decay` 限定范围的点光模拟海面反弹天光，强度按太阳高度角调度，只在低角度阳光时把背光面抬起来，正午与深夜自动归零。
- **材质与贴图**：木板、屋顶、石块都是 Canvas 2D 现场画出来的程序化贴图；植被用 `InstancedMesh` + `instanceColor`，摆动通过顶点位移实现，几万个实例一次 draw call。
- **后期**：ACES 色调映射 + `UnrealBloomPass`，曝光随环境关键帧与天气变化。

## 目录

```
index.html        入口与 HUD 容器（importmap 在此）
server.mjs        零依赖静态服务器
src/
  main.js         场景装配、渲染循环、光照与天气分级、调试 API
  env.js          昼夜环境关键帧
  island.js       海岛几何与地形起伏    islandShape.js 轮廓与高度场
  ocean.js        程序化海洋 shader     waves.js 波形函数
  sky.js          天空穹顶与星空
  cabin.js        小屋（木/石/屋顶程序化贴图、窗光、烟囱）
  props.js        栈桥、小船、浮标、灯塔、篝火等道具
  vegetation.js   树与草丛实例化
  fx.js           雨、炊烟、云、篝火闪烁光
  textures.js     通用贴图工具          materials.js 共享材质
  noise.js        噪声函数              hud.js 界面逻辑
tools/
  shot.mjs        无头 Chrome 截图（CDP），可注入 JS
  peek.py         像素级 QA：亮度分布 / 分区采样
gallery/          成品截图
```

## 调试 API

场景在 `window.__haiyu` 上暴露了调试入口，方便在控制台或脚本里驱动：

```js
__haiyu.setHour(17.6)          // 切到任意时刻
__haiyu.setWeather('rain')     // clear | cloudy | rain
__haiyu.setView('cabin')       // wide | cabin | dock | fire | top
__haiyu.probe()                // 各物体的屏幕矩形与世界高度
__haiyu.ray(samples)           // 按 UV 取样：命中的物体、材质、法线·光照
__haiyu.scene / camera / renderer / composer / controls / ocean / sky / fx
```

`tools/shot.mjs` + `tools/peek.py` 是配套的验证链路：前者在无头 Chrome 里注入上面的 API 后截图，后者把 PNG 拆成分区亮度与色相统计，用来判断过曝、死黑与天气之间的可测量差异。

## 许可

仅用于学习与演示。
