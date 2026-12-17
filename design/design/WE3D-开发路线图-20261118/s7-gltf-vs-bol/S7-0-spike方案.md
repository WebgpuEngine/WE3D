# S7-0 · 单静态 glTF 灌入 `static` BOL spike 方案（已执行 PASS）

> **状态**：2026-12-17 制定并执行完成，结论 **PASS**（见 `S7-0-spike记录.md`），建议进入 S7-1。S7-0 是 `S7-工作方案.md` §3 的**决策门**，在 S7-1（BPC/Pointers 注入链）之前执行；未达 D5 硬门槛即回退本方向，不进入 S7-1。
> **上位依据**：`S7-工作方案.md` §2 拍板结果（D1=B / D5=A 变体 / D6=A / D8=A / D9=A）、§3 S7-0、§4 门禁与纪律、§5 退出条件；前置复核 `S7-P-BOL复核记录.md` §2 C2/C5/C6。
> **性质**：最小改动、真实 WebGPU、可复现报告。只改统计口径与 spike 测试，不改渲染语义、不改 VS WGSL / lobe、不新增 e2e 用例或 GPU 基线。
> **与拍板关系**：本方案执行既有拍板；§2.2 仅把 D5 的四项硬门槛转成可测口径，不修订 D1–D9。若执行中出现与本方案不同的路径，按 `S7-工作方案.md` 开头约定重新拍板。

---

## 1. 目标与边界

### 1.1 目标

1. **字节等价**：把一个代表性静态 glTF 的顶点/索引 accessor 数据按 D1=B「按用途分块」灌入 `static` BOL，证明灌入数据与当前 `createCommonGPUBuffer` 上传数据逐字节一致。
2. **收益可证**：按 D5 口径出具前后对照——GPUBuffer 数量、上传调用量、稳态更新量、首帧数据准备耗时、BOL 中 pointer 占用字节。
3. **统计可量**：补齐 `gpuBufferStats.bolByType[].used` 的分配/释放计数（`S7-工作方案.md:77` 已标注的缺口），使「BOL 使用总量」可被 `snapshot()` 直接量化。
4. **决策结论**：输出 `S7-0-spike记录.md`，给出 PASS / FAIL 与进入 S7-1 或回退的明确结论。

### 1.2 非目标（本步骤不做）

- 不改 `GLTFModel` / scene 构造链，不把 BPC/Pointers 注入生产加载路径（S7-1 范围）。
- 不改 `GltfDataAtTransform.createGPUBuffer()` 的返回形态为生产 pointer，也不出具真实 `I_pointerStruct` 给 DC（S7-2 范围）。
- 不改 `I_vsGPUBufferBundle` / `I_indexGPUBufferBundle` 与守卫、不改 `BaseDrawCommand` 绑定语义（S7-3 范围）。
- 不改 glTF 销毁链与引用计数（S7-4 范围）。
- 不新增 `e2e-cases/` 用例、不执行 `npm run test:baseline`、不更新任何既有 GPU 基线（D9=A / `S7-工作方案.md` §4.2）。
- 不在 CI/SwiftShader 上做首帧性能判定（噪声不可信）；性能门只取本地真实 GPU 数据。

---

## 2. 判定口径（D5 执行化）

### 2.1 spike 模型与 accessor 覆盖

- **主模型**：`e2e-cases/gltf/box_glb.ts` 对应资产 `public/models/gltf/model/Box/glTF-Binary/Box.glb`（自包含 GLB，含顶点与索引，无外部依赖）。
- **辅助校验**（可选，不参与 D5 判定）：`public/models/gltf/base/triangle/triangle.gltf`，其 bufferView 有非零 `byteOffset`，用于确认「backing `ArrayBuffer` + `byteOffset` + `byteLength`」口径无误。
- **覆盖规则**：遍历主模型 `gltfJSON().meshes[].primitives[]`，收集 `attributes` 的顶点 accessor 与 `indices` 索引 accessor；索引用途按 `primitive.mode` 映射（与 `gltfTransformContract.browser.test.ts:433-496` 一致）。同一 `(accessorID, useFor)` 只计一次，沿用 `getGPUBufferKey` 的共享策略（`gltfTransformLoaders.ts:319-327`）。
- **代表性要求**：主模型唯一 accessor key 数必须 ≥ 3；不足则判定 spike 样本无效，不得据此下结论。

### 2.2 四项硬门槛的可测定义

| 指标 | 硬门槛 | spike 中的精确算法 | 不达标处置 |
| --- | --- | --- | --- |
| GPUBuffer 数量 | 大幅减少 | 基线：`gpuBufferStats.reset()` 后按 `generateAccessor` 全量创建，取 `snapshot().bufferCount.gltf = N`。Spike：先建 BPC 并记 `afterBPC`，灌入后取 `bufferCount.bol - afterBPC.bol ≤ 2` 且 `bufferCount.gltf - afterBPC.gltf = 0`。要求 `N ≥ 3` 且 `N / bol增量 ≥ 2`。 | FAIL |
| 更新量 | 大幅减少 | 拆两段：①**加载期写调用**：基线按 accessor 逐个 `createCommonGPUBuffer` = `N` 次 `writeBuffer`；BOL 按顶点/索引块各一次 = `≤2` 次，要求调用数下降 ≥ 50%。字节量按 4 字节对齐后**应基本持平**，列为观察值不作为「减少」判定。②**稳态增量**：`beginFrame()` 后连续 30 帧不写数据，`snapshot().gpu.uploadBytes/uploadCalls` 与 `cpu.writeBytes/writeCalls` 增量均为 0，且 `bol.checkUpdate() === false`（`BOL.ts:553-559`）。 | FAIL |
| 首帧耗时 | 不劣化 | 现有 `frameStats` / `I_PerfHarnessReport` 无 `firstFrameMS` 字段（`frameStats.ts:8-34`、`perfHarness.ts:37-53`）。S7-0 不改 DC，渲染子路径理论上不变，故量化为**到首个可渲染帧的数据准备耗时**：`t0` → `loader.init()` → 全部 accessor 数据准备完成 → 手动跑一帧并取 `frameStats.report(1).latest.cpuFrameMS`（口径同 `scene.ts:859-886`）。本地真实 GPU、交替顺序、每种路径 5 次取中位数；PASS 条件：spike 中位数 ≤ 基线中位数 + 2 ms 且 ≤ 1.05×，无单次 > 基线最大值 × 1.1。 | FAIL |
| BOL 使用总 size | 不增加 | 对比**实际分配字节**，不是 `bolTotal` 预分配量：基线 `baselineAllocBytes = Σ align4(bundle.byteSize)`；spike `bolUsedBytes = snapshot().vram.bolByType[static].used`（= 各 pointer `byteLength` 之和，已按 4 对齐）。要求 `bolUsedBytes ≤ baselineAllocBytes`。同时记录 `vram.gltf`（逻辑字节）与 `bolTotal`（块预分配）作观察项，不判定。 | FAIL |

> **为何用 `align4` 而非 `vram.gltf`**：`incGltf()` 记录的是逻辑 `byteLength`（`gpuBufferStats.ts:151-155`），而 `createGPUBufferByType` 实际按 4 字节对齐分配（`baseFunction.ts:72-102,118-159`）。D5 原文「迁移前独立 GPUBuffer 总 size」指实际分配，故必须对齐后比较；若只比逻辑字节会低估基线、误判为增加。

### 2.3 字节等价口径澄清（不触发重新拍板）

`static` BOL 的 `init()` 在构造时把 `IV_BOL.data.buffer` 一次性 `writeBuffer` 到 GPU，虽然创建了 `cpuBuffer` 占位，但**不把初始数据写入 CPU 副本**（`BOL.ts:261-274`；`S7-P-BOL复核记录.md` C1/C6）。因此 spike 的「逐字节断言」定义为：

1. **必做（CPU 侧）**：灌入 `IV_BOL.data.buffer` 的 packed 字节序列，与当前 `createCommonGPUBuffer` 使用的 `Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)` 逐字节相等；逐 accessor 记录首处不匹配下标（必须无）。
2. **增强（可选，GPU 侧）**：若需证明 GPU 上传后一致，可在 spike 测试内**临时**给 static 块 usage 加 `COPY_SRC`，用 `copyBufferToBuffer + mapAsync` 读回 pointer 区间比对；该临时 flag 在 S7-0 结束时回退，不作为正式改动提交。
3. pointer 的 `cpuBufferView` 在 static 路径下是占位视图，**不作为等价性判据**；S7-0 使用 `I_pointerInfoInBOL` + 手工 `gpuBufferView` 作为 spike 替身，真实 `I_pointerStruct` 生成在 S7-2 解决。

---

## 3. 预期改动清单

| 文件 | 改动 | 是否提交 | 备注 |
| --- | --- | --- | --- |
| `src/we/core/profile/gpuBufferStats.ts` | 新增 `incBolUsed(type, bytes)` / `decBolUsed(type, bytes)` / `setBolUsed(type, bytes)`；`incBol()` 保持只增 `total/free`，`decBol()` 增加防御性 `used` 清零 | 是 | 无渲染副作用；`snapshot()` 输出字段不变，仅 `used/free` 开始有真实值 |
| `src/we/core/bufferBlock/BOL.ts` | 在 `updateSizeOfUsed()` 集中挂 used 增减；`rebuild()` 重置 `this.size.used` 前先 `decBolUsed(type, oldUsed)`；`destroy()` 防御性清 used | 是 | 集中挂点可覆盖 allocate/release/rebuild，避免动态块统计漂移 |
| `src/we/core/bufferBlock/BOL.test.ts` / `gpuBufferStats.test.ts` | 补 4 类单测：分配增、释放减、rebuild 不漂移、destroy 清零 | 是 | 预测优先：先按 API 语义写断言，失败时先查代码缺陷 |
| `src/we/model/gltf/gltfBolSpike.browser.test.ts`（新增） | 真实 WebGPU 下跑基线 / BOL 两条路径，断言字节等价、统计口径、稳态零更新，并打印 `[S7-0]` 度量 | 是（S7-0 决策证据） | 非 e2e、无截图、无基线；不触发 AGENTS §三.5 新增 e2e 门槛 |
| `S7-0-spike记录.md`（新增，执行后产出） | 环境、逐 accessor 字节结果、四项指标前后对照、PASS/FAIL 与回退结论 | 是 | 文件名固定为 `S7-0-spike记录.md` |
| `src/we/index.ts` | 预计不改 | — | `gpuBufferStats` / `GpuBufferStats` / `I_GpuBufferStats` 已导出（`index.ts:338-343`）；新方法属既有类成员 |

> **BOL 创建路径**：按 D1=B 与 S7-1 既定写法，使用 `BPC.createBOL({ type: static, size, data })`（`BPC.ts:154-178`）经 `allocatePointer` 分配，**不**使用 `createStaticBolWithData`：后者生成 ID 后未回写 `param.id`（`BPC.ts:194-199`），会造成 `bol.ID` 与 `BOLs` Map key 不一致，且 S7-1 已选定 `createBOL` 路径。

---

## 4. 执行步骤

### 4.1 S7-0-a · 统计补齐与单测（先让度量可信）

1. 在 `GpuBufferStats` 增加上述三个方法，`used/free` 均做 `Math.max(0, …)` 防溢出；`snapshot()` 的 `bolByType[]` 自然带出新值。
2. 在 `BlockOffsetLength.updateSizeOfUsed()` 中按 `option` 调用 `incBolUsed` / `decBolUsed`；`rebuild()` 在 `this.size.used = 0` 前先 `decBolUsed(this.type, this.size.used)`，随后循环内的 `updateSizeOfUsed('add')` 重新累加；`destroy()` 若 `size.used > 0` 先清统计再 `decBol`。
3. 单测：分配 2 个 pointer 后 `used = 二者之和`；释放 1 个后 `used` 减对应值；对非 static 块调用 `rebuild()` 后 `used` 与重建前一致；`deleteBolByID()` 后 `used = 0`。
4. **先跑 `npm run test:run`** 确认统计语义正确，再进入 spike；不得为迁就代码而改低预期值。

### 4.2 S7-0-b · 浏览器 spike 测试（真实 WebGPU）

新增 `src/we/model/gltf/gltfBolSpike.browser.test.ts`，复用 `gltfTransformContract.browser.test.ts:108-131,433-496` 的 device / `readGPUBuffer` / job 收集模式。顺序：

1. **基线路径**：`gpuBufferStats.reset()`；对 `box_glb` 全部 job 调 `loader.generateAccessor()`（内部走 `createGPUBuffer`），保存每个 `bundle.byteSize`、源 `TypedArray`、`GPUBuffer`。记 `baseline = snapshot()`，销毁这些 buffer。
2. **BOL 路径**：`gpuBufferStats.reset()`；用 `Clock` + `MemoryBlockManager` + 小尺寸 `configBOL` 构造 stub `Scene`（参考 `BOL.test.ts:72-112`），创建 BPC 并记 `afterBPC`。按用途分两组打包：
   - 每组 `Uint8Array` 顺序拼接各 job 的源字节，每个 pointer 起点按 4 对齐，记录 `id → { offset, logicalBytes, alignedBytes }`；
   - `bpc.createBOL({ name: 's7-0-vertex'|'s7-0-index', size: max(64*1024, align4(total)), type: E_BOLBufferType.static, id: -1, data: { buffer: packed, released: true } })`；
   - 对每个 job 调 `bol.allocatePointer(pointerID, alignedBytes)`，组合 `gpuBufferView = { buffer: bol.gpuBuffer, offset, size: alignedBytes }`，与源字节做逐字节比较。
3. **统计断言**：`afterPack = snapshot()`；按 §2.2 校验数量、写调用、`bolByType[static].used`、`baselineAllocBytes` 关系；断言 `checkUpdate() === false`。
4. **稳态断言**：连续 30 次 `gpuBufferStats.beginFrame()` + `bol.checkUpdate()`（不写数据），末尾 `snapshot()` 的 `gpu/cpu` 增量全为 0。
5. **清理**：`bpc.deleteBolByID()` 两个块、`afterEach(() => gpuBufferStats.reset())`，避免全局单例污染后续测试。
6. 打印结构化日志（供 §4.3 汇总）：

```
[S7-0] model=Box.glb accessors=N baselineGltfCount=N bolCountDelta=2
[S7-0] writeCalls baseline=N bol=2 uploadBytes baseline=B bol=B
[S7-0] baselineAllocBytes=B bolUsedBytes=B bolTotal=B
[S7-0] steady30 gpuUploadDelta=0 cpuWriteDelta=0
[S7-0] byteCompare mismatches=0
```

### 4.3 S7-0-c · 首帧耗时度量（本地真实 GPU，手动）

1. 环境：`npm run dev` 或 vitest browser 均需 **`CI` 未设置**（`vitest.browser.config.ts:9-20` 在 CI 下强制 SwiftShader）；浏览器 Chromium + `--enable-unsafe-webgpu`，确认 `navigator.gpu.requestAdapter()` 返回真实硬件。
2. 在 spike 测试内提供 `baseline` / `bol` 两个测量函数、按交替顺序执行，复用 `e2e-cases/gltf/box_glb.ts` 的相机/灯光/加载代码建立**测试内最小 Scene**（不是新 e2e 页面）。注意：`initScene({ runImmediately: false })` **仍会调用 `scene.run()`**（`scene/fn.ts:17-23`），不能用于停自动循环；应直接 `new Scene(initConfig)` + `await scene.init()`，全程不调用 `scene.run()`。
3. `frameStats.reset()` → `gpuBufferStats.reset()` → `t0 = performance.now()` → 加载 + 数据准备 → 手动执行一帧：`clock.update → frameStats.beginFrame → gpuBufferStats.beginFrame → onBeforeUpdate → pickup → update → onAfterUpdate → onBeforeRender → render → onAfterRender → renderToSurface → cleanUp → frameStats.endFrame(performance.now() - timerNow)`（逐项对齐 `scene.ts:859-886`；单帧 helper 可参考 `pointerGPUBufferView.browser.test.ts:62-69`）→ `t1`。记录：
   - `timeToFirstFrameMS = t1 - t0`
   - `firstFrameCPUMS = frameStats.report(1).latest.cpuFrameMS`
   - `nonRender = gpuBufferStats.snapshot()`
4. 每种路径重复 5 次、交替顺序、丢弃第 1 次预热；按 §2.2 的中位数规则判定。性能数据**只写入报告，不作为 CI 断言**，避免 SwiftShader 与机器负载造成假红/假绿。

### 4.4 S7-0-d · 门禁与报告

1. 门禁顺序：先 `npm run lint` → `npm run format:check` → `npm run check:quality` → `npm run typecheck` → `npm run test:run` → `npm run test:browser` → `npm run check:exports` → `npm run build:lib` → `npm run test:e2e`。
   - 因 S7-0 修改了 `src/we/**`，按 `AGENTS.md` §三.1 必须跑**完整 `npm run ci`**（含 e2e），不是只跑 `ci:no-e2e`。
   - `test:e2e` 必须全绿且**基线零改动**；任何像素差异按 D8=A 回退归因，禁止 `test:baseline`。
2. 产出 `S7-0-spike记录.md`，按 §5 模板填写；报告与代码同一次提交。
3. 决策：PASS → 回报用户后进入 S7-1；FAIL → 按 §6 回退并回报，不进入 S7-1。

---

## 5. 报告模板（`S7-0-spike记录.md`）

### 5.1 环境

| 项 | 值 |
| --- | --- |
| 日期 / commit | |
| OS / 浏览器 / WebGPU adapter | |
| 启动参数 | `--enable-unsafe-webgpu`（确认 `CI` 未设置） |
| 模型 | `public/models/gltf/model/Box/glTF-Binary/Box.glb` |
| npm 门禁 | `npm run ci` 结果 / e2e 基线 git diff 为空 |

### 5.2 字节等价

| accessor | useFor | count | logicalBytes | alignedBytes | packed offset | 首处不匹配下标 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |

### 5.3 指标对照（前 = 独立 GPUBuffer，后 = static BOL）

| 指标 | 前 | 后 | 门槛 | 结论 |
| --- | --- | --- | --- | --- |
| `bufferCount.gltf` / `bufferCount.bol` 增量 | | | N≥3，bol≤2，倍率≥2 | |
| 加载期 `writeBuffer` 调用数 | | | 降幅 ≥50% | |
| 加载期对齐后上传字节 | | | 观察项 | |
| 稳态 30 帧 `gpu/cpu` 增量 | | | 全 0 | |
| `baselineAllocBytes` / `bolUsedBytes` | | | 后者 ≤ 前者 | |
| `vram.gltf` / `bolTotal` | | | 观察项 | |
| `timeToFirstFrameMS` 中位数 | | | +2ms 且 ≤1.05× | |
| `firstFrameCPUMS` 中位数 | | | 同上 | |

### 5.4 结论

- `PASS` / `FAIL` + 逐条 D5 门槛理由；FAIL 时写明回退动作与归因（数量 / 更新 / 首帧 / size / 字节等价 / e2e 漂移）。

---

## 6. 决策门与回退

- **PASS（进入 S7-1）**：§2.2 四项硬门槛全部通过、字节等价 0 不匹配、`npm run ci` 全绿、e2e 基线零改动、报告齐全。
- **FAIL（回退本方向）**：
  1. 撤销 `src/we` 两处统计改动与新 browser test（或 `git revert` 该次提交），保留 FAIL 报告作为证据；
  2. 不执行 S7-1～S7-5，不更新任何基线；
  3. 回报用户：逐条列出未达标指标、观测数值、初步归因（打包开销 / buffer 数未降 / 对齐导致 size 增加 / 首帧劣化）。
- **部分达标**：仍判 FAIL，不做「先上 S7-1 再优化」的折中；D5 是硬门槛（`S7-工作方案.md:43-57`）。

---

## 7. 风险与纪律

| 风险 | 对策 |
| --- | --- |
| `used` 统计在 `rebuild()` 后漂移 | 集中挂 `updateSizeOfUsed()` 并在 `rebuild()` 重置前先 `decBolUsed`；补 rebuild 单测 |
| `createStaticBolWithData` 的 ID 不同步 | 统一用 `BPC.createBOL(static)`，与 S7-1 路径一致 |
| TypedArray `byteOffset` 丢失 | 显式 `new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)`，对齐 `gltfTransformLoaders.ts:347-365` |
| 4 字节对齐造成 size 误判 | 用 `align4` 比较实际分配；记录逻辑字节与 `bolTotal` 为观察项 |
| 全局单例跨测试污染 | 每个用例前后 `gpuBufferStats.reset()`，销毁自建 GPUBuffer |
| CI SwiftShader 噪声 | 性能门只取本地真实 GPU 5 次中位数，CI 只跑功能断言 |
| 误更新基线 | 禁止 `npm run test:baseline`；e2e 漂移即回退归因（D8=A） |
| 代码质量门禁 | 先按 API 语义写断言，失败先查实现；不用 `@ts-ignore` 或 `any` 绕过 ratchet |

---

## 8. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 方案制定：明确 D5 四项硬门槛的可测口径、统计补齐点、spike 测试算法、真实 GPU 度量方式与回退规则 |
| 2026-12-17 | 执行完成：`S7-0-spike记录.md` 结论 PASS；D5 四项硬门槛与字节等价全过，`npm run ci` 全绿、e2e 124 passed、基线零改动 |
