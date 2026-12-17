# BOL 代码分析与测试（2026-12-17）

> **性质**：BOL 系统源码分析 + 单元测试编写经验 + 测试覆盖清单。为 S7「glTF VS buffer BOL 整合」的前置知识沉淀，供后续 S7 实施与其它复用 BOL 的阶段参考。
> **关联**：设计说明 `./BOL-设计说明.md`；S7 方案 [S7-工作方案.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-工作方案.md)、[S7-P-BOL复核方案.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-P-BOL复核方案.md)、[S7-P-BOL复核记录.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-P-BOL复核记录.md)；技术底稿 `../gltf/gltfTransform/p3-2-gltf-bol-plan.md` §4。
> **对应测试**：`BOL.test.ts`（18 例）、`pointer.test.ts`（30 例）、`pointerDC.test.ts`（2 例，node 验证 DC 传递链）、`pointerGPUBufferView.browser.test.ts`（2 例，真 GPU 验证绑定渲染）——均在 `src/we/core/bufferBlock/`。

---

## 1. BOL 代码分析

### 1.1 模块构成

`src/we/core/bufferBlock/` 共 6 个文件：

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `base.ts` | 105 | 枚举与默认常量：`E_BOLState`（open/close/released/rebuilding）、`E_BOLBufferType`（static/VS/dynamicVS/uniform/storage）、`V_BolBufferSize`（static 20MB，VS/dynamicVS/storage 10MB，uniform 1MB）、`V_BolRebulidPercent`、`V_BolStrideSizeOfUpdate` |
| `BOL.ts` | 561 | 单个内存块 `BlockOffsetLength`：分配/释放/重建/聚合更新/统计 |
| `BPC.ts` | 320 | `BlockPointerCoordinator`：BOL 集合、ID 分配、调度、与 Pointers 协作 |
| `pointer.ts` | 542 | `Pointers`：指针创建/写入/释放/resize/绑定获取 |
| `MBM.ts` | 15 | `MemoryBlockManager extends ECSManager<BlockOffsetLength>`，帧驱动逐块 `update` |
| `watchableBufferView.ts` | 74 | 带写入监听的 TypedArray 视图 |

### 1.2 关键机制

**static 块（一次性上传、免更新）**
- `BPC.createBOL({type: static, ...})` / `createStaticBolWithData()` 建块；后者不加入 MBM。
- `BOL.init()`（`:261-274`）建 GPUBuffer，`gpuBufferStats.incBol`，仅当 `IV_BOL.data` 存在时 `queue.writeBuffer` 一次。
- `checkUpdate()`（`:545-553`）对 `static` 返回 `false`，`update()`（`:426-443`）跳过——static 块永不重复上传。
- `IV_BOL.data` 结构是 `{ buffer: ArrayBuffer, released?: boolean }`（不是 `{ data }`）；`released` 字段当前未被使用。

**dynamic 块（pointer 写 + 聚合上传）**
- `Pointers.updatePointerData()` 写 `pointer.cpuBufferView`，置 `pointer.writeTime = clock.now`，`addCpuWrite`。
- `MBM.update(clock)` 逐块调 `BOL.update(clock)`。
- `generateUpdateOffsetAndLenght()`（`:347-424`）按 `pointerOffsetMap` 扫描：`writeTime==0` 视为本帧未写，累计 stride；相邻已写 pointer 合并为 `[start, end]` 区间；处理完把 `writeTime` 清零。
- `update()` 按区间分片 `queue.writeBuffer`（或 `flagWriteAll` 时全量写一次）。

**rebuild（碎片整理）**
- `checkRebuild()`：`released/total >= rebuildPecent` 时触发（static 永否）。
- `rebuild()`（`:281-344`）：状态置 `rebuilding`、slice 原数据副本、按 `pointerIdList` 顺序紧排、逐 pointer 调 `pointers.updatePointerOffset()`、重建 offsetMap、`flagWriteAll=true`、`incRebuild`。

### 1.3 源码事实：设计约束 vs 已识别缺陷

> **测试纪律（2026-12-17 复核确立）**：断言写「读代码 + API 语义预测的**正确预期**」，不是「代码实际输出」。
> - 符合设计语义的行为 → 常规 `it` 断言（按此编码）。
> - 违反 API 语义的缺陷 → 先用 `it.fails` 断言**正确预期**并记录缺陷；修复后转常规 `it`（**绝不把缺陷输出固化为期望值**）。
> - **2026-12-17 更新**：下表 B1–B6 六处缺陷已全部修复，对应测试已从 `it.fails` 转为常规 `it` 并通过。

**A. 设计约束（符合语义，按此编码）**

1. **`createPointer({type: static})` 抛错**：`BPC.getBOLsByType()`（`:215-220`）对 static 直接抛"不能申请分配"。灌入 static 数据的正确路径是 `createBOL(static)` + `allocatePointer`，或 `createStaticBolWithData`（S7-P 复核 C2 偏差）。这是显式设计约束（注释明确），非缺陷。
2. **glTF 当前不走 pointer 分支**：`isVSGPUBufferBundle`（`drawCommandGeneratorTypes.ts:86-89`）要求 `buffer instanceof GPUBuffer`；S7-3 放宽守卫是必要步骤（S7-P 复核 C5 偏差）。
3. **`getCPUBufferByPointerID` 返回对象** `{ buffer, offset, byteLength }`，不是裸 `ArrayBuffer`（签名明确）。
4. **`createPointerID` 从 0 自增**，第一个指针 id=0（注释明确："从 -1 起自增"）。
5. **`bolByType[].used` 无赋值点**：`gpuBufferStats.ts:130` 初始化为 0 后从未更新，`bolTotal` 才是按块预分配计数。S7 要量化"使用量不增加"硬门槛，需在 S7-0 补 `used` 的分配/释放计数（见 `S7-工作方案.md` D5）。

**B. 已识别缺陷（违反 API 语义，已于 2026-12-17 全部修复）**

| # | 缺陷 | 修复位置 | 修复方式 | 状态 |
| --- | --- | --- | --- | --- |
| B1 | `updateSizeOfUsed('add')` 缺 offset 时先改状态再抛错 | `BOL.ts:517` | offset 校验移到 used/free 更新之前 | ✅ 已修复，测试转常规 `it` |
| B2 | `resizePointer` 对 `id=0` 重新分配 ID | `pointer.ts:194` | `if(params.pointerID)` → `!== undefined`（0 为合法 ID） | ✅ 已修复 |
| B3 | `resizePointer` 重建丢失 `owner` | `pointer.ts:540` | `createPointer(params, pointerOld.owner)` 透传 owner | ✅ 已修复（D7 引用计数依赖） |
| B4 | `deleteBolByID` 漏删 `BOLs[dynamicVS]` | `BPC.ts:280` | 补 `this.BOLs[dynamicVS].delete(id)` | ✅ 已修复 |
| B5 | 分片 `writeBuffer` 的 `size` 传区间终点而非长度 | `BOL.ts:438` | `byteLength = i[1]-i[0]` 作为 size（[128,192] → 64） | ✅ 已修复，避免多写/越界 |
| B6 | `addGpuUpload` 按区间终点累加 | `BOL.ts:443` | `addGpuUpload(byteLength)` 按实际写入字节（64+64=128） | ✅ 已修复 |

**注**：`createStaticBolWithData` 的 map key 用新 id、BOL 内部 ID 仍为 `param.id`（旧版观察）——本次未建专门断言，留待 S7 实施时按需要覆盖。
`getBOLsByType` 的 `sizeOfFourL = byteSize + (4 - byteSize%4)` 对已 4 对齐的 byteSize 多算 4 字节（64→68）——属保守分配、不违反"容量足够"语义，测试按语义断言"容量 ≥ 请求且 4 对齐"，不作为缺陷。

---

## 2. 测试编写经验

### 2.1 环境与方法

- **vitest node 环境**：`vitest.config.ts` 用 node 环境，include `src/**/*.test.ts`，排除 `*.browser.test.ts`；BOL 测试无需真实 GPU，用纯 mock GPUDevice 即可覆盖全场景。
- **复用 WebGPU 全局 mock**：从 `src/we/core/resources/gpu/__tests__/helpers.ts` 引入 `installWebGPUGlobals()`，在 `beforeAll` 里、动态 import 之前调用。
- **动态 import 是必须的**：`BOL.ts` 类字段初始化（`:112-118`，`GPUBufferUsage.VERTEX | ...`）与构造器（`:204-223`）直接读全局 `GPUBufferUsage`；若静态 import，模块求值早于 mock 安装会报未定义。测试里用 `let modBOL: typeof import('./BOL')` + `beforeAll(async () => { installWebGPUGlobals(); modBOL = await import('./BOL'); ... })`。
- **stub device**：`createBuffer` 返回 `{ label, size, destroy() }`（用计数器记录 created/destroyed）；`queue.writeBuffer` 用数组记录调用参数，断言写入时机与区间。
- **stub scene**：`{ device, clock: new Clock(), memoryBlockManager: new MemoryBlockManager(scene), configBOL: { size/updateStrideSize/rebuildPecent } }` 强转为 `Scene`。通过 `configBOL` 传小尺寸（如 256）便于测越界与重建；注意 uniform 的 size/stride 需 256 倍数，否则 BPC 会告警并调整。
- **让 pointer 落到目标块**：`createPointer` 经 `getBOLsByType` 按 type 选块，不保证落在手工 `makeBOL` 的实例上。测 rebuild/聚合更新时应从 `pointer.BolID` 反查 `bpc.BOLs.all.get(BolID)` 得到实际块，再对该块断言。

### 2.2 测试纪律：预测优先，失败必分析（2026-12-17 复核确立）

**正确流程**：读代码 + API 语义 → **预测正确预期** → 写断言 → 失败时**先分析原因**（是我预测错了？还是代码有缺陷？）→ 分情况处理：

| 失败原因 | 处理 | 案例 |
| --- | --- | --- |
| 我的预测错（如 pointer 落在别的块、getter 返回对象而非裸 buffer） | 修正断言到**正确预期**，并在注释说明为何 | rebuild 测试从 `BolID` 反查实际块；`getCPUBufferByPointerID` 用 `toMatchObject` |
| 代码缺陷（违反 API 语义） | **保持正确预期的断言**，先用 `it.fails` 标记、修复后转常规 `it`，绝不迁就代码实际输出 | §1.3-B 的 B1–B6 六处（已修复并转常规） |

**反模式（本次复核纠正的）**：初稿曾把 5 处代码缺陷的**实际错误输出**写成期望值（如 `expect(used).toBe(16)`、`expect(id).toBe(1)`、`expect(map.has(id)).toBe(true)`、`expect(size).toBe(192)`、owner 丢失当预期），等于把 bug 固化为"正确行为"。已全部纠正、随后修复源码并转常规 `it`。

**`it.fails` 的语义（已使用完）**：测试体失败 → 套件通过（缺陷仍在）；一旦代码修复、断言全过 → vitest 报 "unexpected pass" 提醒移除标记。本次 B1–B6 修复后已全部转为常规 `it`，当前测试文件中无 `it.fails`。

**经验**：测试的价值是**发现代码与正确语义的偏差**，不是给当前实现拍照。写断言前必须能回答"按 API 语义/注释，正确值应该是多少"，而不是"代码输出多少我就断言多少"。

---

## 3. 测试覆盖清单

### 3.1 `BOL.test.ts` — BlockOffsetLength 全场景（19 例）

| 分组 | 覆盖点 |
| --- | --- |
| 构造与 init | 非 4 倍数 size 补齐告警；构造创建 GPUBuffer；带 data 一次性 writeBuffer |
| 分配/释放 | 顺序分配 offset 连续与 size 统计；重复 id 抛错；越界抛 `BOL size not enough`；经 Pointers 释放后登记清除 |
| checkUpdate / update / updateForce | static 块 checkUpdate=false 且不写 GPU；destroy/released/rebuilding 三态拒绝；updateForce 全量写；flagWriteAll 单次写后清零 |
| checkRebuild / rebuild | 释放占比阈值判定（static 永否）；rebuild 后 offset 紧排、flagWriteAll=true、State 复位 open |
| generateUpdateOffsetAndLenght | 相邻已写 pointer 合并为单区间且 writeTime 清零；全未写时无区间；**中间未写 pointer 的 stride 达阈值时切分为两段** |
| updateSizeOfUsed | add 缺 offset 抛错且不污染状态（B1 已修）；remove 归零重置 released/lastFree |
| destroy | 调用 GPUBuffer.destroy 并置 `_isDestroy`；**扣减 `gpuBufferStats` 的 bolTotal / bufferCount** |

### 3.2 `pointer.test.ts` — Pointers 全场景 + BPC/MBM 协同（33 例）

| 分组 | 覆盖点 |
| --- | --- |
| isI_pointerStruct | 含 pointerID 对象判定 true；普通对象/null 为 false |
| createPointer | ID 从 0 自增、字段完整、owner 挂载；7 种 viewType 对应 TypedArray；非 4 倍数对齐告警；带 data 写入并置 writeTime |
| updatePointerData | number[] 写入/超长截断；TypedArray 一致写入/不一致告警拒绝；ArrayBuffer 按字节写；数据缺失告警；字节偏移换算元素偏移 |
| writeTime / offset | updatePointerWriteTime（含 struct 入参）；updatePointerOffset 同步 offset/gpuBufferView.offset/rebuildTime |
| getter / releasePointer | 三种 getter 返回对应数据；不存在 ID 时 console.error + undefined；release 移除登记与 ID 集合、重复释放 false |
| resizePointer | 存在指针重建（byteLength/view 更新、ID 保留）；不存在返回 false；id=0 resize 保留 ID（B2 已修）；resize 保留 owner（B3 已修） |
| BPC/MBM 协同 | 构造建 4 个默认 BOL；static 分配抛错（C2）；createStaticBolWithData 不入 MBM；容量≥请求且 4 对齐；deleteBolByID 有 pointer 拒绝/无 pointer 成功/非 number 返回 false、清 dynamicVS 索引（B4 已修）；MBM.update 驱动逐块 update；聚合分片 writeBuffer 的区间起点/数据内容正确、size 为区间长度（B5 已修）、uploadBytes 按实际字节（B6 已修）；update 后 writeTime 清零、重复 update 幂等 |

### 3.3 `pointerDC.test.ts` — gpuBufferView 经 DC 传递（node 单测，2 例）

不需要真 GPU：用 spy `GPURenderPassEncoder` 断言 `BaseDrawCommand.doDraw()` 的绑定实参来自 `pointer.gpuBufferView`。

| 覆盖点 | 说明 |
| --- | --- |
| 顶点/索引绑定取 gpuBufferView | 断言 `setVertexBuffer(slot, buffer, offset, size)` / `setIndexBuffer(buffer, format, offset, size)` 的实参等于 pointer 的 `gpuBufferView` 四元组 |
| rebuild 后 offset 变换经 DC 传递 | 同块建 2 pointer、释放前者触发 rebuild，断言剩余 pointer 的 `gpuBufferView.offset` 前移且 `doDraw` 取到**新 offset**（node 层验证"变换"的核心） |

### 3.4 `pointerGPUBufferView.browser.test.ts` — 真实 WebGPU 绑定渲染（browser，2 例）

真 GPU（`vitest.browser.config.ts`，本机 `--enable-unsafe-webgpu`），clusteredForward 场景 + emissive plane + GBuffer 像素 readback（rgba16float half 解析）；withScene 的 error scope 同时保证无 `setVertexBuffer/setIndexBuffer` validation error。

| 覆盖点 | 说明 |
| --- | --- |
| 几何体走 pointer 路径真实绑定渲染 | 断言场景中的几何体 pointer（`owner` 非空）为 `I_pointerStruct`、`gpuBufferView.buffer instanceof GPUBuffer`、size>0、offset 4 对齐；渲染后中心像素 = emissive 值 |
| rebuild 后真实渲染仍正确 | 建 head pointer 占位→渲染取基线像素→释放 head + rebuild→断言所有 pointer 的 `gpuBufferView.offset === offset`→再渲染像素与基线一致 |

**分层结论**：offset 数值"变换"由 node 单测验证（快、确定性强）；"变换后真 GPU 绑定渲染正确"由 browser 验证。几何体 pointer 按 type/viewType 分块，释放 head 未必使其 offset 变化，故 browser 层不强制 offset 数值变化，只验证 gpuBufferView 同步与渲染一致性。

### 3.5 e2e · 动态建销下渲染正确性（1 例，真实 GPU 截图基线）

- **用例**：`e2e-cases/bol/bol-dynamic-churn.html` + `.ts`，**专用 spec** `tests/e2e/bol.spec.ts`；基线 `tests/e2e/baseline/bol.spec.ts-snapshots/bol-bol-dynamic-churn.png`。
- **形态**：**不引入物理引擎**——用最简单的 `BoxGeometry` Mesh 大量创建 + 销毁，覆盖 BOL 的 allocate / release / rebuild（对齐 BOL 单测基础功能）。曾评估 `examples/physics/rapier/cloneDemo3D`，因 5s 物理非确定、UI 覆盖、背景不合约定、且原 demo 基础形状走 instance 复用不新建 pointer，**已放弃该方案，不使用 rapier**。
- **确定性**：固定 300 帧（≈ 5s @60fps）、固定创建/销毁序列、固定位置公式；不用墙钟时间 / 随机数；每 20 帧销毁最早 8 个 Mesh、再创建 8 个基础 Box（独立 entity → 独立 pointer）；纯黑背景、无 UI。
- **BOL 覆盖**：小 BOL 块（`size.VS=32KB`、`rebuildPecent.VS=0.3`）让基础 Box 顶点量真正触发 rebuild；实测 created=128 / destroyed=112 / rebuild>0。
- **等待机制**：页面 5s 动画完成后置 `window.__e2eReady=true` 与 `window.__bolChurn`；`bol.spec.ts` 用 `page.waitForFunction(__e2eReady)` 等待（最长 60s），而非通用 spec 的固定 2000ms。该 `bol/` 目录已从 `examples.spec.ts` 自动扫描中排除（`examples-e2e.ts` 的 `DEDICATED_SPEC_DIRS`），避免重复截图。
- **断言**：console error 为空（favicon 404 已屏蔽）、`created>12`、`destroyed>0`、`rebuilds>0`、截图基线比对（maxDiffPixelRatio 0.05）。连续两次跑稳定通过，基线未漂移。

---

## 4. AGENTS.md 测试条款遵守核对（2026-12-17）

> 本次「修复 §1.3-B 六处缺陷 + 单测/e2e 调整」逐条对照 `AGENTS.md` §三 开发与测试约定：

| AGENTS 条款 | 要求 | 本次落实（具体改动） |
| --- | --- | --- |
| §三.1 提交前门禁 | 改 `src/we/` 源码必须跑完整 `npm run ci`（含 e2e） | 改了 `BOL.ts` / `BPC.ts` / `pointer.ts` 后跑 `npm run ci`：单测 139、浏览器测试 139、e2e 124 全绿 |
| §三.2 错误修复顺序 | 先建回归基线 → 加单测 → 再修错，不盲改 | 先用 `it.fails` 按正确预期钉住 B1–B6（回归），再修源码，再把 6 个测试转常规 `it` 全过 |
| §三.3 e2e 基线局部更新 | 仅新增用例时只为该用例生成基线；不全量 | 只对 `bol.spec.ts` 跑 `--update-snapshots`，其余基线零变更 |
| §三.3 渲染变更同步基线 | 背景/几何/材质/相机变更须同步 GPU 基线并同提交 | `bol` 页面从 rapier 改为基础 Box 后重新生成其 GPU 基线（两排彩色方块，纯黑背景） |
| §三.3 e2e-index | 新增/删改 e2e 用例后跑 `npm run e2e-index` | 新增 `bol/` 后已跑（刷新为 18 目录 123 用例） |
| §三.5 gltfPbr 人工复核门槛 | gltfPbr 用例须先有 examples 人工复核 | 本次新增的是 `bol/` 非 gltfPbr，不涉及；既有 gltfPbr 基线零漂移 |
| §三.6 单元测试纪律 | 断言写「预测的正确预期」，失败先分析；缺陷用 `it.fails` 不迁就，修复后转常规 | 6 处缺陷均以正确预期断言、先 `it.fails` 记录再修复转常规；当前测试无 `it.fails`、无「按实际输出迁就」的断言 |
| §二.7 TS 命名规则 | 新增/改 `src/we/**/*.ts` 按 `I_`/`E_` 等前缀约定 | 本次源码修改均为既有符号内的逻辑调整，`byteLength` 等局部命名符合 lowerCamel，无新导出符号 |

**结论**：本次修正与测试全部符合 AGENTS.md 条款；无基线漂移、无全量基线更新、无测试迁就代码。

---

## 5. 门禁与复跑

- node 单测复跑：`npx vitest run src/we/core/bufferBlock/BOL.test.ts src/we/core/bufferBlock/pointer.test.ts src/we/core/bufferBlock/pointerDC.test.ts`
- browser 复跑：`npx vitest run --config vitest.browser.config.ts src/we/core/bufferBlock/pointerGPUBufferView.browser.test.ts`
- 完整门禁：`npm run ci`（lint + format + quality + typecheck + 单测 + 浏览器测试 + exports + build:lib + e2e）
- **2026-12-17 结果**：BOL 相关测试共 56 例（node 19+33+2，browser 2；B1–B6 缺陷已修复、无 `it.fails`）+ e2e 1 例（bol 动态建销）；单测 139 全过、浏览器测试 139 全过；e2e 124 passed（原 123 + bol 1）；exports ratchet、build 全绿。新增 bol 基线 1 张，其余渲染基线无变更。
- 新增测试位于 `src/we` 下，按 AGENTS §三.1 已按"修改源代码"标准跑完整 CI（含 e2e）。

---

## 6. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 完成 BOL 代码分析、2 个测试文件（43 例）、完整 CI 全绿；沉淀本文档 |
| 2026-12-17 | 补测删除与聚合缺口 4 例（聚合 stride 分段、destroy 统计扣减、dynamicVS 删除残留、分片 writeBuffer），测试增至 47 例；完整 CI 复跑全绿 |
| 2026-12-17 | 补测 update 更新 GPUBuffer 机制：分片参数/数据内容/上传统计、幂等性；发现 size 参数传区间终点的疑似 bug 并固化，测试增至 48 例；完整 CI 全绿 |
| 2026-12-17 | 分层补测 gpuBufferView：node `pointerDC.test.ts`（2 例，DC 绑定实参 + rebuild offset 变换传递）+ browser `pointerGPUBufferView.browser.test.ts`（2 例，真 GPU 绑定渲染 + rebuild 后像素一致）；BOL 相关测试达 52 例，完整 CI 全绿 |
| 2026-12-17 | **测试正确性复核**：纠正「迁就代码实际输出」的反模式——将 6 处缺陷固化断言改为 `it.fails` + 正确预期（§1.3-B B1–B6），确立「预测优先、失败必分析、缺陷不迁就」纪律（§2.2）；BOL 测试达 56 例，完整 CI 全绿 |
| 2026-12-17 | 新增 BOL e2e（`e2e-cases/bol/` + 专用 `bol.spec.ts`）：确定性专用页，大量基础 Box Mesh 创建/注销，固定 300 帧 ≈ 5s + 周期性 churn 触发 rebuild，5s 后 `__e2eReady` 再截图；生成基线、刷新 e2e-index，e2e 124 passed 且连续两次稳定 |
| 2026-12-17 | 修复 §1.3-B 六处源码缺陷 B1–B6（BOL.ts / BPC.ts / pointer.ts），6 个 `it.fails` 测试转常规 `it` 并全过；e2e 页面移除 B5 规避 workaround，回归真实多段聚合路径 |
| 2026-12-17 | **条款核对与文档更新**：逐条核对本次修正/测试符合 AGENTS.md §三 门禁/基线/测试纪律（新增 §4 核对表，具体列出改动）；彻底清除 rapier 表述——e2e 用例已改为纯基础 Box Mesh 创建/注销（§3.5），不使用物理引擎 |
