# Sponza Clustered Forward 性能分析与优化方案

> 记录 2026-12-14 对 `examples/clusteredForward/toji_sponza.html` 的对照测试、与 `toji/webgpu-clustered-shading` 的结构差异，以及据此确定的优化方向。

## 一、测试口径

- 页面：`examples/clusteredForward/toji_sponza.html`
- 分辨率：`640×360`（`useDevicePixelRatio:false`，页面默认画布）
- `range=2`，相机与灯静止，无动画输入
- 材质：`gltfPbr` / `minimalClusteredPbr` 各跑一轮
- 模式：`forwardRender` / `clusteredForward`
- 每轮稳定 2.5 秒后读取状态栏 FPS 与诊断面板
- 环境：headless Chromium + WebGPU；`timestamp-query` 不支持，GPU compute 显示 `n/a`
- 加速比 = Clustered FPS / Forward FPS

诊断面板显示簇表头与每簇灯数：`clusters=3840`，`globalLights=0`，`overflow` 为 `0xffffffff` 的簇数。平均灯数只统计未溢出簇。

## 二、改造前数据

### gltfPbr

| 灯数 | Forward FPS | Clustered FPS | 加速比 | 簇数 | 平均/最大灯 | 回退簇 | CPU 建表 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 16 | 60.0 | 60.0 | 1.00× | 3840 | 0.2 / 6 | 0 | 0.0 ms |
| 64 | 60.0 | 60.0 | 1.00× | 3840 | 0.6 / 16 | 0 | 0.1 ms |
| 128 | 57.1 | 60.0 | 1.05× | 3840 | 1.1 / 26 | 0 | 0.0 ms |
| 256 | 28.5 | 60.0 | 2.11× | 3840 | 2.1 / 50 | 0 | 0.1 ms |
| 512 | 13.1 | 18.1 | 1.38× | 3840 | 2.4 / 64 | 100 | 0.4 ms |
| 1024 | 6.1 | 3.7 | **0.61×** | 3840 | 0.9 / 64 | 268 | 0.8 ms |

### minimalClusteredPbr

| 灯数 | Forward FPS | Clustered FPS | 加速比 | 簇数 | 平均/最大灯 | 回退簇 | CPU 建表 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 16 | 60.0 | 60.0 | 1.00× | 3840 | 0.2 / 6 | 0 | 0.0 ms |
| 64 | 60.0 | 60.0 | 1.00× | 3840 | 0.6 / 16 | 0 | 0.0 ms |
| 128 | 58.0 | 60.0 | 1.03× | 3840 | 1.1 / 26 | 0 | 0.1 ms |
| 256 | 27.6 | 60.0 | 2.17× | 3840 | 2.1 / 50 | 0 | 0.3 ms |
| 512 | 13.3 | 60.0 | **4.51×** | 3840 | 2.4 / 64 | 100 | 0.3 ms |
| 1024 | 6.2 | 23.0 | **3.71×** | 3840 | 0.9 / 64 | 268 | 0.5 ms |

### 关键观察

1. 16/64 灯两者均达 60 FPS 上限，差异被掩盖。
2. 128 灯起 Forward 开始掉帧，Clustered 仍保持 60 FPS。
3. 512 灯出现 100 个溢出簇；1024 灯出现 268 个溢出簇。
4. 同样 1024 灯和 268 个回退簇，gltfPbr 只有 3.7 FPS，而 minimal 有 23.0 FPS：溢出回退会把像素推回全灯 PBR 循环，放大 BRDF / 纹理 / IBL 成本。
5. 当前 CPU 建表仅 0.0~0.8 ms，不是主要瓶颈。

## 三、与 toji/webgpu-clustered-shading 的结构差异

参考项目 `js/webgpu-renderer/shaders/clustered-compute.js`：

- `TILE_COUNT = [32, 18, 48]`，`TOTAL_TILES = 27648`
- `MAX_LIGHTS_PER_CLUSTER = 100`
- `CLUSTER_LIGHTS_SIZE ≈ 11.3 MB`
- 每个 cluster 先构建 view-space AABB，再用球-AABB 距离判定灯影响
- 每簇灯数超过 100 时直接截断，不回退到全灯
- 片元 PBR 为极简 Cook-Torrance，编译期 defines 裁剪，无 IBL / 阴影 / 多 lobe

WE3D 当前：

- `tileWidth=32, tileHeight=32, depthSlices=16`
- `V_maxClusterCapacity=64`
- `V_maxTableBytes=8 MB`
- 线性深度切片
- 溢出写 `0xffffffff`，片元回退 `fullLightRange()`（全灯循环）

## 四、优化方案

### P0 · 去掉溢出后的全灯回退

当前溢出会让整簇像素退回遍历全部灯，是 512/1024 灯性能悬崖的直接原因。

改为：溢出时把 count 截断到 capacity，保留已写入的灯，不再回退全灯。

### P1 · 提高簇粒度与容量

toji 的 `TILE_COUNT=[32,18,48]` 是**屏幕 tile 数量**，不是像素尺寸。WE3D 改为按固定 tile 数推导像素 tile 尺寸：

- `tileCountX=32`，`tileCountY=18`，`depthSlices=48`
- 640×360 时 tile 为 20×20 px，簇数 27648；1920×1080 时 tile 为 60×60 px，簇数仍为 27648
- 深度切片由线性改为指数切分
- `V_maxClusterCapacity: 64 → 100 → 256`
- `V_maxTableBytes: 8 MB → 12 MB → 32 MB`

目标是减少每簇灯数与满簇数量，并让不同分辨率下簇数稳定。1024 灯实测最大每簇灯数为 139，256 容量下不再发生截断。

### P2 · 保留最近灯（后续增强）

容量提升到 256 后，1024 灯场景已无截断；按距离排序保留最近 N 盏灯仍作为更高密度场景的后续增强项，避免未来容量再次触顶时出现簇间灯光突变。

### P3 · 再优化 PBR / presentation

数据表明无溢出时 minimal 与 gltfPbr 均可 60 FPS；PBR 优化应放在溢出问题解决之后。

### P4 · GPU timestamp

在支持 `timestamp-query` 的设备上测量 `compute` / `clusteredForward` opaque / `toneMapping` 三段耗时，定位剩余 gap。

## 五、验收口径

- 页面右上角诊断面板可通过「关闭数据输出」按钮关闭；关闭时跳过 timestamp 打点、簇表回读与 DOM 更新，避免测量时自身开销。
- 重跑同一组 16/64/128/256/512/1024 灯对照；
- 回退簇数量应显著下降，1024 灯 gltfPbr 不再慢于 Forward；
- 既有 e2e 无视觉漂移，或仅对受影响用例更新 GPU 基线；
- `npm run ci:no-e2e` 全绿，完整 e2e 通过。

## 六、改造后数据

优化内容：固定 32×18×48 tile、指数深度切片、每簇容量 64→256、表上限 8→32 MB、满簇截断替代全灯回退。

### gltfPbr

| 灯数 | Forward FPS | Clustered FPS | 加速比 | 簇数 | 平均/最大灯 | 满簇 | CPU 建表 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 16 | 60.0 | 60.0 | 1.00× | 27648 | 0.7 / 4 | 0 | 0.1 ms |
| 64 | 60.0 | 60.0 | 1.00× | 27648 | 2.9 / 9 | 0 | 0.1 ms |
| 128 | 58.0 | 60.0 | 1.03× | 27648 | 4.9 / 17 | 0 | 0.0 ms |
| 256 | 28.1 | 60.0 | 2.14× | 27648 | 8.9 / 35 | 0 | 0.1 ms |
| 512 | 12.7 | 60.0 | 4.72× | 27648 | 18.6 / 72 | 0 | 0.3 ms |
| 1024 | 7.0 | 60.0 | **8.57×** | 27648 | 34.4 / 139 | 0 | 0.4 ms |

### minimalClusteredPbr

| 灯数 | Forward FPS | Clustered FPS | 加速比 | 簇数 | 平均/最大灯 | 满簇 | CPU 建表 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 16 | 60.0 | 60.0 | 1.00× | 27648 | 0.7 / 4 | 0 | 0.0 ms |
| 64 | 60.0 | 60.0 | 1.00× | 27648 | 2.9 / 9 | 0 | 0.1 ms |
| 128 | 56.1 | 60.0 | 1.07× | 27648 | 4.9 / 17 | 0 | 0.1 ms |
| 256 | 27.6 | 60.0 | 2.17× | 27648 | 8.9 / 35 | 0 | 0.2 ms |
| 512 | 12.4 | 60.0 | 4.84× | 27648 | 18.6 / 72 | 0 | 0.3 ms |
| 1024 | 6.1 | 60.0 | **9.84×** | 27648 | 34.4 / 139 | 0 | 0.5 ms |

## 七、改造前后结论

| 灯数 | gltfPbr Clustered 前 → 后 | minimal Clustered 前 → 后 | 簇数 | 溢出/满簇 |
|---:|---:|---:|---:|---|
| 256 | 60.0 → 60.0 | 60.0 → 60.0 | 3840 → 27648 | 0 → 0 |
| 512 | 18.1 → 60.0 | 60.0 → 60.0 | 3840 → 27648 | 100 → 0 满簇 |
| 1024 | 3.7 → 60.0（16.2×） | 23.0 → 60.0（2.6×） | 3840 → 27648 | 268 回退 → 0 满簇 |

- 1024 灯 gltfPbr 从 3.7 FPS 提升到 60 FPS，且不再慢于 Forward（加速比 0.61× → 8.57×）。
- 512 灯溢出簇从 100 降为 0 满簇，gltfPbr 从 18.1 提升到 60 FPS。
- CPU 建表在 1024 灯由 0.8 ms 降至 0.4 ms，相对整帧可忽略。
- 容量提升到 256 后，1024 灯实测最大每簇灯数为 139，满簇数为 0，近距离彩色方块（不同簇保留不同灯光导致的割裂）消失。
- P2（按距离保留最近灯）仍可作为更高密度场景的后续增强；当前 1024 灯已不再触发截断。

## 八、实施记录

| 优化项 | 代码落点 | 结果 |
|---|---|---|
| 取消全灯回退 | `src/we/core/shaders/clusteredForward/buildLightTable.wgsl`、`src/we/core/clusteredForward/clusterLightTable.ts`、`gltfPBR.fs.wgsl`、`minimalClusteredPBR.fs.wgsl` | 满簇改为截断到 capacity，不再触发全灯循环 |
| 固定 32×18×48 tile + 指数深度 | `src/we/core/clusteredForward/clusterGrid.ts` | 簇数 3840→27648，跨分辨率稳定 |
| 容量 64→256、表 8→32 MB | `clusterLightTable.ts`、`clusterLightManager.ts` | 1024 灯最大每簇 139，满簇 0，近距离彩色方块消失 |
| 诊断面板 | `examples/clusteredForward/sponzaDiagnostics.ts`、`toji_sponza.ts/.html` | 显示簇统计、CPU/GPU 建表耗时；可一键关闭以消除测量开销 |
| 测试语义保持 | `clusterGrid.test.ts`、`clusterLightTable.test.ts`、`clusterLightLists.test.ts`、`clusteredForward.browser.test.ts`、`e2e-cases/clusteredForward/cluster_grid.ts`、`cluster_light_lists.ts` | fixture 用例显式使用线性深度；溢出断言改为截断断言 |

验证：

- `npm run ci:no-e2e` 全绿；
- 完整 GPU e2e 113/113 通过，无截图基线漂移；
- 1024 灯 gltfPbr / minimalClusteredPbr 均为 60 FPS，满簇 0，无 console / WebGPU 错误。

## 九、1024 灯专项记录

### 阶段对比

| 阶段 | 簇数 | 每簇容量 | 平均/最大灯 | 回退/满簇 | gltfPbr FPS | minimal FPS | 现象 |
|---|---:|---:|---:|---:|---:|---:|---|
| 原始实现 | 3840 | 64 | 0.9 / 64 | 268 回退 | 3.7 | 23.0 | 满簇回退全灯；gltfPbr 性能崩塌 |
| P0+P1（容量 100） | 27648 | 100 | 34.4 / 100 | 87 满簇 | 60.0 | 60.0 | 帧率恢复，但近处出现彩色方块/颜色割裂 |
| 最终（容量 256） | 27648 | 256 | 34.4 / 139 | 0 | 60.0 | 60.0 | 彩色方块消失，无截断 |

### 彩色方块根因

容量 100 阶段，1024 灯时有 87 个簇达到上限。GPU/CPU 建表都是按灯的输入顺序写入，达到 capacity 后停止，因此相邻簇保留的是「前 100 盏影响该簇的灯」，集合不同。近距离大量灯光重叠时，这种按输入顺序的截断会在簇边界形成硬切，视觉上就是彩色方块与颜色割裂。

这不是 PBR 公式错误，也不是阴影或 tone mapping 问题，而是**簇容量不足 + 按输入顺序截断**造成的灯光集合不连续。

### 修复

- `V_maxClusterCapacity: 100 → 256`
- `V_maxTableBytes: 12 MB → 32 MB`
- `clusterLightManager.localLimit: 100 → 256`

1024 灯实测最大每簇灯数为 139，小于 256，因此不再发生截断，也不需要启用 P2 的最近灯排序。

### 验证数据

```text
gltfPbr:
clusteredForward · 1024 盏点光 · 640×360 · 60.0 FPS
簇 27648 · 平均/最大灯 34.4/139 · 满簇 0
全局灯 0 · 灯总数 1024
CPU 建表 0.40ms · GPU compute n/a · 重建 2
无 console / WebGPU 错误

minimalClusteredPbr:
clusteredForward · 1024 盏点光 · 640×360 · 60.0 FPS
簇 27648 · 平均/最大灯 34.4/139 · 满簇 0
全局灯 0 · 灯总数 1024
CPU 建表 0.50ms · GPU compute n/a · 重建 2
无 console / WebGPU 错误
```

另外在 640×360 下截取了两种材质的首帧画面做人工检查，近距离灯光过渡连续，未再出现簇状彩色方块。

### 后续风险

当前 1024 灯已不触发截断。如果未来单簇灯数超过 256，按输入顺序截断仍可能造成类似割裂，届时应启用 P2：按到簇中心或簇 AABB 的距离保留最近 N 盏灯。
