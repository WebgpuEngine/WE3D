# S7-2 · `createGPUBuffer` → static BOL pointer 执行记录

> **状态**：2026-12-17 执行完成，结论 **PASS**，建议进入 S7-3 收口确认 / S7-4。
> **依据**：`S7-2-staticPointer方案.md`；`S7-工作方案.md` §3 S7-2/S7-3；`S7-1-BPC注入记录.md`。
> **性质**：按方案约定，S7-2 数据切换与 S7-3 最小守卫放宽**原子落地**；不改 WGSL/lobe，不新增 e2e 用例或 GPU 基线。

---

## 1. 执行摘要

| 项 | 结论 |
| --- | --- |
| static pointer | ✅ `createGPUBuffer` / `getGPUBuffer` 在注入路径返回 `I_pointerStruct`；裸 loader 仍返回 `GPUBuffer` |
| offset 契约 | ✅ eager 分配全部 pointer，`info.offset === entry.offset`；4 个 accessor 全部一致 |
| owner / 注册 | ✅ `pointer.owner === gltf`，`BolID` 指向 S7-1 块，已注册到 `scene.pointers` |
| 统计迁移 | ✅ accessor 路径不再 `incGltf`；`bolTotal` 不重复计；`bolByType[static].used = 89856` |
| 守卫 / DC | ✅ bundle 联合类型 + 顶点/索引守卫接受 pointer，DC 直接消费 pointer；`BaseDrawCommand` 未改 |
| 渲染 | ✅ 既有 glTF / gltfPbr e2e 124 passed，基线零改动 |
| 门禁 | ✅ `npm run ci` 全绿 |

---

## 2. 实际改动

| 文件 | 内容 |
| --- | --- |
| `src/we/core/bufferBlock/pointer.ts` | 新增 `createStaticPointerFromBOL()`：复用分配 ID、构造 views/binding、注册 pointer、带 owner |
| `src/we/core/bufferBlock/pointer.test.ts` | 新增 static pointer 构造/注册单测 |
| `src/we/model/gltf/gltfTransformLoaders.ts` | `GPUBuffers`/`getGPUBuffer`/`createGPUBuffer` 扩为 `GPUBuffer \| I_pointerStruct`；新增 `gltfStaticPointers` 与双 key 转换；`ensureStaticBols()` eager 分配 pointer；移除 accessor `incGltf`；新增 `releaseStaticPointers()` |
| `src/we/model/gltf/gltf.ts` | `modelRes.GPUBuffers` 支持 pointer；`releaseGltfStaticBols()` 复用 loader 释放 pointer 后删块 |
| `src/we/export/gltfStaticBol.ts` | 未改语义，继续作为 S7-0/S7-1/S7-2 共用打包逻辑 |
| `src/we/core/command/drawCommandGeneratorTypes.ts` | `I_baseGPUBufferBundle.buffer` 扩为 `GPUBuffer \| I_pointerStruct`；`isVSGPUBufferBundle` 接受 pointer |
| `src/we/core/command/drawCommandGenerator.vertex.ts` | 顶点/索引 bundle 为 pointer 时直接把 `I_pointerStruct` 放入 DC |
| `src/we/model/gltf/gltfStaticBol.browser.test.ts` | S7-1 测试断言改为 pointer 期望与 used 统计 |
| `src/we/model/gltf/gltfStaticPointer.browser.test.ts`（新增） | pointer 绑定、owner、offset、数据等价、缓存、统计、释放断言 |

### 2.1 执行期调整

- 首次改动后 `gltf.ts` 增至 1002 行，触发 `check:quality` 的 giantFiles ratchet（基线 0）。
- 将 static pointer 释放逻辑下沉到 `GltfDataAtTransform.releaseStaticPointers()`，`gltf.ts` 回到 996 行；未更新质量基线，ratchet 恢复通过。
- `isIndexGPUBufferBundle` 原本只判断 `buffer !== undefined`，已可接受 pointer，无需额外改动；`BaseDrawCommand` 绑定语义保持原样。

---

## 3. 验收结果

### 3.1 pointer 与 offset

- Fox.glb 4 个 accessor 全部生成 static pointer：
  - `pointer.BolID === gltfStaticBolIds.vertex`
  - `pointer.owner === gltf`
  - `pointer.gpuBufferView.buffer === bol.gpuBuffer`
  - `gpuBufferView.offset/size === gltfStaticBolEntries.vertex` 对应 entry
  - `scene.pointers.getPointer(id) === pointer`
  - `getGPUBufferBindingByPointerID(id) === pointer.gpuBufferView`
- `generateAccessor()` 两次调用返回同一 pointer，共享 key 缓存有效。
- 打包缓冲逐字节与 `getAccessorVertexArray()` / `getAccessorForByte()` / 转换索引源一致，mismatches=0。

### 3.2 统计

| 指标 | 结果 |
| --- | --- |
| `bufferCount.bol` | 1（S7-1 顶点块） |
| `bolByType[static].used` | 89856（4 个 pointer 对齐字节和） |
| `vram.bolTotal` | 块预分配 89856，未因 pointer 注册再次增长 |
| accessor `incGltf` | 已移除；`gltfPrimitive` 合成 normal buffer 的两处 `incGltf` 保留 |
| `bolByType[].used` 统计 | 由 S7-0 补齐的 `incBolUsed` 维护，无重复 `incBol` |

### 3.3 渲染与兼容

- 注入路径：`getGPUBuffer()` / bundle.buffer 均为 `I_pointerStruct`；守卫与 DC 已放宽，e2e 全绿。
- 裸 loader：`new GltfDataAtTransform(url, device)` 无 BPC/Pointers，仍返回 `GPUBuffer`（S7-0 / contract 测试通过）。
- `BaseDrawCommand.ts` 零改动；WebGPU validation 无 error。

---

## 4. 门禁结果

| 门禁 | 结果 |
| --- | --- |
| `npm run lint` | ✅ |
| `npm run format:check` | ✅（格式修复后重跑通过） |
| `npm run check:quality` | ✅ ratchet 无新增漂移（giantFiles 0，显式 any 103/104，注释代码行 937/966） |
| `npm run typecheck` | ✅ |
| `npm run test:run` | ✅ 全绿（含新增 static pointer 单测） |
| `npm run test:browser` | ✅ 全绿（含 S7-2 pointer 测试与 glTF 契约回归） |
| `npm run check:exports` | ✅ barrel 校验与 ratchet 通过 |
| `npm run build:lib` | ✅ |
| `npm run test:e2e` | ✅ 124 passed，GPU 基线零漂移 |
| `git diff -- tests/e2e/baseline` | ✅ 空 |

> 修改 `src/we/**`，按 `AGENTS.md` §三.1 执行完整 `npm run ci`；未执行 `npm run test:baseline`。

---

## 5. 决策

**PASS**。D1=B / D2=A / D3=A / D4=A / D6=A 的实现要求均已落地；S7-2 与 S7-3 最小集原子提交保证每个提交 CI 全绿，e2e 逐像素零漂移。

- 建议：下一步进入 **S7-3 收口确认**（守卫/DC 改动已原子落地，只需文档确认），随后执行 **S7-4（销毁与引用计数）**。
- S7-4 重点：把 `releaseStaticPointers()` / `releaseGltfStaticBols()` 升级为 D7 引用计数，接入 `detachData()`，验证多模型共享 accessor 无泄漏、无误释放。
- D5 完整前后对照仍在 S7-5 全量收口时出具，本步不判 D5。

---

## 6. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S7-2 执行完成：static pointer eager 注册、offset/owner/binding 契约成立、统计迁移不重复计数、bundle 守卫与 DC 原子放宽；`gltf.ts` 行数通过下沉释放逻辑回到 996；完整 `npm run ci` 全绿、e2e 124 passed、基线零改动；结论 PASS |
