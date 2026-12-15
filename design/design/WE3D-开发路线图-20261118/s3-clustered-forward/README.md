# S3 · Clustered Forward 主线（P1，2026-12-07 重排）

> **状态**：六步基础方案与首版范围已确认。S3 继承 S2 的 gltfPbr 着色语义，并新增独立的场景渲染模式。每步实施前单独细化。 [S3 基础方案](S3-基础方案.md)
> **上位依据**：`../README.md` 阶段表、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 S3 行、`../gbuffer/关于ClusteredForward的GBuffer扩展理解.md`。
> **前置**：S2 已在 forward 路径完成 gltfPbr 全 lobe 语义、官方 Compare 人工复核与 GPU 基线入库。

---

## 目标

首版覆盖 gltfPbr 和透视相机。在 S2 forward 已验证的 lobe 公式基础上，不透明通道改用 cluster 局部光源列表：

```text
S2 forward:
  fragment → for light in allLights → shade(lobeParams)

S3 clustered forward:
  fragment → clusterLightList[pixelCluster] → shade(同一组 lobeParams)
```

透明在第 5 步接入，沿用全灯遍历。

## 核心交付

- cluster grid / AABB 或 tile-depth 分簇；
- per-cluster light index list、count / offset；
- CPU 更新相机与灯光，GPU 默认建表并由片元查表，CPU 建表用于同场景对照；
- `gltfPbr forward+` shader 变体；
- fragment 复用现有材质 uniform、featureMask 与纹理存在标志。材质表按性能数据评估；
- 与 S2 forward 的命名用例像素 parity；
- 1024 光源场景的帧时间对照报告；
- 单 cluster 光源上限与 overflow 策略。

## 分步执行方案

- 步骤 1 · 独立模式与最小附件。 [执行方案](S3-步骤1-独立模式与最小附件.md)
- 步骤 2 · 分簇坐标与 CPU 参考。 [执行方案](S3-步骤2-分簇坐标与CPU参考.md)
- 步骤 3 · GPU 建表与分簇着色，纳入 CPU 建表对照。 [执行方案](S3-步骤3-GPU建表与分簇着色.md)
- 步骤 4 · 材质、IBL 与阴影。 [执行方案](S3-步骤4-材质IBL与阴影.md)
- 步骤 5 · 透明与附件消费者。 [执行方案](S3-步骤5-透明与附件消费者.md)
- 步骤 6 · 性能与最终验收。 [执行计划](S3-步骤6-性能与最终验收.md)
- 性能复核 · LittlestTokyo 分簇与延迟渲染对照（0 灯无灯可剔除的归因）。 [复核记录](S3-LittlestTokyo-分簇与延迟渲染对照复核.md)
- 人工验证。 [Clustered Forward 示例入口](../../../../examples/clusteredForward/index.html)

## 与 GBuffer 的关系

- 步骤 1 建立 S3 专用相机 GBuffer，由 HDR `color`、`depth` 和按需分配的 `r32uint id` 组成。 [步骤 1 执行方案](S3-步骤1-独立模式与最小附件.md)
- 步骤 5 的透明 pass 使用同一相机、同一帧 opaque 写入的 `color` 和 `depth`。光学透射另从 HDR `color` 生成背景快照。逐物体背景更新及透明队列重构归 S4。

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
