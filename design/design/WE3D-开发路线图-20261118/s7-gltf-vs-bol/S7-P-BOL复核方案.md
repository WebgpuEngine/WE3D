# S7-P · BOL 功能与代码复核方案

> **状态**：2026-12-16 制定。S7-P 是 S7「glTF VS buffer BOL 整合」的**前置步骤（准入关）**，在 S7 待决项（D1–D9）拍板**之前**执行；复核结论用于修正方案假设并作为拍板依据。
> **上位依据**：`S7-工作方案.md` §3 S7-P；`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S7 行；技术底稿 `../../gltf/gltfTransform/p3-2-gltf-bol-plan.md` §4。
> **性质**：只读复核（不改代码、不触发门禁）。产出《S7-P-BOL复核记录》与偏差清单，供 S7 拍板使用。

---

## 1. 目标与判定口径

- **目标**：在把 glTF 加载路径接到 BOL 之前，独立确认 BOL 本体的功能与代码是否真如 `S7-工作方案.md` §1「现状盘点」所述，避免把错误假设带入 spike 与全量改造。
- **判定口径**：每一条复核项给出「成立 / 偏差 / 待确认」三态结论；出现任一「偏差」即触发方案修正，不直接进入 S7 实施。
- **纪律**：结论不得仅凭软件渲染（SwiftShader）截图；示例须在真实 GPU 浏览器人工复核（AGENTS §三.5 / `../s2/备忘录-glTF规则化与调试纪律.md`）。

---

## 2. 代码复核清单（逐项核对源码）

> 按下列顺序核对，记录「结论 + 证据（路径:行号）+ 偏差说明」。带 ⚠ 的项是底稿假设与源码可能不一致的高风险点，须重点确认。

### C1 · `static` 一次性上传与免更新
- 核对 `BOL.ts:261-273 init()`：`static` 创建时 `writeBuffer` 一次；`:545-553 checkUpdate()` 对 `static` 返回 `false`，`:426-443 update()` 不再重写。
- **期望**：`static` 块建后不再上传，CPU 数据可释放。

### C2 · ⚠ `static` 块的创建与指针分配路径（高风险）
- 核对 `BPC.ts:194-199 createStaticBolWithData`、`:154-178 createBOL`、`:215-220 static 禁止普通分配`、`:202-209 allocatePointerBOL`。
- 核对 `pointer.ts:182-301 createPointer` 与 `BPC.ts:202-252 getBOLsByType`：**`getBOLsByType` 对 `type===static` 直接抛错**（`:215-220`），即 `createPointer({type: static})` 不可用。
- 核对示例真实用法：`examples/BOL/BOL/create_1.ts:56-63` 与 `pointer_menual_1.ts:56-68` 用 `BPC.createBOL({type: static, size})` + `bol.allocatePointer(...)`。
- **期望**：确认「`static` 数据灌入」的可行路径是 `createBOL(static)` + `allocatePointer`（或 `createStaticBolWithData`），**而非**底稿 §4.2 写的 `createPointer({type: static})`。此项结论直接决定 S7-2 的实现写法与 D1 分块策略。

### C3 · pointer 结构与绑定能力
- 核对 `pointer.ts:14-49 I_pointerStruct`（含 `owner?`）、`:50-52 isI_pointerStruct`、`:268-272 gpuBufferView`、`:491-499 getGPUBufferBindingByPointerID`。
- **期望**：pointer 自带 `gpuBufferView`，满足 `setVertexBuffer/setIndexBuffer` 所需 binding。

### C4 · 绑定层 pointer 分支确为活代码
- 核对 `BaseDrawCommand.ts:182-189` 顶点 pointer 分支、`:290-296` 索引 pointer 分支，确为活代码且取 `gpuBufferView.buffer/offset/size`。
- **期望**：绑定层无需改渲染语义。

### C5 · ⚠ 守卫与 glTF 当前路径（高风险）
- 核对 `drawCommandGeneratorTypes.ts:86-89 isVSGPUBufferBundle` 要求 `buffer instanceof GPUBuffer`；`drawCommandGenerator.vertex.ts:392-412 / :506-518` glTF 走非 pointer 分支，索引 pointer 写法仍为注释（`:497-502`）。
- **期望**：确认底稿「DC 本就消费 pointer」的说法需经 S7-3 放宽守卫才成立，不可直接假设可用；记录 bundle 形态改造的确切改动点。

### C6 · 释放链与统计口径
- 核对 `pointer.ts:472-488 releasePointer`、`BPC.ts:254-259`、`BOL.ts:496-512`；`gpuBufferStats.ts` 的 `incBol/incGltf/addCpuWrite/addGpuUpload/snapshot` 与 `../s0/perf-harness-implementation.md` 采集点。
- 核对 `BPC.ts:262+ deleteBolByID` 与 `examples/BOL/BOL/destory_1.ts:64-68` 的销毁用法。
- **期望**：确认所有权释放路径；明确 `static` 块释放是否影响 `incBol` 计数与「建后释放 CPU 副本」的表述。

---

## 3. 示例人工复核清单（真实 GPU 浏览器）

> 在 `npm run dev` 启动的 vite dev 下逐项打开；用 WebGPU Inspector 观察 buffer 创建/销毁，人工确认行为。每项记录「通过 / 异常 + 观察现象」。

| 示例 | 复核要点 |
| --- | --- |
| `examples/BOL/BOL/create_1.html` | 创建 `static` BOL（`createBOL`），确认 buffer 分配成功、无报错 |
| `examples/BOL/BOL/create_2_strideSizeUpdate.html` | dynamic 块按 `updateStrideSize` 聚合更新，`addGpuUpload` 计数合理 |
| `examples/BOL/BOL/destory_1.html` | `deleteBolByID` 后 WebGPU Inspector 显示 `__destroyed:true`，确认释放生效 |
| `examples/BOL/BOL/pointer_menual_1.html` | 手动 `allocatePointer` + 读写，确认 offset/size/view 正确 |
| `examples/BOL/BOL/pointer_resize_1.html` | `resizePointer` 后数据保持与 offset 更新正确 |

---

## 4. 执行顺序与产出

1. 按 §2 完成 C1–C6 代码复核，逐项记录结论与证据。
2. 按 §3 完成 5 个示例的真实 GPU 人工复核。
3. 汇总为 `S7-P-BOL复核记录.md`：逐项结论、偏差清单、对 `S7-工作方案.md` §1 与 D1–D9 的影响评估。
4. **准入判定**：全部门槛成立 → 进入 S7 待决项拍板；有偏差 → 先修正方案再拍板。

---

## 5. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-16 | 方案制定；S7-P 调整为「拍板前」执行，作为 D1–D9 拍板依据 |
