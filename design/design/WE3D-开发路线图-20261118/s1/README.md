# S1 · 设计冻结（P0，方案已定，逐项实施中）

> 工作方案见 `S1-工作方案.md`（2026-11-27 定稿，2026-11-30 本地一手资料复核）。
> RFC 总入口见 `rfc-gltf-pbr-v2-lighting.md`（当前状态：**✅ 已冻结，2026-11-30** —— 5 分册 + F1/F2/F3 全部完成）。

**目标**：一次把耦合设计定死，避免重写两遍。
**核心交付**：一份《glTF PBR v2 + 光照架构》RFC（材质 schema、feature mask / 变体矩阵与上限、扩展分批、光源结构与剔除、shadow 绑定、GBuffer `materialKind` 编码、bindgroup 契约、公共 API 清单、基线策略）。
**已完成分册**：
- `rfc-01-material-schema.md` —— S1-A：A1 材质 schema / A2 唯一消费点 / A3 feature mask 与 64-bit 编码。
- `rfc-02-variants-brdf-shr.md` —— S1-B：B1 变体 key / B2 变体矩阵与上限 / B3 共享 BRDF（Appendix B 勾稽）/ B4 SHR 复核。
- `rfc-03-lighting-and-shadow.md` —— S1-C：C1 光源语义 / C2 clustered 剔除 / C3 shadow 参数化 / C4 GBuffer `materialKind`。
- `rfc-04-extensions-and-alpha.md` —— S1-D：D1 扩展校验 / D2 官方全集取舍表 / D3 批 A schema / D5 alpha·双面管线契约。
- `rfc-05-contract-api-baseline.md` —— S1-E：E1 bindgroup / E2 公共 API / E3 基线策略 / E4 legacy 冻结边界。
- `f2-review-record.md` —— S1-F2 评审记录（P1–P9 + 6 项追加共 15 项，2026-11-30 全部拍板收敛；§2.1 补录 4 项遗留实施项）。
- `s1-verification-report.md` —— S1 设计验证报告（7 条退出条件逐条核对、跨 RFC 一致性、源码引用抽查、7 项勘误／4 类记录；含 2026-12-02 复核补记 §7）。

**阶段编号注记（2026-12-07 二次重排 / 2026-12-10 三次重排）**：本目录为 S1 冻结文档，除 `rfc-gltf-pbr-v2-lighting.md` §7 登记表外，正文中的 S3/S4/S5/S6/S7 保留当时编号；实施顺序以 `../README.md` 的「编号映射」为准，不回写历史 RFC 正文。
- 二次重排映射：旧 S3 defer → S5，旧 S4 性能 → S3，旧 S5 扩展 → S6，旧 S6 能力 → S7，旧 S7 生态 → S8。
- 三次重排映射：新增 S6 gltfPbr 性能调优、S7 渲染竖向优化；旧 S6 扩展 → 现 S8；旧 S7 能力 → 独立项目草案「能力补齐」；旧 S8 生态 → 独立项目草案「上层与生态」。BVH 渲染提交顺序归现 S7，CPU 拾取归独立项目草案。
- 四次重排映射（2026-12-16）：新增 S8 glTF VS buffer BOL 整合；旧 S6 扩展（三次重排后的 S8）→ 现 S9；S0–S7 不变；原 S7 能力 / 原 S8 生态仍为独立项目草案。

**用户拍板约束**：D1 —— 既有 PBR 到 **S1 才冻结为 legacy**（目前仅 bugfix，S1 交付「冻结边界」定稿）；D2 —— 默认材质切换按建议执行（批 A 完成 + 像素对齐后，S2 执行）；D3 —— 不预设性能对照口径；D4 —— 官方 GLSL 以原理参考为主。
**前置**：S0 退出条件全部满足（已满足，2026-11-27）。
**定位**：纯设计阶段，不改生产代码；产出 RFC，非代码。
