# S4 · 透明独立补齐（P1，2026-12-14 收口）

> **状态**：✅ **已收口**。S4 规划的能力已随 S2（T1/T2 + P-06/07/08）与 S3-5 落地并通过门禁；本阶段不再新增独立编码，只保留交付映射与遗留登记。
> **主题方案唯一入口**：`../transparent/README.md`（三路径 / 共享快照 / transmission / ior / volume 的最终口径）。本文件只登记阶段收口，不重复方案正文。
> **上位依据**：`../README.md` 阶段表、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S4 行、`../transparent/README.md`。
> **前置**：S2 forward 全 lobe 正确（全扩展已实现）+ S3 Clustered Forward 不透明 / 光照背景（S3-1~S3-5 已接通）——均已完成。

---

## 1. 收口结论

S4 最初按「逐物体 copy / ping-pong snapshot × 2 / `renderTransParentDC` 拆 pass / binding12-13 动态绑定 / shader 门控」六项（T1–T6）规划。2026-12-07 方案评审对齐 O3 `glTF-Sample-Renderer` 后，收敛为**每相机一张共享透射快照**（transparent 前一次 copy + mip 链，pass 不拆分），取消逐物体 copy 与 ping-pong。该收敛方案**没有单独立项实施**，而是随 S2 的透射扩展链与 S3 的附件消费者一并完成：

| S4 原交付项 | 实际落点 | 状态 |
| --- | --- | --- |
| T1 队列元数据（`entityUUID` / `needBackgroundCopy`） | 收敛为 `GltfPBRMaterial.requiresTransmissionBackdrop`（`transmissionFactor > 0`）由 draw 暴露需求，`renderManager` 按相机队列判定；不再需要队列元数据字段 | ✅ 由 S2 T1/T2 落地 |
| T2 ping-pong snapshot × 2 | 改为每相机 1 张共享 `transmissionBackdrop`（copy mip 0 + 逐级 mip），资源随 GBuffer 生命周期换代 | ✅ 由 S2 T1/T2 落地 |
| T3 `renderTransParentDC` 拆 pass 并插入 copy | 不拆 pass：copy/mip 在 `renderTransParentDC` 相机循环内、`beginRenderPass` 之前以同一 encoder 编码 | ✅ 由 S2 T1/T2 落地 |
| T4 binding12/13 动态绑定 snapshot | `GltfPBRMaterial` TT bind group 按相机 view 缓存，binding12 快照 view、binding13 filtering sampler、另加 viewport uniform | ✅ 由 S2 P-06（T3）落地 |
| T5 shader 门控与物理透明输出 | `gltfPBR.fs.wgsl` 用 IOR/thickness 投影取 UV、`textureSampleLevel` 按 roughness 取 LOD、volume 衰减，移除静态贴图 mix | ✅ 由 S2 P-06/P-07/P-08 落地 |
| T6 组合语义、人工复核、局部 GPU 基线 | `transmission × BLEND` 按覆盖率合成；CompareIor / CompareVolume 真机复核 + 局部基线；S3-5 六个全屏透明 / 透射 e2e | ✅ 由 S2 + S3-5 落地 |
| `transmission × BLEND` 优先级裁决 | 物理透射主导、alpha 作为 coverage 乘子：`coverage * C_surface + (1-coverage) * C_destination`（见 `../transparent/README.md` §1、§10 裁定） | ✅ 已裁定并落地 |
| `volume` 规范裁决 | 透射附属、不进 GBuffer：厚度图走线性 G + UV 变换，沿出射 ray 施加 Beer–Lambert 吸收 | ✅ 已裁定并由 P-08 落地 |

## 2. 验证证据（S2 / S3 已覆盖 S4 退出条件）

| 退出条件 | 证据 |
| --- | --- |
| 三路径与物理透明背景成立，无静态棋盘格冒充 | `transparent/README.md` §2.3 / §6.1；P-06 §7 官方资产记录（右球采样相机绘制棋格，保留球缘反射） |
| 背景随相机 / 不透明物体同步、共享快照每帧一次 copy | `GltfPBRTransmission.browser.test.ts`、`transmissionBackdrop.browser.test.ts`：移动背板当帧更新、多相机隔离、resize 换代、深度遮挡、MSAA resolve、defer 回写 |
| S3 路径透明 / 透射可用 | S3-5 实施记录：BLEND 与光学透射接通 HDR/depth/ID，6 个全屏 e2e 与 GPU 基线（`e2e-cases/clusteredForward/transmission_*` / `transparent_*`） |
| 既有 GPU 基线零改动 | S2 P-06/07/08 与 S3 各步均记录 `npm run ci` 全绿；P-08 记录 258 单测 / 106 浏览器 / 100 GPU e2e |
| 新增用例人工复核 + 局部基线 | CompareIor / CompareVolume 由用户指定转 e2e 并真机局部重建基线；S3-5 六个用例按用户要求拆分迁移 |

## 3. 遗留项（不阻塞本阶段收口）

- **H7 · defer 相机快照回写复核**：✅ 基础回写已由 **S5 步骤 2**（2026-12-14）完成——所有 defer 相机都把 `finalRender.color` 回写到本相机 `gbuffers.color`，非默认相机快照可用（3 e2e + browser test 验证）；完整 IBL/lobe parity 由 **S5 步骤 5**（600×600 真实 GPU 6/6 PASS + 5 e2e/局部基线）完成，S5-6 已复核 `npm run ci` 全绿与既有基线零漂移，待人工复核归档。
- **CompareTransmission 官方示例人工复核**：P-06 §7 记为「用户逐项人工复核待确认」。既有 `examples/gltfPbr/extensions/ext_transmission.html` 与浏览器数值验证已就绪；是否单独建 gltfPbr e2e / 基线由用户拍板（受 `AGENTS.md` §三.5 门槛约束）。S3-5 已在 clusteredForward 侧提供全屏透射 e2e 覆盖。
- **A-Buffer / OIT**：保持独立规划（`../transparent/abuffer-oit-plan.md`），不在 S4 范围。

## 4. 边界（维持不变）

- 透明链与 opaque 路径解耦：不关心 S2 forward 或 S3 clustered forward 谁提供背景，只依赖「transparent 开始时 `gbuffers.color` 已是正确不透明结果」。
- 不新增 pass 类别、不引入 A-Buffer、不改 S2 冻结的 feature 位表与互斥规则。
- 本收口不产生新的公共 API、不改既有 GPU 基线、不改渲染像素。
