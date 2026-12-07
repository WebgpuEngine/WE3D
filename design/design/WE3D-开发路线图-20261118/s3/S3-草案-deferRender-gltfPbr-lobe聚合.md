# S3 草案 · deferRender 聚合 gltfPbr lobe（方向指引）

> **状态**：草案（2026-12-07）；只定方向，不是实施细则。
> **目标**：让 `deferRender` 成为**不透明 gltfPbr 的 lobe 聚合终点**：几何 pass 只写 GBuffer，defer 全屏 pass 按 `featureMask` 统一计算 IBL + punctual 的各 lobe。
> **依据**：`./README.md`、`../s2/plans/P-00-Gbuffer.md`、`../s2/契约预留方案-defer与lobeGBuffer.md`、`../透明三路径设计方案.md`；lobe 层序参考 glTF-Sample-Renderer 1.1.0 `pbr.frag`。

---

## 1. 总体方向

- **GBuffer 驱动聚合**：基础量沿用 `pbr` / `normal`；lobe 参数按 P-00 的 `lobe0` / `lobe1` 透传；`featureMask` 必须在 defer 全屏 pass 可读。
- **默认底座**：P-00 已定稿的 `2 × rgba32uint` lobe 通道（forward/defer 68B / 6 attachments）；若实测 `adapter.limits.maxColorAttachmentBytesPerSample` 不支持 68B，再回退「按 `id` 查 per-material 参数表」。
- **forward / defer 统一**：lobe 数学共用同一组 WGSL 纯函数，defer 不另写一套公式；差异只在参数来源。

## 2. 范围

| 聚合进 defer | 暂不聚合 |
| --- | --- |
| base diffuse/specular、metal/dielectric、ior/specular、iridescence、anisotropy、clearcoat、sheen、emissive、unlit 早退 | transmission、volume |

- transmission / volume 第一版继续走透明 forward 叠加链；`volume` 是否作为透射附属由 S3 前规范裁决。
- 这不是照搬 glTF-Sample-Renderer 的 defer（官方无 defer）；只借鉴它的 **lobe 求值顺序与组合公式**。

## 3. 聚合契约（方向级）

defer 全屏 pass 固定层序：

```text
base = mix(dielectric, metal, metallic)
base = sheen + base * albedoSheenScaling
final = mix(base, clearcoat, clearcoatFactor * clearcoatFresnel)
final = emissive * (1 - clearcoatFactor * clearcoatFresnel) + final
```

- sheen 必须做能量削减；clearcoat 用 `mix` 覆盖而非相加；iridescence 在 Fresnel/F0 阶段接入；transmission 若未来接入，仍只削减 diffuse。
- `materialKind=0` 的 unlit 早退；AO / 阴影既有位置保持不变。
- 未启用 lobe 的数值路径必须与批次 2/3 一致（P-00 / 契约文档 C5）。

## 4. 关键改造方向

1. **GBuffer**：按 P-00 合并 `acceptShadow` + `shadowKind` 腾出 `lobeFlags`，新增 `lobe0/lobe1`；MSAAinfo 同步。
2. **几何 pass**：在纹理采样完成后写入采样结果（不传 UV / 纹理；defer 不重新采样材质纹理）。
3. **全屏 pass**：`DeferDrawCommandGenerator` 接 group3(IBL) 与 lobe 纹理 binding（binding 8 已被相机 uniform 占用，须顺延）；`deferRender.fs.wgsl` 按 `featureMask` 消费。
4. **资源**：IBL / prefiltered / DFG / sheen Charlie LUT 归属 group3；门控按 feature bit，不按贴图存在性。
5. **验证**：forward / defer / MSAA 三模式 parity；任何 `src/we` 改动提交前 `npm run ci`，渲染结果变更只局部更新受影响 GPU 基线。

## 5. 本阶段不做

- 不在本草案定槽位、位宽、精度或 binding 编号；以 P-00 §5 与 S3 后续方案为准。
- 不改 S1 冻结的 `materialKind` 3bit 语义。
- 不新建未经用户人工复核 `examples/gltfPbr/` 的 gltfPbr e2e 用例 / 基线。

## 6. 待定事项

沿用 P-00 §7：`volume` 裁决、68B 限制实测、`iorF0` / `iridescence.thickness` / `rotation` 精度、方向量 octahedral 精度、`gltfPbrIblIntensity` 是否独立槽。
