# gltfPbr 设计缺陷补充方案（2026-12-07）

> **状态**：补充方案（缺陷清单 + 处置 + 落点），**不改 S1 已冻结技术决策**，按 `s1/f2-review-record.md` §4 第 3 条做冻结后修订登记。
> **来源**：2026-12-07 用户三轮提问引导出的复核结论（deferRender 设计缺口 / 两类透明 / 扩展难度 / GBuffer 容量 / lobe 透传 / shadow 字段 / WebGPU 限制），以及代码逐行核对结果。
> **总方案**：`gltfPbr架构增补方案-20261207.md`；**子方案**：`s2/契约预留方案-defer与lobeGBuffer.md`、`透明三路径设计方案.md`、`s2/plans/P-00-Gbuffer.md`。

---

## 1. 缺陷总表

| # | 缺陷 | 严重度 | 影响 | 处置 | 落点 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| D-01 | deferRender 未纳入 gltfPbr 设计：S2 冻结的材质契约与 defer 不兼容，defer 全屏 pass 用 legacy PBR/Phong、F0 常量 0.04、无 IBL 与 lobe | **阻断** | 性能优化阶段必然返工（GBuffer 布局 + defer 光照 + 5 别名 + 90 基线） | 新增 S3 deferRender 主线（`22f984f`）；S2 只做契约预留 | `README.md`、`s2/契约预留方案-defer与lobeGBuffer.md` §1–§3、`s3/README.md` | ✅ 阶段已定；契约已补 |
| D-02 | 两类透明未成体系：alpha 透明（coverage）与物理透明（BTDF）区分写在 rfc-04，但三路径表未成文，`rfc-04 §5.3` 只有 alpha 两列，物理透明列为空 | **阻断** | 透明链路实现无统一契约，transmission/volume 的 copy 链路无设计 | 透明单独设计：三路径 × renderMode 表；共通道按距离排序；每物理透明前 copy GBuffer color | `透明三路径设计方案.md` | ✅ 方案已定；待实施 |
| D-03 | 8 项扩展无难度/成本/风险分级 | 中 | 难度曲线在 D3 陡增却被当成排序问题，P-04~P-08 难启动 | 补 L/M/H 分级 + 打分维度；架构依赖抽成前置项 | `gltfPbr架构增补方案-20261207.md` §3 | ✅ 已补 |
| D-04 | `pbr` GBuffer 容量口径错误：被当成「刚超 32bit」，实际是 `rgba32uint` / 128bit / 16 个 8bit 字段**全满**；8 个 lobe 参数零进入 | **阻断** | 新增 lobe 通道的格式选型与 36B 预算被低估 | 逐位复核 + 容量核算 + 选项 A/B/C/D | `s2/契约预留方案-defer与lobeGBuffer.md` §1–§2、`s2/plans/P-00-Gbuffer.md` §1 | ✅ 已复核 |
| D-05 | `acceptShadow` / `shadowKind` 占 `pbr.b` / `pbr.a` 各 8bit，但 defer 端解包后**零消费**；旧 `defer_4xU8InF16` 路径整段注释 | 中 | 16bit 位宽浪费；无 lobe 可用空间 | 合并为 1 字节 `shadow`（1bit accept + 3bit kind + 4bit 保留），腾出 `pbr.a` 低 8bit | `s2/plans/P-00-Gbuffer.md` §2 | ✅ 设计定稿；待 S3 实施 |
| D-06 | `featureMask`（64bit）只在几何 pass 可读，defer 全屏 pass 无 `u_gltfPbr_uniform`，`gltfPbrHasFeature()` 不可用 | **阻断** | defer 无法按扩展门控 lobe | 逐像素透传低 32 位（bit19–26 覆盖 8 项），或按 `id` 查 per-material 表 | `s2/契约预留方案-defer与lobeGBuffer.md` §2.1.1 公共量、`s2/plans/P-00-Gbuffer.md` §5.2 | ✅ 契约已定 |
| D-07 | `gltfPbrIblIntensity` 借 `pbr.transmission.z` 槽位透传，实际影响**所有 lobe 的 IBL** | 中 | S3 给 defer 接 IBL 时若漏掉，全 lobe IBL 漂移；语义混淆 | 登记为公共量，建议独立槽 | `s2/契约预留方案-defer与lobeGBuffer.md` §2.1.1、`s2/plans/P-00-Gbuffer.md` §3.1 | ⬜ 待裁决 |
| D-08 | `volumeAtten` 无条件乘 `direct`（`gltfPBR.fs.wgsl:400`），forward 不透明材质也生效，与 `KHR_materials_volume` 应依附透射链的语义不符 | 中 | defer 是否透传 volume 参数无定论；规范偏离 | 二选一：修代码归为透射附属 → 不进 GBuffer；保持行为 → 透传 3 参数 | `s2/契约预留方案-defer与lobeGBuffer.md` §8 待确认、`s2/plans/P-00-Gbuffer.md` §3.1 | ⬜ 待用户裁决 |
| D-09 | `iridescenceTexture` / `iridescenceThicknessTexture` 与 `volume.thicknessTexture` 被 handler 解析，但**无 uniform 槽、纹理槽、UV、采样**；iridescence 厚度写死 `mix(min,max,0.5)` | 中 | 官方 Compare* 模型视觉无法复现；透传清单不完整 | 登记为缺口；补齐纹理链后重新登记透传项 | `s2/契约预留方案-defer与lobeGBuffer.md` §2.1.1 D | ⬜ S3/S5 补齐 |
| D-10 | lobe 参数复用关系未系统化（iorF0 被 specular/clearcoat/transmission 共用、specularWeight 兼作 f90 与 IBL 权重、volume 衰减同公式） | 低 | 若按「每 lobe 一套参数」编码，会把共享参数重复存几份，槽位浪费 | 补「共享 / 派生 / 独立」对照，按共享参数池设计 | `s2/契约预留方案-defer与lobeGBuffer.md` §2.1.1 B/C、`s2/plans/P-00-Gbuffer.md` §3.2 | ✅ 已补 |
| D-11 | WebGPU 预算未前置：`maxColorAttachmentBytesPerSample` 现申请 36B（规范默认 32），未评估扩展 lobe 后的上限与 `maxColorAttachments` | 中 | S3 加 target 时可能触发 validation error 才发现预算不足 | 写清默认 32 / 可申请至 128B / attachments 上限 8；新增 2 张后 68B / 6 attachments | `s2/plans/P-00-Gbuffer.md` §4 | ✅ 已补；待实测 |
| D-12 | 透明通道现状未考虑物理透明的 copy 需求：`gbuffers['color']` 既是 attachment 又要采样，且 render pass 内禁止 `copyTextureToTexture` | **阻断** | 「每物理透明前 copy」无法直接实现 | 三路径方案给 H1–H8 硬约束与 T1–T6 分步（拆 pass + ping-pong snapshot + 动态 bindGroup） | `透明三路径设计方案.md` §4–§6 | ✅ 方案已定；待实施 |
| D-13 | 覆盖率统计缺失：无「8 项覆盖 glTF 材质多少」的成文口径；落地覆盖远低于规划 | 低 | 对外声明无据，优先级判断失真 | 补 8/14≈57%（规划）、2/14≈14%（已提交）及口径说明 | `gltfPbr架构增补方案-20261207.md` §4 | ✅ 已补 |
| D-14 | 矩阵/编码层零回归保护：`**/*.test.ts` 对 pbr 编码 / acceptShadow / shadowKind **0 断言** | 中 | shadow 合并 / lobe 位域改造无自动兜底，位宽漂移不可见 | 新增 GBuffer 编解码契约单测 | `s2/plans/P-00-Gbuffer.md` §2.2 第 7 项 | ⬜ S3 补 |
| D-15 | shader 层 forward/defer 分裂：两个 G 函数并存（Q5/Q6 拍板）、defer 无 IBL / 无 lobe（`s2/plans/P-03-sheen.md` §12.2） | **阻断** | forward 与 defer 视觉不等价，官方 Compare* 在 defer 下无法复现 | S3 统一 forward/defer（含 IBL + Charlie sheen + 批 B lobe），有意偏离登记 | `s3/README.md`、`s2/契约预留方案-defer与lobeGBuffer.md` §3 | ⬜ S3 |
| D-16 | 关键设计文档状态分散：透射链路文档仍「待审核」、P 编号与 12-04 重排不一致、D1/D2/D4 编号重复 | 低 | 实施依据不唯一，易误用旧编号 | 新方案定稿取代，旧文档标「已被取代」保留留痕 | `透明三路径设计方案.md` §7、`透射链路改造思路-待审核.md` 头部 | ✅ 已处理 |
| D-17 | e2e 覆盖不足：8 项扩展只有 specular / clearcoat 2 项有 GPU 基线，sheen 已编码但未建用例（受 `AGENTS.md` §三.5 门槛约束） | 中 | 渲染改动缺回归保护，覆盖率声明失真 | 先人工复核 `examples/gltfPbr/`，再局部出基线；不批量 | `gltfPbr架构增补方案-20261207.md` §4、`AGENTS.md` §三.5 | ⬜ 待人工复核 |
| D-18 | P-01/02/03 已完成但无契约回填：uniform 布局 / 纹理 / LUT 的 defer 语义未冻结 | 中 | S3 接 defer 时须回头问作者，易返工 | 三个 plan 各补「契约预留回填」小节 | `s2/plans/P-01-specular.md` §10 / `s2/plans/P-02-clearcoat.md` §11 / `s2/plans/P-03-sheen.md` §13 | ✅ 已补 |

---

## 2. 缺陷分级汇总

| 严重度 | 数量 | 编号 | 处置原则 |
| --- | --- | --- | --- |
| **阻断** | 6 | D-01 / D-02 / D-04 / D-06 / D-12 / D-15 | 必须在 S3 实现前完成契约定稿，否则返工 |
| **中** | 10 | D-03 / D-05 / D-07 / D-08 / D-09 / D-11 / D-14 / D-17 / D-18 | 按阶段前置或随 S3/S4 收口 |
| **低** | 2 | D-10 / D-13 / D-16 | 已随本次文档补齐 |

---

## 3. 本次已落盘的处置

| 文档 | 覆盖缺陷 |
| --- | --- |
| `gltfPbr架构增补方案-20261207.md` | D-01 / D-03 / D-13 / D-17 |
| `s2/契约预留方案-defer与lobeGBuffer.md` | D-01 / D-04 / D-05 / D-06 / D-07 / D-08 / D-09 / D-10 / D-15 |
| `透明三路径设计方案.md` | D-02 / D-12 / D-16 |
| `s2/plans/P-00-Gbuffer.md` | D-04 / D-05 / D-06 / D-07 / D-08 / D-10 / D-11 / D-14 |
| `s1/rfc-gltf-pbr-v2-lighting.md` §7 | 冻结后修订总登记（全部） |
| `s2/plans/P-01-specular.md` §10 / `s2/plans/P-02-clearcoat.md` §11 / `s2/plans/P-03-sheen.md` §13 | D-18 |

---

## 4. 未决事项（按优先级）

| # | 事项 | 归属 | 影响 |
| --- | --- | --- | --- |
| 1 | `volume` 规范裁决（透射附属 vs 保持当前 direct 衰减） | 用户 / S3 前 | 决定 lobe 通道是否需要 volume 3 参数 |
| 2 | `adapter.limits.maxColorAttachmentBytesPerSample` 实测是否 ≥ 68B | S3 | 不满足则回退按 `id` 查表 |
| 3 | `gltfPbrIblIntensity` 是否独立槽 | 用户 / S3 | 影响所有 lobe IBL |
| 4 | lobe 参数精度（8bit vs f16）与方向量 octahedral 精度 | S3 | 影响槽位分配 |
| 5 | iridescence / volume 厚度纹理链补齐 | S3 / S5 | 官方 Compare* 视觉一致性 |
| 6 | sheen / iridescence / anisotropy / transmission / volume 的人工复核 + e2e 基线 | 用户 + S2 | 回归保护与覆盖率声明 |

---

## 5. 门禁与边界

- 本方案及关联文档**只改 `design/**/*.md`**；不改 `src/we`、不新增 / 更新 GPU 基线；按 `AGENTS.md` §三.1 走 `ci:no-e2e`。
- 上述缺陷处置中涉及 S1 冻结契约（feature 位表、bindgroup 布局、`materialKind` 3bit、像素容差、E4 边界、`rfc-04 §5.3`）的变更，统一走 RFC 修订并在 `s1/f2-review-record.md` §4 第 3 条登记。
- 新 S3 独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`；S2 不得并行改同一文件。
- 本方案**不新增方案编号层级**：P-00 为 S2 plans 下的前置项，S3 工作方案制定时直接消费，不另起 P 序列。
