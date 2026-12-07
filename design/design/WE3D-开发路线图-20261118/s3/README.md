# S3 · deferRender 主线（P1，新增 2026-12-07）

> **状态**：待制定方案（阶段顺序已由 `22f984f` 落盘；本文件为占位与输入索引，尚非工作方案）。
> **目标**：让 defer 全屏光照 pass 真正消费 IBL 与 gltfPbr：给 `DeferDrawCommandGenerator` 增加 group3(IBL) bindGroup、扩展 GBuffer 编码（lobe 参数 / featureMask）、在 `deferRender.fs.wgsl` 接入 IBL + Charlie sheen + 批 B lobe，并完成 forward 与 defer 统一。
> **上位依据**：`../README.md` 阶段表、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S3 行、`../s1/rfc-gltf-pbr-v2-lighting.md` §7 架构增补登记。

## 现状与改造清单

- 引擎现状与三项必需改造：`../s2/plans/P-03-sheen.md` §12.2（defer 全屏 pass 无 group3、GBuffer 无 sheen/featureMask、`gltfPBR.fs.wgsl` 的 defer 分支只写 GBuffer）。
- `E_GBufferNames.pbr` 容量复核（`rgba32uint` / 128bit / 16 字段已满）、36B 预算、lobe 通道选项与全链路牵动清单：`../s2/契约预留方案-defer与lobeGBuffer.md` §1–§2。
- IBL / sheen LUT 归属决策：`../s2/plans/P-03-sheen.md` §12.1（保留 group3；迁移门禁须按 feature bit 而非贴图存在性）。

## 前置输入（S2 产出，均为文档级契约）

| 输入 | 内容 | 文档 |
| --- | --- | --- |
| 契约预留 | 8 项 lobe 字段清单 / 位宽 / 默认值 / 精度 / `featureMask` 可达性 / 读取契约；P-01/02/03 回填 | `../s2/契约预留方案-defer与lobeGBuffer.md` |
| 透明交接面 | 三路径表；透明 / 透射永远 forward 叠加；背景源取 defer 合成并 copy 回的 `gbuffers.color` | `../s2/透明三路径设计方案.md` §1、§4 H7 |
| 总方案 | 三问题处置 / 难度分级 / 覆盖率 / 阶段串接 | `../s2/gltfPbr架构增补方案-20261207.md` |

## 边界（沿用 `../s2/S2-工作方案.md` §三）

- S3 独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`；S2 不得并行改同一文件。
- 制定 S3 方案前须实测 `adapter.limits.maxColorAttachmentBytesPerSample`（`src/we/core/scene/scene.ts:473-479`），再定 lobe 通道格式。
- 涉及 S1 冻结契约的变更走 RFC 修订并登记（`../s1/f2-review-record.md` §4 第 3 条）；渲染结果变更按 `AGENTS.md` §三.3 用 GPU 硬件版局部更新受影响基线。
