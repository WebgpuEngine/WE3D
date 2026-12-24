# S7-1 · BPC/Pointers 注入链与 glTF static BOL 建块方案（已执行 PASS）

> **状态**：2026-12-17 制定并执行完成，结论 **PASS**（见 `S7-1-BPC注入记录.md`），建议进入 S7-2。S7-1 是 `S7-工作方案.md` §3 的第二步，在 S7-0 spike **PASS** 之后执行；完成 S7-1 后才能进入 S7-2（`createGPUBuffer` → static pointer）。
> **上位依据**：`S7-工作方案.md` §2 拍板结果（D1=B / D2=A / D4=A / D6=A / D7=A / D8=A / D9=A）、§3 S7-1；`S7-0-spike记录.md` PASS 结论；`S7-P-BOL复核记录.md` C2/C5/C6。
> **性质**：只做**构造链注入 + static BOL 建块 + 临时双写**；不改 bundle 形态、守卫、`BaseDrawCommand` 或任何渲染语义。渲染仍消费独立 `GPUBuffer`，因此像素必须零漂移。
> **与拍板关系**：执行 D2=A / D1=B；本方案细化「显式注入的实现位置、owner 承载、临时双写的中间态」，不修订 D1–D9。

---

## 1. 目标与非目标

### 1.1 目标

1. **显式注入**：按 D2=A，在 `createGLTFModel → GLTFModel → GltfDataAtTransform` 构造链上把 `scene.BPC` / `scene.pointers` 传下去，模型与 loader 均持有引用。
2. **按用途建块**：按 D1=B，在 glTF 数据加载完成后建立 `static` BOL 块：顶点块 `gltf-vertex`、索引块 `gltf-index`；无索引模型只建顶点块（不建空块）。
3. **字节预打包**：复用 S7-0 的 accessor 收集 / 打包逻辑，把全部静态 accessor 数据按固定顺序灌入块（`IV_BOL.data`），建立 S7-2 必须复用的 **offset 契约**。
4. **owner 与生命周期**：每块带 owner（指向 `GLTFModel`），BOL id 记录在模型上；提供最小释放入口，避免 S7-1 中间态泄漏。
5. **零渲染漂移**：不触碰 `getGPUBuffer()` 返回类型、bundle 形态与 DC 绑定路径；既有 glTF / gltfPbr e2e 零漂移。

### 1.2 非目标（本步骤不做）

- 不改 `createGPUBuffer()` 返回 pointer，不把 `GPUBuffers` Map 改成 `I_pointerStruct`（S7-2）。
- 不改 `I_vsGPUBufferBundle` / `I_indexGPUBufferBundle` 与守卫（S7-3）。
- 不改 `detachData()` 的引用计数释放语义（S7-4）；S7-1 只加「无指针块」的最小释放。
- 不把 `gpuBufferStats` 的 `incGltf` 改成 `incBol`（S7-2）。S7-1 统计预期：独立 buffer 仍在，`bolTotal` 增加，`bolByType[static].used` 仍为 0（尚未分配 pointer）。
- 不新增 e2e 用例 / GPU 基线（D9=A）；只增 node/browser 单测。

---

## 2. 现状与接入点（代码事实）

| 接入点 | 事实 | 证据 |
| --- | --- | --- |
| Scene BPC 已就绪 | `Scene` 构造期创建 `BPC` 并同步 `scene.pointers`，早于用户 `createGLTFModel` | `scene.ts:536-540`；字段声明 `:334/:336` |
| 模型构造时已能拿到 scene | `GLTFModel` 构造即保存 `input.scene` / `device` | `gltf.ts:163-177` |
| loader 构造链 | `createGLTFModel` 先 `new GLTFModel(input)`，再 `new GltfDataAtTransform(url, device, gltf, dependencyOverrides)`，随后 `DataLoader.init()` → `gltf.initData()` | `gltf.ts:88-119` |
| loader 与模型共享资源 | `GltfDataAtTransform` 从 `parent.modelRes['GPUBuffers']` / `['accessor']` 取 Map | `gltfTransformLoaders.ts:81-96` |
| loader 初始化顺序 | `init()` 内 `this.accessors = root.listAccessors()` 后才可收集 accessor 数据 | `gltfTransformLoaders.ts:98-150` |
| static 建块真实路径 | `BPC.createBOL({ type: static, size, data })` 构造时 `init()` 一次性 `writeBuffer`；`createPointer({type: static})` 因 `getBOLsByType` 抛错不可用 | `BPC.ts:154-178,215-220`；`BOL.ts:261-274`；S7-P C2 |
| owner 挂点 | `I_pointerStruct.owner?` 已有；`IV_BOL` / `I_pointerInfoInBOL` 无 owner | `pointer.ts:48,182,299-301`；`BOL.ts:12-69` |
| 块释放路径 | `BPC.deleteBolByID(id)` 仅在 `pointerIdList.size === 0` 时 `bol.destroy()` 并清 Map / MBM | `BPC.ts:262-288` |
| 公共 barrel | 已导出 `GLTFModel` / `createGLTFModel` / `GltfDataAtTransform` / `IV_BOL` / `E_BOLBufferType` / `I_pointerStruct` / `gpuBufferStats`；未导出 BPC/Pointers 类 | `index.ts:208-209,338-343,371-374,394` |
| S7-0 可复用逻辑 | `gltfBolSpike.browser.test.ts` 已有 `collectJobs` / `packJobs` / `align4` / `modeToUseFor` / `firstMismatch` | `gltfBolSpike.browser.test.ts:24-190` |

---

## 3. 实施设计

### 3.1 显式注入链（D2=A）

1. `GLTFModel` 新增内部字段（**不改 `I_Model` 公共入参**）：
   - `BPC?: BlockPointerCoordinator`
   - `pointers?: Pointers`
   - `gltfStaticBolIds: { vertex?: number; index?: number } = {}`
2. `GLTFModel` 构造函数从 `input.scene.BPC` / `input.scene.pointers` 捕获引用（`scene.ts:536-540` 保证非 undefined）。
3. `createGLTFModel` 构造 loader 时在 `dependencyOverrides` 后追加两个可选实参：`scene.BPC`、`scene.pointers`。
4. `GltfDataAtTransform` 构造签名追加可选 `bpc?: BlockPointerCoordinator`、`pointers?: Pointers`，并保存为字段：
   - 现有 `new GltfDataAtTransform(url, device)` 与 `(url, device, gltf, overrides)` 调用保持不变；
   - 无 BPC/Pointers 时（裸 loader 单测）`ensureStaticBols()` 直接 no-op，不报错。
5. `GLTFModel.initData()` 后 loader 已持有 owner 引用；S7-2 将从 `loader.bpc` / `loader.pointers` 继续取用。

> **为何不扩 `I_Model`**：scene 已持有 BPC/Pointers，公开入参无需重复暴露；避免 `check:exports` 与用户 API 漂移。注入仍是「构造链显式传参」，符合 D2=A。

### 3.2 accessor 收集与 offset 契约（复用 S7-0）

新增内部模块 `src/we/export/gltfStaticBol.ts`（**不进 `index.ts` barrel**），从 S7-0 browser test 提取纯逻辑：

- `align4(bytes: number): number`
- `bytesOf(view: ArrayBufferView): Uint8Array`
- `modeToUseFor(mode: number): E_accessorUseFor`
- `collectStaticJobs(loader: GltfDataAtTransform): T_GltfStaticJob[]`
- `packStaticJobs(jobs: T_GltfStaticJob[]): T_GltfStaticPack { jobs, packed, entries }`

**收集规则**（与 `generateAccessor` 一致）：

- 顶点：`getAccessorVertexArray(id)` → float32 字节；normalized 已缩放。
- 索引：`getAccessorForByte(id)` → uint32；`LINE_LOOP` / `TRIANGLE_FAN` 走 `BaseFunction.convert*` 转换后再取字节。
- 去重 key：`getGPUBufferKey` 的 `(accessorID, useFor)` 策略；只处理静态 accessor（D6=A）。

**offset 契约**：`packStaticJobs` 按 `collectStaticJobs` 返回顺序连续、4 字节对齐打包。S7-1 建块与 S7-2 `allocatePointer` 必须调用同一函数，禁止各自排序；否则 pointer offset 与预灌数据错位。S7-0 spike test 改为从该模块导入 helper，避免逻辑漂移。

### 3.3 static BOL 建块（D1=B）

在 `GltfDataAtTransform.init()` 末尾（`this.accessors` 就绪后）调用 `ensureStaticBols()`：

1. 若 `!this.bpc || !this.pointers`，返回（裸 loader 兼容）。
2. `jobs = collectStaticJobs(this)`；`vertexPack = packStaticJobs(顶点 jobs)`；`indexPack = packStaticJobs(索引 jobs)`。
3. 对非空 pack 调 `this.bpc.createBOL(...)`：

```ts
{
  name: 'gltf-vertex' | 'gltf-index',
  size: Math.max(64 * 1024, pack.packed.byteLength),
  type: E_BOLBufferType.static,
  id: -1,
  data: { buffer: pack.packed.buffer as ArrayBuffer, released: true },
  owner: this.parent,
}
```

4. 记录返回的 `bol.ID` 到：
   - `loader.gltfStaticBolIds`
   - `parent.gltfStaticBolIds`（同一对象引用或同步写入）
5. 不调用 `bol.allocatePointer()`；此时 `bol.size.used = 0`、`bolByType[static].used = 0`，符合「块已建、pointer 未分配」的中间态。

**owner 承载**：给 `IV_BOL` 增加可选字段 `owner?: unknown`；`BlockOffsetLength.inputValues.owner` 保存模型引用。S7-2 生成 pointer 时从所属块的 `inputValues.owner` 透传到 `I_pointerStruct.owner`，D7 引用计数沿用该 owner。

### 3.4 临时双写与渲染不变

- S7-1 仍走原 `generateAccessor()` → `createGPUBuffer()` → 独立 `GPUBuffer`，`getGPUBuffer()` 类型不变。
- 同一份 accessor 数据同时存在于「独立 GPUBuffer（渲染使用）」与「static BOL 块（为 S7-2 预备）」。这是**中间态**，S7-2 删除独立 buffer 后消失。
- 因此 S7-1 的统计预期：
  - `bufferCount.gltf` 与基线相同；
  - `bufferCount.bol` +1（顶点块）/ +2（含索引块）；
  - `vram.bolTotal` 增加（块预分配，观察项）；
  - `bolByType[static].used = 0`（尚未 pointer 化）；
  - 不对 D5 门槛作结论，D5 在 S7-5 全量后复核。

### 3.5 最小释放入口（防中间态泄漏）

- `GLTFModel` 新增 `releaseGltfStaticBols()`：遍历 `gltfStaticBolIds`，调用 `this.BPC.deleteBolByID(id)`；S7-1 阶段块内无 pointer，必定可删；清 ids。
- 在现有 `destroyScene()`（`gltf.ts:581-588`）开头调用；不改变 `detachData()`（仍 throw，`gltf.ts:542-544`）。
- S7-4 将在此入口升级为「先 `releasePointer` 引用计数 → 再 `deleteBolByID`」，并接入真正的模型销毁链。

---

## 4. 改动清单

| 文件 | 改动 | 公共 API 影响 |
| --- | --- | --- |
| `src/we/core/bufferBlock/BOL.ts` | `IV_BOL` 增可选 `owner?: unknown` | 类型增量，`IV_BOL` 已导出，无 barrel 变更 |
| `src/we/export/gltfStaticBol.ts`（新增） | 抽取 S7-0 helper：收集 / 打包 / align4 / useFor 映射 | 内部模块，不导出 |
| `src/we/model/gltf/gltfTransformLoaders.ts` | 构造参数加 `bpc?/pointers?`；新增 `ensureStaticBols()` 于 `init()` 末尾；保存 `gltfStaticBolIds` 与引用 | 构造签名为可选追加，向后兼容 |
| `src/we/model/gltf/gltf.ts` | 捕获 scene BPC/Pointers；透传 loader；新增 `gltfStaticBolIds` 与 `releaseGltfStaticBols()`；`destroyScene()` 调用释放 | 无 `I_Model` 变更 |
| `src/we/model/gltf/gltfBolSpike.browser.test.ts` | 改为从 `src/we/export/gltfStaticBol.ts` 导入 helper，验证与 S7-0 行为一致 | 无 |
| `src/we/model/gltf/gltfStaticBol.browser.test.ts`（新增） | 真实 Scene + `createGLTFModel` 注入链断言、块 owner、双写统计、零漂移渲染 smoke | 非 e2e，无基线 |
| `src/we/core/bufferBlock/BOL.test.ts` / 相关 node 单测 | 补 `IV_BOL.owner` 透传与 `deleteBolByID` 无指针块释放用例 | 无 |

> `src/we/index.ts` 预计不改；若测试确需从 `@we3d` 导入 BPC/Pointers，则按 `check:exports` 流程显式追加导出，不偷偷深导入公共用例。

---

## 5. 执行步骤

1. **S7-1-a 类型与 helper 抽取**
   - `IV_BOL.owner?: unknown`；新建 `src/we/export/gltfStaticBol.ts`；S7-0 spike test 改导入。
   - 先跑 `npm run test:browser -- src/we/model/gltf/gltfBolSpike.browser.test.ts`，确认 S7-0 结论未漂移。
2. **S7-1-b 注入链**
   - `GLTFModel` 捕获 BPC/Pointers；`createGLTFModel` 透传；loader 构造签名扩展。
   - node 单测覆盖「无 BPC loader 不建块」与「真实 scene 有 BPC 才建块」两条分支。
3. **S7-1-c 建块**
   - `ensureStaticBols()` 按 §3.3 建块并记录 ids / owner。
   - 断言：块存在、`inputValues.owner === gltf`、`inputValues.data.buffer.byteLength = pack.byteLength`、`bol.ID` 已写入模型。
4. **S7-1-d 渲染不变 smoke**
   - 在真实 Scene 中 `createGLTFModel` + `scene.add(gltf)` + 手动跑一帧；断言 `bundle.buffer instanceof GPUBuffer`、`getGPUBuffer()` 类型未变、device validation 无 error。
   - 不新增 e2e 页面/基线；既有 `e2e-cases/gltf/`、`gltfPbr/` 全跑。
5. **S7-1-e 门禁**
   - 因修改 `src/we/**`，按 `AGENTS.md` §三.1 跑**完整 `npm run ci`**（含 e2e），不只 `ci:no-e2e`。
   - 既有 glTF / gltfPbr 基线零改动；像素漂移按 D8=A 回退归因，不更新基线。

---

## 6. 门禁与验收

| 项 | 门槛 |
| --- | --- |
| 构造链 | `gltf.BPC === scene.BPC`、`gltf.pointers === scene.pointers`、`loader.bpc/pointers` 同引用 |
| 建块 | 有顶点 → 1 个 `gltf-vertex` static BOL；有索引 → 另 1 个 `gltf-index`；无索引不建空块 |
| owner | `bol.inputValues.owner === gltf`；ids 写入 `gltf.gltfStaticBolIds` |
| offset 契约 | S7-1 pack 与 S7-0 spike pack 的 `entries` 全等（同 key、同 offset、同 byteLength） |
| 渲染不变 | `getGPUBuffer()` 仍返回 `GPUBuffer`；bundle 守卫未放宽；DC 代码零改动 |
| 统计 | `bufferCount.gltf` 不变；`bufferCount.bol` +1/+2；`bolTotal` 增加；`bolByType[static].used = 0`（中间态，不判 D5） |
| 释放 | `releaseGltfStaticBols()` 后对应块从 `BPC.BOLs[static]` 消失、`bolTotal` 回退 |
| e2e | `npm run ci` 全绿；`test:e2e` 124+ passed；`tests/e2e/baseline` git diff 为空 |
| 导出 | `npm run check:exports` 通过；不新增未登记的游离导出 |

---

## 7. 风险与纪律

| 风险 | 对策 |
| --- | --- |
| 临时双写导致显存增加被误读为 D5 失败 | 明确定位为 S7-1 中间态；D5 只在 S7-5 全量后判定；报告中分开记录 `gltf` 与 `bolTotal` |
| `createGLTFModel` 在缺 BPC 的 stub scene 中调用 | 注入可选；无 BPC/Pointers 时 no-op；既有测试保持通过 |
| S7-2 重新打包顺序不一致导致 pointer 错位 | S7-1/S7-2 共用 `src/we/export/gltfStaticBol.ts` 的 `collectStaticJobs`/`packStaticJobs`，并加 offset 契约断言 |
| `owner` 类型过宽 | 用 `unknown`，不引入 `any`，不绕过 check:quality |
| 无索引模型建空块浪费 | 按用途建块，无索引不建 `gltf-index`，与 S7-0 执行口径一致 |
| 中间态 BOL 泄漏 | S7-1 即提供最小 `releaseGltfStaticBols()` 并挂 `destroyScene()`；S7-4 再升级引用计数 |
| 误改渲染路径 | 本步不改 bundle/守卫/DC；若发现必须改，停止并回报，按 S7-3 重新拍板 |
| 未执行完整门禁 | 修改 `src/we/**` 必须 `npm run ci`，不得只跑 `ci:no-e2e` |

---

## 8. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 方案制定：明确显式注入位置、owner 承载、S7-0 helper 抽取、offset 契约、临时双写中间态、最小释放入口与完整 CI 门禁 |
| 2026-12-17 | 执行完成：`S7-1-BPC注入记录.md` 结论 PASS；helper 落盘 `src/we/export/` 以通过导出 ratchet；完整 CI 全绿、e2e 124 passed、基线零改动 |
