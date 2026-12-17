# S8 · toji/webgpu-bundle-culling 借鉴分析

> **状态**：2026-12-17 分析并获用户同意采纳建议。来源：demo <https://toji.github.io/webgpu-bundle-culling/>，源码 <https://github.com/toji/webgpu-bundle-culling>（README + `index.html` 全量源码已审阅）。
> **性质**：原理/展示形态参考，不 vendor 代码、不新增依赖（对齐路线图 §十 D4「以原理为主，不直译」）。

---

## 1. 它做什么（源码事实）

WebGPU **GPU compute 线性视锥剔除** + **indirect instanced draw** + **RenderBundle 缓存**演示，6 种渲染模式：

`naive` / `instanced` / `culled` / `renderBundleNaive` / `renderBundleInstanced` / `renderBundleCulled`

- 剔除完全在 compute shader（`isVisible`）：取实例模型矩阵原点，用**半径 1.0 的包围球**对 6 个视锥平面 `dot(plane, pos) < -radius` 测试；源码 TODO 承认半径/中心硬编码需通用化。
- 可见实例通过 `atomicAdd(&indirectArgs.instanceCount, 1)` 写入压缩索引 buffer，顶点着色器用 `culled.instances[instanceIndex]` 映射回真实索引。
- RenderBundle 缓存静态命令，配合动态 indirect buffer 实现「bundle 不变、绘制数量每帧变」。
- 初始化时 `instances.sort(按到中心距离)`，注释明确「draw nearest first to improve overdraw」。
- UI：`Frame GPU ms / Compute ms / Render ms` 分列 + 模式切换 + 场景规模滑块。
- **没有 BVH / octree / 任何层次空间结构**——每 drawable 每帧线性扫描全部实例。

---

## 2. 对 S8 的判断

| 点 | 判断 | 处置 |
| --- | --- | --- |
| 视锥 6 平面 + 包围体测试 | **可借鉴**：S8-1 自建 BVH 子树裁剪用 AABB vs 6 平面，比它更准确 | 纳入 S8-1 设计 |
| 按距离排序降 overdraw | **原理印证**：与 S8 D5/D6「近→远提交」同源；它是静态排实例 buffer，我们是每帧排 command | 纳入 S8-3 依据 |
| 模式切换 + Compute/Render 分列统计 | **强烈建议借鉴**：与 S8-0/S8-4 的 A/B/C/D 对照同思路 | 已落实为 4 场景独立链接 + `visible/culled/sorted` 统计 |
| GPU culling + indirect draw | **不适合 S8 当前范围**：需改 `DrawCommandGenerator` 整条提交链，与 D1=A 自建 CPU BVH 冲突 | 不纳入 S8，作为未来独立 GPU 剔除方向参考 |
| RenderBundle | **不适合**：与每帧变动的距离排序队列不兼容；引擎已有 pipeline/derived cache | 不纳入 S8 |

---

## 3. 已落实的借鉴（用户同意）

1. **双布局展示（视锥真实联动）**：仿 toji 的「主视图 + overhead」——左 WebGPU 透视视图（perf 度量场景），右 2D canvas 俯视图（全场景点位 + **黄色网格=左侧相机真实视锥在 y=0 地面的覆盖**，彩色=视锥内、灰=视锥外）。视锥覆盖与内外判定均从左侧相机的 `BackOfViewMatrix`/`RightOfViewMatrix`/`UpOfViewMatrix`/`fov`/`aspect`/`Near`/`Far` 真实参数计算，每帧在 `onAfterRender` 重绘，**拖动相机时右侧视锥与彩色点位同步变化**（实测视锥内 69→49、相机位置变化，0 console error）。右视图纯 HTML 绘制，不参与 perf，避免第二个 WebGPU scene 污染 `frameStats` 全局单例。
2. **场景规模统计**：每帧输出 `entityCount / nodeCount / dcCount / submittedInstances / drawcalls / frustumOutsideEstimate`，对应 toji 的 `totalInstances` 与 GPU 时间分列。
3. **4 个独立 href 链接**：`mode=overlap` / `mode=sparse` / `mode=culling&visibility=0` / `mode=culling&visibility=1`，写入 `examples/performance/index.html`，对应 toji 的模式切换。

---

## 4. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 拉取 demo/README/`index.html` 源码完成分析；用户同意建议，双布局 + 独立链接 + 统计输出已落实（`renderOrder.html` / `main.ts` / `performance/index.html`），S8-0 门禁与 A 基线重采通过 |
| 2026-12-17 | 用户反馈「双布局无联动、右侧未体现真实视锥覆盖」→ 改为由左侧相机真实参数每帧计算视锥地面覆盖（网格采样法，规避相机上仰时四棱无地面交点的问题）与逐 entity 内外判定；实测拖动相机后黄色覆盖旋转、视锥内 69→49 联动更新；CI 全绿、基线零改动 |
