# S7-P · BOL 功能与代码复核记录

> **状态**：2026-12-16。代码复核（§2 C1–C6）已执行完成；示例人工复核（§3）**待用户在真实 GPU 浏览器执行**。
> **依据**：`S7-P-BOL复核方案.md`；只读复核，未改代码、未触发门禁。
> **用途**：结论用于修正 `S7-工作方案.md` 假设，并作为 D1–D9 拍板依据。

---

## 1. 复核结论摘要

| 项 | 结论 | 要点 |
| --- | --- | --- |
| C1 static 上传/免更新 | ✅ 成立 | 构造即 `writeBuffer` 一次，`checkUpdate()` 对 static 返回 false |
| C2 static 创建/分配路径 | ⚠️ **偏差** | 底稿建议的 `createPointer({type: static})` 不可用；真实路径为 `createBOL(static)` + `allocatePointer` |
| C3 pointer 结构/绑定 | ✅ 成立 | `I_pointerStruct` 带 `gpuBufferView`、`owner?`，满足绑定所需 |
| C4 绑定层 pointer 分支 | ✅ 成立 | `BaseDrawCommand` 顶点/索引 pointer 分支为活代码 |
| C5 守卫与 glTF 路径 | ⚠️ **偏差** | glTF 当前走非 pointer 分支，需 S7-3 放宽守卫；「DC 本就消费 pointer」不成立 |
| C6 释放链与统计 | ✅ 成立（含注意） | 释放链完整；static 释放需注意 `incBol` 计数与 CPU 副本表述 |

**准入判定**：代码复核发现 2 处偏差（C2/C5），均为**底稿假设与源码不符**，非 BOL 功能缺失；已在本记录给出对 S7 方案与 D1–D9 的修正建议。**待 §3 示例人工复核完成后即可进入拍板**。

---

## 2. 代码复核（已执行）

### C1 · `static` 一次性上传与免更新 — ✅ 成立
- `BOL.ts:186-242 constructor` 直接调用 `:241 init()`；`init()`（`:261-273`）创建 GPUBuffer 后，仅当 `inputValues.data` 存在时 `:272 writeBuffer` 一次，并 `incBol`。
- `checkUpdate()`（`:545-553`）对 `type == static` 返回 `false`；`update()`（`:426-443`）开头受 `checkUpdate()` 控制，static 不再走 `writeBuffer`。
- 结论：**static 块创建时一次性上传、之后免更新**，符合 §1 假设；CPU 副本不保留（init 中 `cpuBuffer` 为空 `ArrayBuffer`，仅作占位，非数据副本）。

### C2 · ⚠️ `static` 创建与指针分配路径 — 偏差（需修正方案）
- `BPC.ts:215-220 getBOLsByType` 对 `type === static` **直接抛错**（"staticVertex BOL 不能申请分配，只能通过 createStaticVertexBolWithData 创建"）；因此 `createPointer({type: static})` **不可用**。
- `pointer.ts:182-202 createPointer` 的分配走 `parent.allocatePointerBOL(pointerID, params)` → `getBOLsByType`，同样受该抛错约束。
- 真实可用路径有两条：
  1. `BPC.ts:194-199 createStaticBolWithData(param)`——构造 static BOL（`IV_BOL.data` 带初始数据，构造时 init 写入），返回 BOL id；
  2. `BPC.ts:154-178 createBOL(param)` + 实例的 `allocatePointer(...)`——示例 `examples/BOL/BOL/create_1.ts:56-63`、`pointer_menual_1.ts:56-68`、`destory_1.ts:56-63` 均用此路径。
- **与底稿差异**：`p3-2-gltf-bol-plan.md` §4.2 写的是 `pointers.createPointer({type: static, data})`，与源码不符。
- **对方案影响**：
  - S7-2「`createGPUBuffer` → `static` pointer」须改为经 `createBOL(static)` / `createStaticBolWithData` 建块 + `allocatePointer`，并确认每 accessor 数据如何作为 `IV_BOL.data` 灌入（可能需要整模型顶点/索引合并后一次性建块，**影响 D1 分块策略**）。
  - 建议拍板 D1 时优先考虑「按用途（顶点/索引）分别建 static 块」，而非单一块逐 accessor 分配。

### C3 · pointer 结构与绑定能力 — ✅ 成立
- `pointer.ts:14-49 I_pointerStruct` 含 `pointerID/type/viewType/writeTime/cpuBufferView/gpuBufferView/BolID/offset/byteLength/cpuBuffer/gpuBuffer/rebuildTime/owner?`。
- `:268-272` 构造 `gpuBufferView = { buffer, offset, size }`；`:491-499 getGPUBufferBindingByPointerID` 返回该 binding。
- 结论：pointer 自带 `gpuBufferView`，可直接满足 `setVertexBuffer/setIndexBuffer` 所需 binding，符合 §1 假设。

### C4 · 绑定层 pointer 分支确为活代码 — ✅ 成立
- `BaseDrawCommand.ts:181-200`：顶点循环用 `isI_pointerStruct` 判定，pointer 分支（`:182-189`）取 `gpuBufferView.buffer/offset/size` 调 `setVertexBuffer` 四参数形式，else 分支处理普通 buffer。
- 索引 pointer 分支位于 `:290-296`（同形态）。
- 结论：绑定层已支持 pointer，S7 不改渲染语义的假设成立。

### C5 · ⚠️ 守卫与 glTF 当前路径 — 偏差（需 S7-3）
- `drawCommandGeneratorTypes.ts:86-89 isVSGPUBufferBundle` 要求 `'buffer' in attr && attr.buffer instanceof GPUBuffer`——pointer 形态的 bundle 不满足该守卫。
- `drawCommandGenerator.vertex.ts:392-412` 构造 `I_vsGPUBufferBundle.buffer = value.buffer`（glTF accessor 独立 GPUBuffer），走非 pointer 分支；`:497-502` 索引 pointer 写法仍为注释，`:506-518` 索引走普通 bundle。
- **与底稿差异**：底稿 §4.3 称「DC 本就消费 I_pointerStruct，无需大改绑定层」——部分成立（绑定层 `BaseDrawCommand` 已支持），但**守卫层与 glTF 数据源分支需改造**（即 S7-3）。
- **对方案影响**：S7-3「放宽 `isVSGPUBufferBundle`/`isIndexGPUBufferBundle` + 顶点/索引构造点增加 pointer 分支」是必要步骤，不可省略；D3 决策（bundle 兼容形态）必须拍板。

### C6 · 释放链与统计口径 — ✅ 成立（含注意）
- 释放链：`pointer.ts:472-488 Pointers.releasePointer` → `BPC.ts:254-259 releasePointer` → `BOL.ts:496-512 releasePointer`（移除指针、更新 used）；整块删除示例用 `BPC.ts:262+ deleteBolByID`（`destory_1.ts:64-68`）。
- 统计：`gpuBufferStats.ts:105 addCpuWrite` / `:112 addGpuUpload` / `:126 incBol` / `:151 incGltf` / `:207 snapshot`；`BOL.ts:245 destroy` 中 `decBol`。
- **注意点**：
  - `incBol` 在 `init()`（`:270`）按块大小计数、在 `destroy()`（`:245`）减回；若 S7 为 glTF 动态建/毁 static 块，需保证 `incBol/decBol` 配对，否则 VRAM 统计漂移。
  - §1「建后释放 CPU 副本」表述需修正为「CPU 侧不保留数据副本」（init 仅建空 `ArrayBuffer` 占位），方案 §1/S7-2 措辞随之调整。

---

## 3. 示例人工复核清单（待用户在真实 GPU 浏览器执行）

> 复核方式：`npm run dev` 启动 vite，逐项打开下列页面，用 WebGPU Inspector 观察 buffer 创建/销毁，人工确认行为。结论不得仅凭软件 SwiftShader 截图。

| 示例 | 复核要点 | 结论 | 观察现象 |
| --- | --- | --- | --- |
| `examples/BOL/BOL/create_1.html` | `createBOL(static)` 后 buffer 分配成功、无报错 | ⬜ 待复核 | — |
| `examples/BOL/BOL/create_2_strideSizeUpdate.html` | dynamic 块按 `updateStrideSize` 聚合上传 | ⬜ 待复核 | — |
| `examples/BOL/BOL/destory_1.html` | `deleteBolByID` 后 Inspector 显示 `__destroyed:true` | ⬜ 待复核 | — |
| `examples/BOL/BOL/pointer_menual_1.html` | `allocatePointer` 后 offset/size/view 正确 | ⬜ 待复核 | — |
| `examples/BOL/BOL/pointer_resize_1.html` | `resizePointer` 后数据保持与 offset 更新正确 | ⬜ 待复核 | — |

---

## 4. 偏差清单与对 D1–D9 的影响

| 偏差 | 来源 | 影响决策 |
| --- | --- | --- |
| `createPointer({type: static})` 不可用，须走 `createBOL(static)` + `allocatePointer` | C2 | **D1**（分块策略）、**S7-2** 实现写法 |
| glTF 数据源走非 pointer 分支，守卫需放宽 | C5 | **D3**（bundle 兼容形态）、**S7-3** 必要步骤 |
| static "建后释放 CPU 副本"措辞不准（实为不保留数据副本） | C6 | 方案 §1 / S7-2 措辞，不影响决策 |

---

## 5. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-16 | 代码复核 C1–C6 完成，发现 2 处偏差（C2/C5）；§3 示例人工复核待用户执行；完成后进入 D1–D9 拍板 |
