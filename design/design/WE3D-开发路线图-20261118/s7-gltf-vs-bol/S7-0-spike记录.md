# S7-0 · 单静态 glTF 灌入 `static` BOL spike 记录

> **状态**：2026-12-17 执行完成，结论 **PASS**，建议进入 S7-1。
> **依据**：`S7-0-spike方案.md`；`S7-工作方案.md` §2 D1/D5/D6/D8/D9 与 §3 S7-0。
> **性质**：真实 WebGPU（本地 Chromium，`--enable-unsafe-webgpu`，`CI` 未设置）下的决策门验证；不改渲染路径、不新增 e2e 用例、不更新 GPU 基线。

---

## 1. 执行摘要

| 项 | 结论 |
| --- | --- |
| 字节等价 | ✅ 4 个顶点 accessor 全部逐字节一致，mismatches=0 |
| GPUBuffer 数量 | ✅ 4 个独立 buffer → 1 个 static BOL 块（4× 减少） |
| 更新量 | ✅ 写调用 4 → 1（降 75%）；稳态 30 帧写调用 / 上传字节 / CPU 写字节全为 0 |
| 首帧数据准备耗时 | ✅ 中位数 1.000 ms → 0.200 ms，不劣化 |
| BOL 使用总 size | ✅ `bolUsedBytes=89856` = `baselineAllocBytes=89856`，不增加（相等） |
| 门禁 | ✅ `npm run ci` 全绿；e2e 124 passed；`tests/e2e/baseline` git diff 为空 |

---

## 2. 环境

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-17 |
| OS | Windows（win32） |
| 浏览器 | Chromium（Playwright provider，headless） |
| 启动参数 | `--enable-unsafe-webgpu`；`CI` 未设置（`vitest.browser.config.ts:9-20` 避免 SwiftShader） |
| WebGPU | `navigator.gpu.requestAdapter()` 返回真实 adapter；测试内 `requestDevice()` 成功 |
| 测试文件 | `src/we/model/gltf/gltfBolSpike.browser.test.ts` |
| 模型 | `public/models/gltf/model/Fox/glTF-Binary/Fox.glb` |

### 2.1 模型选择说明（执行期调整，不修订拍板）

- `S7-工作方案.md` §3 S7-0 建议 `box_glb` 或 `triangle`；首次按 `box_glb` 实测只有 **3 个唯一 accessor**（POSITION / NORMAL / indices），在 D1=B「按用途分块」下为 3→2，比例 1.5，**不满足 D5「大幅减少」**。
- 因此改选 `e2e-cases/gltf/fox_glb.ts` 对应资产 `Fox.glb`：单 primitive、4 个顶点 accessor、无索引，能真实检验 D5 的 buffer 数量与写调用门槛；仍属既有 `e2e-cases/gltf/`，不新增用例或基线，也不改变 D1/D6/D9 拍板。
- 无索引模型只建实际存在的用途块（顶点块），不建空索引块；这仍是「按用途分块」，不是合块。

---

## 3. 字节等价

`Fox.glb` primitive 引用 4 个顶点 accessor（无 indices）；全部走 `getAccessorVertexArray()` 的 float32 拓宽路径。

| accessor | semantic | type / componentType | count | logicalBytes | alignedBytes | 打包 offset | 首处不匹配 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | POSITION | VEC3 / FLOAT(5126) | 1728 | 20736 | 20736 | 0 | -1 | ✅ |
| 1 | TEXCOORD_0 | VEC2 / FLOAT(5126) | 1728 | 13824 | 13824 | 20736 | -1 | ✅ |
| 2 | JOINTS_0 | VEC4 / UNSIGNED_SHORT(5123) | 1728 | 27648 | 27648 | 34560 | -1 | ✅ |
| 3 | WEIGHTS_0 | VEC4 / FLOAT(5126) | 1728 | 27648 | 27648 | 62208 | -1 | ✅ |
| **合计** |  |  |  | **89856** | **89856** |  | **mismatches=0** | ✅ |

> 口径：比较「灌入 `IV_BOL.data.buffer` 的 packed 字节」与当前 `createCommonGPUBuffer` 使用的 `Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)`。`static` 不保留 CPU 数据副本，故不以 `pointer.cpuBufferView` 为判据（方案 §2.3）。可选的 GPU 读回增强未执行：CPU packed 逐字节比对 + `writeBuffer` spy 已证明写入内容与调用次数，避免给 static usage 临时加 `COPY_SRC`。

---

## 4. D5 指标对照

| 指标 | 前（独立 GPUBuffer） | 后（static BOL） | 门槛 | 结论 |
| --- | --- | --- | --- | --- |
| `bufferCount.gltf` / `bufferCount.bol` 增量 | 4 | 1 | N≥3，倍率 ≥2 | ✅ 4× |
| 加载期 `writeBuffer` 调用数 | 4 | 1 | 降幅 ≥50% | ✅ 降 75% |
| 加载期对齐后上传字节 | 89856 | 89856 | 观察项（应基本持平） | ✅ 持平 |
| 稳态 30 帧 `writeBuffer` 调用 | — | 0 | 0 | ✅ |
| 稳态 `gpu.uploadBytes` / `uploadCalls` | — | 0 / 0 | 0 / 0 | ✅ |
| 稳态 `cpu.writeBytes` / `writeCalls` | — | 0 / 0 | 0 / 0 | ✅ |
| `baselineAllocBytes` / `bolUsedBytes` | 89856 | 89856 | 后 ≤ 前 | ✅ 相等 |
| `vram.gltf` / `bolTotal` | 逻辑字节 89856 | 块预分配 90880（含默认块 1024） | 观察项 | 已记录 |
| 数据准备耗时中位数（5 次） | 1.000 ms | 0.200 ms | ≤ +2 ms 且 ≤1.05× | ✅ 显著更快 |

**耗时样本（ms）**：

| 样本 | baseline | BOL |
| --- | --- | --- |
| 1 | 1.100 | 0.300 |
| 2 | 0.800 | 0.200 |
| 3 | 1.000 | 0.300 |
| 4 | 1.000 | 0.200 |
| 5 | 0.800 | 0.100 |
| **中位数** | **1.000** | **0.200** |

> **首帧口径说明**：S7-0 不改 DC / bundle / 绑定路径，渲染段与基线逐字节同路径；因此本次按方案 §2.2 将「首帧不劣化」量化为**模型加载 + accessor 数据准备**的墙钟耗时（真实 GPU、5 次中位数），未重复采样渲染段。全量接入后的真实首帧复核留给 S7-5。

---

## 5. 代码改动与统计口径

| 文件 | 改动 | 备注 |
| --- | --- | --- |
| `src/we/core/profile/gpuBufferStats.ts` | 新增 `incBolUsed` / `decBolUsed`；`snapshot().vram.bolByType[].used` 开始反映 pointer 占用 | 未新增导出 |
| `src/we/core/bufferBlock/BOL.ts` | 在 `updateSizeOfUsed()` 集中挂 used 增减；`rebuild()` 重置前扣减本块 used；`destroy()` 清理残留 used | 防 rebuild 漂移，单测覆盖 |
| `src/we/core/bufferBlock/BOL.test.ts` / `gpuBufferStats.test.ts` | 补分配、释放、rebuild、destroy 4 类单测 | 预测优先，断言按 API 语义 |
| `src/we/model/gltf/gltfBolSpike.browser.test.ts` | 新增真实 WebGPU spike 测试：基线/BOL 双路径、字节比对、stats/稳态断言、指标日志 | 非 e2e、无截图基线 |

**执行期实现微调（不修订拍板）**：方案 §3 提到的 `setBolUsed(type, bytes)` 未实现，改用 `decBolUsed(type, 本块 used)`；原因是同一 type 可能存在多个 BOL 块，绝对 set 会误清其他块的占用。该写法已由 rebuild / destroy 单测覆盖。

---

## 6. 门禁结果

| 门禁 | 结果 |
| --- | --- |
| `npm run lint` | ✅ |
| `npm run format:check` | ✅（首次发现 2 个文件格式问题，已 `prettier --write` 修复后重跑通过） |
| `npm run check:quality` | ✅ ratchet 无新增漂移（显式 any 103/104，注释代码行 937/966，均下降） |
| `npm run typecheck` | ✅ |
| `npm run test:run` | ✅（含新增 4 例 used 统计单测） |
| `npm run test:browser` | ✅（含新增 spike 浏览器用例） |
| `npm run check:exports` | ✅ |
| `npm run build:lib` | ✅ |
| `npm run test:e2e` | ✅ 124 passed，GPU 基线零漂移 |
| `git diff -- tests/e2e/baseline` | ✅ 空 |

> 按 `AGENTS.md` §三.1，本步修改 `src/we/**`，执行完整 `npm run ci`；未执行 `npm run test:baseline`。

---

## 7. 决策

**PASS**。D1=B / D5=A 变体 / D6=A / D8=A / D9=A 四项硬门槛与字节等价全部满足，e2e 零漂移，统计口径可量化。

- 建议：按 `S7-工作方案.md` §6 执行顺序进入 **S7-1（BPC/Pointers 注入链）**。
- 遗留提醒：首帧渲染段复核在 S7-5 全量接入后进行；`S7-P-BOL复核记录.md` §3 的 5 个 BOL 示例人工视觉/Inspector 确认仍为待办，不阻塞 S7-1。
- FAIL 回退条件未触发，无需回退。

---

## 8. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S7-0 spike 执行：统计补齐 + 单测、真实 WebGPU browser test、5 次真实 GPU 数据准备采样、完整 `npm run ci` 全绿、e2e 124 passed 且基线零改动；结论 PASS，建议进入 S7-1 |
