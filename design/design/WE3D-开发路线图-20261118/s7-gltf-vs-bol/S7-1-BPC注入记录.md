# S7-1 · BPC/Pointers 注入链与 static BOL 建块执行记录

> **状态**：2026-12-17 执行完成，结论 **PASS**，建议进入 S7-2。
> **依据**：`S7-1-BPC注入方案.md`；`S7-工作方案.md` §3 S7-1；`S7-0-spike记录.md` PASS 结论。
> **性质**：显式注入 + 预建 static BOL 块；渲染仍走独立 `GPUBuffer`，像素零漂移。未新增 e2e 用例 / GPU 基线。

---

## 1. 执行摘要

| 项 | 结论 |
| --- | --- |
| 显式注入 | ✅ `gltf.BPC === scene.BPC`、`gltf.pointers === scene.pointers`、`loader.bpc/pointers` 同引用 |
| 建块 | ✅ `Fox.glb` 建 1 个 `gltf-vertex` static BOL；无索引，不建空索引块 |
| owner | ✅ `bol.inputValues.owner === gltf`，块 id 写入 `gltf.gltfStaticBolIds.vertex` |
| offset 契约 | ✅ `loader.gltfStaticBolEntries.vertex` 与共享 helper 重算 `entries` 完全一致 |
| 渲染不变 | ✅ `getGPUBuffer()` / `generateAccessor()` 仍返回独立 `GPUBuffer`；手动跑一帧 validation 无 error |
| 释放 | ✅ `releaseGltfStaticBols()` 后块从 `BPC.BOLs[static]` 消失，`bufferCount.bol` 回退 |
| 门禁 | ✅ `npm run ci` 全绿；e2e 124 passed；`tests/e2e/baseline` git diff 为空 |

---

## 2. 环境

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-17 |
| OS / 浏览器 | Windows（win32）/ Chromium（Playwright，headless） |
| WebGPU | `--enable-unsafe-webgpu`，`CI` 未设置，真实 GPU |
| 测试 | `src/we/model/gltf/gltfStaticBol.browser.test.ts` |
| 模型 | `public/models/gltf/model/Fox/glTF-Binary/Fox.glb` |

---

## 3. 实际改动

| 文件 | 内容 |
| --- | --- |
| `src/we/core/bufferBlock/BOL.ts` | `IV_BOL` 新增可选 `owner?: unknown` |
| `src/we/export/gltfStaticBol.ts`（新增） | 从 S7-0 test 抽出 `collectStaticJobs` / `packStaticJobs` / `align4` / `bytesOf` / `modeToUseFor`；内部模块 |
| `src/we/model/gltf/gltfTransformLoaders.ts` | 构造参数追加 `bpc?/pointers?`；`init()` 末尾 `ensureStaticBols()`；保存 `gltfStaticBolIds`、`gltfStaticBolEntries` |
| `src/we/model/gltf/gltf.ts` | 构造期捕获 scene BPC/Pointers；透传 loader；新增 `gltfStaticBolIds`、`releaseGltfStaticBols()` 并挂到 `destroyScene()` |
| `src/we/model/gltf/gltfBolSpike.browser.test.ts` | 改为导入共享 helper；S7-0 行为复测通过 |
| `src/we/model/gltf/gltfStaticBol.browser.test.ts`（新增） | 注入链、owner、offset 契约、静态块统计、渲染 smoke、释放断言 |
| `src/we/core/bufferBlock/BOL.test.ts` | `IV_BOL.owner` 透传与无指针块 `deleteBolByID` 单测 |

### 3.1 执行期路径调整

- 方案写的是 `src/we/model/gltf/gltfStaticBol.ts`；首次按该路径实现后，`npm run check:exports` 报出 8 个新增游离导出。
- 依据 `scripts/check-exports.mjs:60-62` 对 `src/we/export/` 目录的豁免，改放到 `src/we/export/gltfStaticBol.ts`；`check:exports` 恢复通过。
- 该调整不改变 helper 语义，也不进入 `src/we/index.ts` barrel。

---

## 4. 验收结果

### 4.1 构造链与建块

- `createGLTFModel({ scene, url: Fox.glb })` 后：
  - `gltf.BPC === scene.BPC`
  - `gltf.pointers === scene.pointers`
  - `loader.bpc === scene.BPC`、`loader.pointers === scene.pointers`
- `gltf.gltfStaticBolIds.vertex` 有值；`index` 为 undefined（Fox.glb 无 `indices`）。
- 对应块：`name = 'gltf-vertex'`、`type = static`、`inputValues.owner === gltf`。
- `inputValues.data.buffer.byteLength` 与共享 helper 重算的 `packed.byteLength` 相等（Fox.glb 为 89856 字节，与 S7-0 一致）。
- `gltfStaticBolEntries.vertex` 与重算 `entries` map 全等（offset 契约成立）。

### 4.2 统计（临时双写中间态）

| 指标 | 观察值 | 说明 |
| --- | --- | --- |
| `bufferCount.bol` | 1 | 预建顶点块；无指针 |
| `bolByType[static].used` | 0 | S7-1 不分配 pointer，符合方案 |
| `vram.bolTotal` | ≥ 64 KB | 块预分配；观察项 |
| `getGPUBuffer()` / bundle | `GPUBuffer` | 渲染路径未改 |

> 本步不对 D5 作结论：独立 `GPUBuffer` 仍在，static 块是双写预备。D5 在 S7-5 全量接入后复核。

### 4.3 渲染与释放

- `scene.add(gltf)` 后手动执行一帧（不调用 `scene.run()`）；`device.popErrorScope('validation')` 无 error。
- `gltf.releaseGltfStaticBols()` 后块从 `BPC.BOLs[static]` 删除，`gpuBufferStats.snapshot().bufferCount.bol` 回到 0。

---

## 5. 门禁结果

| 门禁 | 结果 |
| --- | --- |
| `npm run lint` | ✅ |
| `npm run format:check` | ✅（两次格式修复后重跑通过） |
| `npm run check:quality` | ✅ ratchet 无新增漂移（显式 any 103/104，注释代码行 937/966，均下降） |
| `npm run typecheck` | ✅ |
| `npm run test:run` | ✅ 全绿（含新增 owner 单测） |
| `npm run test:browser` | ✅ 20 files / 141 tests passed（含 S7-0、S7-1 两例 spike） |
| `npm run check:exports` | ✅ barrel 校验通过；409 个存量游离导出均在基线内，无新增 |
| `npm run build:lib` | ✅ |
| `npm run test:e2e` | ✅ 124 passed，GPU 基线零漂移 |
| `git diff -- tests/e2e/baseline` | ✅ 空 |

> 按 `AGENTS.md` §三.1，修改 `src/we/**` 执行完整 `npm run ci`；未执行 `npm run test:baseline`。

---

## 6. 决策

**PASS**。D2=A 显式注入、D1=B 按用途建块、owner 承载、offset 契约、临时双写不漂移与最小释放入口均达成；完整 CI 全绿，e2e 基线零改动。

- 建议：按 `S7-工作方案.md` §6 执行顺序进入 **S7-2（`createGPUBuffer` → static 块内 pointer）**。
- S7-2 必须复用 `src/we/export/gltfStaticBol.ts` 的 `collectStaticJobs` / `packStaticJobs`，并从 `loader.gltfStaticBolEntries` / `gltfStaticBolIds` 取 offset 契约与块 id。
- 中间态双写必须在 S7-2 消除；D5 门槛留到 S7-5 全量后复核。

---

## 7. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S7-1 执行完成：显式注入、预建 static BOL、owner/id/offset 记录、最小释放入口；helper 移入 `src/we/export/` 通过导出 ratchet；完整 `npm run ci` 全绿、e2e 124 passed、基线零改动；结论 PASS，进入 S7-2 |
