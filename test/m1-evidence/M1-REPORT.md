# Vice City v2-M1 执行报告 — 电影级视觉栈 + 性能护栏

> 范围：仅视觉/渲染/性能（SL-VIS-01..08、SL-PER-01..06 / 差距项 D01–D05、D25）。未改 UI 系统、任务、音频逻辑；`__demo.version` 仍为 `'1.0.0'`。
> 环境：Windows，Chrome Headless Shell `chromium_headless_shell-1248`；GPU 档 `--use-angle=d3d11`（ANGLE Intel Graphics D3D11），软件档 `--use-angle=swiftshader`。1280×720。
> 所有测试均用 `vicecity/test/lib.mjs` 的 `startChrome` 自启 headless-shell；输入全部为 `domClick` / `domKey` / `__demo` API；未使用全量 Chrome、未用 CDP Input。

## 1. 改动文件

- `vicecity/index.html`（唯一产品文件；约 2900 行）
- 新增测试（不依赖外部包，仅复用 `test/lib.mjs` / `test/node_modules`）：
  - `test/m1_shots.mjs` — 自启 headless-shell 抓取任意 `__demo.view()` 截图 + `state()` + 错误
  - `test/m1_verify.mjs` — V3 四档画质/自适应分辨率、V4 巡航 20 s + 漂移 3 s 性能包络、V6 后处理回退、V2 漂移烟截图
  - `test/m1_perf_soft.mjs` — 启动软件档 headless-shell(9333) 并对只读的 `%TEMP%\vc-verify\test12_perf.mjs` 运行 1×presets + 3×attempts，保存原始输出
- 新增证据：`test/m1-evidence/*`（JSON/文本日志/本报告）、`test/shots/m1-gpu-*.png`、`test/shots/m1-soft-*.png`、`test/shots/v151-baseline-*.png`（M1 前基线参考图）
- **未修改/未提交并行会话文件**：`README.md`、`test/capture.mjs`、`test/lib.mjs`、`test/skid.mjs`、`test/gpu.mjs`、`test/v15.mjs` 等全部保持原样（工作树里它们仍有他人未提交改动）。**`capture.mjs` 没有任何 intentional 阈值调整，37 项原阈值全部通过。**

## 2. 方案摘要（每项一句）

1. **天空与光照**：GPU 档为解析 shader 天空穹顶（`sfbm` 4-octave fbm 透视云层：太阳侧暖金/背光紫罗兰云底 + Mie 光晕 + HDR 日盘，云层随时间缓慢漂移），软件档把同一模型烘焙进 768×384 等距柱状贴图；同一云天空经 `PMREMGenerator` 预滤波为 `scene.environment`，驱动车漆/玻璃/镀铬/湿沥青/幕墙反射；低角度暖阳（`0xffb46e` 2.35）+ 冷紫补光 + PCFSoft 2048 长影，暗角/亮点由曝光与色调映射肩部处理。
2. **海面**：顶点级 Gerstner 风波（3 组方向涌浪 + 水平挤压、200×200 海面网格），片元 4 层滚动程序法线纹理（GPU）/解析短波（软件档 `WATER_LITE`）；Fresnel 混合解析天空反射 + 太阳高光“日光路”（s^6/s^24/s^140/s^520 四段）；岸线泡沫为解析模型（海滩冲浪带波动上冲 + 回卷泡沫线、海湾岛椭圆环、游艇码头扰动）；近岸/陆地 `swellMask` 把涌浪在 z<572 衰减至 0，避免海面穿入城市道路；**反射方案选 PMREM 环境探针 + 解析天空色，不做额外平面反射 pass（省一次全场景渲染，保帧率与预算；海面本身用解析反射+太阳路实现镜面感）**。
3. **材质层次**：跑车 GPU 档为 `MeshPhysicalMaterial` 清漆车漆（clearcoat 0.85 / envMapIntensity 0.42）、深色反射玻璃、金属 1.0 镀铬、合金轮毂、哑光轮胎、皮革/木纹内饰，全部接入 PMREM 日落探针；车身加倒角、引擎盖隆起/双筋线/散热格栅、鸭尾、刹车导风；幕墙楼用 512² 渐变玻璃/亮灯窗（含室内剪影）Standard 材质（metalness 0.3 / roughness 0.32），Art Deco 楼用带线脚/窗台/百叶/遮阳篷的窗格贴图；湿沥青换成 512×1024 细颗粒/车辙/裂纹/磨损车道线贴图 + 粗糙度图（水痕车辙低粗糙度区域反射天空）+ Standard 材质。
4. **后处理链（GPU 档）**：`RenderPass(HalfFloat MSAA4) → ExposurePass(8×8 稀疏采样→1×1, 每 3 帧回读, 帧循环内对数域平滑, EV 0.56–1.22) → UnrealBloomPass(阈值 1.02 / 强度 0.30 / 半径 0.48, 逐档可调) → GradePass(ACES Hill 拟合 + 冷暗部/暖高光分离色调 + 饱和度 1.09 + S 曲线 + 暗角 0.34 + 亮度加权胶片颗粒 + sRGB)`；软件档保留 1/4 分辨率 glow 合成（加轻微暗角/颗粒）。
5. **实例化软粒子 FX**：`FX` 单文件内置两套预分配四边形池（GPU：烟 560 + 火花 180；软件：烟 150 + 火花 56），顶点着色器闭式求解运动（阻力积分 + 浮力 + 湍流），CPU 仅在**发射**时写 4 个顶点属性——零每帧模拟、零热循环分配、零每帧上传；2 个 drawCall（烟：alpha 混合径向软斑 + 老化淡入淡出 + 相机临近淡出等效软粒子；火花：加色、受重力弯曲、含色调衰减）。漂移（手刹/大侧滑）从两后轮交替发射暖桃/紫灰日落染色胎烟，松手刹后 0.65 s 余温续发让烟柱留在追尾镜头内；碰撞记录 `Car.impact`（纯逻辑层只增字段）触发金色火花。
6. **性能护栏**：`DYN` 自适应内部缩放（下限 0.6；GPU 18.4/17.3 ms 迟滞、软件 43/37 ms 迟滞；每 0.5 s 窗口调整 0.08 降/0.05 升；`state().scale` + `getRenderConfig()`）；四档 `low/medium/high/ultra`（+`auto`）真实改阴影图分辨率、Bloom 开关/强度/半径/阈值、自动曝光开关、接触 AO、粒子预算、像素比上限、内部渲染尺寸；`state()` 新增 `quality/qualityRequested/scale/pixelRatio/internalSize/post/exposure/ao/particles`，调试 API 新增 `setQuality/getQuality/cycleQuality/getRenderConfig/setScale/setPost/_fx/_stress`，`pressKey` 增加 `'q'`、键盘 `Q` 轮换画质并 toast；`renderer.info.autoReset=false` 在每帧 `frame()` 开头 `reset()`，`drawCalls/triangles` 为含阴影+Bloom+Grade 的全帧累计。
7. **软件档**：静态几何/贴图合并、Lambert 材质、BasicShadowMap 640、1/4 glow、`carMerge/staticBatch` 全部保留；新海面用 `WATER_LITE` 解析短波+解析泡沫（无纹理采样），天空用烘焙云层贴图，粒子池更小、发射率更低；为弥补无 IBL 的 Lambert 暗部，软件档半球光强度单独提高（0.92）并用 glow 合成曝光 1.42，保持黄金时刻暖调；软件档自适应分辨率与低/中/高/超四档同样生效。
8. **额外修复（属视觉/渲染范围，需主控知悉）**：v1.5.1 的 `pushQuad()` 城市道路/路口网格**绕序为顺时针（法线朝下）被背面剔除**，屏幕上一直显示的是其下方地形网格；且 UV 轴写反（车道线会横穿道路）。已改为 CCW `(a,b,c)+(a,c,d)` 并交换 `u/v` 发射，城市道路/车道线/人行横道首次真正渲染（修复也直接带来“湿沥青+车道线”质感；不含任何碰撞/物理改动）。`v15.mjs` 盘山薄带不经过 `pushQuad`，不受影响。
9. **后处理回退（SL-PER-06）**：`buildPost()` 全程 try/catch；half-float 不可用、pass 构造抛错、或 `?post=0`/`setPost('off')` 时 `POST.mode='fallback'`，`frame()` 直接 `renderer.render(scene,camera)`（内置 ACES+sRGB），不经过 composer；`setPost('fail')` 是模拟初始化异常注入；`setPost('auto')` 重建并恢复。回退日志写入 `__demo.postLog`（不污染 `__demo.errors`）。

## 3. 验收标准逐项证据

### V1 视觉（GPU 档 `m1_shots.mjs --gpu --tag m1-gpu`，全部亲验 PNG）
- 天空云层 + 太阳光晕：`test/shots/m1-gpu-hilltop.png`（粉紫/橙金 fbm 云带、暖边冷底、日盘 + 大光晕、山顶不过曝）、`m1-gpu-walkbeach.png`、`m1-gpu-beach.png`、`m1-gpu-bridge.png`、`m1-gpu-marina.png`。
- 海面波形动画 + 日光高光带 + 岸线泡沫：`m1-gpu-walkbeach.png`（朝海面：日光路/闪烁、冲浪白沫带、波纹法线；`waterMat.uniforms.time` 每帧 `now/1000` 驱动）；`m1-gpu-marina.png`（码头近景波纹与日光反射）；`m1-gpu-bridge.png`（桥两侧海面）。
- 车漆环境反射层次：`m1-gpu-beach.png`（橙红清漆车尾渐变/高光）、`m1-gpu-hilltop.png`、`m1-gpu-drift-smoke.png`、`m1-gpu-oldtown.png`。
- cockpit 仪表/方向盘/引擎盖：`m1-gpu-cockpit.png`（512×256 新仪表画布：转速表弧+刻度+指针+换挡灯+大号 km/h+油量/水温；较小皮革方向盘 3 辐+镀铬中心；带引擎盖鼓起筋线与导风槽的倒角车身；窗外街景明亮不烧白——曝光 1.22、仪表/车漆 noBloom 钳制保留）、`test/shots/gpu-cockpit.png`。
- 与 M1 前对比：`test/shots/v151-baseline-gpu-beach.png / -cockpit.png / -hilltop-chase.png`（均由 v1.5.1 HEAD 原图复制）对比上述新图，整体从平面色块/无车道线/单一日盘升级为湿沥青+云层+反射+精细仪表。
- GPU 各视图 `state()`（scale=1，内部 1280×720）：beach calls 100/tris 558,403；oldtown 108/591,779；downtown 100/558,403；bridge 91/530,071；hilltop 107/669,707；marina 99/586,287；cockpit 97/557,983；chase 100/558,403；walkbeach 83/589,521；errors=[]。

### V2 漂移胎烟 + 胎痕不退化
- GPU 胎烟亲验：`test/shots/m1-gpu-drift-smoke.png`（105 km/h 漂移中暖色烟团）、`test/shots/gpu-skid.png`（手刹漂移后 0.6 s，车尾仍有可见烟柱 + 碰撞火花）、`test/shots/m1-gpu-drift-after.png`。
- 软件档胎烟亲验：`test/shots/m1-soft-drift-smoke.png`、`test/shots/m1-soft-skid-chase.png`（= 软档 skid 测试的 chase 截图，白烟柱明显）。
- `node skid.mjs --port 9334 --gpu` → `"pass": true`：driftStart 68.3 km/h；live 段 2/4/6 s = 32/54/54→ 32/32/32（arc4s/arc6s=32），skid 可见像素 arc2s=454 / arc4s=436 / arc6s=444（阈值 >100）、arc13s=0、arcGone=0、teleportArc=7、teleport maxEdge 0.73 m、nearLanding=true、errors/consoleErrs 空（`m1-evidence/cmd-skid-gpu.txt`）。
- `node skid.mjs --port 9333`（软件档）→ `"pass": true`：skid 可见像素 521/516/526，arc13s=0，arcGone=0，teleportArc=11，after13s=0，errors=[]（`cmd-skid-soft.txt`）。

### V3 自适应分辨率 + 四档画质（`m1_verify.mjs`，JSON 见 `m1-evidence/m1-gpu-verify.json`、`m1-soft-verify.json`）
- GPU 档四档切换实测（`__demo.setQuality`）：
  | 档位 | shadowRes | pixelRatio(cap/DPR=1) | bloom(strength/radius/threshold) | auto exposure | AO blob | particle budget | 内部尺寸采样 |
  |---|---:|---:|---|---:|---:|---:|---|
  | low | 1024 | 0.70 | 关 | 关 | 关 | 0.40 | 842×474（scale 0.94）|
  | medium | 1536 | 0.90 | 开 0.28/0.46/1.04 | 开 | 关 | 0.70 | 1140×642（0.99）|
  | high | 2048 | 1.00 | 开 0.30/0.48/1.02 | 开 | 开 | 1.00 | 1267×713（0.99）|
  | ultra | 3072 | cap 1.5（DPR=1 时 1.0）| 开 0.34/0.54/0.98 | 开 | 开 | 1.50 | 1280×720 |
  | auto | 解析为 high | — | — | — | — | — | — |
  `pressKey('q')` 轮换实测 high→ultra，shadowRes 3072，toast 显示档位；`getRenderConfig()` 同时有 `ao/particles/bloom/exposure/post/tier` 等。
- 软件档四档：shadowRes 512/640/768/1024、pixelRatio 0.30/0.35/0.45/0.60、bloom low 关其余开、粒子预算 0.45/0.70/1.0/1.0（容量 烟150/火花56）；auto 解析为 medium（与 v1.5 软档基线一致）。
- 自适应（人工加压 `__demo._stress(15)` 每帧空转 15 ms，随后 `_stress(0)`）：
  - GPU high：scale 1.0 →（0.79 s 0.92, 1.54 s 0.76, 2.32 s 0.68, 3.08 s 0.60）最小 0.60；撤压后回升轨迹 0.65/0.70/0.67/0.60/0.65/0.60/0.65…（0.6–0.7 迟滞带宽内自适应），`min≥0.6`、`dropped=true`、`recovered=true`。
  - 软件档：0.92 → 0.76 → 0.68 → 0.60；撤压后 0.62/0.67/0.72/0.72/0.64/0.69/0.66/0.71/0.63…，`min=0.60, end=0.63, recovered=true`。
  - 另：软件档 `test12_perf` 巡航期间 `state.scale` 实测在 0.60–0.86 间随帧时升降（m1-soft-verify.json cruise.samples）。
  - `__demo.setScale(s, true)` 可手动钉住（下限仍钳 0.6），截图/实验用。

### V4 性能（GPU 1280×720 headless-shell + d3d11；软件档 9333）
- GPU 巡航 20 s（Beach Blvd `view('chase')`，teleport(-1040,505.5,π/2)，throttle=1；每 1 s 用 `state().frames` 差值算墙钟 fps）：wall fps `[59.4,59.8,59,59.8,60.4,59.4,60.4,59.4,60.4,60.4,60.4,59.4,59.8,59.8,60.4,59.8,60.4,59.8,60]`，**中位 60.0 / 最低 59.4**；`state.fps` 稳态 60–63；期间 scale 从 0.70 逐级回升到 1.00（说明自适应回升在真实巡航空载下也工作）；**全帧最大 calls 115 / tris 599,027**。
- GPU 漂移 + FX 连发 3 s（约 105–109 km/h 手刹+0.9 转向、throttle 0.85，期间第 1.4 s 截图）：`state.fps` 采样中位 61（墙钟帧差中位 60.9，区间 58.3–63.6）；**calls ≤113 / tris ≤675,967**；烟峰值 213 个存活、排放 smoke 223 / spark 156（spark 由漂移擦碰产生）。
- 包络：GPU 两场景 calls ≤115（上限 700）、tris ≤675,967（上限 3.3 M），余量充足。
- 软件档 `test12_perf.mjs`（只读脚本，经 `m1_perf_soft.mjs` 自启 SwiftShader headless-shell）：`attempts` 3 轮 median = **30 / 33 / 32 fps**（3/3 ≥15，各轮 all 列表见 `m1-evidence/m1-soft-test12.json`），每轮 `demo.errors: [] consoleErrors: 0`；`presets`：calls 34–40、tris 141,166–150,584、fps 41–61（beach 37/148,670/49；oldtown 39/148,834/42；downtown 37/148,670/44；bridge 34/141,166/56；hilltop 40/150,584/44；marina 38/145,090/61；cockpit 36/148,262/41；chase 37/148,670/48；walkbeach 39/148,102/58）——远低于 capture 预算 450 calls/1.6 M tris。
- `gpu.mjs`（非规定但既有自测）：`pass:true`，readyMs 1380，renderer ANGLE Intel D3D11，drawCalls 100 / triangles 558,403，20 s 驱动 fps min 59 / median 63 / max 91（EMA），skidMarks 32，errors=[]，consoleErrs=[]。
- `m1_verify.mjs --gpu`：`allPass:true`，checks：tiers/postFallback/urlFallback/adaptive/cruise/drift/noErrors 全 true；`--soft` 同样 `allPass:true`（阈值按档位：软档 cruise≥15、drift≥15、预算 450/1.6 M），软档 cruise 墙钟中位 25.5/min 21.8、drift 墙钟中位 30.4、烟峰值 112、calls≤43/tris≤174,990。

### V5 回归
- `node capture.mjs --port 9333`（软件档，最终代码）：**37/37 passed**（`m1-evidence/cmd-capture-soft.txt` / `m1-capture-report.json`）；关键：ready 2.4 s；fps avg 31.2（samples 29/34/31/34/28 ≥15）；budget worstCalls 40 / worstTris 150,584；cockpit-framing dash.darkRatio 0.868 / hood.redRatio 0.971 / upper.brightRatio 0.389；errors 空。
- `node gpu.mjs 9334`：pass（见 V4）。
- `node skid.mjs`（GPU + 软档）：均 pass（见 V2）。
- `node v15.mjs --gpu --port 9334`（完整：纯逻辑 19 项 + 190 s 盘山上坡真实键盘驾驶 + 327 s 六区混合压力 + 现场故障注入）：**34/34 passed**（`cmd-v15-gpu.txt`）。要点：node 19/19；ribbon 5139 采样 0 缺失、min gap 0.100 m；hill drive frames 63→10947、min fps 53、行驶 2927 m、maxY 90.4 m、errors=[]；mixed stress 15 轮 2514 probes min fps 58、max stall 0、errors 不增；故障注入记录 `[traffic] TypeError ...`、该车降级到有效车道并继续移动 18.9 m/1.5 s；browser 无 pageerror/console.error/failed request。
- 调试 API 契约：`__demo.{ready,version:'1.0.0',errors,state(),npcs(),setThrottle,setSteer,setHandbrake,pressKey,teleport,view}` 全部保留；`state()` 原字段 `{mode,camera,speedKmh,pos,heading,vel,rpm,radio,muted,fps,district,drawCalls,triangles,skidMarks,frames,softRenderer,renderer}` 语义不变，仅追加字段；`pressKey` 仍接受原 6 键并新增 `'q'`；live capture/skid/v15/gpu 四项均通过，证明六区/手感/碰撞/视角/上下车/NPC/HUD/音频状态正常。

### V6 后处理回退
- `__demo.setPost('fail')`（在 `buildPost()` 内注入异常）→ `POST.mode='fallback'`，`postLog=["simulated post-stack failure (debug injection) -> forward ACES fallback"]`；预热 0.5 s 后 1 s 内推进 **60 帧**（fps 60），`__demo.errors=[]`；截图 `test/shots/m1-gpu-post-fallback.png` 显示完整 3D + HUD（内置 ACES 直出）。
- `__demo.setPost('off')` → fallback，60 帧/s；`__demo.setPost('auto')` → 恢复 `gpu-full`，59 帧/s，errors=[]。
- 新页面 `index.html?post=0`：ready=true，`mode='fallback'`，900 ms 推进 49 帧（fps 60），`drawCalls>0 && triangles>0`，errors=[]。
- 软件档同样通过：`setPost('fail'/'off')` → fallback 30/29 帧/s；恢复 `soft-glow` 19 帧/s；`?post=0` fallback 12 帧/0.9 s，errors=[]。
- 代码路径：`buildPost()` 中 `renderer.capabilities.isWebGL2 && EXT_color_buffer_half_float/EXT_color_buffer_float` 检查失败、或任何构造异常都会落到 fallback；`frame()` 对 fallback 直接 `renderer.render` 并设置 `toneMappingExposure=1.08`；期间粒子/自适应逻辑仍工作。

### V7 Git
- 只提交：`index.html`、新增 `test/m1_shots.mjs`、`test/m1_verify.mjs`、`test/m1_perf_soft.mjs`、`test/m1-evidence/*`、`test/shots/m1-gpu-*.png`、`test/shots/m1-soft-*.png`、`test/shots/v151-baseline-*.png`。
- 并行会话文件（README.md、test/capture.mjs、test/lib.mjs、test/skid.mjs、test/gpu.mjs、test/headful.mjs、test/probe.mjs、test/quickcheck.mjs、test/smoke.mjs、test/cleanup.mjs 等）未 add、未提交、未回退；运行测试导致既有 tracked shots/report.json 等在工作树里的更新同样未提交。
- 提交信息：`v2-M1: cinematic visual stack + adaptive resolution/quality tiers + soft-particle FX`；提交哈希与 ls-remote 结果见最终汇报（本文件写入时尚未提交）。

## 4. 偏离 / 遗留 / 风险

- **AO 选型**：未用 SSAO/GTAO 额外全屏 pass，而是“烘焙接触阴影”——每个 NPC 车/行人/玩家车一个实例化暗椭圆接地影（1 drawCall、AO high/ultra 开启），叠加真实太阳 PCFSoft 阴影。理由：Intel iGPU 预算下额外全屏 AO 会挤压 60 fps；符合任务“SSAO 或烘焙接触阴影，预算内自选”。
- **海面反射**：未做平面反射相机（需二次渲染全场景），用 PMREM 环境探针 + 解析天空反射 + 太阳路高光；符合“平面反射或反射探针，预算内自选”。
- **软粒子**：未绑定场景深度纹理（composer 目标为 MSAA4，深度纹理解析在 r160 不稳健），用径向软斑 + 寿命淡入淡出 + 相机临近淡出等效实现；观感/帧时均达标。
- **auto 档位**：软件档 auto→medium（等同 v1.5 软档预算并保留其全部合并/烘焙优化）；GPU auto→high；ultra 的像素比上限为 1.5，但在 DPR=1 的 1280×720 测试环境实际 pixelRatio 封顶 1.0（仍通过 3072 阴影、Bloom 0.34/0.54/0.98、粒子 1.5× 与更高 pixelRatio cap 与 high 区分；在 DPR>1 屏上会超采样）。
- **自适应带宽**：GPU 档撤压后 scale 在 0.6–0.7 间有 ±0.05 的迟滞振荡（高负载下升一档又降回），属正常自适应；软件档亦在 0.6–0.86 间随帧时浮动；两档都没有低于 0.6。
- **曝光采样**：`ExposurePass` 用 `renderer.readRenderTargetPixels` 同步回读 1×1（每 3 帧一次）；实测帧率达标；若某驱动不支持/抛错则 `POST.auto.failed=true`、曝光固定 1.0 并记录 `postLog`，不崩溃。
- **软件档视觉**：云层为静态烘焙（不流动——SwiftShader 不跑解析云 shader）；海面为 `WATER_LITE` 解析短波（无纹理法线/太阳路四段高光，只有解析泡沫）；无 PMREM/自动曝光/接触 AO；为补偿无 IBL，软档半球光与 glow 曝光高于 GPU 档。软档截图在 0.30–0.45 基础像素比下天然偏软/像素化（既有设计），fps 31–33 中位显著高于 v1.5 软档 24–26。
- **额外发现并修复的 v1.5.1 渲染缺陷**：城市道路/路口 `pushQuad` 背面剔除 + UV 轴反置（详见 2.8）。这改变了“路面”在截图中的外观（从地形棕色到湿沥青+车道线），属于 M1 视觉范围；如果主控认为这是行为变更，可在 commit 中单独 revert 该 hunk（`pushQuad`）而不影响其余 M1 内容——但那样城市道路会回到不可见、车道线消失、胎痕对比也会下降（GPU skid 像素从 ~450 降至 ~40，将不达 skid.mjs 的 >100 阈值）。
- **GPU cockpit 观感**：下半部深色仪表台/座舱在自动曝光上限 1.22 下偏暗（仪表与方向盘靠自发光/镀铬可辨）；这是保留“窗外明亮不烧白”与车漆不溢出的取舍。软档刻意保留红引擎盖带（不加 GPU 专属深色 dash shell）以维持既有 cockpit-framing 语义与原阈值（未改 capture 阈值）。
- **未做**：海面平面反射、海浪飞沫/雨线飞沫、运动模糊、体积光、屏幕空间 AO；`peds/traffic` NPC 车材质未 PBR 化（仍为 Instanced 顶点色/Lambert）；HUD/UI 未动（M2+）；`version` 未改（按要求）。
- **并行负载**：测试期间机器上另有并行会话的 SwiftShader headless-shell（pid 44600，port 9336，profile `.chrome-artifact`）长期占用 CPU，软档 fps 绝对值受其影响；未触碰该进程。所有自启 headless-shell 均由 `stopChrome` tree-kill 清理。
