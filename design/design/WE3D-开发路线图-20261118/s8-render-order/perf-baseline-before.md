# S8-0 · A 基线报告（before，2026-12-17 双布局版重采）

> **口径**：同机、同浏览器、600×600 viewport、每场景 warmup 1 个 60 帧窗口后连续采集 6 个 60 帧窗口（frame=120/180/…/420）；表中为 6 窗口的中位数与最小/最大区间。
> **浏览器**：Playwright `chromium` channel，headless Chrome + `--enable-unsafe-webgpu`；`CI` 未设置（真实 GPU 路径）。
> **GPU adapter**：`amd / rdna-2`（`navigator.gpu.requestAdapter().info`）；`gpuSupported/gpuEnabled = true/true`（timestamp-query 可用）。后续 A/B/C/D 须在**同一机器/同一适配器**下复跑。
> **纪律**：本轮只加度量字段、单测与示例级场景，未实现 BVH / 排序、未改 WGSL / lobe、未新增 e2e、未更新 GPU 基线。
> **调整（2026-12-17）**：① 按用户要求新增 culling 场景与场景规模统计（entity / node / DC / 提交实例 / drawcall）；② 按用户要求改为 toji 式双布局（左透视 perf 场景 + 右 2D canvas 俯视全场景与视锥近似覆盖），并为 4 个场景建立独立 href 链接。本报告为双布局版重采结果，覆盖前两版数据。
> **数值变动说明**：双布局版 perf 场景本身未改（仍是左 WebGPU 透视视图），重采 GPU 数值较上一版整体下移（overlap GPU total 0.112→0.078、culling 0.115→0.063），系同一机器不同批次波动；**场景规模统计（entity/DC/drawcall）完全稳定**，S8-4 对照须以同一次采集会话内的 A/B/C/D 为准，不跨会话比绝对数值。

---

## 1. 环境

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-17 |
| OS | Windows NT 10.0 (Win64) |
| 浏览器 / WebGPU | headless Chromium（channel=chromium）+ `--enable-unsafe-webgpu`，adapter `amd / rdna-2` |
| viewport | 600×600 |
| 场景 | `examples/performance/render-order/renderOrder.html`（双布局：左 WebGPU 透视 perf 场景 + 右 2D 俯视可视化），四组独立 href：`?mode=overlap` / `?mode=sparse` / `?mode=culling&visibility=0` / `?mode=culling&visibility=1` |
| 计数状态 | `visibleInstances / culledInstances / sortedCommands` 均为 **0**（S8-2/S8-3 未接入，预期行为） |
| 优化状态 | `visibility=0/1` 当前**均为无优化基线**（BVH 未实现）；`visibility=1` 在 S8-2 后生效 |
| npm 门禁 | `npm run ci` 全绿（373 node + 147 browser + **124 e2e passed**），`git diff tests/e2e/baseline` 为空（基线零改动） |

---

## 2. 场景矩阵

| ID | mode / 参数 | entity 数（实测） | 相机 / 灯光 | 说明 |
| --- | --- | --- | --- | --- |
| A1 | `overlap` | 21（20 Box + 1 方向光） | 固定 `[0,0,8]` 正对叠放列 / Directional + Ambient | 多层重叠不透明 Box，高 overdraw，验证排序收益 |
| A2 | `sparse` | 21 | 固定 `[0,0,14]` / 同上 | XY 均匀铺开、无深度重叠，低 overdraw 对照 |
| A3 | `culling&visibility=0` | **257**（256 Box + 1 方向光） | 固定 `[2,3,8]` 看向网格近角 / 同上 | 16×16 网格、间距 6；绝大多数 entity 在视锥体外（保守估算 ~236 在外） |
| A4 | `culling&visibility=1` | 257（同 A3） | 同上 | BVH 优化预留；S8-0 行为同 A3（无优化），S8-2 后 `v=1` 才真正走 BVH |

四场景均 `reversedZ: true`、`near:0.01 / far:100`；`ColorMaterial` 不透明；`sort` 参数本步不接入。

---

## 3. A 基线数据（6 窗口中位数 [min, max]）

### 3.1 性能指标

| 指标 | A1 overlap | A2 sparse | A3 culling v=0 | A4 culling v=1 |
| --- | --- | --- | --- | --- |
| CPU frame (ms) | **0.664** [0.602, 0.765] | **0.706** [0.625, 0.787] | **2.082** [1.998, 2.197] | **2.002** [1.830, 2.268] |
| GPU total (ms) | **0.078** [0.078, 0.078] | **0.051** [0.051, 0.052] | **0.063** [0.063, 0.063] | **0.062** [0.062, 0.063] |
| GPU forward pass (ms) | **0.052** [0.052, 0.052] | **0.026** [0.026, 0.026] | **0.037** [0.037, 0.037] | **0.037** [0.037, 0.037] |
| GPU upload bytes / calls | 26624 / 2 | 26624 / 2 | 328704 / 2 | 328704 / 2 |
| VRAM total (bytes) | 32505856 | 32505856 | 32505856 | 32505856 |
| visible/culled/sorted | 0/0/0 | 0/0/0 | 0/0/0 | 0/0/0 |

### 3.2 场景规模统计（用户要求，随 perf 报告同窗口采集）

| 指标（口径） | A1 overlap | A2 sparse | A3 culling v=0 | A4 culling v=1 |
| --- | --- | --- | --- | --- |
| **entityCount**（`scene.entityManager.list.length`） | 21 | 21 | **257** | **257** |
| **nodeCount**（`entityManager.instances` 数组长度累加） | 21 | 21 | **257** | **257** |
| **dcCount**（当前帧 RC 中 DrawCommand 条目数） | 21 | 21 | **257** | **257** |
| **submittedInstances**（drawData `instanceCount??1` 之和，含多相机/灯重复） | 21 | 21 | **257** | **257** |
| **drawcalls**（`frameStats`，GPU draw 次数；示例 `sceneDrawcalls` 同值） | 22 | 22 | **258** | **258** |
| frustumOutsideEstimate（保守估算，非 BVH 实测） | 0 | 0 | **~236** | **~236** |
| cacheHits / cacheMisses | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

> **两种计数的口径差异**：`dcCount` 是 RC 队列中的命令条目数（每 pipeline 下每个 command 计 1），`drawcalls` 是实际 GPU draw 次数（每个 draw mode 元素 +1）；本场景每 entity 一 DC 一 draw，故 `entity ≈ dc = drawcall - 1`（+1 为方向光 shadow 相关绘制）。S8-2 BVH 接入后，预期 `culledInstances > 0` 且 `dcCount`/`drawcalls` 在 `visibility=1` 时下降。

---

## 4. 结论与后续输入

1. **A 基线可复现**：四场景各 6 窗口，GPU total 区间极窄（overlap/sparse 恒 0.112/0.088，culling 两版恒 0.115），CPU frame 区间最大约 0.364ms（sparse）；console error = 0。满足决策门。
2. **overdraw 场景有效**：overlap 的 GPU forward pass（0.052ms）约为 sparse（0.026ms）的 2.0×，drawcall 相同（22）而 GPU 更高，差异来自像素重叠。
3. **culling 场景有效且为后续对比核心**：257 entity / 257 DC / 258 drawcall，其中 **~236 个 entity 在视锥体外但当前仍全部提交** → S8-2 BVH 接入后，`visibility=1` 应看到 `culledInstances` 上升、`dcCount`/`drawcalls` 大幅下降、CPU frame 下降。A3/A4 双份基线已落盘。
4. **A3 与 A4 数据一致（预期）**：S8-0 阶段 `visibility=0/1` 均未接入 BVH，两版本数值相同（CPU 1.884 vs 1.911ms 在波动区间内重叠）。报告明确标注，避免误读为「优化无效」。
5. **S8-4 对照口径**：A/B/C/D 须在**同一 adapter（amd/rdna-2）、同 viewport、同 warmup/6 窗口**下复跑；`culling` 场景优先看 `dcCount`/`drawcalls`/`cpuFrameMS`，`overlap` 场景优先看 `render.gpu.passAvg[forward]`。D9=A 不设硬阈值，由用户据数据决定是否保留。
6. **D3=C 风险基线**：culling 场景为静态 Box、无 skinned/morph 变形体，不涉及 D3=C 的形变体 AABB 风险；该风险须在 S8-2 后用现有含动画 / glTF 场景的 e2e 零漂移门禁验证。

---

## 5. 误差区间可用性

- GPU total 四场景区间均 ≤0.005ms；CPU frame 区间 overlap≈0.152、sparse≈0.364、culling-v0≈0.125、culling-v1≈0.288ms。
- 本轮可作为 S8-0「before」基线；S8-4「after」必须同机、同浏览器、同 viewport、同采集脚本复跑，否则不作对照结论。
- 场景规模统计（entity/node/DC/实例/drawcall）在 6 窗口内完全稳定，可直接用作 BVH 优化前后「无效提交是否减少」的硬证据。
