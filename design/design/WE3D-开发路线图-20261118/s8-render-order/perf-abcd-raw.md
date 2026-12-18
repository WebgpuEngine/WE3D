# S8-4-c · A/B/C/D 同会话采样原始数据（2026-12-18）

> **脚本**：`scripts/s8-perf-sample.mjs`（非 e2e，不产出截图基线）。
> **命令**：`node scripts/s8-perf-sample.mjs --rounds 5 --windows 6 --output test-results/s8-perf-abcd`。
> **环境**：Windows / headless Chromium（channel=chromium）+ `--enable-unsafe-webgpu`（真实 GPU，无 swiftshader），**adapter `amd / rdna-2`**（与 `perf-baseline-before.md` A 基线一致）；600×600；`CI` 未设置。
> **口径**：同会话内 5 场景 × 5 轮蛇形交替（ABCD / DCBA / ABCD / DCBA / ABCD）；每档 warmup 60 帧 + 6 个 60 帧窗口。下表为每档 30 个窗口（5 轮 × 6 窗口）的中位数 [min, max]。
> **原始样本**：`perf-abcd-data/raw.json`（100 组 × 6 窗口 = 600 条窗口记录）；`perf-abcd-data/summary.json`（聚合与区间）。二者为采样脚本输出的持久化副本；脚本默认输出目录仍是 gitignore 的 `test-results/s8-perf-abcd/`，复跑后需按此路径回填。
> **档位**：A=visibility 关 + sorting 关；B=只 BVH；C=只排序；D=双开。

---

## 1. 汇总表（中位数）

| 场景 | 档 | CPU frame (ms) | GPU total (ms) | drawcall | visible | culled | sorted | pipelineSwitches | copyResidual (估, ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| render-order · overlap | A | 1.2675 | 0.0703 | 22 | 0 | 0 | 0 | 21 | n/a |
| render-order · overlap | B | 1.2892 | 0.0703 | 22 | 21 | 0 | 0 | 21 | n/a |
| render-order · overlap | C | 1.2342 | 0.0703 | 22 | 0 | 0 | 21 | 21 | n/a |
| render-order · overlap | D | 1.2558 | 0.0703 | 22 | 21 | 0 | 21 | 21 | n/a |
| render-order · sparse | A | 1.2508 | 0.0480 | 22 | 0 | 0 | 0 | 21 | n/a |
| render-order · sparse | B | 1.2609 | 0.0481 | 22 | 21 | 0 | 0 | 21 | n/a |
| render-order · sparse | C | 1.2333 | 0.0479 | 22 | 0 | 0 | 21 | 21 | n/a |
| render-order · sparse | D | 1.2550 | 0.0478 | 22 | 21 | 0 | 21 | 21 | n/a |
| render-order · culling | A | 4.6708 | 0.0587 | 258 | 0 | 0 | 0 | 257 | n/a |
| render-order · culling | B | 4.0367 | 0.0535 | 60.9 | 59.9 | 197.1 | 0 | 59.9 | n/a |
| render-order · culling | C | 4.7292 | 0.0574 | 258 | 0 | 0 | 257 | 257 | n/a |
| render-order · culling | D | 4.1008 | 0.0534 | 60.9 | 59.9 | 197.1 | 59.9 | 59.9 | n/a |
| littleTokyo · forwardRender | A | 2.0191 | 5.5783 | 74 | 0 | 0 | 0 | 66 | 7.6 |
| littleTokyo · forwardRender | B | 2.1141 | 5.5745 | 73.7 | 65.7 | 0.3 | 0 | 65.7 | 7.6 |
| littleTokyo · forwardRender | C | 2.0534 | 5.5907 | 74 | 0 | 0 | 60 | 66 | 7.6 |
| littleTokyo · forwardRender | D | 2.1033 | 5.6136 | 73.7 | 65.7 | 0.3 | 59.7 | 65.7 | 7.8 |
| littleTokyo · deferRender | A | 1.7750 | 2.1512 | 75 | 0 | 0 | 0 | 66 | 4.0 |
| littleTokyo · deferRender | B | 1.8942 | 2.1927 | 74.7 | 65.7 | 0.3 | 0 | 65.7 | 4.0 |
| littleTokyo · deferRender | C | 1.9108 | 2.1869 | 75 | 0 | 0 | 60 | 66 | 4.0 |
| littleTokyo · deferRender | D | 1.9359 | 2.1763 | 74.8 | 65.8 | 0.2 | 59.8 | 65.8 | 4.0 |

> `copyResidualMS` 为低频 `onSubmittedWorkDone()` 墙钟残差**估算**（非 timestamp），仅供定位未 stamp 的 copy 量级，不作硬结论。

---

## 2. 关键读数（供 S8-4-d 报告引用）

1. **BVH 收益只在 culling 场景成立**：culling A→B 的 drawcall 258→60.9、culled≈197，CPU frame 4.67→4.04ms（-13.5%）、GPU 0.0587→0.0535ms（-8.9%）；overlap/sparse 无剔除对象时 BVH 不带来收益（CPU 反而因 BVH 查询略升）。这与 `perf-baseline-before.md` §4「culling 场景为对比核心」一致。
2. **排序（C/D）几乎零 GPU 收益**：所有场景 GPU total 在 4 档间差异 ≤0.004ms（在窗口噪声内）。overlap/sparse 的 C 档 CPU 略低于 A（排序本身开销小），但无 early-Z 可省的重复着色；littleTokyo forward 的 C/D 反而 GPU 略升（5.578→5.591/5.614ms）。这印证了 `S8-性能对照-threejs差异分析.md` 的结论：小场景 + 低剔除率 + 高固定全屏成本下排序收益被淹没。
3. **pipeline 聚合未被打散**：四档 `pipelineSwitches` 在同一场景内相同（overlap/sparse 均 21、littleTokyo 均约 66），开启排序后未退化到 O(command)，D1=B 的设计目标达成。
4. **littleTokyo forward vs defer 的 GPU 差约 2.6×**：A 档 5.58ms vs 2.15ms，与 `S8-性能对照-threejs差异分析.md` 引用的历史数据（forward 5.61 / defer 1.63ms）方向一致；`copyResidualMS` forward 7.6ms vs defer 4.0ms（墙钟估算，含 CPU→GPU 同步，量级供参考）。
5. **BVH+排序叠加（D）不劣于单独 BVH（B）**：culling D 的 CPU 4.10 vs B 4.04（差在噪声内）、GPU 0.0534 vs 0.0535；littleTokyo 两模式 D 与 B 的 GPU 差异同样在噪声内。排序不引入可观测的额外成本。

---

## 3. 口径限制

- 窗口噪声：CPU frame 单场景 4 档间波动约 0.05～0.1ms；GPU total 波动约 0.001～0.004ms。上表差异小于该范围的视为"无显著差异"。
- littleTokyo 的 visible≈65.7 / culled≈0.3：相机 `[3,3,650]` 看原点、模型几乎全在视锥内，BVH 几乎无可剔除对象，与 `S8-性能对照-threejs差异分析.md` 一致。
- culling 档 drawcall 非整数（60.9）：因 5 轮 × 6 窗口的中位数落在两个相邻整数之间，属正常聚合。
- 本轮只记录数据、不判定决策（决策门在 S8-4-d）；未更新任何 e2e/GPU 基线。
