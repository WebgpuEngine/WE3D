# S3 · Clustered Forward 主线（P1，2026-12-07 重排）

> **状态**：方向草案已登记；本阶段不再是“性能主线 B”，而是 **gltfPbr forward 路径的自然继承**。
> **上位依据**：`../README.md` 阶段表、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S3 行、`../gbuffer/关于ClusteredForward的GBuffer扩展理解.md`。
> **前置**：S2 已在 forward 路径完成 gltfPbr 全 lobe 语义、官方 Compare 人工复核与 GPU 基线入库。

---

## 目标

在 S2 forward 已验证的 lobe 公式基础上，把光源访问从全局遍历替换为 cluster 局部列表：

```text
S2 forward:
  fragment → for light in allLights → shade(lobeParams)

S3 clustered forward:
  fragment → clusterLightList[pixelCluster] → shade(同一组 lobeParams)
```

本阶段**不重新定义 lobe 语义**，只替换光源访问方式。

## 核心交付

- cluster grid / AABB 或 tile-depth 分簇；
- per-cluster light index list、count / offset；
- 光源剔除 compute / CPU 上传流程；
- `gltfPbr forward+` shader 变体；
- material table / featureMask / texture presence flags 在 fragment 内可达；
- 与 S2 forward 的命名用例像素 parity；
- 1024 光源场景的帧时间对照报告；
- 单 cluster 光源上限与 overflow 策略。

## 与 GBuffer 的关系

- opaque forward+ 最小只需 `color + depth`；
- 不需要 `normal` / `pbr` / `lobePixel` GBuffer；
- `id` 仅拾取需要时保留；
- 透明物理透射的 snapshot 不属于本阶段，归 S4。

详见 `../gbuffer/关于ClusteredForward的GBuffer扩展理解.md`。

## 退出条件

- forward / forward+ 同场景、同光源、同 lobe 组合逐项等价；
- 既有 GPU 基线零漂移；
- 新增 cluster 相关单测 / e2e 通过；
- `npm run ci` 全绿。

## 边界

- 不改 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`，这些归 S5 defer 兼容补齐；
- 不改 S2 冻结的 feature 位表、互斥规则、lobe 层序与默认值；
- 不实现 A-Buffer / OIT（独立规划见 `../transparent/abuffer-oit-plan.md`）。
