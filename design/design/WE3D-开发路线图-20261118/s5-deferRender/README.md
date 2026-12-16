# S5 · deferRender 兼容补齐（P1，2026-12-14 工作方案定稿）

> **状态**：工作方案已定稿、六项方向裁决已于 2026-12-14 由用户逐项拍板冻结（见 [S5 工作方案](./S5-工作方案.md) §2）；数字步骤 1–6 已落地并收口（2026-12-16）。D8 anisotropy / iridescence 经 octahedral 解码符号修正后 9 探针 9/9 PASS，人工复核通过，已建 2 e2e + 局部 GPU 基线；D9/D10/D11 已执行。本阶段从原 S3 后移，定位由“主实现路径”改为「与已验证 forward / forward+ 等价的兼容路径」。
> **阶段口径**：`22f984f` 曾把 defer 提前为 S3，现已被 2026-12-07 二次调整取代；阶段顺序以 `../README.md` 为准。
> **目标**：让已有 defer 全屏光照 pass 消费 IBL 与 gltfPbr，但不再承担定义 lobe 语义的职责；transmission / volume 继续走 S4 透明链。
> **上位依据**：`../README.md` 阶段表、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S5 行、`../gbuffer/README.md`、`../s4-transparent/README.md`。

---

## 本阶段文档

- [S5 工作方案](./S5-工作方案.md)：现状缺口、方向裁决（D1–D6）、分步实施（数字步骤 1–6）、门禁与交付物；**实施入口**。
- [S5 步骤 1 · shadow 合并（后补方案）](./S5-步骤1-shadow合并.md)：已落地；位契约、逐文件改动、CPU 端为何不改、验证记录。
- [S5 步骤 2 · 非默认相机 defer 回写](./S5-步骤2-非默认相机defer回写.md)：✅ 已落地（2026-12-14，代码 + browser test + 双相机示例 + 3 e2e/基线，`npm run ci` 116 GPU e2e 全绿）；S4 H7 收口。
- [S5 步骤 3 · B+ 资源与 RPD](./S5-步骤3-B+资源与RPD.md)：已落地（2026-12-14）；material storage buffer + 映射、lobePixel0 target/52B、defer bindings/layout、slot 预算门禁、GPU map 读回；主验证手段为 console 自检示例。
- [S5 步骤 4 · 几何 pass 写 lobe](./S5-步骤4-几何pass写lobe.md)：已落地（2026-12-14）；采样后派生量写入 lobePixel0 固定槽 + lobeFlags、octahedral 编解码；console 自检示例（4 用例解码逐槽对照，真实 GPU 4/4 PASS）。
- [S5 步骤 5 · defer 全屏接 IBL + lobe BRDF](./S5-步骤5-defer接IBL与lobe-BRDF.md)：✅ 已落地（2026-12-15；共享 `gltfPbrLight` 解耦 uniform、defer 消费 material table + lobePixel0 + group3 IBL、全精度 NdotV 修复；600×600 真实 GPU parity 6/6 PASS，5 e2e/局部 GPU 基线已建）；步骤 6 已收口、人工复核通过。
- [S5 步骤 6 · 三模式回归与收口](./S5-步骤6-三模式回归与收口.md)：✅ 已收口（2026-12-16）；D8 两项经 octahedral 解码符号修正后 9 探针 9/9 PASS（maxΔ=0.0006 / 0.0015），人工复核通过并已建 2 e2e + 局部基线；D10 双示例已落地；`lobePixel1` 通道契约已确认为确定方案并落地。
- [S5 步骤 6 · D8 parity 偏离记录](./S5-步骤6-D8-parity偏离记录.md)：保留 anisotropy / iridescence 的 forward↔defer 双画布对比渲染、初测失败数值与复核入口；修复后已建 e2e / 局部基线，既有基线零改动。
- [S5 步骤 6 · D8 后续数据契约修复方案](./S5-步骤6-D8后续-anisotropy-iridescence数据契约修复方案.md)：已实施扩展 `lobePixel1` 为 `rgba32uint` 承载 anisotropy frame/strength，不新增 `lobePixel2`；iridescence 已按 [专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md) 修复并建基线。
- [S5 草案 · deferRender 聚合 gltfPbr lobe](./S5-草案-deferRender-gltfPbr-lobe聚合.md)：方向指引；具体槽位 / 精度以 GBuffer 方案与 S5 工作方案为准。

## 前置顺序（必须先做）

1. **S2**：forward 路径完成 gltfPbr 全 lobe、官方 Compare 复核与 GPU 基线入库；
2. **S3**：Clustered Forward 继承 forward，成为性能主路径；
3. **S4**：透明独立补齐，三路径 / copy / snapshot 链稳定；
4. **S5**：才回补 defer，使 defer 与 S2/S3 语义等价。

- GBuffer / lobe 参数方案是 **defer 兼容投影**，见 `../gbuffer/README.md`；其字段清单与方向选型（首选 `storage buffer + materialID`，回退为 GBuffer 全量透传）在 S5 开工前冻结即可，不再阻塞 S3/S4。
- 实现顺序按 [S5 工作方案](./S5-工作方案.md) §3 的数字步骤 1→2→3→4→5→6：1 shadow 合并 → 2 非默认相机 defer 回写（原 H7）→ 3 B+ 资源 / 参数表 / 通道 → 4 几何 pass 写 lobe → 5 defer 接 group3(IBL) + lobe BRDF → 6 三模式回归。

## 现状与改造清单

- 引擎现状与三项必需改造：`../s2/plans/P-03-sheen.md` §12.2（defer 全屏 pass 无 group3、GBuffer 无 sheen / featureMask、`gltfPBR.fs.wgsl` 的 defer 分支只写 GBuffer）。
- `E_GBufferNames.pbr` 容量复核（`rgba32uint` / 128bit / 16 字段已满）、36B 预算、lobe 通道选项与全链路牵动清单：`../gbuffer/README.md` §1–§2。
- IBL / sheen LUT 归属决策：`../s2/plans/P-03-sheen.md` §12.1。

## 前置输入

| 输入 | 内容 | 文档 |
| --- | --- | --- |
| forward 语义基准 | S2 已验证的 lobe 公式 / 默认值 / 层序 / 互斥 / feature 位表 | `../s2/S2-工作方案.md`、`../s1/rfc-gltf-pbr-v2-lighting.md` |
| Clustered Forward 主路径 | S3 已验证的材质表 / 纹理采样 / cluster light list | `../s3-clustered-forward/README.md`、`../gbuffer/关于ClusteredForward的GBuffer扩展理解.md` |
| 透明交接面 | 透明 / 透射永远 forward 叠加；背景源取 defer 合成并 copy 回的 `gbuffers.color` | `../transparent/README.md` §1、§4 H7 |
| GBuffer 兼容方案 | 8 项 lobe 字段清单 / 位宽 / 精度 / `featureMask` 可达性；`shadow` 合并 / 5 项 lobe 透传 / 36→68B 预算 | `../gbuffer/README.md` |
| 缺陷登记 | GBuffer / defer 相关与透明 / 透射相关缺陷按主题分列 | `../gbuffer/README.md` §8、`../transparent/README.md` §8 |

## 边界

- S5 独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`；S2/S3/S4 不得并行改这三处。
- defer 只做兼容 / 性能可选路径，不改变 S2 已冻结的 lobe 语义。
- 涉及 S1 冻结契约的变更走 RFC 修订并登记（`../s1/f2-review-record.md` §4 第 3 条）；渲染结果变更按 `AGENTS.md` §三.3 用 GPU 硬件版局部更新受影响基线。
