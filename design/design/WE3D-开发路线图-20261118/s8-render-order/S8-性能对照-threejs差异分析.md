# S8 · LittlestTokyo 与 three.js GPU 占用差异分析

> **状态**：2026-12-18 分析稿（只读分析，未改代码）。
> **触发**：用户反馈「three.js 的 LittlestTokyo GPU 约 19%，WE3D 相同渲染尺寸约 33%，收益不大」。
> **口径声明**：仓库内**没有** three.js 的同口径实测记录；本文基于 WE3D 代码事实与既有实测数据做归因，所有推断均标注前提。
> **上位约束**：`../WE3D-下一步开发方向分析与建议-20261118.md:65-68,151` 明确**否定以 GPU 占用率作为性能结论**，要求同资产/相机/分辨率/光照下比较 GPU frame time。

---

## 1. 结论先行

1. **「19% vs 33%」不能直接作为快慢结论**。GPU 占用率是采样窗口内 GPU 有任务的时间占比，受提交节奏、驱动、同步、是否连续 rAF 影响；不是每帧 GPU 耗时。两个引擎的 rAF 与提交策略不同，占用率不可比。
2. **33% 接近 WE3D 历史 defer 的 35%，而非 forward 的 70%**（`s3-clustered-forward/S3-LittlestTokyo-分簇与延迟渲染对照复核.md:3-5,29-36`）。若测量对象是 defer 模式，则 33% 属预期；若测量的是 forward，则与历史 70% 不符，需先确认模式。
3. **WE3D 每帧比 three.js 多 2～3 个全屏 pass**：defer 全屏光照 + 回写 copy + toneMapping + 最终 canvas copy。其中**最终 canvas copy 不在 GPU profiler 内**，却计入占用率——这会造成「passAvg 不长但占用率偏高」的现象。
4. **S8 的 BVH+距离排序在该场景收益小是符合预期的**：相机 `[3,3,650]` 看向原点、模型半径约 150～200，几乎全在视锥内 → 剔除率低；15 材质 → pipeline 组数少，排序几乎都在组内；defer 模式下几何 pass 只写 GBuffer，overdraw 的 PBR 代价已被 defer 吃掉，early-Z 收益空间被压缩。

---

## 2. 已有实测数据（WE3D 同口径）

| 来源 | 模式 | 分辨率 | GPU total | drawcalls | 备注 |
| --- | --- | --- | ---: | ---: | --- |
| `s6-gltfpbr-material-perf/perf-baseline-before.md:3,58,102` | forward | 600×600 | **5.852 ms** | 74 | 6 窗口聚合 |
| 同上 | clusteredForward | 600×600 | **10.635 ms** | 73 | 单样本粗对照 |
| 同上 | deferRender | 600×600 | **2.136 ms** | 74 | 单样本粗对照 |
| `s3-clustered-forward/S3-LittlestTokyo-分簇与延迟渲染对照复核.md:59-71` | clustered 0 灯 | 1280×720 | 5.05 ms | 73 | compute 0 |
| `examples/deferRender/LittlestTokyo_glb.ts:29-30` | forward→defer | 600×600 | 5.61→1.63 ms | — | 6750 GPU，占用 70%→35% |

**关键读法**：forward 约 5.6～5.9 ms、defer 约 1.6～2.1 ms，两者差 3 倍左右。用户看到的 33% 数量级与 defer 的 35% 一致。

---

## 3. WE3D 一帧 GPU 工作分解

入口 `src/we/core/scene/renderManager.ts:385-475`，顺序：

| # | pass | forward | defer | 证据 |
| --- | --- | --- | --- | --- |
| 1 | 几何（forward/clustered） | ✅ 完整 PBR+IBL/片元 | ✅ 只写 GBuffer | `renderManager.ts:414-427`；`gltfPBR.fs.wgsl:708-717 / 721-725` |
| 2 | 透明 | ✅ | ✅ | `renderManager.ts:445-449` |
| 3 | defer 全屏光照 | — | ✅ | `cameraManager.ts:172-180`；`DeferDrawCommandGenerator.ts:311-357` |
| 4 | defer 结果回写 copy | — | ✅ | `DeferDrawCommandGenerator.ts:358-367` |
| 5 | toneMapping 全屏 | ✅ | ✅ | `cameraManager.ts:152-170`；`renderManager.ts:454-458` |
| 6 | 最终 canvas copy | ✅ | ✅ | `scene.ts:879` → `sceneSurface.ts:17-33`；**不在 profiler 时间戳内** |

three.js 的常见等价路径是「几何 pass + 输出/色调映射合并」，通常 1～2 个全屏 pass。WE3D 的 3～4 个全屏 pass 是结构性差异。

---

## 4. 差异归因（按影响排序）

### 4.1 高影响：全屏 pass 与带宽
- toneMapping 在 `E_ToneMappingType.linear` 下**仍执行**全屏 quad：`cameraManager.ts:152-170`、`toneMapping.wgsl:6-19`。
- defer 模式额外有全屏光照 + 全纹理 copy（`DeferDrawCommandGenerator.ts:311-367`）。
- 每帧最终 canvas copy 未 stamp（`gpuProfiler.ts:148-183` 只 stamp render/compute），但占用 GPU。
- **含义**：600×600 下每个全屏 pass 约 36 万像素的读写；3～4 次叠加是固定成本，与场景复杂度无关。

### 4.2 高影响：overdraw 与无 depth prepass
- 资产 71 mesh / 71 primitive / 15 材质，14/15 材质 `doubleSided: true`，7 个 BLEND/MASK（`LittlestTokyo.gltf:6199-6411`）。
- 无 depth prepass（`S3...md:151-158`）。
- forward 下每个被光栅化片元跑完整 glTF PBR + IBL（`gltfPBR.fs.wgsl:708-717`、`gltfPbrLight.wgsl:279-307`）。
- **含义**：高双面色 + 无预 pass → 同一像素多次 PBR 计算；这正是 defer 收益 3 倍的原因，也是 S8 排序想优化的对象。

### 4.3 中影响：固定全屏天空盒
- skybox 是 scale 4000 的 box + `cullMode: none`，每片元采样 cubemap（`examples/performance/littleTokyo/littleTokyo.ts:123-136`、`cubeSkyTexture.fs.wgsl:17-23`）。
- three.js 通常用 `scene.background = cubemap`，走专用背景绘制（可关深度写、专用 shader）。
- **含义**：WE3D 天空盒走普通 forward 材质路径，接近全屏覆盖 + cubemap 采样，是每帧固定成本。

### 4.4 中影响：模式选择错误会放大差异
- clusteredForward 在 0 灯场景**每片元仍查簇表**（`gltfPBR.fs.wgsl:196-284`），且 toneMapping 后额外 presentation copy（`renderManager.ts:459-463`）。
- S6 实测 clustered 10.635 ms > forward 5.852 ms；S3 结论「0 灯 clustered 无收益」（`S3...md:17-21,59-71,127-137`）。
- **含义**：若用户测的是 clusteredForward，33% 反而是"较低"的异常值，需先确认是否误用模式。

### 4.5 低影响：CPU 骨骼更新（非 GPU 直接原因）
- 32 joints、8 skinned primitive（`LittlestTokyo.gltf:10023-10061`），每帧 `skeleton.update()` + storage buffer 写入（`skin.ts:166-184`、`skeleton.ts:113-123`、`skinsEntity.ts:111-145`）。
- 属 CPU frame 与上传带宽，不是 GPU 占用率的主因。

### 4.6 口径陷阱：占用率本身
- `GpuProfiler` 的 `totalMS` 是已 stamp 的 render/compute pass 之和（`gpuProfiler.ts:216-231`），**不含最终 canvas copy**。
- 若 three.js 的 19% 来自任务管理器/NVIDIA 面板，而 WE3D 的 33% 来自另一个工具或不同采样窗口，数字不可比。

---

## 5. 为什么 S8 排序收益不大（用户观察一致）

| 因素 | 事实 | 后果 |
| --- | --- | --- |
| 剔除率低 | 相机 `[3,3,650]` 看原点，模型半径约 150～200，几乎全在视锥内 | BVH 剔除不掉多少 |
| pipeline 组数少 | 15 材质，D1=B 保留 pipeline 聚合 | 组间排序空间小，收益主要靠组内 |
| defer 已吃掉 overdraw | defer 几何 pass 只写 GBuffer，PBR 只算一次 | early-Z 可省的重复 PBR 本就不存在 |
| 固定成本占比高 | 2～3 个全屏 pass + canvas copy | 排序节省的几何 pass 时间被固定成本稀释 |
| 硬件 early-Z | 真实 GPU 本就有 early-Z | 软件排序的边际收益进一步降低 |

**结论**：S8 的方向没错，但在「小场景 + 低剔除率 + defer 模式 + 固定全屏成本」组合下，收益被结构性成本淹没。S8-4 的 perf 裁决应如实记录这一负收益/低收益情形，不为优化而优化。

---

## 6. 如何做同口径验证（建议下一步）

1. **换指标**：以 `PerfHarness.render.gpu.passAvg` / `totalAvgMS`（`perfHarness.ts:37-53`）为主，不用占用率。
2. **同条件**：同资产、同相机、同 600×600、同 0 灯 IBL-only、同 adapter；明确 forward / defer 模式。
3. **分解 pass**：看 `passAvg` 中几何 pass、defer 全屏 pass、toneMapping 各占多少，定位是几何还是全屏 pass 主导。
4. **补测 canvas copy**：在 `renderToSurface()` 前后加 timestamp-query（当前未 stamp），确认最终 copy 的真实成本。
5. **对照 D 档**：用 littleTokyo 的 `?renderMode=...&visibility=0|1&sort=0|1` 四档，直接读 HUD 的 `sortedCommands` / `pipelineSwitches` / GPU 耗时。

---

## 7. 可考虑的改进方向（需另行拍板，不属 S8）

| 方向 | 预期收益 | 代价/风险 |
| --- | --- | --- |
| toneMapping 合并进最终输出（省一次全屏 pass + 纹理往返） | 中 | 需改输出链，影响所有模式 |
| skybox 改为专用背景绘制（关深度写、专用 shader） | 中 | 需新背景通道 |
| defer 结果直接输出，省回写 copy | 中 | 需重构 copy 链 |
| 对高密度场景启用 depth prepass | 高（forward） | 多一遍几何，S3 曾列为不做 |
| 关闭非必要 doubleSided | 中 | 需确认资产视觉正确性 |
| 明确 clustered 只用于多灯场景 | 避免负收益 | 文档/示例引导 |

---

## 8. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-18 | 用户反馈 three.js 19% vs WE3D 33%；只读分析后给出归因：占用率不可比、33% 接近 WE3D defer 历史值、全屏 pass 与带宽为结构性差异、S8 收益被固定成本稀释；提出同口径验证步骤与改进方向 |
