# S8-4 · perf A/B/C/D 对照与 CPU/GPU 分阶段耗时分析方案（已执行收口 2026-12-18）

> **状态**：2026-12-18 制定方案稿。上位 `S8-工作方案.md` §4 S8-4 已定框架（A/B/C/D 对照 + 决策门）；本方案新增用户要求——**对 CPU 与 GPU 各阶段性能/耗时进行输出与分析**（承接 `S8-性能对照-threejs差异分析.md` 中「GPU 占用率不可比、要转为分阶段耗时」的结论）。待用户逐项拍板后执行。
> **上位依据**：`S8-工作方案.md` §4 S8-4、§3 D9=A（不设硬阈值）、§5 门禁；`S8-0-基线与计数方案.md` / `perf-baseline-before.md`（A 基线口径）；`S8-3-不透明距离排序提交方案.md`（D1=B 聚合队列、`pipelineSwitches`）；`S8-性能对照-threejs差异分析.md`（分阶段耗时诉求）。
> **既有资产**：`PerfHarness`（`core/profile/perfHarness.ts:37-53,72-247`：`passAvg` / `totalAvgMS` / `render.cpu` / `nonRender`）、`GpuProfiler`（`gpuProfiler.ts:148-231`：render/compute pass timestamp）、`FrameStats`（`frameStats.ts`：`cpuFrameMS` / drawcall / 可见剔除排序计数）、`IV_Scene.perf`（`scene/base.ts:67-68`）、四档示例 `littleTokyo` / `render-order`、A 基线报告。
> **性质**：本步**不新增 e2e / GPU 基线**，不改渲染语义；只增度量字段、采样脚本、报告与示例 HUD。

---

## 1. 目标与边界

### 1.1 目标
1. 按 S3 §7.4 矩阵跑 **A/B/C/D**（A 双关 / B 只 BVH / C 只排序 / D 双开），同机同窗口交替 5 轮取中位数，出 `S8-性能收益分析.md`。
2. **新增：CPU 分阶段耗时 Output**——把 `scene.run()` 主循环（`scene.ts:861-883`）拆成可观测阶段（update / animation / BVH / render 编码 / renderToSurface / cleanUp 等），进 `PerfHarness` 报告。
3. **新增：GPU 分阶段耗时 Output**——把 `render.gpu.passAvg` 按 pass 名归组到「几何 / 全屏 defer / 透明 / toneMapping / presentation / canvas copy」阶段；补测此前未 stamp 的 canvas copy，回答「33% 占用到底花在哪个阶段」。
4. **新增：分阶段数据分析**——把 threejs 19% vs WE3D 33% 的定性讨论转为**每阶段耗时表与占比**，定位固定成本（全屏 pass / copy）与可变成本（几何 overdraw）各占多少。
5. **决策门**：由用户据 D 档数据复核是否保留可见性+排序（D8=B 默认已定，不重拍默认状态）。

### 1.2 非目标
- 不改 WGSL / lobe / bindgroup / 渲染语义；不改 `getVisibleInBVH` / `sortedOpaque` 链路（S8-3 已冻结）。
- 不新增 e2e / GPU 基线；不改 `test:baseline`。
- 不做深度 prepass / TAA / OIT（S3 §7.4 E 项，另立）。
- 不因"GPU 占用率"下结论；**一律以 pass/phase 耗时为判据**（上位文档已否定占用率口径）。
- 不实现全量收口（现 S8-7，另一步）；S8-4 的 E 档（depth prepass）由用户 2026-12-18 拍板移入新增 S8-6；WGSL 可优化点整体规划为 S8-5。

---

## 2. 源码事实与约束复核（2026-12-18）

### 2.1 CPU 主循环可插桩点（用户新增需求的落点）

`scene.ts:861-883` 的 `perFrameRun` 顺序明确，逐段可计时：

| 阶段 | 代码位置 | 说明 |
| --- | --- | --- |
| `clock` | `:869` | `clock.update()` |
| `beforeUpdate` | `:870` | `onBeforeUpdate()`（含用户事件） |
| `pickup` | `:871` | `pickup()` |
| `update` | `:872` | `scene.update()` → animation / root / skinsManager / BVH / entityManager（`scene.ts:798-813`） |
| `afterUpdate` | `:873` | `onAfterUpdate()` |
| `beforeRender` | `:874` | `onBeforeRender()` |
| `render` | `:875` | `render()` → GPU 命令编码（非 GPU 执行） |
| `afterRender` | `:876` | `onAfterRender()` |
| `gbufferVisualize` | `:878` | `showGBuffersVisualize()` |
| `toSurface` | `:879` | `renderToSurface()` → canvas copy 编码 |
| `cleanup` | `:880` | `cleanUp()` |
| `collect` | `:882` | `perfHarness.collect()`（采样自身，通常不计入阶段） |

**硬约束**：`scene.ts` 当前 **999 行**，`check-code-quality.mjs:133` 为 `>1000` 失败，仅 1 行余量。因此插桩必须用**1:1 行替换**（`wrapPhase` 包裹既有调用），净增 0 行（见 §3.1 / D1）。

### 2.2 GPU 侧现状与缺口

| 项 | 现状 | 缺口 |
| --- | --- | --- |
| `render.gpu.passAvg` | 按 pass 名聚合（`perfHarness.ts:189-204`），名如 `forward` / `clusteredForward` / `defer` / `transparent` / `toneMapping` / `compute` | 无"阶段归组"，需人工从 pass 名推断几何/全屏/后处理 |
| `render.gpu.totalAvgMS` | 已 stamp pass 之和（`gpuProfiler.ts:216-231`） | **不含 canvas copy**（`sceneSurface.ts:17-33`）与 defer 回写 copy（`DeferDrawCommandGenerator.ts:358-367`） |
| GPU 占用率 | 不在任何报告中 | 不可比，本方案不采；改为分阶段耗时 |
| `render.cpu` | 仅 `cpuFrameMS` 总耗时 | 无分阶段（§2.1 补） |

**重要事实**：WebGPU timestamp-query 只能挂 render/compute pass 描述符（`gpuProfiler.ts:148-183`），**copy 命令无法直接 stamp**。canvas copy 与 defer 回写 copy 需采用 §3.2 的间接方案。

### 2.3 已有数据口径（不可跨会话比绝对值）

`perf-baseline-before.md:3-8` 明确：A 基线为 600×600、6 窗口、adapter `amd/rdna-2`；双布局版重采后 GPU 数值整体下移但场景规模统计稳定；**A/B/C/D 须同一次采集会话内比较**。S6 前测（600×600）：forward 5.852ms / clustered 10.635ms / defer 2.136ms（`perf-baseline-before.md` S6 同名文件）。用户反馈的 threejs 19% / WE3D 33% 无同口径记录，见 `S8-性能对照-threejs差异分析.md`。

---

## 3. 分阶段耗时输出设计（用户新增功能）

### 3.1 CPU 分阶段：`FrameStats.wrapPhase()`

- 新增 `src/we/core/profile/phaseStats.ts`（外置，避免 `scene.ts` 越线）：
  - `E_FramePhase` 枚举：`clock / beforeUpdate / pickup / update / afterUpdate / beforeRender / render / afterRender / gbufferVisualize / toSurface / cleanup`。
  - `I_PhaseTiming { name: E_FramePhase; ms: number }`、`I_PhaseStatsReport { latest: I_PhaseTiming[]; average: I_PhaseTiming[]; sampleCount: number }`。
  - `phaseStats` 单例：`beginFrame()`、`endFrame()`、`wrap<E>(name, fn: () => E): E`（同步/异步均可，内部 `performance.now()` 前后夹逼）、`report(lastN)`、`reset()`；支持 `wrapAsync` 变体。
  - 负数/NaN 夹紧为 0；采样窗口与 `PerfHarness.sampleFrames` 对齐。
- `frameStats.ts`：`I_FrameStatsSnapshot` 增 `phaseMs?: Record<string, number>`？**不采纳**——快照是 `console.table` 的扁平结构，加嵌套对象会破坏表格；改为 `PerfHarness` 报告新增独立字段 `render.cpu.phases`（见 §3.3）。
- `scene.ts:869-880` **1:1 行替换**：每处 `await this.xxx()` 改为 `await phaseStats.wrap(E_FramePhase.xxx, () => this.xxx())`（`render()` 同步可用 `wrap` 直接返回）。净增 0 行；`beginFrame/endFrame` 在既有 `:866/:881` 同行补调用（如 `phaseStats.beginFrame()` 并入 `:866` 行尾或用逗号表达式，实施时以 prettier 通过为准，仍净增 0 行）。
- 单测：`wrap` 同步/异步耗时、负数夹紧、`report()` 平均、按帧重置、阶段枚举完整。

### 3.2 GPU 分阶段：`GpuPassPhase` 归组 + copy 的间接测量

- `core/profile/gpuProfiler.ts` / `perfHarness.ts` 增 `E_GpuPhase` 与 `I_GpuPhaseAvg`：
  - `geometry`（`forward` / `clusteredForward` / `MSAA` / `shadowmapOpaque`）
  - `lighting`（`defer`）
  - `transparent`（`transparent` / `shadowmapTransparent`）
  - `post`（`toneMapping` / `postprocess`）
  - `presentation`（`clusteredForward` presentation copy 等可 stamp 部分）
  - `copyUnmeasured`（canvas copy / defer 回写，见下）
- `PerfHarness.aggregatePassAvg()` 增 `phaseAvg`：按 pass 名映射到 `E_GpuPhase` 后聚合 `avgMS` / 占比；`totalAvgMS` 保持"已 stamp 之和"语义不变，另加 `stampedTotalAvgMS` 别名以免误读。
- **canvas copy 间接测量（D3）**：
  - **A（建议）**：在 `PerfHarness` 增低频（每 N 帧一次）`queue.onSubmittedWorkDone()` 墙钟探针，测「提交→GPU 空闲」总时长，减去同帧 `stampedTotal` 得 `copyResidualMS`；标注为**墙钟估算、非 timestamp**，不作为硬结论。
  - **B（备选）**：在 `sceneSurface.ts` 的 canvas copy 前后各插入一个 1×1 空 renderPass 带 timestampWrites 作为"书签"，差值近似 copy 耗时；代价是额外 pass 开销，可能污染被测值。
  - **C（备选）**：不测，报告明确列 `copyUnmeasured` 为已知缺口（承接 `S8-性能对照-threejs差异分析.md` §4.1）。
- 单测：pass 名→阶段映射齐全、未知名归 `presentation`/`copyUnmeasured`、phaseAvg 聚合与占比、residual 夹紧与采样频率。

### 3.3 报告结构增量（兼容既有字段）

```
I_PerfHarnessReport.render.cpu.phases: I_PhaseStatsReport   // 新增
I_PerfHarnessReport.render.gpu.phaseAvg: I_GpuPhaseAvg[]    // 新增
I_PerfHarnessReport.render.gpu.copyResidualMS?: number      // 新增（D3=A 时）
I_PerfHarnessReport.render.gpu.totalAvgMS                   // 不变（已 stamp 之和）
```
- `emitConsole()` 增 `console.table(report.render.cpu.phases.average)` 与 `console.table(report.render.gpu.phaseAvg)`；`exposeGlobal` 仍挂 `window.__WE3D_PERF__`。
- 示例 HUD：`littleTokyo` 显示 `renderMode / 四档 / CPU 各阶段 / GPU phaseAvg / copyResidual`；`render-order` 面板增 `sortedCommands / pipelineSwitches`（已做）与阶段摘要。
- **数据结构为字段扩展**，不改导出符号；新增类型入 `src/we/index.ts` barrel，`check:exports` 通过。

---

## 4. 实施级决策记录（S8-4 内部 D1–D8，建议口径，已按此执行）

> 本节 D1–D8 为 S8-4 内部实施编号，与上位 D1–D9 不是同一体系。

| # | 决策项 | 建议选项 | 理由 / 执行含义 |
| --- | --- | --- | --- |
| D1 | CPU 插桩形态 | **A**：`phaseStats.wrap()` 1:1 行替换 `scene.ts:869-880`，净增 0 行。**备选 B**：`scene.ts` 整段 frame loop 外置新模块（改动大、回归面大） | 999 行门禁硬约束；A 最小侵入 |
| D2 | CPU 阶段粒度 | **A**：§2.1 的 11 阶段（含 `update` 整体）。**备选 B**：再拆 `update` 内 animation/BVH/entity 子阶段 | A 先落；B 需改 `scene.update()` 内部，另评 |
| D3 | canvas copy 测量 | **A**：低频 `onSubmittedWorkDone` 墙钟残差（粗估、标注）。**备选 B**：空 renderPass 书签（有污染）；**备选 C**：不测列缺口 | 无直接 stamp 能力；A 不污染 pass 时间戳 |
| D4 | 采样矩阵 | **A**：render-order 4 场景（overlap/sparse/culling v0/v1）× 4 档；littleTokyo forward/defer × 4 档；同会话交替 5 轮取中位数。**备选 B**：只跑 littleTokyo 双模式 × 4 档 | 覆盖 S8-0 基线可比场景 + 用户关注场景 |
| D5 | 判定指标 | **A**：`cpu.phases` / `gpu.phaseAvg` / `sortedCommands` / `pipelineSwitches` / drawcall；**不用 GPU 占用率**。**备选 B**：以占用率为主（违背上位约束，不采纳） | 承接 threejs 差异分析的口径结论 |
| D6 | 报告形态 | **A**：`S8-性能收益分析.md` 含四档前后表 + 分阶段表 + 占比 + 负收益情形；示例 HUD 同步。**备选 B**：只出 markdown | A 便于现场复核与后续复用 |
| D7 | 决策门 | **A**：用户据 D 档数据决定是否保留；负收益则显式关闭开关或回退 D5=B（pipeline 内排序）并记录。**备选 B**：自动按阈值决定（违背 D9=A，不采纳） | 不设硬阈值 |
| D8 | 门禁 | **A**：本步改 `src/we/**` → 每子步 `npm run ci` 全绿；示例额外 `ci:no-e2e`；零漂移、不新增基线 | AGENTS §三.1 |

**固定纪律（无需拍板，均为上位编号）**：上位 D8=B（默认开启）/ D9=A（不设硬阈值）；像素零漂移、GPU 基线零改动；不改 WGSL / lobe / bindgroup；不新增 e2e / 基线；`scene.ts` 净增 0 行。

---

## 5. 分步实施

### S8-4-a · 分阶段耗时基础设施（D1 / D2 / D3）—— **已执行 PASS（2026-12-18）**

> 详细记录见 `S8-4-a-分阶段耗时基础设施方案.md`。完整 `npm run ci` 全绿（browser 147 / e2e 124）、GPU 基线零改动，`scene.ts` 仍 999 行。

- 新增 `core/profile/phaseStats.ts`：`E_FramePhase` / `I_PhaseTiming` / `I_PhaseStatsReport` / `phaseStats`；入 `src/we/index.ts` barrel。
- `scene.ts:869-880` 1:1 行替换包裹 `wrap()`；`beginFrame/endFrame` 补调用且净增 0 行；跑 `npm run ci` 确认 `check:quality` 的 `giantFiles=0`、e2e 零漂移。
- `gpuProfiler.ts` / `perfHarness.ts` 增 `E_GpuPhase` / `I_GpuPhaseAvg` / `phaseAvg` / `stampedTotalAvgMS` /（D3=A 时）`copyResidualMS` 与低频探针；入 barrel。
- 单测：CPU 阶段 wrap/report/reset；GPU pass 名映射、phaseAvg 占比、residual 夹紧；`check:exports` 通过。
- **门禁**：`npm run ci` 全绿、基线零改动。

### S8-4-b · 示例接线与分阶段 HUD（D4 / D6）—— **已执行 PASS（2026-12-18）**

> `npm run ci:no-e2e` 全绿（typecheck / format / quality / node / browser 147 / check:exports / build）。

- `examples/performance/littleTokyo/littleTokyo.ts`：HUD 增 CPU 阶段摘要（top3 耗时阶段）、GPU phaseAvg 表、copyResidual；`window.s8TokyoStats` 增 `phases` / `gpuPhases` / `copyResidualMS`。
- `examples/performance/render-order/main.ts`：面板增阶段摘要（沿用已有 sorted/pipelineSwitches）。
- 不改既有 LittlestTokyo / deferRender 示例；`npm run examples:generate` 若索引变化才跑。
- **门禁**：`npm run ci:no-e2e` 全绿。

### S8-4-c · A/B/C/D 同会话采样（D4 / D5）—— **已执行 PASS（2026-12-18）**

> 原始数据见 `perf-abcd-raw.md`；脚本 `scripts/s8-perf-sample.mjs`（非 e2e）；`ci:no-e2e` 全绿。
> 实采 5 场景 × 5 轮 × 4 档 = 100 组 × 6 窗口，adapter `amd / rdna-2`，600×600。

- 固定：同机、同 adapter（`amd/rdna-2`）、同 600×600、同 warmup 60 帧 + 6×60 帧窗口；每档交替 5 轮取中位数（参考 `S7-性能收益分析.md`）。
- 场景：render-order 四场景 + littleTokyo forward/defer × 四档；每档记录：
  - `render.cpu.average`（`cpuFrameMS` / drawcall / `phases.average`）
  - `render.gpu.phaseAvg` / `totalAvgMS` / `copyResidualMS`
  - `visible/culled/sorted`、`pipelineSwitches`、`nonRender`（对照，应无变化）
- 原始样本落 `perf-abcd-raw.md`（或 JSON 附件），报告只写中位数与区间。
- **门禁**：采样期间不改源码；记录 adapter / 浏览器 / 时间，便于复现。

### S8-4-d · 报告、决策门与收口（D6 / D7）—— **已执行 PASS（2026-12-18）**

> 报告见 `S8-性能收益分析.md`。**用户已逐项拍板（2026-12-18）**：BVH 可见性保留、不透明排序保留（不宣称性能收益）、后续动作暂停 S8（暂不执行全量收口，现 S8-7）。决策依据：culling 场景 BVH 收益 -13.5%/-8.9%，排序零收益但不劣化聚合，无需技术回退；分阶段数据修正此前定性推测——GPU 占用主因是 forward 几何 overdraw（98.5%）而非全屏 pass，并成为新增 S8-5（WGSL 优化点）/ S8-6（depth prepass）的触发依据。

- 出 `S8-性能收益分析.md`：
  - 四档前后表（A/B/C/D × 指标）、分阶段耗时表与占比、负收益情形（物体少 / 剔除率低 / 动态重建 / 硬件 early-Z / 固定全屏成本）如实记录。
  - 把 threejs 19% vs WE3D 33% 的讨论转为每阶段耗时表，回答"33% 花在哪个阶段"。
  - 明确 `copyResidualMS` 为墙钟估算，不作硬结论。
- **决策门**：用户据 D 档数据决定是否保留可见性+排序；若负收益，显式关闭开关或回退 D5=B（pipeline 内排序），记录数据与结论。
- 更新 `S8-工作方案.md` §4 / §9 与本方案状态；进入 S8-5（WGSL 优化点）/ S8-6（depth prepass）时确认排序链路已冻结。

---

## 6. 门禁与纪律

1. **完整 CI**：本步改 `src/we/**`，S8-4-a/b（若改 src）/d 必须 `npm run ci`；只跑 `ci:no-e2e` 不算收口（示例专属子步 b 可用 `ci:no-e2e`）。
2. **基线零漂移**：既有 GPU 基线数量与内容零改动；像素差异回退归因，不用 `test:baseline`。
3. **不新增 e2e**：复用现有场景；若确需新增，按 AGENTS §三.5 人工复核门槛 + `npm run e2e-index`。
4. **公共 API**：新增类型/枚举入 `src/we/index.ts`，`check:exports` 通过；示例从 `@we3d` 导入。
5. **命名 / 质量**：按 `design/naming/ts-naming-convention.md`（`I_`/`IV_`/`E_`/`V_`/lowerCamel）；`scene.ts` 净增 0 行，`giantFiles=0`。
6. **不改 shader**：本步不触碰 WGSL / SHR / bindgroup。
7. **口径纪律**：不以 GPU 占用率下结论；跨会话绝对数值不比较，只比同会话 A/B/C/D。
8. **并行规则**：S8 独占提交顺序链路；本步只加度量，不改入队 / 排序 / `doDraw` 语义。

---

## 7. 退出条件（硬性）

1. CPU 分阶段耗时进 `render.cpu.phases`，覆盖 §2.1 的 11 阶段；`scene.ts` 净增 0 行、`giantFiles=0`。
2. GPU 分阶段耗时进 `render.gpu.phaseAvg`，pass 名映射齐全；`copyResidualMS` 标注为估算或明确列缺口。
3. A/B/C/D 四档 × render-order 四场景 + littleTokyo forward/defer 双模式，同会话交替 5 轮有中位数与区间。
4. `S8-性能收益分析.md` 含四档数据、分阶段表、占比、负收益情形与 threejs 差异的阶段化回答。
5. 默认开启状态 `npm run ci` 全绿（含 e2e），**GPU 基线零改动**；`check:exports` / `check:quality` 通过。
6. 实施级 D1–D8 已拍板；决策门结论（保留/关闭/回退）已记录数据与理由。

---

## 8. 风险与回退

| 风险 | 表现 | 回退 / 处置 |
| --- | --- | --- |
| `scene.ts` 越 1000 行 | `check:quality` 的 `giantFiles` 失败 | 坚持 1:1 行替换；若 prettier 拆行，改用 D1=B 外置 frame loop；不放宽基线 |
| `wrap()` 改变时序 | e2e 像素漂移或 CPU 计数异常 | `wrap` 只做 `performance.now()` 夹逼、不改调用顺序；异常即回退插桩 |
| canvas copy 残差不准 | `copyResidualMS` 误导结论 | 明确标注"墙钟估算、非 timestamp"；不据此下硬结论；必要时退 D3=C 列缺口 |
| pass 名映射遗漏 | 新 pass 落不到阶段 | 未知名归 `presentation`/`copyUnmeasured` 并在报告注明；补映射 |
| 跨会话数值漂移 | A/B/C/D 不可比 | 同会话交替采样；记录 adapter/浏览器/时间；只比同会话 |
| 采样探针影响性能 | `onSubmittedWorkDone` 阻塞 rAF | 低频（每 N 帧）且异步不等待；若仍影响，退 D3=C |
| 负收益被误读为优化失败 | 用户据占用率下结论 | 报告以阶段耗时为主、占用率仅作背景；如实记录负收益情形 |

---

## 9. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-18 | 方案稿制定：复核 `scene.ts` 999 行门禁、CPU 主循环 11 阶段、GPU pass 时间戳缺口与 A 基线口径；给出 D1–D8 建议口径与 a/b/c/d 四步实施；新增 CPU/GPU 分阶段耗时输出与 threejs 差异阶段化分析，待用户拍板 |
| 2026-12-18 | **S8-4-a 执行 PASS**：CPU 11 阶段 `phaseStats` + GPU `phaseAvg` + `copyResidualMS`（墙钟估算）；`scene.ts` 仍 999 行、单测 16 通过、完整 CI 全绿（browser 147 / e2e 124）、基线零改动 |
| 2026-12-18 | **S8-4-b 执行 PASS**：littleTokyo 示例（forward/defer 双模式）HUD 增 CPU top3 / GPU phaseAvg / copyResidual，`window.s8TokyoStats` 增 `cpuPhases`/`gpuPhases`/`copyResidualMS`，perf 开启 copyProbe；render-order 面板增 CPU top / GPU phase 摘要；`ci:no-e2e` 全绿 |
| 2026-12-18 | **S8-4-c 执行 PASS**：新增 `scripts/s8-perf-sample.mjs`（同会话蛇形交替采样），littleTokyo perf 增 `exposeGlobal`；实采 5 场景 × 5 轮 × 4 档 = 100 组 × 6 窗口，adapter `amd/rdna-2`；原始数据落 `perf-abcd-raw.md` + `perf-abcd-data/*.json`；关键读数：BVH 收益仅在 culling 场景成立（CPU -13.5% / GPU -8.9%），排序 GPU 收益在窗口噪声内、pipelineSwitches 四档相同（聚合未退化） |
| 2026-12-18 | **S8-4-d 执行 PASS**：出 `S8-性能收益分析.md`——四档表 + CPU/GPU 分阶段与占比 + 负收益情形 + 决策门；结论：保留 BVH+排序双开、无需技术回退；分阶段数据把"33% 占用"定位到 forward 几何 overdraw（98.5%）而非全屏 pass，修正 `S8-性能对照-threejs差异分析.md` 的定性推测 |
| 2026-12-18 | **决策门用户逐项拍板**：BVH 可见性保留、不透明排序保留（不宣称性能收益）、后续动作暂停 S8；默认态维持双开不回退 D5=B；全量收口暂不执行（现 S8-7） |
| 2026-12-18 | 用户新增 S8-5 WGSL 可优化点、S8-6 depth prepass（原全量收口顺延 S8-7）；本方案 E 档数据/geometry 深度分析成为 S8-5/S8-6 触发依据 |
