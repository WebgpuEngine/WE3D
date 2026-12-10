# P-07 · KHR_materials_ior 执行方案

> 2026-12-10 复核后重建。原方案引用的是 P-06 落地前的透射、清漆和 uniform 状态。§2–§3 记录 `6c652d2` 的原实现和对应方案。用户已要求按方案实现，实施与验证记录见 §6。 [WGSL 编码硬性流程](../WGSL编码硬性流程.md)

## 1. 规范与参考实现

| 来源 | 复核范围 |
| --- | --- |
| O2 | 本地 `glTF-main.zip` 快照 `f6925ecaa292418b810369de31949e898e81a467`。IOR README 及 schema 定义默认值、互斥与兼容模式。F0 公式位于非规范性 Implementation 段。透明、着色和清漆的组合约束按各扩展复核。 [IOR](https://github.com/KhronosGroup/glTF/blob/f6925ecaa292418b810369de31949e898e81a467/extensions/2.0/Khronos/KHR_materials_ior/README.md) · [specular](https://github.com/KhronosGroup/glTF/blob/f6925ecaa292418b810369de31949e898e81a467/extensions/2.0/Khronos/KHR_materials_specular/README.md) · [transmission](https://github.com/KhronosGroup/glTF/blob/f6925ecaa292418b810369de31949e898e81a467/extensions/2.0/Khronos/KHR_materials_transmission/README.md) · [volume](https://github.com/KhronosGroup/glTF/blob/f6925ecaa292418b810369de31949e898e81a467/extensions/2.0/Khronos/KHR_materials_volume/README.md) · [clearcoat](https://github.com/KhronosGroup/glTF/blob/f6925ecaa292418b810369de31949e898e81a467/extensions/2.0/Khronos/KHR_materials_clearcoat/README.md) |
| O3 | 本地 `../gltf/glTF-Sample-Renderer/glTF-Sample-Renderer-1.1.0/source/Renderer/shaders/`。以 `pbr.frag`、`material_info.glsl`、`brdf.glsl`、`ibl.glsl`、`functions.glsl`、`punctual.glsl` 对照常规路径。 |
| O4 | 本地 `../gltf/glTF-Sample-Viewer/glTF-Sample-Viewer-1.0.10/source/Renderer/shaders/`。`material_info.glsl:332,353–359` 复核清漆和介电 F0，`punctual.glsl:128–141` 复核折射与模型缩放。 |
| O5 | 项目中的 GLB 和 O5 本地 ZIP 快照 `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea` 内的同名 GLB 字节一致。截图由 Babylon.js Sandbox 生成，供人工定性对照。 [CompareIor.glb](../../../../../public/models/gltf/base/extensions/CompareIor/CompareIor.glb) · [官方截图](../../../../../public/models/gltf/base/extensions/CompareIor/screenshot/screenshot_Large.jpg) |

## 2. 原理与数据流

### 2.1 字段和分支

- `KHR_materials_ior.ior` 是无量纲标量，字段或扩展缺席时采用 1.5。合法输入为 0 或 ≥1。扩展与 `KHR_materials_unlit`、`KHR_materials_pbrSpecularGlossiness` 互斥。当前 handler 对非零且小于 1 的数值告警并回退 1.5。
- JSON 值 0 永久进入兼容模式。O2 要求有效 IOR 为 +∞，IOR 的 Fresnel 恒为 1，各材质特性都消费 +∞ 语义。与 specular 同用时，还须保留 O2 specular 转换规则和 P-01 D4 约定的附加反射调制，见 §2.3。将来若支持 IOR 动画，初始值为 0 时忽略属性更新，动画采样值必须 ≥1。
- 常规有限 IOR 进入基础介电反射、P-06 的 BTDF Fresnel、正厚度折射及透射粗糙度。清漆按 P-02 已落地的 O3 口径单独算 Fresnel。IOR 扩展自身的采样次数为 0。 [P-01 specular](P-01-specular.md) · [P-02 clearcoat](P-02-clearcoat.md) · [P-06 transmission](P-06-transmission.md) · [P-08 volume](P-08-volume.md)

### 2.2 公式链

```text
Schlick(f0, f90, x) = f0 + (f90 − f0) * (1 − clamp(x, 0, 1))⁵
compat             = (JSON ior == 0)
F0ior              = compat ? 1 : ((ior − 1) / (ior + 1))²
eta                = compat ? 0 : 1 / ior
s                  = compat ? 1 : clamp(2 * ior − 2, 0, 1)

r    = clamp(roughnessFactor * MR.g, 0, 1)     # 线性感知粗糙度，缺图乘 1
α    = r²                                     # GGX
m    = clamp(metallicFactor * MR.b, 0, 1)
t    = clamp(transmissionFactor * Tx.r, 0, 1) # 线性透射系数，仍独立执行 alpha coverage
F0b  = min(F0ior * specularColorFactor * SpecColorLinear.rgb, 1)
w    = specularFactor * Spec.a               # specular 缺席时 F0b=F0ior，w=1
Fd   = Schlick(F0b * w, w, clamp(dot(V, H), 0, 1))  # 常规路径及 compat 的 specular 调制
Fm   = Schlick(baseColor, 1, clamp(dot(V, H), 0, 1))
Fcc  = Schlick(F0ior, 1, max(dot(Ncc, V), 0))  # P-02 / O3，自身法线，清漆权重为 factor * Fcc

ab     = GGX_DFG(clamp(NdotV, 0, 1), r).rg
kS     = F0b + (max(1 − r, F0b) − F0b) * (1 − NdotV)⁵
FssEss = w * (kS * ab.x + ab.y)
Ems    = 1 − ab.x − ab.y
Favg   = w * (F0b + (1 − F0b) / 21)
Fibl   = FssEss + Ems * FssEss * Favg / max(1 − Favg * Ems, 1e−5)
       # compat 且无 specular 时，直接取 Fd=Fibl=1

αBTDF = α * s
ray   = thickness > 0 ? normalize(refract(−V, N, eta)) * thickness * modelScale : (0, 0, 0)
exit  = worldPosition + ray
lod   = clamp(log2(snapshotWidth) * r * s, 0, mipCount − 1)
Avol  = pow(attenuationColor, length(ray) / attenuationDistance)
S_tx  = F0_tx * ab.x + F90_tx * ab.y
T_env = (1 − S_tx) * sample(snapshot, project(exit), lod) * Avol * baseColor
D_env = mix(ambientDiffuse, T_env, t)
       # 拟定透射端点见 §2.3。compat 时跳过 T_env，D_env 取 ambientDiffuse。
```

| 环节 | 坐标、采样和输出 |
| --- | --- |
| 材质取样 | glTF UV 原点在左上。每张有效纹理各取一次，按各自的 `texCoord` 与 T·R·S，未声明 UV 索引为 0。MR 使用线性 G/B，透射使用线性 R，baseColor 和 specularColor 的 RGB 经 sRGB 解码，specular 的 A 线性。 |
| 反射 | 世界空间单位 `N/V/L/H`。每盏灯计算一次 D·Vis，介电以 `Fd` 合成，金属以 `Fm` 合成，再按 `m` 混合。IBL 基础层在 `(NdotV,r)` 取一次 DFG，沿反射方向取一次 PMREM，LOD 用 `r · (mipCount−1)`。如启用 P-05，D·Vis 与 PMREM 方向可来自各向异性分支，IOR 仍提供独立的介电 Fresnel。 |
| 出射点与衰减 | 厚度使用 mesh 局部长度。模型矩阵前三列 xyz 的长度组成 `modelScale`，分量乘积后射线和衰减距离在世界空间。薄面用当前片元坐标。正厚度出射点经 VP 投影，WebGPU viewport UV 为 `(0.5+0.5*ndc.x,0.5−0.5*ndc.y)`，按当前 viewport 和快照尺寸得到 UV。无吸收时 `Avol=1`。 |
| 透射 | 环境背景取样一次，共用同一点的 DFG。背景 BTDF 内层使用 `S_tx`，外层再以 `Fibl` 混合 `D_env` 和环境镜面。直接灯使用出射点到光源的单位方向，镜像该方向后与 V 求半角，计算一次 `(1−Ftx)*D*Vis`，按 `t` 混入介电漫反射，再按基础介电 Fresnel 分配能量。金属贡献独立。 |
| 退化与门控 | 正常 IOR 的折射入参范围 `0<eta≤1`。零厚度或折射向量长度平方 ≤`1e-12` 时 ray 为零。clip.w ≤`1e-5` 时使用当前片元，viewport 内半像素限界。当前透射 GGX 的 α 下界 `1e-4`、Vis 分母下界 `1e-6`，DFG 多散射分母下界 `1e-5`。IOR/specular、transmission、volume、clearcoat 分别由各自 feature 和实际因子门控，见 §3。 |

### 2.3 差异、拟定口径及范围

| 项 | 参考与证据 | 执行口径 |
| --- | --- | --- |
| 兼容模式 | O3 `getIorInfo` 用 0 计算出 F0=1，却仍把 0 送入 `1/ior` 和粗糙度缩放。WE3D 已在 `hasTransmission` 时强制基础介电 Fresnel=1、跳过背景和直接透射。缺少 transmission 时，直接光可经 specular 缩放或薄膜替换得到随角度变化的权重，IBL 仍经 LUT 与薄膜。 | 把兼容条件从 transmission 提升为材质级。直接和 IBL 统一取 IOR 基础 Fresnel=1，在 specular 存在时继续执行 P-01 的附加调制。清漆 Fresnel 已为 1。拟对介电薄膜跳过 Fresnel 替换，对兼容态 BTDF 保留当前的归零规则。`eta=0`、`s=1` 为 +∞ 的数学契约，兼容态无需发射实际透射射线。金属反射及金属薄膜继续按原有路径计算。 |
| 兼容态与 specular | O2 IOR 的兼容条款要求 Fresnel 恒 1，交互条款另规定 specular 调制。O2 specular 的 Conversions 明确用 `ior=0` 使旧材质的反射受 specularColor 控制，并说明该转换与 volume 不兼容。P-01 D4 已按该转换实现。现有 `hasTransmission` 强制最终介电权重为 1，非透射路径保留调制。 | 拟按 P-01 D4 固定 IOR 基础 Fresnel，保留显式 specular 的 Schlick 端点 `min(specularColor,1)*w` 与 `w` 及现有 IBL 积分。无 specular 时，直接/IBL 的介电权重明确为 1。把 BTDF 跳过与附加反射调制分开。兼容态叠加薄膜或透射的组合规则须在编码前确认。 |
| 有限 IOR 与 specular 透射 | O3 的基础直接光用 `F0b*w, f90_dielectric=w`，BTDF 和背景 LUT 调用传 `F0b, materialInfo.f90=1`。WE3D 当前内层透射用 `F0b,w`。O2 IOR/specular 的交互条文要求透射反射比例受缩放后的两个端点影响。 | 拟使常规组合中的 `F0_tx=F0b*w`、`F90_tx=w`，两个透射入口共用。该项有意偏离 O3；`w=1` 时三个口径一致。P-01 已有的着色介电漫反射合成差异仍按 P-01 跟踪。 |
| 清漆 | O2 clearcoat 基础描述为独立的 1.5，Discussion 分开计算两层。O3/O4 从基础材质的原始 IOR 推清漆 F0。现有 WGSL 已随 P-02 实现后者。 | 沿用 P-02 D1 的 O3 口径，清漆使用原始 IOR 的 F0，独立于 specular 颜色/强度。用带清漆的对照验证数值，CompareIor 两球的清漆权重均为 0。 |
| 数值与空间 | WGSL 保留 O3 等价公式及项目 P-06 的低粗糙度和视口边界保护。`ior=1` 时 `s=0`，背景取 LOD 0，GGX 的数值下限仍生效。JSON 中有限且超出 f32 上限的 IOR 写入 uniform 会成为 Inf，当前比式可能变为 Inf/Inf。 | 保留原有正常域写法，拟在现有 uniform 写入点把极大有限值饱和到最大有限 f32，维持 JSON 0 的独立兼容标志。保留 P-06 的 GGX 保护和 WebGPU 快照处理。WE3D 以出射点重算透射灯的距离和 spot 衰减，O3 透射用入射点的 lightIntensity，沿用项目的 P-06 光照口径。 |
| P-08 边界 | 当前有效厚度只读因子，通用 volume 厚度纹理尚未接入。现有体积衰减把距离比钳到 1，O2 的 Beer–Lambert 距离比可超过 1。 | P-08 处理厚度纹理和衰减，P-07 验证传给这条链的 IOR。当前资产无厚度图且衰减颜色为白，两处差异均无法由它暴露。 |

## 3. GLSL → WGSL 对照

以下 WE3D 行号以 `6c652d2` 为准，FS 指 `src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`。

| O3 GLSL | WE3D 现状与拟写位置 | 对照结果 |
| --- | --- | --- |
| `pbr.frag:58–74`、`material_info.glsl:399–404` 默认 1.5、0.04、w=1、f90=1，IOR 宏覆盖 F0 和 IOR | parser 写 `ext.ior`，FS 252、267–276 以 bit 23 或 bit 24 进入 IOR/specular 通路，`gltfPbrIorToF0` 显式识别兼容位 | 有限正常域等价。扩展缺席的 transmission 仍得到默认 IOR，compat 及 f32 边界见 §2.3。 |
| `material_info.glsl:279–292` 两张贴图以 A 和 RGB 调制，F0 先限到 1，再应用 w | FS 632–650 各采样一次，`gltfPbrSpecularF0Base` 与 FS 272–275 | 通道、色彩空间、UV 及权重顺序见 §2.2。 |
| `brdf.glsl:11–14`、`pbr.frag:253–262,315–334` 直接光从半角点积估算介电/金属 Fresnel，再按 m 混合 | FS 331–404 与 `gltfPbrSpecularFresnelSchlick`。拟让 FS 367 及 386 分别按材质级 compat、specular 是否存在门控 | 正常正半球的 H 来自归一化 `L+V`，`abs(VdotH)` 与 O3 正常域一致。透射半角和背面边界由 P-06 helper 保护。 |
| `ibl.glsl:26–43`、`pbr.frag:188–219` DFG、Fresnel 和金属混合 | FS 440–516 与 `brdf_ibl.wgsl:gltfPbrIblGgxFresnel`。拟在两条 IOR/specular IBL 分支共用相同的 compat 与 specular 判据 | DFG UV 和粗糙度语义一致。WE3D 共享采样并保留分母保护。仅启用 IOR 兼容态时，介电权重直接为 1。有显式 specular 时继续应用 P-01 的 IBL 积分。 |
| `material_info.glsl:374–379`、`pbr.frag:158–161,210–221,323–336,356` | FS 253–257、422–435、559–575 与 `lobe_clearcoat.wgsl` | 现有清漆已按原始 IOR、单位 Ncc/V、层权重实现，沿用 §2.3 的 P-02 裁决。 |
| `functions.glsl:81–86`、`punctual.glsl:128–141` | FS 278–286，`lobe_transmission.wgsl:gltfPbrTransmissionIorScale/TransmissionRay`，顶点阶段 `code_entity_output.vs.wgsl` 写模型列长 | 正厚度世界空间射线、归一化与 P-06/P-08 一致。当前 compat 已跳过 ray。`max(thickness,0.2)` 已移除。 |
| `punctual.glsl:76–93`、`pbr.frag:288–300` | FS 396–404 与 `gltfPbrPunctualTransmission` | 使用 `αBTDF=r²*s`。端点修改见 §2.3，现有 GGX 和出口灯光保护继续适用。 |
| `ibl.glsl:59–65,96–119`、`pbr.frag:178–185` | FS 476–499 与 `gltfPbrTransmissionPixel/TransmissionLod`，P-06 相机背景快照 | 同一公式位置投影后采样，坐标方向和 viewport 见 §2.2。背景 LOD 用 `r*s`。透射端点与直接灯一致，保留内外两层 Fresnel。 |
| O2 compat 与动画规则 | `gltfExtensionHandlers.ts:138–157` 定解析态。FS 278、367–368、386、498 目前仅对透射分支强制 | 实施材质级 compat 后覆盖普通、薄膜、透射与清漆组合。当前 glTF loader 没有 IOR 动画目标。 |

## 4. CompareIor.glb 裸数据与公式互证

### 4.1 容器、几何和材质

- SHA-256 为 `3588b4b522d2a756809b337353c017a412b9e38793b60355fdc6eb162b360019`。Header 为 `glTF`、version 2、213,104 B。JSON 从文件偏移 20 开始，共 4,580 B。BIN 从 4,608 开始，共 208,496 B。`extensionsUsed` 声明 transmission、volume、ior，`extensionsRequired` 缺席。GLB 无相机、灯光、动画与 sampler 表。
- 两球各 673 顶点、3,840 个 u16 索引，BIN 的索引、POSITION、NORMAL、TEXCOORD_0 两两逐字节相同。球体局部 bounds 为 `[−0.5,0.5]³`，实读 `|NORMAL|` 为 `0.999999878…1.000000112`，UV 为 `[−0.150000036,0.999999940] × [0,1]`。两球同旋转，node X 分别为 −0.55/+0.55。未写 scale，单位缩放。棋盘为 z=−1 的独立网格，4 顶点、6 索引，UV 为 `[0,8] × [−3,1]`。
- 四张贴图都由 `texture.index → textures[index].source → images[source].bufferView` 取到，textureInfo 仅有 `index`。使用 UV0、单位 T·R·S、缺省 REPEAT。棋盘及球体 UV 实测均跨出 `[0,1]`。材质均未声明各向异性、specular、清漆、薄膜或法线贴图，primitive 均无 TANGENT。

| 材质 | JSON 原值 | 按规范补齐 |
| --- | --- | --- |
| 0 · glTF Logo Transmission，左 | `MASK`，baseColor 纹理 1，MR 纹理 2，`metallicFactor=0`、`roughnessFactor=0.69999`，transmission factor 1、纹理 3。IOR 和 volume 缺席。 | `ior=1.5`、厚度 0、`alphaCutoff=0.5`、白色 baseColorFactor。 |
| 1 · glTF Logo Transmission IOR，右 | 共用左球全部 factor 和纹理。另有 `ior=2.42`、volume `thicknessFactor=1`、`attenuationDistance=1`。 | 衰减颜色 `[1,1,1]`、厚度纹理乘子 1、`alphaCutoff=0.5`。 |
| 2 · checker | baseColor 纹理 0，metallic 和 roughness factor 均为 0。 | `OPAQUE`。 |

### 4.2 BIN 纹素

用 `jpeg-js 0.4.4` 直接解四个内嵌 JPEG。下表是解码后的 8 位整数统计，未应用 sRGB 变换、纹理过滤或 mip。JPEG 无 alpha，解码器补 A=255；两球整面通过 MASK。三个 2048×1024 图像可按同一整数纹素位置对照。

| 图像 | BIN 的 bufferView / 偏移 / 长度 | 尺寸和查验结果 |
| --- | --- | --- |
| 0 · 棋盘 baseColor | 12 / 58,572 / 749 B | 64×64，灰阶 RGB 各 101–155，均值 128.125。 |
| 1 · 球 baseColor | 13 / 59,324 / 47,713 B | 2048×1024，RGB 均值 252.494 / 253.786 / 251.056。色值进入 BRDF 前按 sRGB 解码。 |
| 2 · MR | 14 / 107,040 / 53,095 B | 2048×1024，G 和 B 都覆盖 0–255。G=1 有 2,027,361 个（96.6721%），G=0 有 13,366 个。B 与 metallicFactor=0 相乘，金属度为 0。 |
| 3 · transmission | 15 / 160,136 / 48,357 B | 2048×1024，R 覆盖 0–255，R=0 有 34,846 个，R=255 有 5,627 个，R=254 有 2,040,189 个（97.2838%），98.0701% 的纹素处于两端之间。 |

### 4.3 裸数据 → 公式

| 输入 | 左球 | 右球 |
| --- | --- | --- |
| `ior → F0ior / eta / s` | `1.5 → 0.040000000 / 0.666666667 / 1` | `2.42 → 0.172394925 / 0.413223140 / 1` |
| 同一半角，`V·H=1 / 0.5` | `Fd=0.040000000 / 0.070000000` | `Fd=0.172394925 / 0.198257584` |
| 同一环境取样的内层 LUT | `S_tx=0.04*A+B` | `S_tx=0.172394925*A+B`。同一 `NdotV,r` 时增量为 `0.132394925*A`。A/B 来自运行时 DFG。 |
| 厚度与折射 | `ray=0`，`eta=2/3` 只用于同厚度的反事实对照。 | `thickness=1` 与单位 scale 使 `|ray|≈1`。当入射角 60°，按 `sin(θt)=eta*sin(60°)` 得 `θt=20.968936°`。若同一厚度改用 1.5，则为 `35.264390°`。两球 `Avol=1`。 |

在同一 UV 取未过滤纹素，P-05 §2 的 `α=r²` 与 P-06 的 `αBTDF=α*s` 得出下表。示意 LOD 使用宽 1024、mip 数足够的快照，实际场景由相机尺寸决定。

| 纹素 (x,y) | Tx.R / MR.G | `t / r / αBTDF`，两球同值 | LOD | 可验证的贡献 |
| --- | --- | --- | --- | --- |
| (0,0) | 254 / 1 | 0.996078 / 0.002745059 / 7.535348e−6 | 0.027451 | 大部分进入 BTDF，背景近 LOD 0。 |
| (975,388) | 0 / 255 | 0 / 0.699990 / 0.489986000 | — | 无背景透射贡献，覆盖仍为 1。 |
| (963,388) | 128 / 134 | 0.501961 / 0.367837882 / 0.135304708 | 3.678379 | 按连续权重混合模糊背景与漫反射。 |
| (928,384) | 255 / 0 | 1 / 0 / 0 | 0 | 背景在 LOD 0，直接灯 GGX 由 α 下限保护。 |

两球 `s=1`，对应 UV 的粗糙度、BTDF 粗糙度和背景 LOD 相同。画面中的位置、折射出射点、基础 IOR Fresnel 都可造成差异。两球同时改变了 IOR 和体积厚度，GLB 无内置相机及灯光。官方截图只提供整场关系的定性参考。

### 4.4 公式 → 裸数据及 P-05 交叉证明

| 反推 | GLB 反查 |
| --- | --- |
| 有限常规域由 `ior=(1+√F0)/(1−√F0)=1/eta` 恢复标量 | 上表两组未舍入 F0 和 eta 分别还原 1.5、2.42，与左球缺省和右球显式字段一致。`s=1` 只能反推出 `ior≥1.5`。 |
| 用 `R=255*t/transmissionFactor`、`G=255*√α/roughnessFactor` 还原查验值 | 逐点取整分别恢复 `(254,1)、(0,255)、(128,134)、(255,0)`。MR 和透射使用各自通道，alpha 始终为 1。 |
| `ray=0` 与 `|ray|≈1` 分别要求厚度 0、厚度 1 且单位缩放 | 左球确实缺失 volume，右球有厚度 1，无 thicknessTexture，节点缺省 scale。`Avol=1` 由白色衰减颜色解释。 |
| P-05 §2/§4 的方向粗糙度 `αt=mix(α,1,S²)`、`αb=α`。当 `S=0`，可反查材质为何只需一个 `α` | 两球缺失 anisotropy 对象、因子与纹理，bit 19 未置。其 MR.G 确定共同的 `α`，IOR 只改变 Fresnel、折射或透射缩放，当前资产的缩放恒为 1。 |
| P-05 的 PMREM 与透射背景都使用感知粗糙度 `r` 计算 LOD | `(963,388)` 处 `r=0.367837882`。若误用 `α=0.135304708`，1024 宽背景的 LOD 将从 3.678379 变为 1.353047。P-05 各向异性 bentNormal 在两球上无贡献。 |

**NDF 公式互证。** 在 P-05 的规范 NDF 令 `αt=αb=α>0`。由于单位半角向量满足 `(H·T)²+(H·B)²=1−(H·N)²`，记 `x=H·N`，可化简为 `D=α² / [π·(1−x²+α²x²)²]`。它与 O3 `brdf.glsl:93–98` 的各向同性 D 和 WGSL `gltfPbrTransmissionGgx` 未钳位的 D 同式。用上表三个非零 α，取 `x=0.25/0.5/0.8/0.95/1`，双精度下 P-05 与 WGSL 稳定写法最大相对差约 `4.45e−16`。这是 NDF 的等价验证。P-05 的各向异性可见性、`αb≥0.001` 保护和整条 BRDF 有各自的门控。

对实际 WGSL 再施加 `α≥1e−4`，`(0,0)` 在 `x=0.8` 的 D 从 `1.394607e−10` 变为 `2.456095e−8`。`(928,384)` 的 `α=0` 不属于代数等价的定义域。JPEG 的 G=1 和 G=0 都是实测输入，因此保留保护并安排独立低粗糙度直接灯验证。当前 GLB 无直接灯，无法靠官方截图验收该项。 [P-05 anisotropy §2、§4](P-05-anisotropy.md)

### 4.5 复跑关键取证

从仓库根运行以下 PowerShell 片段。它直接读取 GLB，验证容器边界和球体 BIN，打印公式输入、逐点反解与 NDF 误差。项目已安装的 `jpeg-js` 只用于取证。

```powershell
@'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const jpeg = require('jpeg-js');
const glb = fs.readFileSync('public/models/gltf/base/extensions/CompareIor/CompareIor.glb');
assert.equal(glb.toString('ascii', 0, 4), 'glTF');
assert.equal(glb.readUInt32LE(4), 2);
assert.equal(glb.readUInt32LE(8), glb.length);
assert.equal(glb.toString('ascii', 16, 20), 'JSON');
const jsonEnd = 20 + glb.readUInt32LE(12);
assert.equal(glb.readUInt32LE(jsonEnd + 4), 0x004e4942);
const json = JSON.parse(glb.toString('utf8', 20, jsonEnd));
const bin = glb.subarray(jsonEnd + 8);
assert.equal(bin.length, glb.readUInt32LE(jsonEnd));
assert.equal(bin.length, json.buffers[0].byteLength);
console.log(crypto.createHash('sha256').update(glb).digest('hex'), [glb.length, jsonEnd - 20, bin.length]);
const view = (k) => {
    const { byteOffset = 0, byteLength } = json.bufferViews[k];
    return bin.subarray(byteOffset, byteOffset + byteLength);
};
for (const k of [0, 1, 2, 3]) assert(view(k).equals(view(k + 4)));
const images = json.textures.map(({ source }) => jpeg.decode(view(json.images[source].bufferView)));
const histogram = (image, channel) => {
    const values = new Uint32Array(256);
    for (let i = channel; i < image.data.length; i += 4) values[image.data[i]]++;
    return values;
};
const g = histogram(images[2], 1);
const tx = histogram(images[3], 0);
console.log('G0/G1, TxR0/R254/R255', g[0], g[1], tx[0], tx[254], tx[255]);
const [left, right] = json.materials;
assert.deepEqual(left.pbrMetallicRoughness, right.pbrMetallicRoughness);
assert.deepEqual(left.extensions.KHR_materials_transmission, right.extensions.KHR_materials_transmission);
assert.equal(left.extensions.KHR_materials_ior, undefined);
assert.equal(left.extensions.KHR_materials_volume, undefined);
assert.equal(right.extensions.KHR_materials_ior.ior, 2.42);
assert.deepEqual(right.extensions.KHR_materials_volume, { attenuationDistance: 1, thicknessFactor: 1 });
for (const material of [left, right]) {
    const ior = material.extensions.KHR_materials_ior?.ior ?? 1.5;
    const f0 = ((ior - 1) / (ior + 1)) ** 2;
    const eta = 1 / ior;
    console.log(material.name, { ior, f0, eta, fromF0: (1 + Math.sqrt(f0)) / (1 - Math.sqrt(f0)) });
    assert(Math.abs((1 + Math.sqrt(f0)) / (1 - Math.sqrt(f0)) - 1 / eta) < 1e-12);
}
const rFactor = left.pbrMetallicRoughness.roughnessFactor;
const tFactor = left.extensions.KHR_materials_transmission.transmissionFactor;
let maxRelativeError = 0;
for (const [x, y] of [[0, 0], [975, 388], [963, 388], [928, 384]]) {
    const index = (y * images[2].width + x) * 4;
    const rByte = images[3].data[index];
    const gByte = images[2].data[index + 1];
    const t = tFactor * rByte / 255;
    const r = rFactor * gByte / 255;
    const alpha = r ** 2;
    assert.equal(Math.round(255 * t / tFactor), rByte);
    assert.equal(Math.round(255 * Math.sqrt(alpha) / rFactor), gByte);
    console.log({ x, y, rByte, gByte, t, r, alpha });
    if (alpha === 0) continue;
    const a2 = alpha ** 2;
    for (const nh of [0.25, 0.5, 0.8, 0.95, 1]) {
        const lateral = 1 - nh * nh;
        const p05 = 1 / (Math.PI * a2 * (lateral / a2 + nh * nh) ** 2);
        const stable = a2 / (Math.PI * (lateral + a2 * nh * nh) ** 2);
        maxRelativeError = Math.max(maxRelativeError, Math.abs(stable / p05 - 1));
    }
}
assert(maxRelativeError < 1e-14);
console.log({ maxRelativeError });
'@ | node
```

## 5. 数据契约与执行

| 环节 | 当前契约 |
| --- | --- |
| JSON → 描述 | `gltfExtensionHandlers.ts` 注册 `ext.ior`，输出 `{ior, compatibilityMode}`。扩展缺席时不置 bit 24，材质 uniform 仍默认 1.5。已有 parser 单测覆盖缺省、0 和非法 0.5。 |
| 描述 → GPU | `GltfPBRMaterial.ts` 的 uniform 为 768 B。`specularIor @80` 四分量依次为 specular factor、原始 IOR、compat `0/1`、specular 纹理 flags。两球分别为 `[1,1.5,0,0]`、`[1,2.42,0,0]`。预期 feature 均有 bit 25，右球另有 24、26，两球均无 19、20、23。IOR 无新增 GPU 资源。 |
| 在 GPU 消费 | bit 23/24 选基础介电分支，bit 25 且材质 transmissionFactor>0 选透射路径，再按逐片元 `t` 和金属度决定采样，bit 26 门控厚度，bit 20 且 clearcoat factor>0 门控清漆。 |

1. 提交 §2–§3 供用户明确确认。复核重点是 compat 与 specular/iridescence 的优先级，以及常规 specular 的透射端点。编码前按 AGENTS.md 阅读两份 shader 指南，TypeScript 改动遵守命名约定。
2. 用现有 parser、uniform 和 WGSL 测试入口建立回归判据。常规 IOR 取 1、1.33、1.5、2.42，覆盖缺省、f32 上限和 compat 分支。用同一不透明介电材质、固定灯光隔离 IOR 对 F0 的影响。用同一透射材质和正厚度再隔离 IOR 对折射的影响，按 §4.3 的数值核对。用固定 IOR 分别改变厚度、`t` 和 specular weight。正厚度 60° 对照检查入射角、出射点与模型缩放。对直接灯和 IBL 都检查 `ior=0` 的基础介电项为 1、兼容态无 BTDF。叠加非白 specularColor 和 `w=0.4` 时检查附加调制，分别验证有无 transmission 时介电反射的角度规律一致。清漆使用 `ior=1.6 → F0=0.053254438` 的既有 P-02 对照，再用兼容态覆盖 `Fcc=1`。
3. 确认后在现有 helper 与 FS 消费点实施 §3，复用 P-06 背景、P-02 清漆和 P-01 specular 通路。记录单变量实验并按调试纪律回退临时开关。 [调试纪律](../备忘录-glTF规则化与调试纪律.md)
4. 编码后运行 `npm run test:browser`、人工浏览器过程验证及现有真实 GPU e2e。由用户明确复核对应 `examples/gltfPbr/extensions/ext_ior.html` 后方可新增对应 e2e 用例与局部 GPU 基线，新增后运行 `npm run e2e-index`。最终以 `npm run ci` 全绿收口。 [WGSL 编码硬性流程](../WGSL编码硬性流程.md)

- [x] 核对 O2/O3/O4 并写明原理、数据流与逐块对照。
- [x] 核对现有源码、登记偏离，并完成 GLB 正向代入、逆向反查与 P-05 NDF 验证。
- [x] 用户明确要求按 P-07 实施。

## 6. 实施与验证记录

- 直接光和 IBL 共用材质级 IOR 兼容条件。`ior=0` 时，IOR 基础 Fresnel 为 1，显式 specular 继续提供颜色与强度调制。兼容态跳过介电薄膜替换和直接、背景透射。采样和反射的分支条件与透射材质的渲染调度分开，覆盖率及透明通道的深度规则仍由 P-06 处理。清漆沿用 P-02，从 IOR 独立推导 Fresnel。
- 有限 IOR 时，直接灯和背景 BTDF 共用 `F0b*specularWeight` 与 `specularWeight`。uniform 将超出 f32 范围的有限 IOR 饱和到最大有限 f32，粗糙度缩放先限幅 IOR 再乘 2。
- 示例加载 CompareIor.glb 的两个球和 `Checker` 网格，背景快照捕获同一场景。移除示例里挡在 GLB 棋盘前方的平面，清屏使用线性白色，窄视口的画布宽高比至少为 1。 [IOR 示例](../../../../../examples/gltfPbr/extensions/ext_ior.html)
- 浏览器回归验证 f32 上限、常规 IOR 对应的 F0、60° 入射的体积射线、两种渲染模式下的透射权重和兼容模式。开发者在真实 GPU 上检查了示例的横屏和竖屏画面、GLB 网格、快照 mip 链及资源请求。
- `npm run ci` 通过，包含全部 98 项真实 GPU e2e。横屏切换竖屏时，快照 mip 链从 10 级重建为 9 级，Arcball 相机仍可操作。
- 用户指定以当前示例建立 IOR e2e 用例。页面结构、全视口画布和线性白色清屏 `[8,8,8,1]` 与同目录 gltfPbr 扩展用例一致。透射背景使用 GLB 内置棋盘，600×600 基线由真实 GPU 局部重建。 [e2e 用例](../../../../../e2e-cases/gltfPbr/ext_ior.html) · [GPU 基线](../../../../../tests/e2e/baseline/examples.spec.ts-snapshots/gltfPbr-ext-ior.png)
