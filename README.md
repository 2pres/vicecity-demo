# VICE CITY 兜风 · Sunset Drive

一个单文件网页 3D 驾驶 Demo：GTA6 预告片那种美式阳光海滨城市的黄金时刻日落氛围。开一辆程序化跑车穿梭六大景观区，随时下车走到海边看日落。全部内容由代码程序化生成（含音频），无任何外部素材。

![Beach Boulevard](test/shots/beach.png)

## 运行

在仓库根目录（`E:\Work\2pres`，即本文件夹的上一级）启动已有的静态服务器，然后用 Chrome/Edge 打开：

```
node server.mjs 8765
→ http://127.0.0.1:8765/vicecity/index.html
```

也可以用任意静态服务器托管 `vicecity/` 目录。页面通过 importmap 从 CDN 加载 three.js 0.160（`cdn.jsdelivr.net`），首次打开需要联网。

## 玩法

点击「点击开始」后锁定鼠标指针；`Esc` 释放鼠标；`H` 显示/隐藏帮助。

| 按键 | 作用 |
| --- | --- |
| `W` / `S`（↑ ↓） | 油门 / 刹车·倒车（倒车最快 ~47 km/h） |
| `A` / `D`（← →） | 转向（随速灵敏度，高速更稳） |
| `Space` | 手刹漂移：横向滑移，可反打修正，留渐隐胎痕 |
| `C` | 车内 cockpit 视角 ↔ 车外跟随视角（阻尼跟随） |
| `E` | 下车（第一人称步行）/ 靠近车再按上车 |
| `Shift`（步行时） | 跑步（9 m/s，走 5 m/s） |
| 鼠标 | 指针锁定时自由环视 |
| `R` | 车载 synthwave 电台 开/关 |
| `M` | 总静音 开/关 |
| `F` | 车复位到最近路面 |
| `H` / `Esc` | 帮助 开/关（Esc 关闭帮助或释放鼠标） |

 HUD：数字速度表 + 挡位（N/D/R）+ DRIFT 指示、小地图（路网预渲染 + NPC 点 + 玩家箭头）、进入区域时的地名 toast、驾驶/步行与车内/跟随模式指示。

## 特性

- **六大景观区**（约 2200×1600 单位，海岸在南侧）：① 海滨大道 + 沙滩 + 棕榈树 ② Art Deco 粉彩老街（圆角退台、屋檐霓虹灯带、16 块 canvas 霓虹招牌 OCEAN VIEW / PALMS / SUNSET …）③ 市中心摩天楼群（15–40 层玻璃幕墙，部分亮灯，楼顶天线/停机坪）④ 东侧跨海斜拉桥（桥塔 + 拉索，桥面可驾驶）⑤ 西北山坡盘山路（两处发卡弯 + 护栏 + 螺旋上坡到 104 m 山顶观景台）⑥ 游艇码头（栈桥、12 艘程序化游艇随浪起伏、滨海木栈道）
- **街机驾驶手感**：0–100 km/h ≈ 2.6 s，极速 ≈ 200 km/h；手刹漂移；车身侧倾/俯仰、坡面姿态、车轮滚动/转向动画、高速镜头微震
- **碰撞**：建筑/道具 AABB + 圆列表，三圆近似车体，推出 + 减速，永不翻车或卡死；海面/世界边界为隐形墙；`F` 复位
- **默认车内视角**：仪表盘、随转向转动的方向盘、带实时速度/转速仪表盘、座椅、门板、A 柱、后视镜、可见引擎盖
- **城市生态**：28 辆 NPC 车沿车道 waypoint 图行驶（含海滨大道与跨海大桥，车头间距减速、为玩家让车、发光车灯），52 个行人人沿人行道/海滨步道/栈桥行走（摆腿摆臂、粉彩衣着）
- **黄金时刻渲染**：ACESFilmic、渐变天空穹顶（深蓝紫→粉→橙金）+ 低角度太阳盘与光晕、暖色平行光拉长影子（PCFSoft，阴影相机跟随玩家）、暖粉紫雾、自定义海面 shader（深蓝紫 + 朝太阳的橙色高光带 + 顶点波浪）、UnrealBloom（霓虹/路灯/车灯发光）
- **全程序化音频**（WebAudio，无外部素材）：引擎声浪随转速变调（怠速 80 Hz → 红线 300 Hz），100 BPM synthwave 电台（kick/snare/hat/bassline/琶音/垫底和弦 + 延迟），海浪环境声（离海越近越响），R/M 控制
- **调试/验收 API** `window.__demo`：`ready / version / errors / state() / npcs() / setThrottle / setSteer / setHandbrake / pressKey('c'|'e'|'r'|'m'|'h'|'f') / teleport(x,z,h) / view('beach'|'oldtown'|'downtown'|'bridge'|'hilltop'|'marina'|'cockpit'|'chase'|'walkbeach')`

## 截图（headless SwiftShader，软件渲染质量档）

| 海滨大道 | Art Deco 老街 | 市中心 |
| --- | --- | --- |
| ![](test/shots/beach.png) | ![](test/shots/oldtown.png) | ![](test/shots/downtown.png) |
| **跨海大桥** | **山顶观景台** | **游艇码头** |
| ![](test/shots/bridge.png) | ![](test/shots/hilltop.png) | ![](test/shots/marina.png) |
| **车内 cockpit** | **步行到海边** | **漂移** |
| ![](test/shots/cockpit.png) | ![](test/shots/walkbeach.png) | ![](test/shots/drift.png) |

## 测试台 `test/`

```
cd vicecity/test
npm.cmd install            # puppeteer-core（沙箱内需 npm_config_cache 指向工作区）
node sim.mjs               # Node 物理布局仿真（提取 index.html 纯逻辑层）：43 项
node capture.mjs           # 浏览器全量自测：35 项 → report.json + shots/*.png
node headful.mjs           # 有头冒烟（需要 9334 DevTools 端口）→ shots/headful*.png
```

Windows DSH 沙箱内无法启动 Chrome（命名管道被禁，Chromium 无法创建 Mojo 通道），`lib.mjs` 会优先连接已在沙箱外启动的 DevTools 端点（默认 `http://127.0.0.1:9333`，9222 在本机被其它进程占用）；没有端点时才尝试自行启动 Chrome。Chrome 启动参数：

```
chrome.exe --headless=new --enable-unsafe-swiftshader --use-angle=swiftshader --no-sandbox --disable-dev-shm-usage
           --autoplay-policy=no-user-gesture-required --ignore-gpu-blocklist --window-size=1280,720
           --remote-debugging-port=9333 --user-data-dir=E:\Work\2pres\vicecity\test\.chrome-headless about:blank
```

## 性能与质量档

- 真实 GPU：half-float HDR 后处理 + 4×MSAA + UnrealBloomPass(threshold 0.85, strength 0.55, radius 0.4) + OutputPass，PCFSoft 2048 阴影，InstancedMesh，天空环境贴图（车漆/玻璃/镀铬反射）。
- 有头 Chrome（Intel Graphics / D3D11，GPU 档）实测：首帧 ~1.7 s、62 fps（垂直同步上限）、drawCalls 156、triangles 492 k、无 console 错误 —— 见 `test/shots/headful.png`、`test/shots/headful-cockpit.png`、`test/headful-report.json`。
- 软件渲染器（检测到 SwiftShader/llvmpipe）：同样的场景内容，但改用 LDR 单 pass glow+ACES 合成、0.42 内部分辨率由浏览器放大、静态道具合并为单 mesh、BasicShadowMap 768、无环境贴图。SwiftShader 下每个 FBO pass 有 ~10 ms 固定开销且 instancing 极慢，这是达到 ≥15 fps 的必要条件；fps 仍随宿主 CPU 负载波动（负载 30% 时 20–25 fps，90% 时 15–21 fps）。
- 预算（任一 preset 视角）：drawCalls ≤ 151、triangles ≤ 178 k（软件档）/ GPU 档约 200 calls / 650 k tris，均远低于 450 / 1.6M。

![headful GPU tier](test/shots/headful.png)

## 文件

- `index.html` — 全部游戏代码（纯逻辑层 / 渲染层 / 应用层三段，纯逻辑层可在 Node 中独立仿真）
- `test/capture.mjs`、`test/report.json`、`test/shots/` — 自测脚本与结果
- `test/sim.mjs`、`test/sim-report.json` — 无浏览器的物理/布局仿真
