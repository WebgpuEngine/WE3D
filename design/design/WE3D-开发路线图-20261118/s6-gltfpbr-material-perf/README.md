# S6 · gltfPbr material 性能调优（P1，✅ 已收口 2026-12-24）

> 工作方案见 [S6-工作方案.md](./S6-工作方案.md)；D1–D7 已于 2026-12-16 逐项拍板（D5=C，defer `materialKind` 清理纳入正式范围），按方案分步实施。上位依据 `../WE3D-下一步开发方向分析与建议-20261118.md` §六 S6 行。
> **收口（2026-12-24）**：S6-1/2/3/4/6/7 已落地，S6-8 后测报告 [perf-baseline-after.md](./perf-baseline-after.md) 已产出并如实标注「当前 HEAD 含 S6–S9 累积改动、差异不可单独归因 S6」；S6-5 编译期特化条件门按 D1=B 未进入、S6-6 删 legacy 路径另立拍板门，均登记于 `../WE3D-下一步开发方向分析与建议-20261118.md` §十二。阶段状态更新为已收口。
> **阶段调整（2026-12-10 三次重排）**：本阶段为新增，接在 S5 defer 兼容之后；原 S6（glTF 扩展第二期）后移为 S8（2026-12-16 四次重排后顺延为 S9），原 S7（能力补齐）/ S8（上层与生态）移出主路线并各自成为独立项目草案（见上级目录两份草案）。

## 本阶段文档

- [S6-工作方案.md](./S6-工作方案.md)：阶段总入口，D1–D7 拍板结果与 S6-0～S6-8 分步。
- [S6-1-前测与可观测.md](./S6-1-前测与可观测.md)：S6-1 执行方案，S61-D1–D5 已拍板并落地（2026-12-16）。
- [perf-baseline-before.md](./perf-baseline-before.md)：S6-1 四场景两轮前测结果，S6-5 / S6-6 的 before 基线。
- [perf-baseline-after.md](./perf-baseline-after.md)：S6-8 后测报告（2026-12-24，真实 GPU 四场景前后对照，含口径差异与累积改动诚实标注）。
- [S6-2-变体治理.md](./S6-2-变体治理.md)：S6-2 VariantResolver 执行方案与结果（2026-12-16）。
- [S6-3-uniform-ibl正规化.md](./S6-3-uniform-ibl正规化.md)：S6-3 IBL 借槽清理方案与拍板结果（2026-12-16）。
- [S6-3-实施记录.md](./S6-3-实施记录.md)：S6-3 代码/测试变更清单、门禁与一次失败复盘（2026-12-16，已落地）。
- [S6-4-纹理链采样清单.md](./S6-4-纹理链采样清单.md)：S6-4 纹理链 / 采样数 / IBL 组合清单（2026-12-16 已执行并复核修订：材质纹理链无热点、IBL 有 1 处 sheen LUT 收敛机会归 S6-7 G1/G2；D1 结论仍为不进入 S6-5）。
- [S6-5-编译期特化方案.md](./S6-5-编译期特化方案.md)：S6-5 编译期 feature 特化条件预案（2026-12-16 已制定，**未执行**；需 E1–E4 门槛 + 用户二次拍板才启用）。
- [S6-6-defer-materialKind清理.md](./S6-6-defer-materialKind清理.md)：S6-6 defer `materialKind` 清理（2026-12-16 已执行，S66-D1=A/D2=否/D3=A/D4=A；仅删 3 项死代码、三路分派保留，`npm run ci` 全绿零漂移；删 legacy 另立拍板门）。
- [S6-7-WGSL代码优化分析.md](./S6-7-WGSL代码优化分析.md)：S6-7 WGSL 代码优化（2026-12-16 已执行，S67-D1–D4 全 A 四组编码：数学等价/编程逻辑/WGSL 编码/sheen LUT 采样合并；每组 `npm run ci` 全绿、零漂移；含官方 GLSL 逐行对照 §5.1）。

**目标**：在 S2 冻结的 lobe 语义与 S0 perf harness 之上，让 gltfPbr 主路径「可度量地更快」。
**核心交付**：feature mask → 变体矩阵与上限 / fallback 复核；uniform 布局与上传量压缩；纹理链 / 采样数与 IBL 组合收敛；FS 分支与遗留 `materialKind` 分支清理；perf harness 前后对照报告。
**退出条件**：同口径 GPU/CPU frame time、drawcall、带宽有可复现前后报告；变体数与 LRU 命中可观测；既有基线零漂移；`npm run ci` 全绿。
**架构约束**：只做性能调优，**不改 lobe 语义、不重出既有基线**；涉及 WGSL 改动须先读 `design/shaders/shader-register-mechanism.md` 与 `design/shaders/wgsl-authoring-guide.md`。
**前置**：S0 perf harness + S2 lobe 语义冻结 + S3/S4/S5 渲染路径已定（避免跨阶段抢归因）。
