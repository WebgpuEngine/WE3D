# S8-P · BVH 与提交顺序代码复核记录

> **状态**：2026-12-17 执行完成。性质：只读复核（未改 `src/we`、未跑门禁、未新增基线）。
> **依据**：`S8-P-复核方案.md` C1–C7 + §3 e2e/perf 盘点；`S8-工作方案.md` §1 / §3 决策记录。
> **判定口径**：每项「成立 / 偏差 / 待确认」+ 证据（路径:行号）；偏差触发方案修正，涉及 D3/D8 的须回报用户。**最终 D3 已重拍为 C（A/B 为备选），S8-P 准入通过。**

---

## 0. 结论摘要（先看这里）

| 项 | 结论 | 是否触发方案修正 |
| --- | --- | --- |
| C1 三个空壳数量与调用链 | **成立**（2 个 `getVisibleInBVH` + 1 个 `generateBundleOfCameraAndBVH`） | 否 |
| C2 AABB 数据源与节点归属 | **偏差 ×3**：`Box3s` 裸数组无 owner 映射；每帧清空重建（非 refit）；skinned/morph 的 AABB 不随形变更新 | **是（D3=B 准入前提不成立）** |
| C3 可见性入口共享性 | **偏差**：透明路径确实共用同一入口 | **是（S8-2 通道隔离必须前置）** |
| C4 OPAQUE/MASK 判定可达性 | **偏差**：`_material` 在实体侧可得，但 `entityManager` push 点无实体引用；MASK 仅在 clusteredForward 有早退，legacy forward 无 | **是（D7=A 输入源需改）** |
| C5 不透明队列与共用关系 | **成立**（含 shadow 必须排除的确认） | 否 |
| C6 perf 计数扩展点 | **成立**（需补 4 处 + 导出类型字段） | 否 |
| C7 开源 BVH 可行性 | **成立**（D1=A 依据确认） | 否 |

**总计 4 项偏差（C2/C3/C4 + C2 内部 3 个子项）**，其中 **C2 的第 3 条直接动摇 D3 的准入前提**——已回报用户并**重拍为 C**（详见 §3）。其余为实施级修正，不推翻 D1/D2/D4–D9。

---

## 1. C1–C7 逐项结论

### C1 · 三个空壳的真实数量与调用链 — **成立**
- `scene.ts:837` tick 调 `updateBVH()`；`:845-846` `updateBVH()` 调 `generateBundleOfCameraAndBVH()`（未 `await`）；`:851` 空方法。
- `baseCamera.ts:788-790` 与 `baseLight.ts:481-483` 两个 `getVisibleInBVH()` 均 `return true`。
- 调用点：`entityBundleMaterial.ts:460/464`（`getDrawModeArrayOfInstances`，不透明批量）、`:600/606`（`getDrawModeArrayOfPerInstance`，逐实例透明）。
- **结论**：§1「2+1 共 3 个空壳」表述准确。`updateBVH()` 未 `await` 属既有约定（bundle 为空、同步生成），D1=A 自建 BVH 若做异步重建需显式处理；本轮按同步实现，不改该调用形态。

### C2 · AABB 数据源与节点归属 — **偏差（3 条）**
- **C2.1 裸数组无 owner 映射 — 偏差**：`scene.ts:275` `Box3s: boundingBox[] = []`；`nodeObject.ts:705-711` `updateSelfAttribute()` 每帧 push 世界 AABB（只含 min/max），**不携带 NodeObject / UUID**。D1=A 自建 BVH 若以 `Box3s` 为叶，无法映射回节点做 `getVisibleInBVH(node)` 查询。
  - **修正方向**：S8-1 在 `Box3s` 之外另建 `Map<Box3, NodeObject>`（或扩展元素类型带 `owner`），由 `updateSelfAttribute()` 同步写入；不复用场景级 `boundingBox`。
- **C2.2 每帧清空重建而非 refit — 偏差**：`scene.ts:759` `onBeforeUpdate()` 每帧 `this.Box3s = []`；`:833-835` 每帧 `generateBox()` 重新聚合。即数据源是**每帧全量重建的快照**，不是持久树结构；D1=A 描述的「`fixed` 复用 / `dynamic` 每帧 refit」与当前机制不符。
  - **修正方向**：S8-1 自建 BVH 自建持久节点池，`fixed` 叶不随 `Box3s` 清空丢弃、按 owner 复用；`dynamic` 叶按新 AABB refit。该池是新增结构，不改 `Box3s` 既有语义。
- **C2.3 skinned/morph AABB 不随形变 — 偏差（D3=B 准入前提不成立）**：`baseEntity.ts:199` `boundingBox` 由 `setBoundingBox()`（`:541-544`）或 `generateBox(position)`（`:546-551`）从**静态顶点位置**一次性生成；`entityBundleMaterial.ts:211-232/236-248` `generateBoxAndSphere()` 同样只读静态 `position`；`nodeObject.ts:705-711` 每帧仅用 `matrixWorld` 变换该静态盒。**未见任何按 morph target / joint matrix 更新 `Entity.boundingBox` 的代码路径**（morph/joint buffer 更新见 `baseEntity.ts:642-646`，不改 AABB）。
  - **影响**：D3=B 拍板「全量剔除，含 skinned/morph」的前提——所有节点 AABB 可信——**不成立**。形变后的顶点可移出静态 AABB，视锥裁剪会把仍可见的形变几何误剔除，导致 popping / 像素漂移。
  - **处置（已完成）**：回报用户后**重拍为 C**——保留全量剔除、不加额外防护，靠 AABB 外扩 + 零漂移门禁兜底，明确接受 popping / 漂移风险。备选 ① A（skinned/morph 保守判可见，零风险、收益降低）；② B（形变感知 AABB，CPU 按 morph/joint 每帧重算，成本高、超出 S8 范围、与 S2 冻结语义可能耦合）。A/B 当前不采用，仅在实测漂移不可接受时启用。

### C3 · 可见性入口的共享性与透明通道影响 — **偏差**
- `entityBundleMaterial.ts:446-471`（不透明批量）与 `:587-617`（逐实例透明）**均调用同一个** `camera.getVisibleInBVH()`（`:460` vs `:600`）；`entityManager.ts:68-125` 消费不透明、`:131-164` 消费透明。
- **确认**：直接把 `getVisibleInBVH()` 改为 BVH 查表会同时剔除透明对象，改变 S4 已冻结的透明行为；且 `getDrawModeArrayOfPerInstance()` 在 `:584-585` 有「透明 pass 为空即早退」守卫，透明距离链（`:610-612`）依赖逐实例结果。
- **修正方向（S8-2 前置）**：通道隔离——只在 `getDrawModeArrayOfInstances()` 路径接 BVH；`getDrawModeArrayOfPerInstance()` 保持恒 `true`（或由 `kind`/renderPass 参数显式区分）。D2=A 结论不变（仍仅相机通道），但 S8-2 的实现描述须更新为「先隔离、再接入」，不能写「透明复用同一入口但不改行为」。

### C4 · OPAQUE / MASK 判定可达性 — **偏差**
- `entityBundleMaterial.ts:770-773` 确有 `this._material instanceof GltfPBRMaterial && this._material.inputValues.description.alphaMode === 'MASK'` 用法，证明**实体侧**可取 `alphaMode`；`GltfPBRMaterial.ts:147/248-253`、`PBRMaterial.ts:207-213/430-435` 口径确认。
- **偏差点**：
  1. `entityManager.ts` 的 `entity` 类型为 `BaseEntity`（`:9/40`），push 不透明命令时（`:96-102`）**无实体引用可直接传给 `I_renderPassOptions.nodeObject`**——`nodeObject` 字段虽在类型里（`renderManagerTypes.ts:88`），但此处拿不到；实例列表在 `this.instances.get(entity)`（`:13`）。
  2. MASK 早退目前只在 `createShadowMapDC()`（`entityBundleMaterial.ts:765-775`）且仅 `clusteredForward` 下生效，**legacy forward 的 MASK 无同类判定**；`getTransparent()`（`:206-209`）只区分 blend / 非 blend，MASK 仍走不透明 pass。
- **修正方向（D7=A 输入源调整）**：`sortable` 不从 `entityManager` push 点推导，改在 `getDrawModeArrayOfInstances()` 内按 `this._material` 判定并随 `drawData` 一同输出，或在 `entityManager` 通过 `(entity as EntityBundleMaterial)._material` 显式取（需收窄类型）。legacy PBR 的 `alphaMode` 数字编码（MASK=1）须归一化到同一 `sortable` 布尔；MASK 一律 `sortable=false`。

### C5 · 不透明队列结构与 `renderForwaredDC` 共用关系 — **成立**
- `renderManager.ts:44-91`：forward/clusteredForward/MSAA/shadowmapOpaque 均为 `I_renderDrawCommand`（pipeline Map，`renderManagerTypes.ts:14-24`）；透明为 `I_renderDrawOfDistancesLine`（`:37-42/58-61`）。
- `renderManager.ts:265-320`：透明分支 `:272-277` 存 `distance`，不透明分支 `:285-294` 存 pipeline Map；`:425-505` `renderForwaredDC()` 两层循环为四通道共用；`:554-589` 透明远→近排序（S4 冻结，不动）。
- `entityManager.ts:75` `getDrawModeArrayOfInstances()` 返回整批 bundle 作为单条 drawData，D6=A「bundle 不拆分、command 级距离」可行。
- **结论**：D4=A / D5=A / D6=A 前提成立；shadowmapOpaque 必须在 push 侧显式排除（保持原 Map 分支），不改 `doDraw()` 绑定语义。`renderPassName.ts:55-63` 的近→远设计注释仍在，未实现。

### C6 · perf 计数扩展点与导出影响 — **成立**
- `frameStats.ts:50-137`：`FrameStats` 有 `beginFrame/endFrame/incDrawcall/snapshot/report/reset`；计数快照 `I_FrameStatsSnapshot`（`:8-27`）与 `emptySnapshot()`（`:36-46`）为集中定义，`report()` 的 `average`（`:115-125`）逐字段累加。
- `perfHarness.ts:161-177`：`I_PerfHarnessReport.render.cpu = frameStats.report(...)`，新增字段自动随报告透出。
- `index.ts:338-339`：`FrameStats`/`frameStats`/`I_FrameStatsSnapshot`/`I_FrameStatsReport` 已在 barrel；新增**字段**不改导出符号，`check:exports` ratchet 不触发。
- **修正方向（S8-0）**：在 `I_FrameStatsSnapshot` + `emptySnapshot()` + `report().average` 三处补 `visibleInstances/culledInstances/sortedCommands` 字段并加计数点；无需新增导出。

### C7 · 开源 BVH 可行性 — **成立（D1=A 依据确认）**
- 检索结论（2026-12-17）与复核方案 §2 一致：`bvh.js`（MIT/v0.0.13/WIP，Erin Catto 动态 AABB 树，引擎无关，~31 star）；`three-mesh-bvh` 强绑 three.js；`@pmndrs/bvh` 面向 GPU ray tracing + WASM；`tinybvh` C++/WASM；`flatbush`/`@zakkster/lite-bvh` 仅 2D；`bvh-tree`/`bvh`/`bxh` 静态 raycast。
- **结论**：D1=A 自建、借鉴 Erin Catto 的依据成立；`bvh.js` 仅作算法参考，不进入 `package.json`。

---

## 2. e2e / perf 场景盘点（§3）

| 项 | 盘点结果 |
| --- | --- |
| 不透明基线用例 | `e2e-cases/clusteredForward/` 11 组 `.html/.ts`（`cluster_grid`、`cluster_light_lists`、`empty_scene`、`material_ibl_multilight`、`material_ibl_only`、`material_mask_unlit`、`material_shadow_slots`、`transmission_camera_picking`、`transmission_camera_resize`、`transmission_exit_light`、`transmission_ior_volume`、`transparent_blend_only`、`transparent_mixed_depth` 等）；另 `geometry/`、`gltf/`、`gltfPbr/` 走 forward 的用例可复用 |
| 基线位置与数量 | `tests/e2e/baseline/`：`examples.spec.ts-snapshots/` **122** 张、`bol.spec.ts-snapshots/` 1 张、`env-webgpu.spec.ts-snapshots/` 1 张，合计 **124** 张（与 S0 记录一致） |
| clusteredForward perf 场景候选 | `e2e-cases/clusteredForward/material_ibl_multilight.ts`（多光源 + gltfPbr 不透明）适合 D 档；`cluster_grid.ts` 适合 cluster 开销对照 |
| 高 overdraw 场景 | 搜索 `spark/fire/particle/smoke/overdraw/overlap` 关键字在 `e2e-cases/` **无命中**；`particles/` 目录为空占位。**无现成高 overdraw 场景**。S8-0 须用现有不透明场景 + 相机贴近/多层重叠摆放构造，**不新增 e2e**（D9 之外不扩基线） |
| perf harness 用法 | `examples/performance/perf-harness/` + `../s0/perf-harness-implementation.md` §5.2：配置 `perf={enabled:true,gpu:true,sampleFrames:60,...}`，输出 `render.cpu/gpu.passAvg`、`nonRender`；`window.__WE3D_PERF__` 可读；A/B/C/D 采样口径可复现 |

---

## 3. 偏差清单与对决策的影响

| # | 偏差 | 级别 | 对 D1–D9 的影响 | 处置 |
| --- | --- | --- | --- | --- |
| P1 | C2.3 skinned/morph 的 AABB 不随形变，D3=B「全量剔除」前提不成立 | **拍板级** | D3 已重新拍板 | **2026-12-17 重拍为 C**：保留全量剔除、不加额外防护，靠 AABB 外扩 + 零漂移门禁兜底，用户接受 popping / 漂移风险；A（保守剔除）/ B（形变感知 AABB）备注为可选退路，当前不采用 |
| P2 | C2.1 `Box3s` 无 owner 映射 | 实施级 | D1=A 实现细节：需补 `owner` 映射 | 修正 `S8-工作方案.md` §4 S8-1：新增 owner 映射步骤 |
| P3 | C2.2 每帧清空重建，非持久 refit | 实施级 | D1=A 描述与机制不符 | 修正 S8-1：`fixed` 叶池复用 / `dynamic` refit 为新增结构，不改 `Box3s` |
| P4 | C3 透明与不透明共用可见性入口 | 实施级（高） | D2=A 不变；S8-2 实现须前置通道隔离 | 修正 S8-2：先隔离再接入，删「透明复用同一入口但不改行为」表述 |
| P5 | C4 MASK 判定只在 clusteredForward 早退、legacy forward 无；push 点无实体引用 | 实施级 | D7=A 输入源须改 | 修正 S8-3：sortable 在实体侧推导，MASK 一律 false |

**不推翻**：D1=A（C7 确认）、D2=A（隔离后仍成立）、D4=A、D5=A、D6=A、D7=A、D8=B、D9=A 均保持；**D3 已重拍为 C**（见 §3 P1 / §4），A/B 为可选退路。

---

## 4. 准入判定

- 核心假设 C1/C5/C6/C7 成立；C2/C3/C4 出现偏差。
- **判定：通过准入（附风险接受）**——P1 已由用户重拍为 C（风险接受，A/B 为备选退路），P2–P5 实施级修正已同步 `S8-工作方案.md` §4，可进入 S8-0。
- 本步骤未改代码、未跑门禁、未新增基线，符合 S8-P 只读约束。

---

## 5. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S8-P 执行完成：C1 成立；C2 偏差 3 条（含 D3 前提不成立）；C3/C4 偏差；C5/C6/C7 成立。基线 124 张、无现成高 overdraw 场景。产出本记录并据 P2–P5 修正方案 |
| 2026-12-17 | D3 经用户重新拍板为 **C**（保留全量剔除、风险接受；A/B 为可选退路）；P1 关闭，S8-P 准入通过 |
