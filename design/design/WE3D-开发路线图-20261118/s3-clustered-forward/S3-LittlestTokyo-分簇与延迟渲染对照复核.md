# S3 · LittlestTokyo 分簇与延迟渲染性能对照复核

> 复核日期：2026-12-15。触发问题：同一 LittlestTokyo 场景，deferRender 显卡占用约 35%，
> clusteredForward 与 forwardRender 持平约 70%，看不到 clustered 的收益。
> 结论：**这不是 clusteredForward 的实现缺陷，而是对照场景没有灯可剔除**。
>
> 关联示例：`examples/clusteredForward/LittlestTokyo_glb.html`、
> `examples/deferRender/LittlestTokyo_glb.html`；
> 关联基线：[S3 步骤 6 全灯性能基线](S3-步骤6-全灯性能基线.md)、
> `design/clusteredForward/sponza-clustered-performance.md`。

## 一、问题与结论

两个 LittlestTokyo 示例使用完全相同的照明配置：pine_attic_2k IBL + skybox，
`ambientLight.Intensity = 0`，没有任何 `DirectionalLight` / `PointLight` / `SpotLight`。

clusteredForward 的核心收益来自「按簇剔除灯 → 片元只遍历影响本簇的灯」。灯数为 0 时
`localCount = 0`，`ClusterLightTable.prepare()` 直接返回无 input 的表，不产生 compute dispatch，
片元侧 global/local 灯数均为 0，只剩 IBL —— 与 forward 走的是同一份逐片元 PBR+IBL 成本。
clusteredForward 还比 forward 多一次 `finalRender` 中间纹理与 presentation pass，因此理论上
只会持平或略慢，不可能更快。

deferred 的 ~35% 来自**另一条优化轴**：GBuffer 阶段不做光照，把 PBR+IBL 收敛到一次全屏
lighting pass。LittlestTokyo 是高密度小几何、重叠遮挡严重的场景，overdraw 越多 deferred 越占优。
这条收益与「灯数」无关，所以 0 灯也能体现；clusteredForward 没有深度预 pass，无法复用该收益。

## 二、两条优化轴对照

| 模式 | 片元 PBR 次数 | 灯剔除 | overdraw 受益 | 0 灯表现 |
| --- | --- | --- | --- | --- |
| forwardRender | 每个被光栅化片元一次 | 无（全灯遍历） | 否 | GPU ~70% |
| clusteredForward | 每个被光栅化片元一次 | 有（按簇灯表） | 否 | GPU ~70%（无灯可剔除） |
| deferRender | 每个可见像素一次 | 不涉及 | 是（GBuffer 阶段不着色） | GPU ~35% |

关键差异：deferred 把「几何覆盖」与「着色」解耦，clusteredForward 只优化「着色时遍历多少盏灯」。
前者抑制 overdraw 的重复着色，后者抑制灯数量带来的重复遍历。场景如果没有灯，后者无从发力。

## 三、证据链

| 环节 | 代码位置 | 0 灯时的行为 |
| --- | --- | --- |
| 灯光采集 | `src/we/core/clusteredForward/clusterLightManager.ts:87-119` → `ClusterLightTable.decodeLights` | 空数组 |
| 表准备 | `src/we/core/clusteredForward/clusterLightTable.ts:51,107` | `localCount=0` → `input: undefined` |
| compute pass | `clusterLightManager.ts:200` | `if (input && grid && backend==='gpu')` 不成立 → 不 dispatch |
| 片元光照 | `src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl:229-316` | global/local 均 0，仅 IBL |
| deferred GBuffer | `gltfPBR.fs.wgsl:740-744` | 不计算光照，只写 GBuffer |
| 额外开销 | `src/we/core/scene/renderManager.ts:400-404`、`scene/sceneSurface.ts:28-33` | presentation + 最终 texture copy |

同一分簇链路在 1024 灯场景下的有效数据见
`design/clusteredForward/sponza-clustered-performance.md`：gltfPbr 从 forward 7.0 FPS
提升到 clustered 60.0 FPS（8.57×），满簇 0，证明分簇实现本身正常。

## 四、实测对照

复现页面已加入同口径 HUD（FPS / CPU / GPU pass / drawcall / 簇统计），可用
`?mode=forwardRender` 与 `?mode=clusteredForward` 切换，`?lights=N` 注入点光。
以下为 1280×720 Headless Chromium 实测 HUD 文本。

### 4.1 默认场景（0 灯）

```text
clusteredForward · LittlestTokyo.gltf · 1280×720 · 0 灯
FPS 60.0 · CPU 1.62ms · GPU 5.05ms (1 passes)
drawcalls 73 · compute 0
簇 27648 · 平均/最大灯 0.0/0 · 容量 0 · 重建 1 · CPU 建表 0.00ms · GPU compute n/a
  clusteredForward: 5.05ms
```

`compute 0`、`GPU compute n/a`、`平均/最大灯 0.0/0` 直接说明没有灯参与分簇：
分簇表已建（27648 簇），但没有可写入的灯，也没有 compute pass 被编码。
这一帧的 GPU 成本全部来自 `clusteredForward` opaque pass 的全灯 IBL 着色。

### 4.2 注入 256 盏点光

```text
clusteredForward · LittlestTokyo.gltf · 1280×720 · 256 灯
FPS 12.9 · CPU 2.11ms · GPU 141.49ms (1 passes)
drawcalls 73 · compute 0
簇 27648 · 平均/最大灯 22.2/256 · 容量 256 · 重建 1 · CPU 建表 0.20ms · GPU compute n/a
  clusteredForward: 141.49ms
```

簇表已正确写入灯（平均 22.2、最大 256、容量 256）。`compute 0` 是因为灯静止、
簇表在预热阶段构建一次后键未变化，稳态下不再 dispatch —— 属于预期缓存行为，
与 `S3-步骤6-全灯性能基线.md` 中「静止运行预热后无新增 dispatch」一致。

同参数 forwardRender 对照：

```text
forwardRender · LittlestTokyo.gltf · 1280×720 · 256 灯
FPS 12.6 · CPU 1.75ms · GPU n/a
drawcalls 73 · compute 0
forward：每像素全灯 · 重建 0 · CPU 建表 0.00ms · GPU compute n/a
```

此轮 headless 的 GPU 时间戳在 forward 路径未取到样本，故 GPU 显示 `n/a`；
FPS 与 CPU 帧耗时可作量级参照，不作正式验收数据。正式对照应使用支持
timestamp-query 的真实 GPU adapter，并按 `S3-步骤6-性能与最终验收.md` 的
720p / 120 帧预热 / 300 帧采样 / 3 轮轮换口径采集。

## 五、复现

本地 Vite 启动后打开：

```text
# 默认 0 灯，clusteredForward
http://localhost:5173/examples/clusteredForward/LittlestTokyo_glb.html

# 同场景 0 灯，forwardRender（一键切换保留 lights 参数）
http://localhost:5173/examples/clusteredForward/LittlestTokyo_glb.html?mode=forwardRender

# 注入 256 灯，观察簇表与灯剔除
http://localhost:5173/examples/clusteredForward/LittlestTokyo_glb.html?mode=clusteredForward&lights=256

# 延迟渲染对照
http://localhost:5173/examples/deferRender/LittlestTokyo_glb.html?mode=deferRender
```

`?lights=N` 取值 0–1024，默认 0 以保持与原示例相同画面。模式按钮会保留 `lights` 参数，
便于同灯数直接对照。

已有专用对照入口：

- `examples/clusteredForward/toji_sponza.html?count=256`（1024 灯实测 8.57× 的来源）
- `examples/clusteredForward/benchmark.html?route=clustered&lights=256`（逐帧 pass 时间采样）

## 六、结论与建议

1. 0 灯下 clusteredForward 与 forward 持平是预期行为，不构成 S3 缺陷；
   deferred 的优势来自不同优化轴，两者不能在同一指标上直接比较。
2. 要在 LittlestTokyo 上展示 clustered 灯剔除优势，仅加灯不够：必须让灯的作用半径显著小于
   模型尺度，并把灯数提到数百上千（详见第八节）；`toji_sponza` 的 1024 灯配置是现成对照。
   要展示 deferred 优势，保持 0 灯并观察 overdraw 抑制效果。
3. HUD 中 `compute` / `GPU compute` / `平均最大灯` 三字段可快速判断分簇是否真正生效：
   三者全为 0 / n/a 即代表场景没有可剔除的灯。
4. 若未来要让 clusteredForward 在无灯场景也优于 forward，需引入深度预 pass
   以复用 deferred 的 overdraw 收益；这超出 S3 当前范围，应单独立项评估。

## 七、HUD 实现要点

示例在 `scene.init()` 后设置 `scene.clusterLightManager.diagnostics = true`，
使簇表缓冲区带 `COPY_SRC` 才能回读统计（未开启时回读会得到全 0，误报 `簇 0`）。
其余字段来自 `GpuProfiler` 的 timestamp-query 与 `frameStats.snapshot()`；
设备不支持 timestamp-query 时 HUD 标注 `GPU n/a (no timestamp-query)`，只显示 CPU/FPS。

## 八、追问：分簇的「分块」为何也没有优势，与 gltf 结构是否相关

> 问题：256 灯下 clustered 仍与 forward 持平，clustered 不是「分块渲染」吗？
> 分块本身为什么没带来收益？是不是 LittlestTokyo 的 gltf 结构导致的？

### 8.1 先澄清「分块」指什么

clusteredForward 的「分簇」不是降低着色成本的「分块渲染 / tile-based deferred」，
它只是**按屏幕 tile × 深度 slice 建立灯索引表**，让片元只遍历影响本簇的灯。
它不合并片元、不复用着色结果、不减少被光栅化的片元数量，也没有深度预 pass
（`src/we/core/scene/renderPassName.ts:24-30` 已淘汰 `depth`，全仓无 `depthPrepass`/`preZ`）。
因此「分块」这件事本身**不产生**「少着色几次」的收益，唯一收益是「每次着色少遍历几盏灯」。

### 8.2 剔除确实生效了，但收益被两点吃掉

1. **灯的剔除率不够低**：本次 256 灯 `distance=400`，而模型半径约 150–200，
   灯体积远大于场景尺度，几乎每盏灯都覆盖大部分簇。HUD 显示平均 22.2 灯、
   最大 256（满簇），即局部区域等价于全灯；相比之下 sponza 1024 灯平均 34.4、
   最大 139，单簇灯数远低于灯总数，选择性更强。
2. **灯循环不是瓶颈**：clustered 把灯循环从 256 降到平均 22.2（约 11×），FPS 却仅
   12.9 vs 12.6，说明每帧主要成本不在这个循环，而在循环之外的固定着色成本：
   完整 gltfPbr BRDF、`pine_attic_2k` IBL（prefiltered cubemap + SH）采样，以及高密度
   几何的 overdraw。灯循环省下的时间被这些成本淹没。

### 8.3 与 gltf 结构的关系：相关，但不是「格式」问题

- 相关的一面：LittlestTokyo.gltf 含约 71 个 skinned mesh、约 14.18 万三角形、16 种材质，
  大量 `doubleSided` 与 BLEND/MASK alpha。双面与半透明使 early-Z 失效、overdraw 上升，
  每个覆盖片元都要跑完整 BRDF+IBL。clustered 只改灯循环长度，对 overdraw 无能为力。
- 不是根因的一面：sponza.glb 同为 glTF 容器，在 1024 灯下仍跑出 8.57×。差别不在
  「gltf 结构」，而在**灯的作用范围相对场景尺度**和**灯循环在整帧中的占比**：
  sponza 灯 `distance=2~5`、场景盒约 21×6.3×8.5，灯循环是绝对主导；
  LittlestTokyo 灯 `distance=400`、模型半径 150–200，且叠加 IBL/overdraw 成本。
- skin/animation 只增加每帧顶点更新，不进入簇表 key（`clusterLightManager.ts:92-155`），
  稳态下不触发重建，不是本次持平的原因（HUD 重建次数为 1）。

### 8.4 如何验证分簇收益确实存在

按 `S3-步骤6-全灯性能基线.md` 口径，在灯循环主导的场景做对照：

- 用 `examples/clusteredForward/toji_sponza.html?count=256` 或 1024，灯 `distance=2~5`；
- 或把 LittlestTokyo 注入灯的 `distance` 从 400 改为远小于模型半径（如 30~60），
  使每簇灯数显著下降，再看 FPS 与 GPU pass 时间是否分离。

### 8.5 测量口径提醒

本轮 headless Chromium 的 256 灯测得 `GPU 141.49ms` 与 `FPS 12.9`（约 77.5ms/帧）
不自洽，forward 路径甚至取不到时间戳。headless 环境的 timestamp-query 可信度有限，
上文仅用「相对持平」这一定性结论做归因；正式结论必须在支持 timestamp-query 的真实
GPU adapter 上按规范采样窗口重测。
