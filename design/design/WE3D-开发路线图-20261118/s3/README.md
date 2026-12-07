# S3 · deferRender 主线（P1，新增 2026-12-07）

> **状态**：草案已登记（阶段顺序已由 `22f984f` 落盘；方向见下，具体方案待制定）。
> **目标**：让 defer 全屏光照 pass 真正消费 IBL 与 gltfPbr：给 `DeferDrawCommandGenerator` 增加 group3(IBL) bindGroup、扩展 GBuffer 编码（lobe 参数 / featureMask）、在 `deferRender.fs.wgsl` 接入 IBL + Charlie sheen + 批 B lobe，并完成 forward 与 defer 统一。
> **上位依据**：`../README.md` 阶段表、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S3 行、`../s1/rfc-gltf-pbr-v2-lighting.md` §7 架构增补登记。

## 本阶段草案

- [S3 草案 · deferRender 聚合 gltfPbr lobe](./S3-草案-deferRender-gltfPbr-lobe聚合.md)：方向指引；具体槽位 / 精度 / 实施步骤以后续 S3 工作方案为准。

## 前置顺序（必须先做）

- **GBuffer / lobe 参数方案必须前置**：方向选型（首选 `storage buffer + materialID`，回退为 GBuffer 全量透传）、字段清单、位宽、精度与写入 / 读取契约以 `../gbuffer/README.md` 为准；该方案未冻结前，不制定 S3 具体实施方案。
- **实现顺序按 GBuffer 方案 §7**：先做 A（shadow 合并）→ B（`lobe0/lobe1` target + 68B limit）→ C（几何 pass 写 lobe），再做 D（defer 接 group3(IBL) + lobe BRDF）与 E（三模式回归）。**defer lobe 聚合不得先于 GBuffer 落地。**

## 现状与改造清单

- 引擎现状与三项必需改造：`../s2/plans/P-03-sheen.md` §12.2（defer 全屏 pass 无 group3、GBuffer 无 sheen/featureMask、`gltfPBR.fs.wgsl` 的 defer 分支只写 GBuffer）。
- `E_GBufferNames.pbr` 容量复核（`rgba32uint` / 128bit / 16 字段已满）、36B 预算、lobe 通道选项与全链路牵动清单：`../gbuffer/README.md` §1–§2。
- IBL / sheen LUT 归属决策：`../s2/plans/P-03-sheen.md` §12.1（保留 group3；迁移门禁须按 feature bit 而非贴图存在性）。

## 前置输入（S2 产出，均为文档级契约）

| 输入 | 内容 | 文档 |
| --- | --- | --- |
| GBuffer 主题方案（**必做**） | 8 项 lobe 字段清单 / 位宽 / 默认值 / 精度 / `featureMask` 可达性 / 读取契约；P-01/02/03 回填；`shadow` 合并 / 5 项 lobe 透传 + sheen IBL / 新旧 GBuffer 构造 / 36→68B 预算；难度分级与覆盖率 | `../gbuffer/README.md` |
| 透明交接面 | 三路径表；透明 / 透射永远 forward 叠加；背景源取 defer 合成并 copy 回的 `gbuffers.color` | `../transparent/README.md` §1、§4 H7 |
| 缺陷登记 | GBuffer / defer 相关与透明 / 透射相关缺陷按主题分列 | `../gbuffer/README.md` §8、`../transparent/README.md` §8 |

## 边界（沿用 `../s2/S2-工作方案.md` §三）

- S3 独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`；S2 不得并行改同一文件。
- 制定 S3 方案前须实测 `adapter.limits.maxColorAttachmentBytesPerSample`（`src/we/core/scene/scene.ts:473-479`），再定 lobe 通道格式。
- 涉及 S1 冻结契约的变更走 RFC 修订并登记（`../s1/f2-review-record.md` §4 第 3 条）；渲染结果变更按 `AGENTS.md` §三.3 用 GPU 硬件版局部更新受影响基线。
