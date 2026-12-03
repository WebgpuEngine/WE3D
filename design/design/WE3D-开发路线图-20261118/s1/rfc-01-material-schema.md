# RFC-01 · glTF PBR v2 材质 schema、消费点与 feature mask（S1-A）

> **状态**：S1-A 已定稿；主 RFC 已于 2026-11-30 标记「已冻结」（F1/F2/F3 完成）。
> **范围**：`S1-工作方案.md` §二 S1-A 的 A1 / A2 / A3。**不改生产代码**，不切换默认材质。
> **出处缩写**：O1–O5 同 `S1-工作方案.md` §一；本册主要使用 O1（glTF 2.0.1 规范 / 规范源文件锚点）与 O2（KHR 扩展 README / JSON Schema）。本地一手资料见 `../gltf/manifest.json`（2026-11-30 复核；2026-12-03 由仓库内迁至项目根外）。
> **边界**：A1 = 材质 schema 与官方字段勾稽；A2 = 唯一消费点 `GltfMaterialParser` 契约；A3 = feature set / 64-bit mask / 变体 hash 输入。**变体矩阵、BRDF include、光源剔除、bindgroup、公共 API、基线策略分别归 S1-B/C/E，不在本册冻结。**

---

## 0. 冻结判据与术语

1. **官方判据优先**：凡涉及 glTF 字段语义、默认、范围、色彩空间、单位、扩展行为，以 O1/O2 为一手依据；legacy PBR 的现有行为**不是**验收口径。
2. **每条目可追溯**：本册 glTF 相关条目均有「官方出处」栏；无官方出处者为 0。项目内决策（诊断码、hash 算法、fallback）显式标「WE3D 决策」，不伪装成规范要求。
3. **术语**：

| 术语 | 定义 |
| --- | --- |
| `NormalizedMaterialDescription` | `GltfMaterialParser` 产出的规范化材质描述：可序列化 JSON、字段全展开、默认值显式写入、色彩空间/通道语义显式标注。 |
| `TextureRef` | 纹理引用：asset-local `index` + `texCoord` + 色彩空间/通道 + 采样器语义 + 可选 `KHR_texture_transform`。**不是** GPU `Texture` 对象。 |
| `FeatureSet` | 影响编译期代码路径的特征集合（纹理是否存在、扩展是否启用、alpha 模式、几何上下文等）；连续数值参数仍走 uniform，不进 feature bit。 |
| `FeatureMask` | `FeatureSet` 的 64-bit 无符号整数编码，JSON 规范形式为大写 16 位十六进制字符串。 |
| `legacy PBR` | 现有 `PBRMaterial` / `PBR.fs.wgsl` / `material.pbr.*` 5 别名 / `materialKind=1`；S1 冻结边界归 E4，本册只读、不改。 |

---

# A1 · 统一材质参数 schema

## 1.1 总契约

### 1.1.1 序列化形态

`NormalizedMaterialDescription` 的 JSON 形状在本册冻结；**P1 已拍板（2026-11-30）：TS 为源、JSON 后置生成；AI 提前维护 glTF 样本数据**。S6 编辑器 Inspector 以该 JSON 为反射来源（J6）。

```json
{
  "schemaVersion": "we3d.gltfPbr.v2",
  "source": { "materialIndex": 0, "name": "example" },
  "shadingModel": "pbr",
  "pbrMetallicRoughness": {
    "baseColorFactor": [1, 1, 1, 1],
    "baseColorTexture": null,
    "metallicFactor": 1,
    "metallicRoughnessTexture": null,
    "roughnessFactor": 1
  },
  "normalTexture": null,
  "occlusionTexture": null,
  "emissiveTexture": null,
  "emissiveFactor": [0, 0, 0],
  "alphaMode": "OPAQUE",
  "alphaCutoff": 0.5,
  "doubleSided": false,
  "vertexColor": { "enabled": false, "alphaWhenVec3": 1 },
  "extensions": {},
  "featureIds": [],
  "featureMask": "0x0000000000000000",
  "diagnostics": []
}
```

**冻结规则**

| # | 规则 | 官方出处 / 性质 |
| --- | --- | --- |
| S1 | 缺省字段必须补成上表默认值；`null` 表示「未提供该纹理」，不得省略键。 | O1 §3.9.2 / §3.9.6 / §5.19 |
| S2 | factor 一律线性乘数；texture 分量按字段规定解码/取通道后再与 factor 相乘。 | O1 §3.9.2 / [[metallic-roughness-material]] |
| S3 | 未提供纹理时，相应纹理分量恒为 `1.0`；不得用 `0` 代填。 | O1 §3.9.2 |
| S4 | sRGB 纹理必须在**线性过滤前**解码；RGB 与 alpha 的色彩空间按字段分别标注。 | O1 §3.9.2 / [[images]] |
| S5 | 图片内的 ICC / gamma / intent 等色彩信息一律忽略，有效 transfer function 由引用它的 glTF 对象定义；颜色 texture 的有效 gamut 为 BT.709。 | O1 §3.8 / [[images]] |
| S6 | 同一 texture 不应同时被不同 transfer function 的材质参数引用；解析器只告警，不擅自改格式。 | O1 §3.9 / [[materials]] |
| S7 | `COLOR_0` 是 base color 的**额外线性乘数**；`VEC3` 时 alpha 视为 `1.0`。它属于 primitive 上下文，不写进 `materials[]`，但写入本描述的 `vertexColor`。 | O1 §3.7.2（COLOR_n VEC3 alpha=1）/ §3.9.2 |
| S8 | `textureInfo.index` 必填；`texCoord` 默认 `0`，映射到 `TEXCOORD_n`；UV `(0,0)` 为图像左上角。sampler 未定义时 wrapS/wrapT 为 `REPEAT`，过滤为实现相关默认。 | O1 §5.29–5.30 / [[reference-textureinfo]]；O1 §3.8 / [[textures]] |
| S9 | `alphaMode` 仅 `OPAQUE` / `MASK` / `BLEND` 三种有冻结语义；未知字符串告警并回落 `OPAQUE`（WE3D 决策，非官方行为）。 | O1 §3.9.4 / [[alpha-coverage]] |
| S10 | 扩展块只在 `extensionsRequired`/`extensionsUsed` 校验通过后消费；未知扩展不写进描述，只生成诊断。 | O1 §3.12 / §5.17；D1 收口 |

### 1.1.2 `TextureRef` 统一形状

| 字段 | 类型 / 默认 | 含义 | 官方出处 |
| --- | --- | --- | --- |
| `index` | `number` / 无默认（必填） | asset-local texture 索引；解析层负责越界检查。 | O1 §5.29–5.30 |
| `texCoord` | `integer` / `0` | 选择 `TEXCOORD_n`；primitive 必须提供对应语义。 | O1 §3.9 / [[materials]]；O1 §5.29 |
| `channels` | 字符串 / 由字段决定 | 例如 `rgb-srgb + a-linear`、`gb-linear`、`r-linear`、`a-linear`；只列有效通道。 | O1 §3.9.2–3.9.3 |
| `colorSpace` | `srgb` / `linear` / 混合标记 | RGB 与 alpha 分别标注；禁止把 sRGB 颜色纹理按 linear 上传。 | O1 §3.9.2 / [[images]] |
| `sampler` | `{wrapS,wrapT,magFilter,minFilter}`，未定义项为 `null` | `null` 表示 glTF 未指定，按 O1 默认/实现相关处理。 | O1 §3.8 / [[textures]]、[[samplers]] |
| `transform` | `KHR_texture_transform` 块或 `null` | 挂在 textureInfo 上；`texCoord` 覆盖优先于 textureInfo 原值。 | O2 `KHR_texture_transform` |
| `sourceStatus` | `ok` / `missing-image` | `missing-image` 为告警并使用占位纹理（WE3D 决策）。 | O1 §3.8 / [[textures]]（实现注记允许占位/错误色） |

---

## 1.2 官方字段勾稽表（§5.19 的 11 个 Material 字段）

> 下表逐字段覆盖用户指定的 11 项：`pbrMetallicRoughness` 5 子字段 + `normalTexture` + `occlusionTexture` + `emissiveTexture` + `emissiveFactor` + `alphaMode` + `alphaCutoff` + `doubleSided`。**覆盖标准不是现有 `PBRMaterial` 参数，而是 O1 §5.19。**

| # | 官方字段 | 类型 / 默认 | 取值范围 | 色彩空间 / 单位 | 规范化落点与数值口径 | 官方出处 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `pbrMetallicRoughness.baseColorFactor` | `number[4]` / `[1,1,1,1]` | 每分量 `[0,1]` | 线性 RGB + 线性 alpha | `baseColor = factor ⊙ COLOR_0 ⊙ srgbDecode(baseColorTexture.rgb)`；alpha 用 factor.a × texture.a；不得预乘 alpha。 | O1 §3.9.2；§5.19.4；[[metallic-roughness-material]] |
| 2 | `pbrMetallicRoughness.baseColorTexture` | `textureInfo` / 无 | `index` 必填；`texCoord ≥ 0` | RGB sRGB，A linear；alpha 即 alpha coverage | 同字段 1；RGB 先 sRGB→linear 再线性过滤/相乘；A 不参与 sRGB 解码。 | O1 §3.9.2；§5.29–5.30 |
| 3 | `pbrMetallicRoughness.metallicFactor` | `number` / `1.0` | `[0,1]` | 线性、无量纲 | `metallic = metallicFactor × metallicRoughnessTexture.b`；无纹理时纹理分量 = 1。 | O1 §3.9.2；[[metallic-roughness-material]] |
| 4 | `pbrMetallicRoughness.metallicRoughnessTexture` | `textureInfo` / 无 | `index` 必填；`texCoord ≥ 0` | linear；G=roughness，B=metalness，R/A 忽略 | 同字段 3/5；不得按 sRGB 上传。 | O1 §3.9.2 |
| 5 | `pbrMetallicRoughness.roughnessFactor` | `number` / `1.0` | `[0,1]` | 线性、无量纲 | `roughness = roughnessFactor × metallicRoughnessTexture.g`；BRDF 中 `α = roughness²`。 | O1 §3.9.2；Appendix B.1/B.2 |
| 6 | `normalTexture` | `normalTextureInfo` / 无 | `index` 必填；`texCoord ≥ 0`；`scale` 默认 `1.0` | linear RGB；A 忽略；蓝通道 `(0.5,1]` | `n = normalize((rgb × 2 − 1) ⊙ vec3(scale,scale,1))`；无纹理时用几何法线。 | O1 §3.9.3；[[additional-textures-normal]]；§5.19 |
| 7 | `occlusionTexture` | `occlusionTextureInfo` / 无 | `index` 必填；`texCoord ≥ 0`；`strength` 默认 `1.0`，`[0,1]` | linear；仅 R 有效，GBA 忽略 | `ao = 1 + strength × (r − 1)`；只影响间接光，不影响直接光。 | O1 §3.9.3；[[additional-textures-occlusion]] |
| 8 | `emissiveTexture` | `textureInfo` / 无 | `index` 必填；`texCoord ≥ 0` | RGB sRGB→linear；A 忽略 | `emissive = emissiveFactor ⊙ srgbDecode(emissiveTexture.rgb)`；无纹理时纹理分量 = 1。 | O1 §3.9.3；[[emissive]] |
| 9 | `emissiveFactor` | `number[3]` / `[0,0,0]` | 每分量 `[0,1]` | 线性 RGB；发光亮度基准 `1 cd·m⁻²` | 同字段 8；全 0 关闭发光；不得直接加到显示像素值，需相机曝光等场景语义。 | O1 §3.9.3；[[emissive]] |
| 10 | `alphaMode` | enum / `"OPAQUE"` | `OPAQUE` / `MASK` / `BLEND` | alpha 来自 base color 第四分量 | `OPAQUE` 忽略 alpha；`MASK` 用 `alphaCutoff`；`BLEND` 用 over operator。 | O1 §3.9.4；[[alpha-coverage]] |
| 11 | `alphaCutoff` | `number` / `0.5` | schema `minimum 0`（无 maximum）；语义上 `>1` 时全透明 | 线性、无量纲 | **仅** `alphaMode=MASK` 生效：`alpha ≥ cutoff` 不透明，否则丢弃。 | O1 §3.9.4；§5.19 |
| 12 | `doubleSided` | `boolean` / `false` | `false` / `true` | — | `false` 背面剔除；`true` 关闭剔除且背面法线在光照前取反。 | O1 §3.9.5；[[double-sided]] |

> 表内第 1–5 行为 `pbrMetallicRoughness` 的 5 子字段；第 6–12 行为 Material 对象其余 7 字段，共 12 行逐项覆盖。工作方案写作「11 个 Material 字段」，按其括号枚举（5 + 4 + 3）实际为 12 项；本册按枚举全量覆盖，不遗漏。`pbrMetallicRoughness` 对象本身默认 `{}`（O1 §5.19）。

### 1.2.1 §3.9 数值口径勾稽（供 WGSL 实现核对，归 B3 落地）

| 口径 | 冻结公式 / 行为 | 官方出处 |
| --- | --- | --- |
| factor × texture 线性乘链 | `baseColor = factor ⊙ COLOR_0 ⊙ srgbDecode(tex.rgb)`；`metallic/roughness` 同理乘各自通道；缺省纹理分量 = 1。 | O1 §3.9.2 / [[metallic-roughness-material]] |
| 非导体 F0 | 固定 `0.04`；金属 F0 = baseColor；BRDF = `(1-metallic)·dielectric + metallic·metal`。 | O1 §3.9.2；Appendix B.1/B.2 |
| normal | `(rgb×2−1) ⊙ (scale,scale,1)` 后归一化；blue 不得 `≤ 0.5`。 | O1 §3.9.3 / [[additional-textures-normal]] |
| occlusion | `1 + strength·(r−1)`；只作用于间接光。 | O1 §3.9.3 / [[additional-textures-occlusion]] |
| emissive | RGB sRGB 解码后乘 factor；亮度单位 `cd·m⁻²`（1 nit 基准），相机曝光未定义。 | O1 §3.9.3 / [[emissive]] |
| alpha / 双面 | `MASK` cutoff 仅该模式生效；`BLEND` over；`doubleSided=true` 时背面法线光照前取反。 | O1 §3.9.4–3.9.5 |
| 纹理 UV / sampler | UV 原点左上；wrap/filter 按 sampler；未定义 sampler 时 wrap=`REPEAT`、过滤实现相关。 | O1 §3.8 / [[texture-data]]、[[textures]] |
| 色彩信息 | 图像内 ICC/gamma/intent 忽略；有效 transfer function 由引用对象定义。 | O1 §3.8 / [[images]] |
| 资源受限降级 | 纹理优先级 Normal > Occlusion > Emissive，从低到高丢弃。 | O1 §3.9 / [[texture-priority]] |

---

## 1.3 批 A 材质相关扩展在 schema 中的落点（详细语义归 D3）

| 扩展 | 落点 | 关键约束 | 官方出处 |
| --- | --- | --- | --- |
| `KHR_texture_transform` | `TextureRef.transform` | `offset=[0,0]`、`rotation=0`、`scale=[1,1]`；可选 `texCoord` 覆盖 textureInfo 值；矩阵顺序 `T·R·S`；值无界，需 `REPEAT` 或结果落在 `[0,1]`。 | O2 `KHR_texture_transform` |
| `KHR_materials_emissive_strength` | `extensions.KHR_materials_emissive_strength.emissiveStrength` | 默认 `1.0`，`minimum 0`，无单位乘数；单位仍为 cd·m⁻²；**不得与 `KHR_materials_unlit` 同用**。 | O2 `KHR_materials_emissive_strength` |
| `KHR_materials_unlit` | `shadingModel="unlit"` | 不新增属性、等价布尔开关；保留 `baseColor*` + `COLOR_0` + alpha coverage + `doubleSided`，忽略其余 PBR 属性；**不是**简单映射为旧 `ColorMaterial`。 | O2 `KHR_materials_unlit` |
| `KHR_lights_punctual` | 不进材质描述；进 `GltfSceneContext`（A2 / C1） | 三类光源 color/intensity/range/spot 语义在 C1 映射到 `st_light`。 | O2 `KHR_lights_punctual` |

---

## 1.4 批 B 扩展 + Archived 兼容块（A1 要求覆盖）

> 以下为方向文档 §四方向2 的批 B（9 项）与 Archived 历史兼容（1 项）。D2 第一期还包含 `dispersion` / `diffuse_transmission` / `retroreflection` / `scatter` 等待冻结项；本册只为它们**预留 feature 位**（见 A3），不在此冻结字段 schema，避免与 D2 重复拍板。

| 扩展 / 块 | 字段（默认 / 范围 / 色彩空间·通道） | 规范化语义 | 排除关系 | 官方出处 |
| --- | --- | --- | --- | --- |
| `KHR_materials_specular` | `specularFactor` `1.0 / [0,1] / linear`；`specularTexture` A / linear；`specularColorFactor` `[1,1,1] / 每分量 ≥0 / linear`；`specularColorTexture` RGB / sRGB→linear | `specular = factor × tex.a`；`specularColor = colorFactor ⊙ srgbDecode(tex.rgb)`；F0 与 IOR 组合后 clamp 到 1。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_specular` |
| `KHR_materials_ior` | `ior` `1.5 / {0} ∪ [1,∞) / 无量纲` | 替代 dielectric BRDF 固定 IOR=1.5；`ior=0` 为 spec-gloss 向后兼容模式（Fresnel=1，不可动态切换）。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_ior` |
| `KHR_materials_clearcoat` | `clearcoatFactor` `0 / [0,1] / linear R`；`clearcoatTexture` R；`clearcoatRoughnessFactor` `0 / [0,1] / linear G`；`clearcoatRoughnessTexture` G；`clearcoatNormalTexture` `normalTextureInfo` | `clearcoat = factor × tex.r`；`clearcoatRoughness = factor × tex.g`；factor=0 关闭整层；layer 覆盖在 base/emission 之上。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_clearcoat` |
| `KHR_materials_sheen` | `sheenColorFactor` `[0,0,0] / [0,1] / linear RGB`；`sheenColorTexture` RGB / sRGB→linear；`sheenRoughnessFactor` `0 / [0,1]`；`sheenRoughnessTexture` A / linear | `sheenColor = factor ⊙ srgbDecode(tex.rgb)`；`sheenRoughness = factor × tex.a`；factor=0 关闭整层；clearcoat 在 sheen 之上。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_sheen` |
| `KHR_materials_iridescence` | `iridescenceFactor` `0 / [0,1] / linear R`；`iridescenceTexture` R；`iridescenceIor` `1.3 / ≥1`；`iridescenceThicknessMinimum` `100 nm / ≥0`；`Maximum` `400 nm / ≥0`；`ThicknessTexture` G / linear | `iridescence = factor × tex.r`；`thickness = mix(min,max,tex.g)`；min 可大于 max；无厚度纹理时取 max。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_iridescence` |
| `KHR_materials_anisotropy` | `anisotropyStrength` `0 / [0,1]`；`anisotropyRotation` `0 / 弧度、无 schema 上下界`；`anisotropyTexture` RG=方向（linear `[-1,1]`）、B=强度（linear `[0,1]`） | 方向向量先按 RG×2−1 映射，再按 rotation 旋转；强度 = factor × tex.b；`α_t = mix(α,1,strength²)`，`α_b = α`。需要 NORMAL/TANGENT 或 base normal texture。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_anisotropy` |
| `KHR_materials_transmission` | `transmissionFactor` `0 / [0,1] / linear R`；`transmissionTexture` R / linear | 光学透射百分比；baseColor 作为透射 tint；`alphaMode` 仍是 alpha coverage，**不得**用它表达光学透明。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_transmission` |
| `KHR_materials_volume` | `thicknessFactor` `0 / [0,∞) / mesh 空间`；`thicknessTexture` G / linear `[0,1]`；`attenuationDistance` `+∞ / (0,∞) / world 空间`；`attenuationColor` `[1,1,1] / [0,1] / linear RGB` | 需与透射类扩展组合；非零 thickness 切换为体积边界（网格需闭合）；`doubleSided` 对体积边界无效果。JSON 无法表示 +∞：规范化用 `null` 表示。 | 不得与 `unlit` / `pbrSpecularGlossiness` 同用。 | O2 `KHR_materials_volume` |
| `Archived/KHR_materials_pbrSpecularGlossiness` | `diffuseFactor` `[1,1,1,1] / [0,1] / linear RGBA`；`diffuseTexture` RGB sRGB + A linear；`specularFactor` `[1,1,1] / [0,1] / linear RGB`；`glossinessFactor` `1 / [0,1]`；`specularGlossinessTexture` RGB sRGB + A linear glossiness | `c_diff = diffuse.rgb × (1−max(specular))`；`F0 = specular`；`α = (1−glossiness)²`；历史兼容，建议转 `KHR_materials_specular + KHR_materials_ior(0)`。 | 与批 B 多数扩展互斥；被 `KHR_materials_specular` 取代。 | O2 `Archived/KHR_materials_pbrSpecularGlossiness`、`KHR_materials_specular` |

**排除关系解析规则（WE3D 决策，待 P8 追认）**：同一 material 上出现互斥扩展时生成 `E_EXTENSION_CONFLICT`；若冲突扩展在 `extensionsRequired` → 拒载；仅 `extensionsUsed` → 告警并按顺序忽略低优先级项（`unlit` > `pbrSpecularGlossiness` > 批 B > 批 A），绝不静默错渲染。

---

## 1.5 示例

### 1.5.1 Default Material（官方缺省）

输入：mesh primitive 无 `material`。输出为**全默认** metallic-roughness 描述（不是旧 `ColorMaterial`）。

```json
{
  "schemaVersion": "we3d.gltfPbr.v2",
  "source": { "materialIndex": null, "name": "default-material" },
  "shadingModel": "pbr",
  "pbrMetallicRoughness": {
    "baseColorFactor": [1, 1, 1, 1],
    "baseColorTexture": null,
    "metallicFactor": 1,
    "metallicRoughnessTexture": null,
    "roughnessFactor": 1
  },
  "normalTexture": null,
  "occlusionTexture": null,
  "emissiveTexture": null,
  "emissiveFactor": [0, 0, 0],
  "alphaMode": "OPAQUE",
  "alphaCutoff": 0.5,
  "doubleSided": false,
  "vertexColor": { "enabled": false, "alphaWhenVec3": 1 },
  "extensions": {},
  "featureIds": [],
  "featureMask": "0x0000000000000000",
  "diagnostics": []
}
```

> 官方出处：O1 §3.9.6 / [[default-material]]（无 material 时使用全默认 material；除有光照外可能呈黑色）。

### 1.5.2 核心 MR + texture transform + clearcoat + emissive strength

**glTF 输入（节选）**

```json
{
  "materials": [
    {
      "name": "varnish",
      "pbrMetallicRoughness": {
        "baseColorTexture": {
          "index": 0,
          "texCoord": 1,
          "extensions": {
            "KHR_texture_transform": {
              "offset": [0, 0],
              "rotation": 0,
              "scale": [0.5, 0.5]
            }
          }
        },
        "metallicFactor": 0,
        "roughnessFactor": 0.4
      },
      "emissiveFactor": [0.1, 0.2, 0],
      "alphaMode": "MASK",
      "alphaCutoff": 0.25,
      "extensions": {
        "KHR_materials_clearcoat": {
          "clearcoatFactor": 1,
          "clearcoatRoughnessFactor": 0.1
        },
        "KHR_materials_emissive_strength": {
          "emissiveStrength": 2
        }
      }
    }
  ]
}
```

**规范化输出（节选，texture sampler 未显式给定的项写 `null`）**

```json
{
  "schemaVersion": "we3d.gltfPbr.v2",
  "source": { "materialIndex": 0, "name": "varnish" },
  "shadingModel": "pbr",
  "pbrMetallicRoughness": {
    "baseColorFactor": [1, 1, 1, 1],
    "baseColorTexture": {
      "index": 0,
      "texCoord": 1,
      "channels": "rgb-srgb+a-linear",
      "colorSpace": "mixed:srgb-rgb,linear-a",
      "sampler": { "wrapS": 10497, "wrapT": 10497, "magFilter": null, "minFilter": null },
      "transform": { "offset": [0, 0], "rotation": 0, "scale": [0.5, 0.5], "texCoordOverride": null },
      "sourceStatus": "ok"
    },
    "metallicFactor": 0,
    "metallicRoughnessTexture": null,
    "roughnessFactor": 0.4
  },
  "normalTexture": null,
  "occlusionTexture": null,
  "emissiveTexture": null,
  "emissiveFactor": [0.1, 0.2, 0],
  "alphaMode": "MASK",
  "alphaCutoff": 0.25,
  "doubleSided": false,
  "vertexColor": { "enabled": false, "alphaWhenVec3": 1 },
  "extensions": {
    "KHR_materials_clearcoat": {
      "clearcoatFactor": 1,
      "clearcoatTexture": null,
      "clearcoatRoughnessFactor": 0.1,
      "clearcoatRoughnessTexture": null,
      "clearcoatNormalTexture": null
    },
    "KHR_materials_emissive_strength": { "emissiveStrength": 2 }
  },
  "featureIds": [
    "core.baseColorTexture",
    "core.texCoord1Plus",
    "core.alphaMask",
    "ext.textureTransform",
    "ext.clearcoat",
    "ext.emissiveStrength"
  ],
  "featureMask": "0x0000000000130041",
  "diagnostics": []
}
```

> 出处：核心 MR / alpha 为 O1 §3.9.2、§3.9.4；texture transform 为 O2 `KHR_texture_transform`；clearcoat 为 O2 `KHR_materials_clearcoat`；emissive strength 为 O2 `KHR_materials_emissive_strength`。

---

## 1.6 A1 验收映射

| 验收项 | 落点 | 结论 |
| --- | --- | --- |
| 逐字段勾稽官方 §5.19 无遗漏 | §1.2 表（工作方案枚举 12 项） | ✅ 12 行逐项覆盖；11/12 计数口径已在表下说明，无遗漏 |
| 每字段默认值 / 范围 / 色彩空间 | §1.2、§1.4、§1.3 表 | ✅ |
| §3.9 数值口径全覆盖 | §1.2.1 | ✅ |
| 批 B 扩展进 schema | §1.4 | ✅ 9 项 + Archived 1 项 |
| 可 JSON 序列化（供 S6 反射） | §1.1.1、§1.5 | ✅ 形状冻结；P1 已拍板（TS 为源、JSON 后置生成） |

**P1 已拍板（2026-11-30）**：TS 为源、JSON 后置生成；AI 提前维护 glTF 样本数据。本册 JSON 形状不变。

---

# A2 · 唯一消费点 `GltfMaterialParser`

## 2.1 目标与边界

**唯一消费点定义**：所有 glTF 材质语义（核心 MR 字段、材质 `extensions`、textureInfo `extensions`、primitive 的 `COLOR_0`/morph/skin 上下文）必须经 `GltfMaterialParser` 进入 WE3D；`GltfPBRMaterial` 只读规范化描述，不读 `GLTF.IGLTF`。

| 角色 | 做什么 | 不做什么 |
| --- | --- | --- |
| `GltfDataAtTransform` | I/O + 双层视图：原始 JSON（`gltfJSON()`）+ `@gltf-transform/core` `Document`；注册 `ALL_EXTENSIONS` 供解析/依赖懒加载。 | 不解释材质语义、不创建材质、不读 `materials[].extensions` 业务含义。 |
| `GltfMaterialParser` | 唯一语义消费点：读 core material 字段与 `extensions`、textureInfo `extensions`、primitive 上下文；产出 `NormalizedMaterialDescription` + `FeatureSet` + diagnostics；执行扩展校验钩子。 | 不解码图片、不创建 GPUBuffer/Texture、不创建 `GltfPBRMaterial`。 |
| `GltfPBRMaterial`（S2） | 消费规范化描述，生成 group(2) uniform / 纹理表 / bindgroup 声明。 | 不回读 glTF JSON，不自行判扩展。 |
| `VariantResolver`（S1-B） | 消费 `featureMask` + `renderMode` + `lightingMode` 生成变体 key。 | 不重新解析材质。 |
| `DrawCommandGenerator` | 消费 `geo.*` feature 位做顶点属性反射与 morph/skin 路径；消费材质 group(2) 布局。 | 不判 glTF 扩展语义。 |

> 当前代码事实：`gltfMaterials.ts:265` 直接 `new PBRMaterial(inputPBRMaterial)`；`initCamerasForInstance()` 空实现（`gltf.ts:446`）；getter 返回裸 JSON（`gltfTransformLoaders.ts:168–208`）。这些是 A2 要替换的**消费路径**，本册不改代码。

## 2.2 输入 / 输出契约

```ts
type ParseInput = {
  gltf: GLTF.IGLTF;                 // 来自 GltfDataAtTransform.gltfJSON()
  materialIndex: number | null;     // null => Default Material
  primitive: {
    attributes: Record<string, number>;
    targets?: Array<Record<string, number>>;
    weights?: number[];
    skin?: number | null;
  };
  node?: { camera?: number | null };
  extensionRegistry: ExtensionHandlerRegistry; // 每个 KHR 一个 handler
  support: ExtensionSupportSet;     // support/used/required 判定结果（D1 提供）
};

type ParseResult = {
  description: NormalizedMaterialDescription; // §1 的 JSON 形状
  features: FeatureSet;                       // §3 的 featureIds + mask
  diagnostics: Diagnostic[];                  // 见 §2.4
};
```

**错误语义**：

- `error` → 抛 `GltfParseError`，携带 `diagnostics`，加载中止；
- `warn` → 写入 `diagnostics` 并继续，必须在日志/调试面板可见，不得静默；
- `info` → 记录降级/占位行为。

`Diagnostic` 形状：`{ severity, code, path, message, fallback }`。

## 2.3 数据流图

```mermaid
flowchart LR
  A[glTF JSON / GLB] --> B[GltfDataAtTransform\nI/O + 双层视图]
  B --> C[ExtensionValidator\n§5.17 required⊆used / 支持集]
  C -->|error| X[拒载 GltfParseError]
  C -->|pass/warn| D[GltfMaterialParser\n唯一语义消费点]
  P[primitive: COLOR_0 / targets / JOINTS_n] --> D
  D --> E[NormalizedMaterialDescription\n§1 JSON]
  D --> F[FeatureSet + 64bit FeatureMask\n§3]
  D --> G[Diagnostic[]]
  E --> H[GltfPBRMaterial S2\ngroup2 uniform / texture table]
  F --> I[VariantResolver S1-B\nrenderMode × mask × lightingMode]
  F --> J[DrawCommandGenerator\ngeo.* 反射 / morph / skin]
  K[camera / KHR_lights_punctual] --> L[SceneContextLoader\nC1 消费 st_light]
  D -.不处理.-> K
```

## 2.4 核心规范消费路径（**不是 KHR 扩展**）

| 核心特性 | 消费路径 | 规范化输出 | 官方出处 |
| --- | --- | --- | --- |
| Default Material | `materialIndex === null` → 全默认描述；不是旧 `ColorMaterial`。 | `description` 全默认，`features=[]`。 | O1 §3.9.6 / [[default-material]] |
| `COLOR_0` | primitive 属性 → `vertexColor.enabled`；`VEC3` 时 `alphaWhenVec3=1`；作为 base color 额外线性乘数。 | `core.vertexColor` bit。 | O1 §3.9.2 / §3.7.2 |
| Morph targets | `primitive.targets` + `weights` → `geo.morphPosition/Normal/Tangent`；公式 `A'_i = A_i + Σ ΔA·W`；`TANGENT` delta 用 `VEC3`，不改 w 分量。由 DCG `#reflection morphTarget` 消费。 | `geo.morph*` bits + 顶点上下文。 | O1 §3.7.2.2 / [[morph-targets]]、[[morph-targets-storage]]、[[morph-targets-usage]] |
| JOINTS/WEIGHTS | `JOINTS_n`/`WEIGHTS_n` 成对出现；`n>0` 置 `geo.skinJoints1Plus`。由 DCG skin 反射路径消费。 | `geo.skinJoints0/1Plus` bits。 | O1 §3.7.2.1 / [[skins]]、[[skinned-mesh-primitive-attributes]] |
| Cameras | `cameras[]` + node.camera → `scene.camera`，由 `GLTFModel.initCamerasForInstance()` / 场景加载器消费。**不占批 A 扩展位**。 | `scene.camera` bit + camera 参数。 | O1 §3.10 / [[cameras]] |
| `extensionsRequired` / `extensionsUsed` | asset 顶层校验：`required ⊆ used` 必须成立；required 未支持 → 拒载；used 未知 → warn+忽略。各层 `extensions` 均可挂扩展。 | `ExtensionValidator` 结果 + diagnostics。 | O1 §3.12 / §5.17 / [[specifying-extensions]] |
| `KHR_lights_punctual` | asset 顶层 `extensions` → `SceneContextLoader` → C1 `st_light`；**不进材质 extensions**。 | `ext.lightsPunctual` bit（场景级）。 | O2 `KHR_lights_punctual` |

## 2.5 扩展校验与诊断码（D1 在此挂接；最终口径归 D1/P8）

| code | severity | 触发条件 | fallback / 动作 |
| --- | --- | --- | --- |
| `E_SCHEMA_INVALID` | error | 必填字段缺失、类型/数组长度错误、texture index 越界。 | reject-load。 |
| `E_REQUIRED_NOT_IN_USED` | error | `extensionsRequired ⊄ extensionsUsed`。 | reject-load（O1 §5.17 MUST）。 |
| `E_REQUIRED_UNSUPPORTED` | error | required 扩展不在 `support` 集合。 | reject-load（O1 §3.12 / §3.2 SHOULD NOT be loaded；P8 已拍板 2026-11-30）。 |
| `W_UNKNOWN_USED_EXTENSION` | warn | used 中有未知扩展且非 required。 | ignore-extension，记录 path。 |
| `W_CUSTOM_ALPHA_MODE` | warn | `alphaMode` 非三种已知值。 | use-default OPAQUE（WE3D 决策）。 |
| `W_MISSING_IMAGE_SOURCE` | warn | texture 有效但 `source` 未定义。 | use-placeholder（mag/error color，WE3D 决策；O1 §3.8 允许实现注记）。 |
| `E_EXTENSION_CONFLICT` | error / warn | 互斥扩展同现（unlit/spec-gloss/批 B）。 | required → reject；used → 按 §1.4 顺序忽略低优先级项。 |
| `W_TEXTURE_DROP` | warn | 资源受限需丢弃纹理。 | 按 O1 优先级 Emissive → Occlusion → Normal 丢弃。 |
| `W_OPENPBR_IGNORED` | warn | 出现 OpenPBR 命名空间扩展（S1/S2 零实现）。 | ignore-extension；若 required 则走 `E_REQUIRED_UNSUPPORTED`。 |

**硬约束**：不得出现「未声明 diagnostics 却改变像素」的路径；任何降级都必须能在 `description.diagnostics` 中追溯。

## 2.6 消费边界补充

1. **textureInfo 层**：`KHR_texture_transform` 必须挂在 `TextureRef.transform`，不可写到 material 顶层 `extensions`（O2 `KHR_texture_transform`）。
2. **unlit 层**：`shadingModel="unlit"` 时只保留 baseColor/COLOR_0/alpha/doubleSided 语义；`emissive_strength` 与批 B lobe 位全部清空（O2 `KHR_materials_unlit`、`KHR_materials_emissive_strength`）。
3. **handler 注册**：每个扩展一个 `ExtensionHandler`，入口统一为 `read(material, ctx) → {block, features, diagnostics}`；新增扩展只允许增加 handler + feature 位，不允许新增第二条消费路径。
4. **legacy 隔离**：旧 `initMaterials()` / `PBRMaterial` 路径保持只读冻结（E4）；新路径不复用其参数结构作为 schema 源。

## 2.7 A2 验收映射

| 验收项 | 落点 | 结论 |
| --- | --- | --- |
| 谁读 `materials[].extensions`、产出什么、谁消费 | §2.1 / §2.3 | ✅ `GltfMaterialParser` 唯一入口，消费方明确 |
| Default material / cameras / morph / JOINTS 语义与官方一致 | §2.4 | ✅ 逐条列官方出处，且明确非 KHR 扩展 |
| `extensionsRequired` 校验挂在此处 | §2.5 | ✅ 错误码与拒载/告警路径冻结（P8 最终追认） |
| 与 `gltfTransformLoaders.ts` 边界清晰 | §2.1 | ✅ I/O 与语义消费分离 |

---

# A3 · Feature set 与 feature mask 编码

## 3.1 原则

1. **编译期 vs uniform**：只有「是否存在某段代码路径」进入 feature bit（纹理存在、扩展启用、alpha 模式、几何上下文）；连续数值（factor、roughness、ior、strength）留在 uniform/纹理。
2. **命名空间**：`core.*`（O1 核心）、`ext.*`（O2 扩展）、`geo.*`（核心几何上下文）、`light.*` / `shadow.*` / `ibl.*` / `blend.*`（引擎渲染能力）、`openpbr.*`（预留、零实现）。
3. **位不可复用**：已分配位冻结；废弃只能标记 tombstone，不能挪作他用。
4. **64-bit**：JSON 用大写 16 位 hex（如 `0x0000000000130041`）；TS 侧用 `bigint`；WGSL 不直接消费 mask，只消费预处理后的特化代码。

## 3.2 64-bit 位分配表

| 位 | featureId | 类别 / 批次 | 含义 | 状态 / 官方出处 |
| --- | --- | --- | --- | --- |
| 0 | `core.baseColorTexture` | core / A1 | baseColorTexture 存在 | O1 §3.9.2 |
| 1 | `core.metallicRoughnessTexture` | core / A1 | metallicRoughnessTexture 存在 | O1 §3.9.2 |
| 2 | `core.normalTexture` | core / A1 | normalTexture 存在 | O1 §3.9.3 |
| 3 | `core.occlusionTexture` | core / A1 | occlusionTexture 存在 | O1 §3.9.3 |
| 4 | `core.emissiveTexture` | core / A1 | emissiveTexture 存在 | O1 §3.9.3 |
| 5 | `core.vertexColor` | core / A2 | primitive 有 `COLOR_0` | O1 §3.9.2 |
| 6 | `core.alphaMask` | core / A1 | `alphaMode=MASK` | O1 §3.9.4 |
| 7 | `core.alphaBlend` | core / A1 | `alphaMode=BLEND` | O1 §3.9.4 |
| 8 | `core.doubleSided` | core / A1 | `doubleSided=true` | O1 §3.9.5 |
| 9 | `core.texCoord1Plus` | core / A1 | 任一 TextureRef 使用 `TEXCOORD_1+` | O1 §3.9 / §5.29 |
| 10–15 | — | core 预留 | 未来核心材质位 | 冻结保留 |
| 16 | `ext.textureTransform` | KHR / 批 A | textureInfo 有 `KHR_texture_transform` | O2 `KHR_texture_transform` |
| 17 | `ext.emissiveStrength` | KHR / 批 A | emissive strength 生效 | O2 `KHR_materials_emissive_strength` |
| 18 | `ext.unlit` | KHR / 批 A | unlit shading model | O2 `KHR_materials_unlit` |
| 19 | `ext.anisotropy` | KHR / 批 B | 各向异性 lobe | O2 `KHR_materials_anisotropy` |
| 20 | `ext.clearcoat` | KHR / 批 B | clearcoat layer | O2 `KHR_materials_clearcoat` |
| 21 | `ext.sheen` | KHR / 批 B | sheen layer | O2 `KHR_materials_sheen` |
| 22 | `ext.iridescence` | KHR / 批 B | thin-film iridescence | O2 `KHR_materials_iridescence` |
| 23 | `ext.specular` | KHR / 批 B | specular / specularColor | O2 `KHR_materials_specular` |
| 24 | `ext.ior` | KHR / 批 B | 非默认 IOR（含 ior=0 兼容模式） | O2 `KHR_materials_ior` |
| 25 | `ext.transmission` | KHR / 批 B | 光学透射 | O2 `KHR_materials_transmission` |
| 26 | `ext.volume` | KHR / 批 B | 体积边界 | O2 `KHR_materials_volume` |
| 27 | `ext.pbrSpecularGlossiness` | Archived / 批 B | 历史 spec-gloss 兼容 | O2 `Archived/KHR_materials_pbrSpecularGlossiness` |
| 28 | `ext.dispersion` | KHR / D2 待取舍 | 预留位，本册不定义 schema | O2 `KHR_materials_dispersion`（本地快照存在） |
| 29 | `ext.diffuseTransmission` | KHR / D2 待取舍 | 预留位 | O2 `KHR_materials_diffuse_transmission` |
| 30 | `ext.retroreflection` | KHR / D2 待取舍 | 预留位 | O2 `KHR_materials_retroreflection` |
| 31 | `ext.variants` | KHR / 批 C | 结构特性，非材质 lobe | O2 `KHR_materials_variants` |
| 32 | `geo.morphPosition` | core / A2 | morph POSITION | O1 §3.7.2.2 |
| 33 | `geo.morphNormal` | core / A2 | morph NORMAL（VEC3） | O1 §3.7.2.2 |
| 34 | `geo.morphTangent` | core / A2 | morph TANGENT（VEC3，不改 w） | O1 §3.7.2.2 |
| 35 | `geo.skinJoints0` | core / A2 | JOINTS_0 + WEIGHTS_0 | O1 §3.7.2.1 |
| 36 | `geo.skinJoints1Plus` | core / A2 | JOINTS_1+ | O1 §3.7.2.1 |
| 37 | `scene.camera` | core / A2 | node.camera 存在 | O1 §3.10 |
| 38 | `ext.lightsPunctual` | KHR / 场景 | punctual lights（场景级，非材质） | O2 `KHR_lights_punctual` |
| 39 | `scene.shadowReceiver` | 引擎 | 材质接收阴影 | WE3D 决策（C3 细化） |
| 40 | `light.directional` | 引擎 | 场景含方向光 | WE3D 决策（C1 细化） |
| 41 | `light.point` | 引擎 | 场景含点光 | WE3D 决策（C1 细化） |
| 42 | `light.spot` | 引擎 | 场景含聚光 | WE3D 决策（C1 细化） |
| 43 | `shadow.pcss` | 引擎 | PCSS 路径 | WE3D 决策（C3 细化） |
| 44 | `ibl.enabled` | 引擎 | group(3) IBL 生效 | WE3D 决策（E1 细化） |
| 45 | `blend.overOperator` | core / A1 | BLEND 的 over 合成路径 | O1 §3.9.4 |
| 46 | `blend.alphaToCoverage` | 引擎 | MASK 的 Alpha-to-Coverage 实现选项 | O1 §3.9.4（MAY） |
| 47 | `ext.scatter` | KHR / D2 待更新 | 预留位；本地 O2 快照无该扩展 | O2 在线 main 曾列；工作方案 D2 标「在线来源、本地待更新」 |
| 48–55 | `openpbr.*` | OpenPBR 预留 | **仅命名空间注册位，零实现**；S1/S2 解析器永不置位 | 方向文档 §九.3 / 工作方案 P6 |
| 56–63 | — | 引擎/未来预留 | 含 bit63；禁止作为已实现 feature 使用 | WE3D 决策 |

**互斥与清位规则（WE3D 决策，依据 O2 各 README 的 Exclusions）**

- `ext.unlit` 置位时：bits 1–4、17、19–27、29–30、47 必须清 0；保留 bit0（baseColor）、bit5（vertexColor）、bit6/7/8（alpha/doubleSided）。
- `ext.pbrSpecularGlossiness` 置位时：bits 19–26、28–30、47 清 0；与 `unlit` 互斥。
- `ext.volume` 置位而无透射类扩展时：只置位并告警，不推断透射（O2 `KHR_materials_volume` 依赖）。
- `openpbr.*` 位在 S1/S2 恒为 0；出现 OpenPBR 扩展按 §2.5 告警/拒载。

## 3.3 规范化编码与确定性 hash

1. `featureIds` 按字典序排序、去重；每个 id 必须存在于注册表且唯一对应一个 bit。
2. `mask = OR(1n << BigInt(bitOf(id)))`；JSON 输出 `0x` + 16 位大写 hex（不足左补 0）。
3. 变体 hash 输入字符串冻结为：

   ```text
   we3d.gltfPbr.v2|<renderMode>|<maskHex>|<lightingMode>
   ```

4. hash 算法冻结为 **FNV-1a 64-bit**（WE3D 决策，供 B1 直接复用）：

   ```text
   h = 0xcbf29ce484222325
   for byte b in UTF8(input):
       h = (h XOR b) × 0x100000001b3  (mod 2^64)
   variantHash = 16 位大写 hex(h)
   ```

5. 变体身份由三元组 `(renderMode, featureMask, lightingMode)` 唯一确定；`variantHash` 仅用于短 key / 日志 / 缓存索引，**hash 碰撞不得合并变体**，必须回查三元组（B2 细化）。
6. `lightingMode` 取值最终由 **F2 拍板冻结**为 `{forward, defer}`（2026-11-30，见 `f2-review-record.md` 追加 1）；A3 原写「由 C1 冻结」，但 C1 仅统一光源语义、未重新定义该轴，故以 F2 结论为准。

## 3.4 与 SHR / `#` 指令机制的接口（细节归 B4）

- 现有 `ShaderRegister.formatShaderOfRenderMode()` 仅展开 `#renderMode`，不支持 feature bit；A3 冻结的 mask 是 B1/B4 实现**编译期特化**的权威输入，不在本册改 SHR。
- **行尾（勘误 2026-11-30）**：`splitByLine()` 实际为 `code.split(/\r?\n/)`（`shaderRegister.ts:332-334`），LF/CRLF 双兼容；`.gitattributes` 已统一 LF。`shader-register-mechanism.md` §5.4/§8 旧写 `code.split('\r\n')` 且要求 CRLF（方向文档 §8.8 提示属实），该文档已于 2026-11-30 一并更新；结论以 RFC-02 §B4 为准：**运行时不依赖 CRLF**。
- feature 特化应在 `#weStart` / `#renderMode` 展开前后形成确定性阶段：同一 mask 必须产出同一份 WGSL 文本；不得依赖对象创建顺序或 Map 插入顺序。
- `materialKind=1` 是 legacy 冻结值；新材质族靠 `variant key` 分支，不新增 `materialKind`（P4 / C4 已于 2026-11-30 拍板「复用 1」，见 `f2-review-record.md` §1）。

## 3.5 A3 验收映射

| 验收项 | 落点 | 结论 |
| --- | --- | --- |
| 每 feature 唯一 mask 位 | §3.2 表 | ✅ 位 0–46 逐项唯一；保留区显式标注 |
| mask 可确定性 hash 成变体 key | §3.3 | ✅ FNV-1a 64 + 三元组身份，B1 直接复用 |
| OpenPBR 位预留但零实现 | §3.2 bits 48–55 / §3.4 | ✅ 仅命名空间位，解析器恒不清/置 |

---

# 4. S1-A 汇总

## 4.1 本册冻结项

| 项 | 冻结内容 | 供谁消费 |
| --- | --- | --- |
| A1 | §1 的 `NormalizedMaterialDescription` JSON 形状、11 字段勾稽、§3.9 数值口径、批 B + Archived schema | S2 `GltfPBRMaterial`、S6 Inspector、B3 BRDF 核对 |
| A2 | §2 的唯一消费点、输入/输出、诊断码、核心规范路径 | S2 实现、D1 扩展校验、C1 光源 |
| A3 | §3 的 64-bit 位表、互斥清位规则、hex + FNV-1a hash | B1 变体 key、B2 矩阵、B4 SHR 复核 |

## 4.2 与后续组的接口（不越界）

| 后续项 | 从本册取得的输入 | 本册不替它决定 |
| --- | --- | --- |
| B1 变体 key | `featureMask`、`variantHash` 输入格式 | 最终 key 字符串编码 |
| B2 变体矩阵 | 64-bit 位表、批 A/B/C 边界 | 组合阈值、fallback、LRU 交互 |
| B3 BRDF include | §1.2.1 数值口径 | include 文件划分、Appendix B 勾稽表 |
| C1/C3/C4 | `light.*`、`shadow.*`、`scene.shadowReceiver` 位 | light 语义、PCSS 档位、materialKind 分配 |
| D1/D3/D5 | 诊断码钩子、批 A schema 落点、alpha/doubleSided 数值口径 | required 最终降级口径、批 A 详细验收、管线契约 |
| E1/E2/E3/E4 | 描述 JSON、feature 位、legacy 隔离边界 | bindgroup 布局、公共 API、基线容差、冻结白名单 |

## 4.3 待决项标记（F2 已于 2026-11-30 全部拍板）

| # | 本册状态（已拍板） | 影响面 |
| --- | --- | --- |
| P1 | ✅ TS 为源、JSON 后置生成；AI 提前维护 glTF 样本数据；JSON 形状不变 | 只影响 S2/S6 生成方式，不影响描述内容 |
| P4 | ✅ `materialKind` 不在 A3 分配；C4 已拍板新族复用 1 | 新族不靠 kind 分支 |
| P6 | ✅ OpenPBR 位已预留、零实现 | 不得提前实现 |
| P7 | ✅ core 特性与 KHR 扩展分表；批 A = 4 项 KHR | S2 实施边界 |
| P8 | 诊断码已冻结；required 拒载 / used 告警为建议 | F2 拍板后 D1 收口，若偏离官方须记理由 |
