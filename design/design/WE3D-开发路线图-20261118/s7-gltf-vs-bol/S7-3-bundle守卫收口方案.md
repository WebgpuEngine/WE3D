# S7-3 · bundle 形态与守卫放宽收口方案（已执行 PASS）

> **状态**：2026-12-17 制定并执行完成，结论 **PASS**（见 `S7-3-bundle守卫收口记录.md`）。S7-3 的最小生产改动已按 `S7-2-staticPointer方案.md` 约定随 S7-2 原子落地并通过 `S7-2-staticPointer记录.md` 验收；本方案只做**收口验证**，不重复改生产代码。
> **上位依据**：`S7-工作方案.md` §3 S7-3；D3=A（扩 bundle 联合类型 + 放宽守卫 + DC 构造点 pointer 分支，不改 `BaseDrawCommand`）。
> **性质**：新增 node 单测覆盖守卫与 DCG 结构；复用既有浏览器/e2e 证明渲染零漂移。

---

## 1. 已落地事实（无需重做）

| 项 | 当前状态 | 证据 |
| --- | --- | --- |
| bundle 类型 | `I_baseGPUBufferBundle.buffer: GPUBuffer \| I_pointerStruct` | `drawCommandGeneratorTypes.ts:64-70` |
| 顶点守卫 | `isVSGPUBufferBundle` 接受 `GPUBuffer` 或 `isI_pointerStruct(buffer)` | `drawCommandGeneratorTypes.ts:92-99` |
| 索引守卫 | `isIndexGPUBufferBundle` 只判断 `buffer !== undefined`，天然接受 pointer | `drawCommandGeneratorTypes.ts:113-115` |
| DCG 顶点 | pointer 直接赋给 `vertexBufferEntry` 并推入 `DC_vertexBuffers` | `drawCommandGenerator.vertex.ts:412-420,447-448` |
| DCG 索引 | pointer 直接赋给 `DC_indexBuffer` | `drawCommandGenerator.vertex.ts:515-529` |
| 绑定层 | `BaseDrawCommand` 顶点/索引 pointer 分支为活代码且本步零改动 | `BaseDrawCommand.ts:182-199,290-303` |
| 渲染等价 | 真实 WebGPU `scene.add(gltf)` + 一帧 validation 通过；e2e 124 passed、基线零改动 | `gltfStaticBol.browser.test.ts:87-105`；`S7-2-staticPointer记录.md` |

---

## 2. 收口缺口

当前没有**直接 node 单测**覆盖：

1. 两个守卫接受 `I_pointerStruct` 形态的 bundle；
2. `initVertexPart` 把 pointer 直接放入 `DC_vertexBuffers` / `DC_indexBuffer`（而非 `{ buffer: pointer }` 包装）；
3. 没有误走 `createPointer` 数组分支（调用计数为 0）。

浏览器层已证明 pointer 能进入真实渲染并零漂移，但 node 层补直接断言可防止后续守卫/DCG 重构悄悄回退。

---

## 3. 执行内容

### 3.1 新增 node 单测

新增 `src/we/core/command/drawCommandGeneratorPointer.test.ts`：

- 用 `installWebGPUGlobals()` 补齐 `GPUBuffer` 全局（守卫的 `instanceof` 左操作数需要），不新增 `any`。
- 构造 `fakePointer: I_pointerStruct`：`pointerID`、`type=static`、`viewType=f32/u32`、`gpuBufferView`、`cpuBufferView` 等字段齐备；`gpuBuffer` 用 `{} as unknown as GPUBuffer`。
- 4 类断言：
  1. `isVSGPUBufferBundle(pointerVertexBundle) === true`；
  2. `isIndexGPUBufferBundle(pointerIndexBundle) === true`；
  3. `initVertexPart` 顶点 pointer bundle → `DC_vertexBuffers[0] === fakePointer`，`createPointer` 调用 0 次；
  4. `initVertexPart` 索引 pointer bundle → `DC_indexBuffer === fakePointer`，`createPointer` 调用 0 次。
- 复用 `DrawCommandGenerator.test.ts:647-687` 的 `makeGenerator()` / `vertexValues()` 结构，但用类型安全的 `unknown` 断言替代 `any`。

### 3.2 不改生产代码

- 若新单测失败，先分析是测试预测错还是代码缺陷；代码缺陷则修复并重新走完整门禁，不得放宽断言迁就。
- 不改 `BaseDrawCommand`；若发现必须改，停止并回报，重新拍板。

### 3.3 门禁

- 修改位于 `src/we/**`（测试文件），按 `AGENTS.md` §三.1 跑完整 `npm run ci`。
- `test:e2e` 124 passed，既有 glTF / gltfPbr 基线零改动；不执行 `test:baseline`。

---

## 4. 验收清单

| 项 | 门槛 |
| --- | --- |
| 守卫 | pointer bundle 顶点/索引守卫均通过 |
| DCG 顶点 | `DC_vertexBuffers[0]` 严格等于 fakePointer，无包装对象 |
| DCG 索引 | `DC_indexBuffer` 严格等于 fakePointer |
| 无误分配 | `createPointer` mock 调用次数 0 |
| 绑定层 | `BaseDrawCommand` git diff 为空 |
| 门禁 | `npm run ci` 全绿；e2e 基线零改动 |

---

## 5. 风险与纪律

| 风险 | 对策 |
| --- | --- |
| 守卫依赖全局 `GPUBuffer`，node 下 ReferenceError | 测试前 `installWebGPUGlobals()` |
| fakePointer 不满足 `I_pointerStruct` 类型 | 字段补齐，用 `as unknown as I_pointerStruct`，不用 `any` |
| 测试误把 pointer 包成 `{buffer: pointer}` | 严格 `toBe(fakePointer)` 断言 |
| e2e 基线误更新 | 禁止 `test:baseline`，漂移即回退归因 |
| 生产代码被顺手重构 | 本步只加测试；生产改动须单独拍板 |

---

## 6. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 方案制定：S7-3 最小生产改动已随 S7-2 落地，本步补守卫/DCG node 单测做收口验证 |
| 2026-12-17 | 执行完成：`S7-3-bundle守卫收口记录.md` 结论 PASS；新增 3 例 node 单测，生产代码零改动；完整 CI 全绿、e2e 124 passed、基线零改动 |
