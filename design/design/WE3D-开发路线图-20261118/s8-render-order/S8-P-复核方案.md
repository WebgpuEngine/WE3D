# S8-P · BVH 与提交顺序代码复核方案

> **状态**：2026-12-17 制定。S8-P 是 S8「渲染竖向优化（不透明）」的**前置步骤（准入关）**。D1–D9 已于同日先行拍板（D3=B / D8=B 偏离推荐），本复核用于验证拍板所依赖的源码假设；发现偏差先修正方案并回报用户、必要时重新拍板，再进入 S8-0 实施。
> **上位依据**：`S8-工作方案.md` §4 S8-P、§1 现状盘点、§3 决策记录；`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S8 行；`s3-clustered-forward/S3-扩展理解-ClusteredForward原理与提交调度.md` §7。
> **性质**：只读复核（不改代码、不触发门禁）。产出 `S8-P-复核记录.md` 与偏差清单，供确认拍板假设与修正方案使用。
> **路径口径**：下文 `src/we/...`、`e2e-cases/...`、`tests/...` 均相对项目根目录；行号为方案制定时实测值，执行时以工作区为准并记录偏差。

---

## 1. 目标与判定口径

- **目标**：在引入 BVH 与距离排序之前，独立核实 `S8-工作方案.md` §1 的每条现状假设是否成立，特别是「AABB 数据可用」「可见性入口可安全接入」「不透明队列可独立排序」三项；并检查 D3=B（全量剔除，含 skinned/morph）与 D8=B（默认开启）所依赖的前提是否成立。
- **判定口径**：每条复核项给出「成立 / 偏差 / 待确认」三态结论 + 证据（路径:行号）+ 偏差说明；出现任一「偏差」即须修正 `S8-工作方案.md` 并回报用户，**不直接进入 S8-0 实施**；若偏差影响 D3/D8 则重新拍板。
- **纪律**：只读；不改 `src/we`、不改 e2e / 基线；结论不得凭软件渲染（SwiftShader）截图推断（AGENTS §七.8）。

---

## 2. 代码复核清单（逐项核对源码）

> 按 C1→C7 顺序核对。带 ⚠ 的项为「方案假设与源码可能不一致」的高风险点，须重点确认并记录对 D1–D9 的影响。

### C1 · 三个空壳的真实数量与调用链
- 核对 `src/we/core/scene/scene.ts:837`（tick 调用 `updateBVH()`）、`:845-846`（`updateBVH()` 调用 `generateBundleOfCameraAndBVH()`，未 `await`）、`:851`（空方法）。
- 核对 `src/we/core/camera/baseCamera.ts:788` 与 `src/we/core/light/baseLight.ts:481` 两个 `getVisibleInBVH()` 均 `return true`。
- 核对调用点 `src/we/core/entity/entityBundleMaterial.ts:460/464`（`getDrawModeArrayOfInstances`，实例化不透明批量）与 `:600/606`（`getDrawModeArrayOfPerInstance`，逐实例透明）。
- **期望**：上位文档所称「3 个 `getVisibleInBVH()` 空实现」实为 **2 个 `getVisibleInBVH` + 1 个 `generateBundleOfCameraAndBVH`**；S8-工作方案 §1 按代码事实描述成立。记录 `updateBVH()` 未 `await` 是否需要改动。

### C2 · ⚠ AABB 数据源与节点归属（高风险，D3=B 放大）
- 核对 `src/we/core/scene/scene.ts:275` `Box3s: boundingBox[]`、`:759`（`onBeforeUpdate` 每帧清空）、`src/we/core/organization/nodeObject.ts:705-711`（每节点把 `Entity.boundingBox` 经 `matrixWorld` 变换后 push）与 `src/we/core/scene/sceneSurface.ts:76-78` / `src/we/core/math/Box.ts:86-104`（聚合成**场景级** `boundingBox`）。
- **期望（§1）**：「每帧 `generateBox()` 刷新包围盒」成立；但须确认 **`Box3s` 是裸 `boundingBox[]`，不携带 NodeObject 归属 / ID**，即无法直接把某个 AABB 映射回节点。若成立，则 D1=A 自建 BVH 必须新增 owner 映射（或改用其他数据源），这是 D1/D3 的直接输入。
- 核对 `src/we/core/organization/nodeObject.ts:674/705-711` 的 `DirectInWorldSpace` 两条分支是否都 push（参照 `nodeObject.test.ts:36-74` 的 P0-7 修复）；核对 `Entity.boundingBox` 对 **skinned / morph 变形体**是否覆盖——**D3=B 全量剔除要求所有节点的 AABB 都必须可信**，此项为 D3=B 的准入前提。
- **交付**：明确 AABB 数据源是否够用、需补哪些字段、skinned/morph 外扩余量口径；若变形体 AABB 不可信，回报用户并建议回退 D3=A。

### C3 · ⚠ 可见性入口的共享性与透明通道影响（高风险）
- 核对 `entityBundleMaterial.ts:446-471`（不透明批量）与 `:587-617`（逐实例透明）均调用**同一个** `camera.getVisibleInBVH()` / `light.getVisibleInBVH()`；`src/we/core/entity/entityManager.ts:68-125`（不透明 push）与 `:131-164`（透明 push）分别消费两条路径。
- **风险**：S8-工作方案 §4 S8-2 要求「透明链路复用同一入口但不改行为」。若两个入口被直接改为按 BVH 返回 `false`，**透明对象也会被剔除**，改变 S4 已冻结的透明行为并可能导致像素漂移。
- **须判定**：是否需要①在入口增加通道参数区分，或②只在批量不透明路径接入 BVH、逐实例透明路径保持恒 `true`。结论直接决定 D2 与 S8-2 的通道隔离实现。

### C4 · ⚠ OPAQUE / MASK 判定可达性（高风险）
- 核对已知线索 `entityBundleMaterial.ts:770-773`：`this._material instanceof GltfPBRMaterial && this._material.inputValues.description.alphaMode === 'MASK'`（clusteredForward 下早退），确认材质信息可从实体侧取得。
- 核对 `src/we/core/material/gltfPbr/GltfPBRMaterial.ts:147/248-253`（`V_ALPHA_MODE_CODE` 与 `transparentMode` 推导）、`src/we/core/material/PBR/PBRMaterial.ts:207-213/430-435`（legacy 0/1/2 编码）。
- **期望（D7=A）**：`entityManager.ts:96-102` push 不透明命令时可取得 `alphaMode` 并填入 `sortable`；若 legacy PBR 的 alphaMode 不可从实体侧统一读取，须回退为「按 renderPass 归类」并记录对 D7 的影响。

### C5 · ⚠ 不透明队列结构与 `renderForwaredDC` 共用关系（高风险）
- 核对 `src/we/core/scene/renderManager.ts:44-91`（`RC[forward]`/`[clusteredForward]`/`[MSAA]`/`[shadowmapOpaque]` 均为 `I_renderDrawCommand`）、`:219-320`（push 分流：透明 `:272-277` 存 `distance`，不透明 `:285-294` 存 pipeline Map）、`:425-505`（`renderForwaredDC` 的 pipeline→command 两层循环，四通道共用）、`:554-589`（透明远→近排序，**不改**）。
- 核对 `src/we/core/scene/renderManagerTypes.ts:14-24/37-42/58-61/75-89`（`I_renderDrawCommand` / `I_renderDrawOfDistancesLine` / `I_renderPassOptions`）、`src/we/core/scene/renderPassName.ts:55-63`（forward 近→远设计注释）。
- **期望（D4=A/D5=A/D6=A）**：确认可在 push 侧为 forward/clusteredForward/MSAA 增线性距离队列而 **shadowmapOpaque 保持原 Map 分支**；确认 instance draw bundle（`entityManager.ts:75` `getDrawModeArrayOfInstances`）作为单条 command 参与排序可行；记录「不改 `doDraw()` 绑定语义」的实际改动边界。

### C6 · perf 计数扩展点与导出影响
- 核对 `src/we/core/profile/frameStats.ts:50/55/61/67/95/100/130`（`beginFrame/endFrame/incDrawcall/snapshot/report/reset`）、`src/we/core/profile/perfHarness.ts:161-177`（`I_PerfHarnessReport`）与 `src/we/index.ts:331-343`（公共导出）。
- **期望（S8-0）**：`visibleInstances` / `culledInstances` / `sortedCommands` 可在不触碰渲染语义的前提下补齐；确认新增计数是否进入 `I_PerfHarnessReport`、是否触发 `check:exports` ratchet（新增导出必须入 barrel）。记录最小实现口径与报告字段形态。

### C7 · 开源 BVH 库可行性（D1=A 的备选确认）
- 复核结论来源（2026-12-17 检索）：`bvh.js`（agargaro/BVH.js，MIT，v0.0.13，基于 Erin Catto 动态 AABB 树，输入 AABB 数组，关键词含 frustum 查询，但 WIP / ~31 star）；`three-mesh-bvh`（MIT，v0.9.15，强绑 three.js，we3d 不可用）；`@pmndrs/bvh`（2026-12 新发，面向 GPU ray tracing + WASM SIMD，用途不符）；`tinybvh`（C++/WASM 三角形 raycast，用途不符）；`flatbush`/`@zakkster/lite-bvh`（2D，不适用）；`bvh-tree`/`bvh`/`bxh`（静态三角形 raycast，维护弱）。
- **D1=A 已拍板自建**：复核仅确认「借鉴 Erin Catto 动态 AABB Tree」的算法依据成立，**不引入依赖**。`bvh.js` 仅作算法参考，不进入 `package.json`。

---

## 3. e2e 用例与 perf 场景盘点（只读）

> S8 无渲染改动，不做人工视觉复核；但须确认「零漂移」由哪些用例兜底、perf A/B/C/D 用哪个场景。

| 项 | 核对内容 | 输出 |
| --- | --- | --- |
| 不透明基线用例 | `e2e-cases/` 下 `clusteredForward/`（已确认 11 组 `.html/.ts`，含 `material_mask_unlit`、`empty_scene` 等）、`geometry/`、`gltf/`、`gltfPbr/` 中走 forward 的用例 | 列出可直接复用的用例清单 |
| 基线位置 | `tests/e2e/baseline/` 下 `examples.spec.ts-snapshots/`、`bol.spec.ts-snapshots/` 等 | 确认基线数量与命名，作为零漂移比对口径 |
| clusteredForward 场景 | `e2e-cases/clusteredForward/material_ibl_multilight.ts` 等是否为多光源 + 不透明组合 | 确认可作为 D 档 perf 场景候选 |
| 高 overdraw 场景 | 是否存在多层重叠不透明物体的现成场景（`examples/` 或 `e2e-cases/`） | 若无，在 S8-0 前确定可否用现有场景变换相机位姿构造，**不新增 e2e** |
| perf harness 用法 | `examples/performance/perf-harness/` 与 `../s0/perf-harness-implementation.md` §4/§5.2 的配置与报告字段 | 确认 A/B/C/D 采样口径可复现 |

---

## 4. 执行顺序与产出

1. 按 §2 完成 C1–C7 代码复核，逐项记录「结论 + 证据 + 偏差说明」。
2. 按 §3 完成 e2e / perf 场景盘点。
3. 汇总为 `S8-P-复核记录.md`：逐项结论、偏差清单、对 `S8-工作方案.md` §1 与 D1–D9 的影响评估；若 C2/C3/C4/C5 任一为「偏差」，先修正 `S8-工作方案.md` 并回报用户，涉及 D3/D8 的须重新拍板。
4. **准入判定**：核心假设（C1/C2/C3/C5）全部成立 → 进入 S8-0；有偏差 → 修正方案（必要时重新拍板）后重新判定。
5. 本步骤只读，**不跑门禁、不改代码、不新增基线**；所有实测与改动留到准入后的 S8-0。

---

## 5. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 方案制定，预识别两处高风险：C2 `Box3s` 为裸 AABB 数组、无节点归属映射；C3 可见性入口被不透明与透明路径共用，直接改会波及 S4 冻结行为 |
| 2026-12-17 | 同步 D1–D9 拍板结果：D1=A / D2=A / D3=B / D4=A / D5=A / D6=A / D7=A / D8=B / D9=A；C2 增加「skinned/morph AABB 可信性」（D3=B 准入前提），C7 改为确认 D1=A 算法依据、不引入依赖 |
| 2026-12-17 | 复核执行完成，C2.3 确认 D3 前提不成立；用户重拍 D3=C（保留全量剔除、风险接受，A/B 为可选退路）。详见 `S8-P-复核记录.md` |
