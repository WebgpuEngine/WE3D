# S7-3 · bundle 形态与守卫放宽收口记录

> **状态**：2026-12-17 执行完成，结论 **PASS**，S7-3 收口完成，可进入 S7-4。
> **依据**：`S7-3-bundle守卫收口方案.md`；`S7-工作方案.md` §3 S7-3；`S7-2-staticPointer记录.md`。
> **性质**：S7-3 生产代码已随 S7-2 原子落地；本步仅补 node 单测做直接结构验证并跑完整门禁。

---

## 1. 执行摘要

| 项 | 结论 |
| --- | --- |
| bundle 联合类型 | ✅ 已在 S7-2 落地，node 单测验证 pointer bundle 进入守卫 |
| `isVSGPUBufferBundle` | ✅ 接受 `I_pointerStruct` |
| `isIndexGPUBufferBundle` | ✅ 接受 `I_pointerStruct`（原有 `buffer !== undefined` 语义） |
| DCG 顶点 pointer 直通 | ✅ `DC_vertexBuffers[0] === fakePointer`，无包装对象 |
| DCG 索引 pointer 直通 | ✅ `DC_indexBuffer === fakePointer` |
| 无误分配 | ✅ 两个 DCG 用例 `createPointer` mock 调用次数 0 |
| 绑定层 | ✅ `BaseDrawCommand.ts` 本阶段零改动 |
| 门禁 | ✅ `npm run ci` 全绿；e2e 124 passed；基线零改动 |

---

## 2. 实际改动

| 文件 | 内容 |
| --- | --- |
| `src/we/core/command/drawCommandGeneratorPointer.test.ts`（新增） | 3 例 node 单测：双守卫接受 pointer、顶点 pointer 直通 DC、索引 pointer 直通 DC |
| `S7-3-bundle守卫收口方案.md`（新增） | 收口方案 |
| `S7-工作方案.md` / `README.md` | 状态与进度同步 |

**生产代码零改动**：`drawCommandGeneratorTypes.ts`、`drawCommandGenerator.vertex.ts`、`BaseDrawCommand.ts` 均未在 S7-3 收口步骤中修改；实现已在 S7-2 原子提交 `7a00132` 中完成。

---

## 3. 单测结果

| 用例 | 断言 |
| --- | --- |
| 顶点与索引守卫接受 pointer bundle | `isVSGPUBufferBundle(pointerVertexBundle) === true`；`isIndexGPUBufferBundle(pointerIndexBundle) === true` |
| 顶点 pointer bundle 直接进入 `DC_vertexBuffers` | `DC_vertexBuffers[0] === fakePointer`；`createPointer` 调用 0 次 |
| 索引 pointer bundle 直接进入 `DC_indexBuffer` | `DC_indexBuffer === fakePointer`；`createPointer` 调用 0 次 |

- 使用 `installWebGPUGlobals()` 提供 node 环境 `GPUBuffer` 全局；未新增 `any`。
- fake pointer 通过 `as unknown as I_pointerStruct` 构造，字段齐备，重点依赖 `pointerID` 触发 `isI_pointerStruct`。
- 初次执行发现两处**测试写法问题**（`DrawCommandGenerator` 入参需 `{ scene }` 包装、`vertexValues` 的 `extra.data` 覆盖合并 data），已修正测试，未改生产代码。

---

## 4. 门禁结果

| 门禁 | 结果 |
| --- | --- |
| `npm run lint` | ✅ |
| `npm run format:check` | ✅（格式修复后重跑通过） |
| `npm run check:quality` | ✅ ratchet 无新增漂移（giantFiles 0，显式 any 103/104，注释代码行 937/966） |
| `npm run typecheck` | ✅ |
| `npm run test:run` | ✅ 全绿（含新增 3 例 S7-3 单测） |
| `npm run test:browser` | ✅ 全绿 |
| `npm run check:exports` | ✅ |
| `npm run build:lib` | ✅ |
| `npm run test:e2e` | ✅ 124 passed，GPU 基线零漂移 |
| `git diff -- tests/e2e/baseline` | ✅ 空 |

> 修改位于 `src/we/**`（测试文件），按 `AGENTS.md` §三.1 执行完整 `npm run ci`；未执行 `npm run test:baseline`。

---

## 5. 决策

**PASS**。S7-3 D3=A 的所有生产改动已随 S7-2 落地并有直接 node 单测兜底；渲染等价由既有真实 WebGPU 浏览器测试与 124 个 e2e 基线用例证明，`BaseDrawCommand` 零改动。

- 建议：进入 **S7-4（销毁与生命周期 / D7）**，实现引用计数释放与 `detachData()` 接入。
- 本步无 D5 复判；D5 仍在 S7-5 全量收口时出具报告。

---

## 6. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S7-3 收口执行：新增守卫/DCG pointer 直通 node 单测（3 例），生产代码零改动；完整 `npm run ci` 全绿、e2e 124 passed、基线零改动；结论 PASS，进入 S7-4 |
