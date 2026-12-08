# S4 · 透明独立补齐（P1，2026-12-07 重排）

> **状态**：方向草案已登记；主题方案唯一入口为 `../transparent/README.md`。
> **上位依据**：`../README.md` 阶段表、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S4 行、`../transparent/README.md`。
> **前置**：S2 forward 全 lobe 正确 + S3 Clustered Forward 提供稳定的不透明 / 光照背景。

---

## 目标

把 alpha coverage 与物理透射（BTDF / transmission / ior / volume）从“散落在材质实现中”收敛为独立透明链：

- 三条路径：不透明 / alpha 透明 / 物理透明；
- alpha 与物理透明共用 `RC[transparent]`，按距离远→近；
- 每个物理透明物体渲染前 copy 当前 `gbuffers.color`；
- 背景必须是真实不透明场景，不用静态贴图。

## 核心交付

- T1 队列元数据（`entityUUID` / `needBackgroundCopy`）；
- T2 ping-pong snapshot × 2；
- T3 `renderTransParentDC` 拆 pass 并插入 copy；
- T4 binding12/13 动态绑定 snapshot；
- T5 shader 门控与物理透明输出；
- T6 组合语义、人工复核、局部 GPU 基线；
- `transmission × BLEND` 优先级裁决；
- `volume` 规范裁决（是否只依附透射链）。

## 与 GBuffer / Clustered Forward 的关系

- 透明链与 opaque 路径解耦：不关心 S2 forward 或 S3 clustered forward 谁提供不透明背景；
- 只依赖「transparent 开始时 `gbuffers.color` 已是正确不透明结果」；
- defer 兼容路径（S5）完成后，复核 H7：defer 合成结果已 copy 回 `gbuffers.color`。

## 退出条件

- `CompareIor` / `CompareTransmission` / `CompareVolume` 与 alpha `BLEND` 混排场景成立；
- 背景随相机 / 前面透明层同步，无静态棋盘格冒充；
- 既有 GPU 基线零改动，新增用例先人工复核 `examples/gltfPbr/`；
- `npm run e2e-index`、`npm run test:e2e`（或 `npm run ci`）全绿。

## 边界

- A-Buffer / OIT 保持独立规划：`../transparent/abuffer-oit-plan.md`；
- 不在本阶段定义 defer 的 lobe GBuffer 兼容方案；
- 不改 S2 冻结的 feature 位表与互斥规则。
