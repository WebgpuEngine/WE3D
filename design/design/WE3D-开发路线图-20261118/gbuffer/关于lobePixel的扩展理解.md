# 关于 `lobePixel` 的扩展理解（方案 A / B 与多 lobe 容量）

> **定位**：本文件是 `./README.md` §4–§5 的理解性展开，不替代主方案的字段、精度与实施契约；若两者冲突，以 `./README.md` 为准。
> **目的**：解释为什么方案 B 更优、为什么纯 `materialID` 不成立、`lobePixel` 到底存什么，以及多 lobe 共存时如何扩容。

---

## 0. 结论摘要

1. **方案 A（GBuffer 全量透传）**：实现短、契约直接，但要把材质常量和逐像素派生量都塞进 MRT，预算到 68B / 6 attachments，打包复杂。
2. **方案 B（`storage buffer + materialID`）**：对 per-material 常量更优，但**不能单独成立**。
3. **可行形态是 B+**：
   ```text
   materialParams[materialID]  → per-material 常量
   lobePixel[pixel]            → per-pixel 派生量
   defer 全屏 pass             → merge 两者后做 lobe 聚合
   ```
4. **纯 materialID 不可行**：`ccNormal`、anisotropy frame、纹理采样后的 specular/sheen 结果都随像素变化，不能由材质 ID 恢复。
5. **多 lobe 共存会让 lobePixel 不够用**：常见组合一张 `rgba32uint` 够，满配组合需要两张或分档。

---

## 1. 数据分层：常量与派生量

### 1.1 per-material 常量（适合 storage buffer）

同一材质实例内，所有像素共享：

| 类别 | 参数 |
| --- | --- |
| 门控 | `featureMask` |
| specular / ior | `ior`、`iorF0`、`compatibilityMode`、`specularFactor`、`specularColorFactor` |
| iridescence | `factor`、`ior`、`thicknessMin`、`thicknessMax` |
| anisotropy | `strength`、`rotation` |
| clearcoat | `clearcoatFactor`、`clearcoatRoughness` 基础 factor |
| sheen | `sheenColorFactor`、`sheenRoughnessFactor` |
| 公共 | `gltfPbrIblIntensity` |
| volume | `thickness`、`attenuationDistance`、`attenuationColor` |

这些值由材质 uniform / handler 得到，**不依赖 UV、法线贴图或像素位置**，所以按 `materialID` 查表即可。

### 1.2 per-pixel 派生量（必须进 lobePixel）

同一材质内，每个像素都不同：

| lobe | 派生量 | 来源 |
| --- | --- | --- |
| specular | `specularTexture.a`、`specularColorTexture.rgb` | UV 采样 |
| clearcoat | `ccFactorTex.r`、`ccRoughnessTex.g`、`ccNormal` | 纹理采样 + 第二套法线 TBN |
| sheen | `sheenColorTexture.rgb`、`sheenRoughnessTexture.a` | UV 采样 |
| anisotropy | `anisotropyDir`、`tangent`、`bitangent`、`geometricNormal` | 纹理 + 顶点属性 + 几何 |
| iridescence | `factor.r`、`thickness.g`（未来补齐纹理链后） | UV 采样 |

---

## 2. 方案 A / B / B+

### 2.1 方案 A · GBuffer 全量透传

```text
lobe0/lobe1 = 材质常量 + 纹理采样结果 + featureMask + 方向量 + 派生量
```

| 项 | 表现 |
| --- | --- |
| 实现 | 最短，defer 直接读纹理 |
| 预算 | `2 × rgba32uint` = +32B，forward/defer 68B / 6 attachments |
| 精度 | 常量和派生量一起受 8bit / f16 打包限制 |
| 扩展 | 新 lobe 仍要抢槽位 |
| 定位 | 回退 / 对照方案 |

### 2.2 方案 B · 纯 `storage buffer + materialID`（不成立）

```text
lobeParams = materialTable[materialID]
```

问题：只有材质身份，没有像素身份。无法恢复：

- `ccNormal`；
- anisotropy frame；
- 纹理采样后的 specular / sheen；
- 当前像素的 UV / 法线贴图结果。

若强行恢复，defer 全屏 pass 必须重新绑定纹理、重新做 UV transform、重新采样、重新构造 TBN，等于把 forward shading 搬回 defer，成本更高。

### 2.3 方案 B+ · 推荐形态

```text
materialParams = materialTable[materialID_of_pixel_i]
pixelParams    = lobePixel[i]
finalParams    = merge(materialParams, pixelParams)
```

| 项 | 表现 |
| --- | --- |
| 材质常量 | storage buffer，f32 优先 |
| 逐像素派生量 | 最小 `lobePixel` GBuffer |
| 预算 | 常见组合 +16B；满配 +32B |
| 精度 | 常量不再被 8bit 量化；派生量按有界量 / 方向量压缩 |
| 定位 | S5 defer 兼容路径首选方向；S3 Clustered Forward 不使用 `lobePixel` |

---

## 3. `lobePixel` 的含义

`lobePixel` 不是“所有 lobe 参数”，而是：

> **defer 无法从 `materialID`、已有 `pbr/normal` GBuffer、depth 或简单公式重算出来的逐像素 lobe 派生量。**

### 3.1 不进 `lobePixel`

可以在 defer 重算或查表获得：

- `f90 = specularWeight`；
- `alphaT / alphaB`：由 roughness + anisotropyStrength 派生；
- `max3(sheenColor)`；
- `ccWeight`：由 `ccNormal · V` 与 factor 计算；
- `bitangent`：由 `cross(geometricNormal, tangent) × handedness` 得到；
- `geometricNormal`：可由 depth + invVP 重建；
- `ior` / `thicknessMin` / `specularColorFactor` 等材质常量。

### 3.2 进 `lobePixel`

必须逐像素保存：

- `specularTexture.a`；
- `specularColorTexture.rgb`；
- `clearcoatTexture.r` / `clearcoatRoughnessTexture.g` 采样结果；
- `ccNormal`；
- `sheenColorTexture.rgb` / `sheenRoughnessTexture.a`；
- `anisotropyDir`；
- 必要时 `tangent` / `geometricNormal` / handedness。

---

## 4. 多 lobe 组合容量

按 8bit 槽位估算。`1 × rgba32uint` = 16 个 8bit 槽。

### 4.1 各 lobe 的 slot 需求

| lobe | slot 内容 | 槽位 |
| --- | --- | ---: |
| specular | `specTex.a` + `specColorTex.rgb` | 4 |
| clearcoat | `ccTex.r` + `ccRoughTex.g` + `ccNormal` octahedral | 4 |
| sheen | `sheenColorTex.rgb` + `sheenRoughTex.a` | 4 |
| anisotropy lite | `anisotropyDir.rg` | 2 |
| anisotropy frame | `tangent` octa + `geometricNormal` octa + strength/handedness | 4~5 |
| iridescence texture | `factor.r` + `thickness.g` | 0~2 |

`transmission/volume` 当前走透明链，不计入不透明 defer 的 `lobePixel`。

### 4.2 常见组合

| 组合 | slot 数 | 1 × `rgba32uint` |
| --- | ---: | --- |
| base only | 0 | 够 |
| clearcoat only | 4 | 够 |
| sheen only | 4 | 够 |
| specular + ior | 4 | 够 |
| clearcoat + sheen | 8 | 够 |
| specular + clearcoat + sheen | 12 | 够 |
| anisotropy + clearcoat + sheen | 14~15 | 勉强够 |
| specular + anisotropy + clearcoat + sheen | 16~19 | 可能不够 |
| specular + iridescence + anisotropy + clearcoat + sheen | 18~21 | 不够，需两张 |

若改用 f16 存逐像素量，容量压力更大；因此逐像素量应优先用 8bit / octahedral 编码，材质常量才用 f32。

---

## 5. 推荐设计：两级 `lobePixel`

### 5.1 `lobePixel0`（常用，1 × `rgba32uint`）

固定槽位语义，不随组合改变含义：

```text
specularTexture.a          1
specularColorTexture.rgb   3
ccFactorTex.r              1
ccRoughnessTex.g           1
ccNormal octahedral        2
sheenColorTexture.rgb      3
sheenRoughnessTex.a        1
anisotropyDir              2
reserved                   2
```

覆盖常见组合。

### 5.2 `lobePixel1`（满配，按需 1 × `rgba32uint`）

```text
tangent octahedral         2
geometricNormal octahedral 2
anisotropy strength/hand   2
iridescence texture        2
f16 溢出 / 高精度预留      若干
reserved                   若干
```

### 5.3 预算

| 档位 | 附件 | 预算 |
| --- | --- | --- |
| 现状 | color + id + normal + pbr | 36B / 4 attachments |
| B+ 常见 | + `lobePixel0` | 52B / 5 attachments |
| B+ 满配 | + `lobePixel0` + `lobePixel1` | 68B / 6 attachments |

满配才达到方案 A 的预算，但材质常量仍在 storage buffer 中，精度与扩展性更好。

---

## 6. 设计约束

1. **固定槽位语义**：同一个槽位不能在不同组合下表示不同 lobe；未启用写默认值。
2. **featureMask 可达**：方案 B 下由 `materialID` 查表获得，不占 `lobePixel`。
3. **texture presence flags**：进材质表，用于判断是否需要消费 `lobePixel` 中对应纹理采样结果。
4. **slot 预算门禁**：对每种 `featureMask` 组合计算 slot 使用量，超过 `lobePixel` 容量时数据契约测试失败。
5. **id 映射**：`id` 当前是拾取 id，不保证等于 `materialId`；需建立 `id → materialId/materialInstanceId` 映射。
6. **per-object override**：若存在按对象覆盖材质参数，键应为 `materialInstanceId`，不是裸 `materialId`。

---

## 7. 与主方案的关系

- 主方案：`./README.md` §4–§5。
- 本文件：解释方案 A / B / B+ 的取舍、`lobePixel` 的含义、多 lobe 容量与分档建议。
- S5 defer 兼容路径的具体槽位、精度、binding 编号仍以 `./README.md` 和后续 S5 工作方案为准。
- Clustered Forward 对 GBuffer 的最小依赖与长期替代路线见 `./关于ClusteredForward的GBuffer扩展理解.md`。
