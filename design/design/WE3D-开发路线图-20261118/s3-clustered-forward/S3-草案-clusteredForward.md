# S3 草案 · Clustered Forward 路径（方向指引）

> **状态**：草案；只定阶段方向，具体 cluster 网格、binding 与 shader 变体方案后定。
> **依据**：`./README.md`、`../gbuffer/README.md`、`../gbuffer/关于ClusteredForward的GBuffer扩展理解.md`。

---

## 1. 方向

- S2 先把 gltfPbr 所有 lobe 在 forward 路径做对；
- S3 直接继承同一组 WGSL lobe 纯函数，只把 `allLights` 改为 `clusterLightList`；
- 不在 S3 为 lobe 参数设计 GBuffer 透传。

## 2. 最小依赖

```text
color HDR + depth
cluster metadata / light list / light data storage buffers
material table + featureMask + texture presence flags
IBL / sheen LUT group3（沿用 forward 材质 shader）
```

## 3. 不做

- 不写 `lobePixel`；
- 不改 defer 全屏 pass；
- 不实现透明物理透射 snapshot（归 S4）；
- 不把 Clustered Forward 与 defer 同帧混用作为首版目标。

## 4. 验收方向

- forward / forward+ parity；
- 1024 光源场景性能对照；
- 三模式回归（forward / forward+ / MSAA）；
- 既有基线零漂移。
