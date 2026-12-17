# S8-1 · BVH 基础设施工作方案（已定稿）

> **状态**：2026-12-17 制定方案稿并于当日由用户拍板 **D1–D7 全部按建议执行**（D1=A / D2=A / D3=A / D4=A / D5=A / D6=A / D7=A），方案定稿；同日按用户要求把 AABB 修正提升为 **S8-1-P 前置步骤（拍板前执行 + CI）** 并已执行。**2026-12-17 S8-1 阶段收口 PASS**（`S8-1-d-收口记录.md`）：S8-1-P/a/b/c/d 全部完成、6 条退出条件全过、CI 全绿、基线零改动。S8-1 是 `S8-工作方案.md` §4 的第二步（S8-0 已 PASS），目标是在不改渲染路径的前提下建立可用的 BVH 基础设施与正确的 AABB 数据源。
> **上位依据**：`S8-工作方案.md` §3 决策记录（D1=A / D2=A / D3=C / D4=A / D5=A / D6=A / D7=A / D8=B / D9=A）、§4 S8-1；`S8-P-复核记录.md` §1 C2/C3、§3 P2/P3；`S8-0-基线与计数方案.md` + `perf-baseline-before.md`。
> **参考来源**：BVH.js（agargaro/BVH.js，MIT，WIP；已审 `src/core/BVH.ts` 与目录树）；toji/webgpu-bundle-culling（已审 README + `index.html` 源码，分析见 `toji-bundle-culling-借鉴分析.md`）。**均为原理借鉴，不 vendor 代码、不新增依赖**（路线图 §十 D4）。
> **性质**：本阶段只建 CPU 侧数据结构与单测，**不改任何渲染路径**（`getVisibleInBVH`/`generateBundleOfCameraAndBVH`/`renderManager` 提交顺序留到 S8-2/S8-3；开关默认值在 S8-2 接入时按 D8=B 设为开启）。
> **用户重点要求（2026-12-17）**：复核 WE3D 的 AABB 体现——entity 基础更新认为没问题，**scene 场景级聚合 AABB 可能有问题**。本方案 §2 给出复核结论与修正口径，并把修正提升为 S8-1-P 前置步骤（在拍板前执行并完成 CI）。

---

## 1. 目标与边界

### 1.1 目标
1. **AABB 数据源正确**：复核并修正 scene 级聚合 AABB 的引用污染问题，建立可供 BVH 消费的、带 owner 映射的世界空间 AABB 快照。
2. **BVH 基础设施**：在 `src/we/core/` 下新增轻量动态 BVH（借鉴 BVH.js 的节点句柄 / margin / 三态视锥 mask），提供构建、refit、视锥查询 API + node 单测。
3. **不动渲染**：本步不改 `getVisibleInBVH()` / `generateBundleOfCameraAndBVH()` / `renderManager`，不改 WGSL / lobe / 公共 API 边界（新增类型走 barrel + `check:exports`）。

### 1.2 非目标
- 不把 BVH 接入可见性入口（S8-2）、不接入距离排序（S8-3）、不出 A/B/C/D perf 结论（S8-4）。
- 不实现 GPU culling / indirect draw / RenderBundle（toji 的核心手段，与 D1=A 冲突，见借鉴分析 §2）。
- 不做 CPU 拾取射线（独立项目草案）。
- 不新增 e2e / GPU 基线。

---

## 2. AABB 体系复核（用户重点，结论先行）

### 2.1 entity 级基础更新 — **成立（按用户判断）**
- `baseEntity.ts:541-551 setBoundingBox/generateBox(position)`：从顶点 position 生成**原始空间** AABB；`entityBundleMaterial.ts:211-248` 对 glTF 从 accessor 的 min/max 取值。
- `nodeObject.ts:702-713 updateSelfAttribute()`：每帧用 `matrixWorld` 变换该 AABB 后 push 进 `scene.Box3s`。
- **已知缺陷（记录不改）**：`vec3.transformMat4(box.min)` / `transformMat4(box.max)` 只变换两个角点，**旋转场景下不是最紧 AABB**（应对 8 角点变换后重取 min/max）。按用户「entity 基础更新应无问题」的判断，本阶段**不修改该逻辑**；由 BVH 的 AABB 外扩余量（§3 D2）兜底。若 S8-2 出现旋转物体 popping，作为后续子项处理。

### 2.2 scene 级聚合 AABB — **确认有问题（2 条）**

**问题 A · 引用污染（严重）**
- `src/we/core/math/Box.ts:86-104 generateBox3ByArrayBox3s()`：`Box3s` 循环里 `if (i==0) box = Box3s[i]` 是**引用赋值**，不是拷贝。随后 `box.max[0]=…` 等修改直接写到 `Box3s[0]`，函数返回的也是 `Box3s[0]` 的引用。
- 后果：`scene.generateBox()`（`sceneSurface.ts:76-78`）执行后，`scene.boundingBox` 与 `scene.Box3s[0]` 指向同一对象，且聚合过程**污染第一个 entity 的世界 AABB**（放大到整个场景范围）。
- 消费点：`DirectionalLight.updateMVP()`（`DirectionalLight.ts:31-36`）用 `scene.getBoundingSphere()`（来自 `boundingBox`）定阴影正交投影范围——污染会让阴影范围异常可能被掩盖，但语义上是错误数据。
- **修正**：`generateBox3ByArrayBox3s()` 改为拷贝初始化（`box = { min:[...Box3s[0].min], max:[...Box3s[0].max] }`）后再累加；补单测断言「聚合后 Box3s[0] 不变、boundingBox 与 Box3s[0] 非同一引用」。该修正改变 `scene.boundingBox` 的精确值，**可能影响阴影相关 e2e 像素**，须完整 `npm run ci` 验证；若出现基线漂移，先分析归因，不直接更新基线。

**问题 B · 每帧清空重建、无 owner 映射**
- `scene.ts:759 onBeforeUpdate()` 每帧 `Box3s=[]`；`nodeObject.ts:708` push 的是裸 `{min,max}`（无 NodeObject/UUID）。
- 后果：S8-P C2.1/C2.2 已记录——无法从 AABB 反查节点，也不存在持久 refit 结构。
- **修正**：S8-1 自建 `Map<NodeObject, Box3>`（owner 映射）与持久 BVH 叶池，不依赖 `Box3s` 作为 BVH 数据源；`Box3s` 保持既有语义（场景整体包围盒聚合）不变。

### 2.3 复核结论与影响
- entity 级不改；scene 级做**问题 A 的 bugfix**（独立提交粒度，带单测 + CI）与**问题 B 的新增结构**（BVH 自有数据源）。
- D3=C（全量剔除含 skinned/morph）的风险因 2.1 的旋转不紧问题仍存在，靠 AABB 外扩 + margin 缓解（§3 D2）。

---

## 3. 参考借鉴与采纳

### 3.1 BVH.js 优点（源码 `src/core/BVH.ts` 已审）
| 优点 | 采纳到 S8-1 |
| --- | --- |
| 构建器与查询器分离（`IBVHBuilder` vs `BVH`） | S8-1 分 `core/bvh/` 下 builder（build/refit）与 query（frustum）两个文件，便于后续替换策略 |
| 叶子节点稳定句柄（`insert()` 返回 node，`move(node)`/`delete(node)` 按句柄） | **直接解决 S8-P P2 的 owner 映射**：`Map<NodeObject, I_BVHLeaf>`，物体移动走 `move(leaf)`，不按对象反查 |
| `margin` 松弛 AABB，小移动只 refit 不重构 | 采纳为 `E_BVH_MARGIN`（D2 拍板）：fixed 节点 margin 小、dynamic 节点 margin 大，减少每帧重插；同时为 D3=C 变形体风险提供余量 |
| 视锥查询三态 mask（完全内 0 / 完全外 -1 / 部分相交 >0），完全内直接 showAll 子树 | 采纳 `E_FrustumTest = inside/outside/intersecting`；完全内子树免逐叶测试，完全外整支剪枝 |
| 查询数组复用（dirInv/sign 存实例） | 视锥平面数组与临时向量存 BVH 实例字段，避免每帧 GC |
| 高精度 Float64 选项 | 不采纳（S8-1 规模 256 entity，Float32 足够；避免复杂度） |
| LOD / 最近点 / 局部相交查询 | 不采纳（超出 S8 范围，LOD 属独立项目草案） |

### 3.2 toji 借鉴（已审源码）
| 点 | 采纳 |
| --- | --- |
| 6 平面 + 包围体 `dot(plane,pos) < -radius` 测试 | 采纳为 S8-1 的 AABB vs 6 平面相交（比它更准：AABB 而非半径 1 球） |
| 相机真实基向量算视锥（S8-0 已实现于示例） | S8-1 抽成 `core/bvh/frustum.ts` 的 `I_FrustumPlanes`，供 S8-2 可见性入口复用 |
| 按距离排序降 overdraw | 不在 S8-1（S8-3 范围），借鉴原理已记录 |
| GPU culling + indirect draw / RenderBundle | 不采纳（与 D1=A 冲突，见借鉴分析 §2） |

---

## 4. 决策记录（D1–D7，2026-12-17 用户拍板全部按建议执行，已定稿）

| # | 决策项 | 建议选项 | 理由 / 执行含义 | 用户拍板 |
| --- | --- | --- | --- | --- |
| D1 | BVH 结构形态 | **A**：二叉 AABB 树 + 节点池（数组索引化，`left/right/parent` 用 index 非指针），builder/query 分离 | BVH.js 的指针版递归在 JS GC 下有压力；索引化更贴合 WE3D 的 BOL/数组风格 | **A（同建议）**：索引化二叉 AABB 树 + 节点池，builder/query 分离 |
| D2 | margin 与 AABB 外扩 | **A**：fixed margin=0.1、dynamic margin=0.5（世界单位）；超 margin 才 refit/重插；D3=C 变形体靠外扩兜底 | 借鉴 BVH.js margin；具体数值以 S8-0 culling 场景 6 间距网格验证，可调 | **A（同建议）**：fixed 0.1 / dynamic 0.5，可依 S8-4 调参 |
| D3 | 视锥查询接口粒度 | **A**：`queryFrustum(planes): I_BVHLeaf[]`，并返回三态（inside/outside/intersecting）供 S8-2 直接用 | 与 BVH.js 三态 mask 一致；S8-2 拿结果即可填 `getVisibleInBVH` | **A（同建议）**：三态查询，结果供 S8-2 直接用 |
| D4 | 构建时机 | **A**：Scene 初始化后一次性 bulk build，之后每帧对 dynamic 叶 `move()`/refit；fixed 叶不动 | 对齐 S8-工作方案 D1=A「fixed 复用 / dynamic 每帧 refit」 | **A（同建议）**：bulk build + dynamic 每帧 refit |
| D5 | scene 聚合 AABB bugfix | **A**：本步修复 `generateBox3ByArrayBox3s` 引用污染 + 补单测 + 完整 CI；若阴影 e2e 漂移则回报用户归因、不更新基线 | 用户重点要求；修复使 scene.boundingBox 语义正确 | **A（同建议）**：且按用户 2026-12-17 要求提升为 **S8-1-P 前置步骤**，在拍板前执行 + CI（已完成，见 `S8-1-P-AABB修正记录.md`） |
| D6 | 公共 API 暴露 | **A**：新增类型/类入 `src/we/index.ts` barrel，跑 `check:exports`；不改 `IV_Scene` 配置 | BVH 是内部基础设施，但类型需可观测以支持测试与 S8-2 | **A（同建议）**：入 barrel + `check:exports`，不改 `IV_Scene` |
| D7 | 数据源策略 | **A**：BVH 自持 `Map<NodeObject, Box3>`（由 `updateSelfAttribute` 同步写入），不改 `Box3s` 语义；S8-2 前不影响渲染 | S8-P P2/P3 修正项；避免污染既有场景包围盒链路 | **A（同建议）**：BVH 自持 Map，不改 `Box3s` 语义 |

**固定纪律**：不改 WGSL/lobe/bindgroup；不改渲染路径；既有 GPU 基线零漂移（D5 bugfix 若致阴影漂移则按 §7 处理）；`npm run ci` 全绿。

---

## 5. 分步实施

### S8-1-P · 前置步骤：WE3D AABB 修正（D5，拍板前执行 + CI）

> **详细记录**：`S8-1-P-AABB修正记录.md`。本步骤按用户 2026-12-17 要求提升到 D1–D7 拍板**之前**执行，作为拍板依据（同 S7-P / S8-P 纪律）：先修正 WE3D 的 scene 聚合 AABB 问题并完成 CI，确认基线无漂移后再拍板与实施 BVH。

- 修改 `src/we/core/math/Box.ts:86-104 generateBox3ByArrayBox3s()`：拷贝初始化替代引用赋值（`box = { min:[...Box3s[0].min], max:[...Box3s[0].max] }`）。
- 新增 `src/we/core/math/Box.test.ts`（node 单测）：断言聚合值正确、`Box3s[0]` 未被修改、`boundingBox !== Box3s[0]`、空数组返回退化盒。
- **门禁**：`npm run ci` 全绿（含 e2e）；若阴影相关 e2e 像素漂移，**回退 bugfix 并回报用户**，分析是 DirectionalLight 阴影范围随正确 boundingBox 变化所致，不得用 `test:baseline` 掩盖。
- **状态**：2026-12-17 已执行完成（见记录），CI 全绿、e2e 124 passed、基线零改动。

### S8-1-a · AABB owner 映射（D7）
- **执行记录**：`S8-1-a-owner映射记录.md`。2026-12-17 已执行完成 **PASS**。
- 实现为独立 WeakMap 模块 `src/we/core/organization/bvhOwnerBounds.ts`（`enableBvhOwnerBounds` / `getBvhOwnerBounds` / `removeBvhOwnerBounds`），按 Scene 持有 Map；`NodeObject.updateSelfAttribute()` 已启用时写入、`destroy()` 清理，默认未启用零副作用。
  - 采用 WeakMap 而非 Scene 字段的原因：`scene.ts` 已 999 行，加字段触发 >1000 行 giantFiles 门禁。
- 单测：node 移动后 Map 中 AABB 随 `matrixWorld` 更新；节点销毁后 Map 清理；默认零副作用。
- **门禁**：`npm run ci` 全绿（36 node + 24 browser + 124 e2e、基线零改动）。

### S8-1-b · BVH builder（D1/D2/D4）
- **执行记录**：`S8-1-b-builder记录.md`。2026-12-17 已执行完成 **PASS**。
- `src/we/core/bvh/`：`bvhTypes.ts`（`I_BvhLeaf` / `I_BvhNode` / `IV_BvhBuild` / `E_FrustumTest` / `E_BvhMargin`）、`bvhBuilder.ts`（最长轴中点 bulk build、margin 纯函数）、`BvhTree.ts`（`rebuild` / `move` / `remove` / 稳定句柄）。一叶一节点；索引化 left/right/parent。
- `move()`：新盒在 margin 内仅更新叶盒、不 refit；超 margin 向上 refit；不改树结构（fixed 复用）。
- 单测：6 例（build 叶数/覆盖、margin 内不 refit、超 margin refit、remove 句柄/不悬挂、空树、工具函数）；`npm run ci` 全绿（含 e2e、基线零改动）。
- **门禁**：`npm run ci` 全绿。

### S8-1-c · frustum 查询（D2/D3）
- **执行记录**：`S8-1-c-frustum记录.md`。2026-12-17 已执行完成 **PASS**。
- `src/we/core/bvh/frustum.ts`：`computeFrustumPlanes(camera, out?)`（相机基向量 6 平面、复用 Float32Array 缓冲）、`testBoxFrustum`（AABB 三态）、`queryFrustum(tree, planes, out?)`（inside 整支收集 / outside 剪枝 / intersecting 下钻，复用结果数组）。
- 单测 4 例（三态、旋转相机、BVH 查询与复用 out、复用 planes 缓冲）；barrel 导出；`npm run ci` 全绿（38 node + 24 browser + 124 e2e、基线零改动）。
- **门禁**：`npm run ci` 全绿。

### S8-1-d · 收口与报告
- **收口记录**：`S8-1-d-收口记录.md`。2026-12-17 已执行完成，**S8-1 阶段收口 PASS**。
- culling 离线验证固化为单测 `src/we/core/bvh/offlineCulling.test.ts`：256 叶 → visible 78 / outside 178，与 S8-0 基线（视锥外 ~236 估算）量级一致。
- 6 条退出条件逐项核验通过（见收口记录 §2）；`npm run ci` 全绿（39 node + 24 browser + 124 e2e）、GPU 基线零改动。
- 公共 API 已入 barrel、`check:exports` 通过（D6）。

---

## 6. 门禁与纪律

1. 基线零漂移；S8-1-P AABB 修正若致阴影像素变化，回退并归因，禁止 `test:baseline`。
2. 不改 WGSL/shader；若触碰到 shader 需先读 `design/shaders/*` 与 `s2/WGSL编码硬性流程.md`。
3. 公共 API 走 barrel + `check:exports`；examples/e2e 从 `@we3d` 导入。
4. `src/we/**` 改动必须完整 `npm run ci`（AGENTS §三.1）；只跑 `ci:no-e2e` 不算。
5. 规则化实现，不用 hack（AGENTS §七.8）；调试期改动收口时回退。
6. 并行规则：S8 独占 BVH 可见性入口与提交顺序；S8-1 不改这两处，S8-2/S8-3 才接。

---

## 7. 退出条件（硬性）

1. S8-1-P AABB 修正通过完整 CI 且 e2e 基线零改动（或经用户批准回退并记录）。
2. owner 映射正确：节点移动/销毁后 Map 与 AABB 同步，无泄漏。
3. BVH builder 单测通过：build/move/remove/refit 语义正确；margin 机制生效。
4. frustum 查询三态单测通过；culling 场景离线查询结果与 S8-0 基线（~236 视锥外）量级一致。
5. 公共 API 入 barrel、`check:exports` 通过；`npm run ci` 全绿。
6. D1–D7 全部拍板，实施偏离已重新确认。

---

## 8. 风险与回退

| 风险 | 表现 | 回退 |
| --- | --- | --- |
| scene 聚合 AABB bugfix 改变阴影 | 阴影 e2e 像素漂移 | 回退 bugfix，回报用户，作为独立缺陷另排；S8-1 BVH 用自有数据源不受影响 |
| entity AABB 旋转不紧 | 旋转物体误剔除（S8-2 后） | margin 外扩；若仍 popping，回退 D3=C 到备选 A 或单列「旋转 AABB 8 角点修正」子项 |
| 动态 BVH 每帧 refit 成本 | CPU frame 上升 | D2 margin 调大、D4 只 refit 不重建；perf 在 S8-4 量化 |
| margin 过大导致少剔除 | 收益低于预期 | S8-4 用 culling 场景对比调参；margin 不设死值 |
| 引入依赖 | 违反 D1=A | 不引入 BVH.js 依赖，仅原理借鉴 |

---

## 9. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 方案稿制定。复核确认 scene 聚合 AABB 引用污染（`generateBox3ByArrayBox3s:93`）与无 owner 映射；entity 旋转 AABB 不紧记录为已知缺陷不改。参考 BVH.js 稳定句柄/margin/三态 mask 与 toji 的 6 平面测试。待用户拍板 D1–D7 |
| 2026-12-17 | 用户拍板 D1–D7 全部按建议执行；并要求把 AABB 修正提升为拍板前前置步骤（S8-1-P）+ CI。方案定稿 |
| 2026-12-17 | 用户指出 §5 步骤序号未更新 → 修正为 P→a/b/c/d 连续编号并同步引用 |
| 2026-12-17 | S8-1-a 执行完成 PASS（`S8-1-a-owner映射记录.md`）：WeakMap owner 模块 + NodeObject 写入/清理 + 3 单测 + barrel 导出；`npm run ci` 全绿、基线零改动 |
| 2026-12-17 | S8-1-b 执行完成 PASS（`S8-1-b-builder记录.md`）：`core/bvh/` 类型/builder/tree/test 4 文件 + barrel 导出；预测优先发现并修复空树爆栈与 remove 重复登记两个缺陷；6 单测通过；`npm run ci` 全绿（37 node + 24 browser + 124 e2e）、基线零改动 |
| 2026-12-17 | S8-1-c 执行完成 PASS（`S8-1-c-frustum记录.md`）：`frustum.ts` 6 平面/三态/BVH 查询 + 4 单测 + barrel 导出；修复未用 helper 的 lint error；`npm run ci` 全绿（38 node + 24 browser + 124 e2e）、基线零改动 |
| 2026-12-17 | **S8-1-d 收口 PASS**（`S8-1-d-收口记录.md`）：culling 离线验证固化为单测（256 叶 → visible 78 / outside 178，量级对齐 S8-0）；6 条退出条件全过；`npm run ci` 全绿（39 node + 24 browser + 124 e2e）、基线零改动；S8-1 阶段收口 |
