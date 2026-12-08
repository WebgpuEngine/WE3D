# P-02 · KHR_materials_clearcoat 实现方案

> 状态：**编码前原理与 GLSL→WGSL 对照已完成（2026-12-07），待用户明确确认后方可编码**。历史实验与视觉复核记录已归档至 `../_archive/`，不作为实现依据。
> 依赖顺序：见 `../S2-工作方案.md` §S2-D「8 项扩展实现顺序」（D2：clearcoat / sheen / iridescence / anisotropy 可并行；层覆盖序 clearcoat > sheen > base）。
> 本轮只写本文件；未修改任何 `src/we/**/*.wgsl` / `*.ts`，未创建 / 更新 e2e 用例与基线。

## 1. 扩展定义与官方依据

- **O2 规范**：`KHR_materials_clearcoat` README（2026-12-07 复核 `main` 快照，状态 Complete / Ratified）。规范性要点：`clearcoatFactor` 默认 **0**、`clearcoatRoughnessFactor` 默认 **0**；纹理缺席分量恒 1；`clearcoatTexture.r` / `clearcoatRoughnessTexture.g`；所有 clearcoat 纹理 RGB 为**线性空间**；无 `clearcoatNormalTexture` 时即使 base 有 normal map **也不继承**；BRDF 叠加在完整 base（含 emission 与所有扩展）之上，`fresnel_coat` 的 IOR **规范性固定为 1.5**（F0=0.04）；Implementation 段（Schlick / mix 公式）明确标注 **non-normative**。
- **O3 官方参考实现**（数值 oracle）：`d:\tools\tom\gltf\glTF-Sample-Renderer\glTF-Sample-Renderer-1.1.0\source\Renderer\shaders\`：
  - `material_info.glsl:186-198` `getClearcoatNormal()`；`:373-395` `getClearCoatInfo()`；
  - `pbr.frag:58-65` 默认值、`:88-90` 调用顺序、`:158-161` `clearcoatFresnel`、`:210-212` `clearcoat_brdf`(IBL)、`:219-221` IBL 层合成、`:323-326` punctual 层、`:334-337` 层合成、`:356` emission 衰减；
  - `punctual.glsl:96-102` `getPunctualRadianceClearCoat()`；
  - `brdf.glsl:11-14` `F_Schlick()`、`:74-98` `V_GGX/D_GGX`、`:159-165` `BRDF_specularGGX()`；
  - `ibl.glsl:45-55` `getIBLRadianceGGX()`；`textures.glsl:153-196` 三组 UV / transform / normalScale。
- **O4 官方实现**：`d:\tools\tom\gltf\glTF-Sample-Viewer\glTF-Sample-Viewer-1.0.10`（`material_info.glsl:327-350`、`pbr.frag:150-152/221-224/257-264/272-279`、`punctual.glsl:95-101`）。O4 在 punctual 层把 Fresnel 放进 `BRDF_specularGGX(f0,f90,...)` 且外层只乘 `factor`；O3 则让 punctual 函数忽略 `f0/f90`、外层乘 `factor*Fresnel`。差异登记见 §2.4 D2。
- **口径裁决**：规范性语义（字段默认值、通道、色彩空间、层序、factor=0 关层）以 O2 为准；**数值实现以 O3 1.1.0 为准**（与 P-01 同口径，且 WE3D 的 IBL split-sum 已按 O3 搭建）。O2 与 O3 的 IOR 口径冲突见 §2.4 D1，需用户确认。
- **官方对照资产**：`public/models/gltf/base/extensions/CompareClearcoat/CompareClearcoat.glb` + `screenshot/screenshot_Large.jpg`（Babylon.js Sandbox 外部渲染，只能定性对照）。裸数据解析见 §8：**三球共用同一组贴图，差异仅来自 `roughnessFactor` 与扩展字段**，是干净的 clearcoat 单变量对照。

## 2. 原理与数据流（编码前必填）

### 2.1 原理

在完整 base PBR（含 emission 与已启用扩展）之上叠加一层**各向同性 GGX 清漆**：光先在清漆层按 `clearcoatNormal` 与 `clearcoatRoughness²` 反射，再按 `weight = clearcoatFactor × Fresnel(clearcoatNormal, V)` 与底层做 **mix**（不是相加）。O3 中该 Fresnel 在片元级算一次（点乘 **V 与 clearcoatNormal**，不是半角向量），punctual 的 BRDF 内**不再**重复乘 Fresnel；IBL 分支直接用清漆法线采样 prefiltered 环境，同样以 `weight` 混合。因此 `clearcoatFactor=0` 时整层严格关闭、base 数值不变。

### 2.2 完整公式链

```text
clearcoat   = clearcoatFactor * clearcoatTexture.r            // 缺席纹理分量=1
ccRoughness = clamp(clearcoatRoughnessFactor * clearcoatRoughnessTexture.g, 0, 1)
ccNormal    = HAS_CLEARCOAT_NORMAL_MAP
              ? normalize(TBN * normalize((tex.rgb*2-1) * vec3(scale,scale,1)))
              : geometricNormal                                // O2/O3：不继承 base normal map
ccF0        = ((ior-1)/(ior+1))^2                             // O3/O4；O2 规范性固定 ior=1.5 → 0.04
ccF90       = 1
ccFresnel   = F_Schlick(ccF0, ccF90, clamp(dot(ccNormal, v), 0, 1))
weight      = clearcoatFactor * ccFresnel

// punctual（每盏灯，O3 punctual.glsl:96-102 + pbr.frag:323-337）
NdotLc = clamp(dot(ccNormal, l),0,1);  NdotVc = clamp(dot(ccNormal, v),0,1);  NdotHc = clamp(dot(ccNormal, h),0,1)
l_cc   = intensity * NdotLc * BRDF_specularGGX(alpha = ccRoughness^2, NdotLc, NdotVc, NdotHc)
         // V_GGX = 0.5/(GGXV+GGXL), D_GGX = a²/(π(NdotHc²(a²-1)+1)²)，a = ccRoughness²
l_out  = mix(l_base, l_cc, weight)

// IBL（O3 ibl.glsl:45-55 + pbr.frag:210-221）
lod    = ccRoughness * (mipCount-1)                            // 用感知粗糙度，不是 α
ccIBL  = prefilteredEnv(reflect(-v, ccNormal), lod)
out    = mix(base, ccIBL, weight)
emissive *= (1 - weight)                                       // O2 non-normative / O3 pbr.frag:356
```

### 2.3 输入 / 公式 / 坐标 / 采样 / 退化 / 输出

| 项 | 内容 |
| --- | --- |
| 输入字段 | JSON：`clearcoatFactor`(默认 0)、`clearcoatTexture`(R)、`clearcoatRoughnessFactor`(默认 0)、`clearcoatRoughnessTexture`(G)、`clearcoatNormalTexture`(RGB + `scale`)；软依赖 `KHR_materials_ior`(默认 1.5)。派生：`factor / ccRoughness / ccNormal / ccF0 / ccFresnel / weight`。 |
| 数学公式 | 见 §2.2。清漆 alpha = `ccRoughness²`（与基础层 `roughness²` 同构，但**独立**）；punctual Fresnel 只在 `weight` 中出现一次；IBL lod 用 `ccRoughness` 本身。 |
| 坐标系 / 单位 | n/v/l/h 全部**世界空间单位向量**（沿用 `gltfPBR.fs.wgsl`）；`ccNormal` 无贴图时取**几何法线** `normalize(fsInput.normal)`，有贴图时经 TBN 转到世界空间；`clearcoatNormalTexture` 的 RGB 解码到 [-1,1]，xy 乘 `scale`、z 不变再归一化；因子无量纲、线性；`ccRoughness ∈ [0,1]`；UV 沿用 glTF V 轴方向，不手工翻转。 |
| 采样点与权重 | 三组纹理各自独立 `texCoord` + `KHR_texture_transform` T·R·S，UV 点 = `gltfPbrTransformUv(gltfPbrSelectUv(uv0,uv1,texCoord), uvParams, uvExtra)`；每片元最多 3 次采样（factor.r / roughness.g / normal.rgb）+ 1 次 prefiltered 环境；缺席分量恒 1、缺席法线退化为几何法线，采样权重即 `clearcoatFactor` / `clearcoatRoughnessFactor`。本次官方 GLB **三组纹理全缺席**（§8），视觉验收只覆盖 factor 路径。 |
| 退化保护 | `weight = factor*Fresnel` 自然退化到 0 → 完全走 base；`NdotLc/NdotVc/NdotHc = max(dot,0)`（O3 `clampedDot`）；punctual 分母 `max(4*NdotVc*NdotLc, 1e-4)`（沿用 WE3D 既有保护，O3 走 `V_GGX` 的 `if(GGX>0)`）；`ccRoughness` **只允许 clamp 到 [0,1]，不得套用基础层 `max(...,1e-4)`**（0 是合法的镜面清漆，本官方资产正是 0）；当 `ccRoughness < 1e-6` 时 **punctual 清漆 lobe 显式短路为 0**（`D_GGX` 分子为 0、`NdotH=1` 处出现 `0/0` NaN，见 §9.4 的数值论证），IBL 分支保留真实 0 → `lod=0` 取最锐 mip；IBL lod 用 `f32(mip_level)`，无需额外保护。 |
| 输出如何进入后续链路 | `factor/roughness/normalScale/flags` 由 FS 纹理采样后传入 `gltfPbrLight()`；punctual 每灯 `mix(l_base, l_cc, weight)`、IBL `mix(base, ccIBL, weight)`、emission 乘 `(1-weight)`；层序仍为 clearcoat > sheen > base，不改变 sheen/transmission/volume 既有叠加位置。**两处均未置位时保持现有数值路径逐字节不变**（既有基线零漂移）。 |

### 2.4 与官方实现 / 内部规范的有意偏离（逐条登记）

| # | 官方 / 内部口径 | 拟实现 | 理由与依据 |
| --- | --- | --- | --- |
| D1 | O2 规范性：`fresnel_coat` 的 `ior = 1.5` 固定 → F0=0.04；O3/O4 `getClearCoatInfo` 用 `info.ior`（来自 `KHR_materials_ior`）推导 F0 | 采用 **O3**：`ccF0 = gltfPbrIorToF0(pbr.specularIor.y, pbr.specularIor.z)`；本资产 ior=1.6 → **0.05325**（O2 固定值 0.04） | 与 P-01 的 F0 口径一致；O4 同为 ior 推导；官方对照 GLB 显式带 `KHR_materials_ior=1.6`，若忽略则第三球 F0 与官方 Viewer 不一致。**需用户确认（§8.3 Q1）** |
| D2 | O3 punctual 函数签名带 `f0/f90/VdotH` 但函数体**不使用**，Fresnel 只在外层 `mix` 乘一次；O4 把 Fresnel 放进 `BRDF_specularGGX(f0,f90,...)`，外层只乘 `factor` | 采用 **O3**：`l_cc` 不含 F，`weight=clearcoatFactor*F_Schlick(ccF0,1,dot(ccNormal,v))` 作为 mix 权重 | O3 1.1.0 是 P-01 已采用的数值 oracle，且避免 Fresnel 双重计算；O4 为 1.0.10 旧版实现。**需用户确认（§8.3 Q2）** |
| D3 | O3 `getIBLRadianceGGX` 乘 `u_EnvIntensity` 并用 `u_EnvRotation * reflection` | WE3D 用 `textureSampleLevel(u_ibl_prefiltered, ...)` + `pbr.transmission.z` 作为场景可配 IBL 强度（默认 1×，示例可 8×）；引擎无 `u_EnvRotation` | 引擎 IBL 资源契约如此（authoring guide §2.4）；语义等价，旋转功能本次不引入 |
| D4 | O2：无 `clearcoatNormalTexture` 时 clearcoat 不做法线映射，**即使 base 有 normal map**；O3 返回 `normalInfo.ng` | 传 `geometricNormal` 给清漆层；base 的 `normal`（可能被 normalTexture 改写）只走 base | 修正现有实现「用 base shading normal 算清漆」的偏差；本资产无 normalTexture，视觉上等价但语义必须正确 |
| D5 | O3 `clearcoatRoughness = clamp(...,0,1)`；基础层 WE3D 用 `max(roughness,1e-4)` | 清漆**单独** clamp [0,1]，不套 `1e-4` | 本资产 `clearcoatRoughnessFactor` 缺席 → 默认 0；若套 1e-4 会把镜面清漆错误模糊化 |
| D6 | O3 `getClearcoatUV()` 用 mat3 transform + `texCoord` 选择；纹理 RGB 线性 | 用 `gltfPbrTransformUv/gltfPbrSelectUv`；三张纹理格式 `rgba8unorm`（线性），normal 的 scale 从 `I_GltfTextureRef.scale` 写入 `clearcoat.z` | 与 P-01/P-07 的纹理链口径一致；同一 glTF §5.30 语义 |
| D7 | authoring guide §1：材质 FS **不要写 `@group(2)` 声明**，由材质类动态注入 | 新增三槽沿用现有 P-01/P-07 的写法，在 `gltfPBR.fs.wgsl` 显式声明 `@group(2) @binding(22..27)`；`getGroupAndBindingString()` 只声明 binding0/1 与核心 5 槽 | 与当前代码现状一致，避免为 P-02 重构全局绑定注入逻辑；binding 与 `GltfPBRMaterial` 手动 layout 严格对齐（authoring guide §2.5） |
| D8 | O3 `pbr.frag:356` 清漆层也衰减 emission | 在最终 emissive 合成处乘 `(1 - weight)` | 补齐规范性层序「清漆在 emission 之上」；本资产无 emissive，视觉不可见但需语义正确 |
| D9 | O3 `D_GGX(a=0)` 除奇异点外恒 0、`NdotH=1` 处 `0/0`；官方资产恰好 `clearcoatRoughness=0`，清漆高光实际由 IBL 提供 | punctual  lobe 在 `ccRoughness < 1e-6` 时显式返回 0（不做 `max(roughness,1e-4)` 替代），IBL 仍用真实 0 → `lod=0` | 裸数据实测 `clearcoatRoughnessFactor` 缺席=0（§8.6）；WE3D `brdf_d.wgsl:5-15` 在 roughness=0 时分子 `a2=0`、`NdotH=1` 处 `0/0` NaN（§9.4 已定量验证）。短路只去掉数学奇异点，不改变 O3 的「除奇异点外为 0」结果 |

## 3. GLSL → WGSL 逐行对照（编码前必填）

| 官方 GLSL（文件:行） | 拟写 WGSL（文件/函数） | 偏离说明 |
| --- | --- | --- |
| `material_info.glsl:376-377` `clearcoatFactor=u_ClearcoatFactor; clearcoatRoughness=u_ClearcoatRoughnessFactor` | `GltfPBRMaterial.ts`：`views.clearcoat[0]=factor ?? 0`；`views.clearcoat[1]=roughness ?? 0` | 默认值一致（O2/O4 明确 0；O3 `undefined` 时跳过 uniform，等价 0） |
| `material_info.glsl:378-379` `clearcoatF0=pow((ior-1)/(ior+1),2); clearcoatF90=1` | `gltfPBR.fs.wgsl`：`let ccF0 = gltfPbrIorToF0(pbr.specularIor.y, pbr.specularIor.z); let ccF90 = 1.0;` 传入 `gltfPbrLight()` | D1；复用 P-01 函数，compat(ior=0) → 1 |
| `material_info.glsl:381-384` `clearcoatFactor *= texture(u_ClearcoatSampler,getClearcoatUV()).r` | FS：`var ccFactor = pbr.clearcoat.x; if ((ccFlags&1u)!=0u) { uvT=...; ccFactor *= textureSample(u_texture_clearcoat,u_sampler_clearcoat,uvT).r; }` | D6；纹理缺席恒 1；`clearcoat.w` bit0 控制 |
| `material_info.glsl:386-389` `clearcoatRoughness *= texture(...).g` | FS：`var ccRough = pbr.clearcoat.y; if ((ccFlags&2u)!=0u) { ... .g }` | D6；bit1 控制 |
| `material_info.glsl:392` `clearcoatRoughness = clamp(clearcoatRoughness,0,1)` | FS：`let ccRoughness = clamp(ccRough, 0.0, 1.0)` | D5；不得与基础层共用 `max(...,1e-4)` |
| `material_info.glsl:187-197` `getClearcoatNormal()`：有贴图则 TBN·normalize(tex*2-1 with scale xy)，否则 `normalInfo.ng` | FS：`var ccNormal = geometricNormal; if ((ccFlags&4u)!=0u) { uvT=...; let n=textureSample(...).rgb*2-1; ccNormal=normalize(gltfPbrFallbackTBN(geometricNormal)*normalize(vec3f(n.xy*pbr.clearcoat.z,n.z))); }` | D4/D6；bit2 + `clearcoat.z`=scale；无 TANGENT 时沿用 WE3D 几何 TBN 回退（本资产无该贴图） |
| `pbr.frag:158-161` `clearcoatFactor=info.clearcoatFactor; clearcoatFresnel=F_Schlick(ccF0,ccF90,clampedDot(ccNormal,v))` | `lobe_clearcoat.wgsl` 新函数 `gltfPbrClearcoatFresnel(ccF0, ccF90, NdotV) = ccF0+(ccF90-ccF0)*pow(clamp(1-NdotV,0,1),5)`；`gltfPbrLight()` 内 `NdotVc=max(dot(ccNormal,wo),0)` | 逐行等价；VdotNc 不是 VdotH；只算一次 |
| `punctual.glsl:96-102` `NdotL/NdotV/NdotH=clampedDot(ccNormal,...)`；`return NdotL*BRDF_specularGGX(ccRoughness²,...)` | `lobe_clearcoat.wgsl` 新函数 `gltfPbrClearcoatPunctualBRDF(ccNormal, wo, wi, ccRoughness)`：先 `if (ccRoughness < 1e-6) { return 0.0; }`（D9）；否则 `D=DistributionGGX(ccNormal,h,ccRoughness); G=geometrySmithHeightCorrelated(ccNormal,wo,wi,ccRoughness); return max(dot(ccNormal,wi),0)*D*G/max(4*NdotVc*NdotLc,1e-4)` | D2/D9；WE3D 两个 GGX 函数**内部**做 `a=roughness²`、`a2=a²`，等价于 O3 传入 `alphaRoughness=ccRoughness²`，故实参直接传 `ccRoughness`（不可再平方，否则双重平方）；短路仅处理裸数据实际出现的 `ccRoughness=0` 奇异点 |
| `pbr.frag:323-326` `l_clearcoat_brdf = intensity * getPunctualRadianceClearCoat(...)` | `gltfPbrLight()`：`let intensityCC = light.color * attenuation; let lcc = intensityCC * gltfPbrClearcoatPunctualBRDF(ccNormal,wo,wi,ccRoughness)` | `attenuation` 已含距离/spot；不再乘基础层 `NdotL`（由 ccNormal 内部重算） |
| `pbr.frag:334-337` `mix(l_dielectric_brdf,l_metal_brdf,metallic)` → `+sheen` → `mix(l_color,l_clearcoat_brdf,clearcoatFactor*clearcoatFresnel)` | `gltfPbrLight()`：`let baseLayer=...; let withSheen=...; layerContribution = mix(withSheen, lcc, weight) * visibility` | 由现有「`+= cc*factor`」改为 mix；层序 clearcoat > sheen > base 不变 |
| `ibl.glsl:45-55` `lod=roughness*(u_MipCount-1); reflection=normalize(reflect(-v,n)); getSpecularSample(reflection,lod)*u_EnvIntensity` | IBL 分支：`let ccReflection=reflect(-wo,ccNormal); let ccLod=ccRoughness*f32(u_ibl_base_info.mip_level); let ccIBL=textureSampleLevel(u_ibl_prefiltered,u_sampler_ibl_prefiltered,ccReflection,ccLod).rgb * pbr.transmission.z` | D3；**新增**（现有 WGSL 完全没有 IBL clearcoat，是三球看不出差异的主因） |
| `pbr.frag:210-212,219-221` `color=mix(base, ccIBL, clearcoatFactor*clearcoatFresnel)` | IBL 分支末尾：`color = mix(baseWithSheen, ccIBL, weight)` | 新增；与 punctual 同一 `weight` |
| `pbr.frag:356` `color = f_emissive*(1-clearcoatFactor*clearcoatFresnel)+color` | `gltfPbrLight()` 返回前：`emissiveColor*emissiveIntensity*(1-weight)` | D8 |
| `pbr.frag:58-65` 默认 `ior=1.5; f0=0.04; weight=1; f90=1` | `V_BIT_CLEARCOAT`(bit20) 未置：`weight=0`，完全走现有 base / IBL 路径 | 基线冻结；既有 90+ e2e 像素不变 |

## 4. 数据契约

- **handler（已存在，无需重做）**：`gltfExtensionHandlers.ts:161-195` 已注册 `KHR_materials_clearcoat`（feature `ext.clearcoat`，bit 20，`dependencies: []`，与 `unlit` / `pbrSpecularGlossiness` 冲突）；`factor/roughness` 默认 0 已正确，`readTextureInfo()` 目前返回裸 `Record<string,unknown>`。
- **parser 缺口（裸数据核对确认的同类问题）**：`gltfMaterialParser.ts:140-141` 只调 `normalizeAnisotropyTexture()` / `normalizeSpecularTextures()`；clearcoat 的三张 textureInfo 仍是裸对象，GPU 侧拿不到 `channels/colorSpace/sampler/transform`。需新增 `normalizeClearcoatTextures()`，按 anisotropy 同款流程调 `parseTextureRef(...,'r-linear'|'g-linear'|'rgb-linear','linear',...)`（normal 补 `scale=1`）并 `trackTextureFeatures()`。
- **description 字段 / uniform 槽位**：
  - 现有 `clearcoat` vec4 = `[factor, roughness, normalScale, 保留]` → 将 `.w` 定义为纹理 flag：`bit0=clearcoatTexture`、`bit1=clearcoatRoughnessTexture`、`bit2=clearcoatNormalTexture`。
  - 新增 6 个 vec4f：`uvClearcoat/uvClearcoatExtra`、`uvClearcoatRoughness/uvClearcoatRoughnessExtra`、`uvClearcoatNormal/uvClearcoatNormalExtra`（T·R·S + cos/sin + texCoord + scale）。uniform 当前 **512 B**（P-01 后实际值；含 P-07 transmission UV 32 B）→ **608 B**；core 80 B 与批 B 144 B 既有偏移全部不变，追加在 `uvTransmissionExtra` 之后。
  - 纹理槽新增 `clearcoat`/`clearcoatRoughness`/`clearcoatNormal`：binding **22/23、24/25、26/27**，格式均 `rgba8unorm`（线性）；缺席槽用默认纹理+采样器占位；`gltfMaterials.ts` 按规范化 ref 加载。
- **feature 位与门控**：冻结位表不动（不新增 bit）；进入新层的门控为 `gltfPbrHasFeature(V_BIT_CLEARCOAT)`（bit20）且 `factor > 0`；三个纹理采样各自由 `clearcoat.w` 的 bit0/bit1/bit2 控制；ior 仅通过既有 `specularIor.y/z` 读取，不改 P-01 的 F0 合成顺序。
- **本次官方 GLB 的实际取值**（§8）：`clearcoat=[1, 0, 1, 0]`、`ior=1.6`，三组纹理全缺席 → 仅 factor 路径被视觉验收覆盖；纹理链需单测断言。

## 5. 实现步骤

1. **原理与对照表经用户确认**（本文件 §2/§3，含 §8.3 三项裁决；未完成不得编码）。
2. 数据契约：新增 `normalizeClearcoatTextures()`；`GltfPBRMaterial` 扩到 608 B、写 `.w` flags 与 6 个 UV vec4、加 3 组纹理槽/绑定；`gltfMaterials.ts` 加载；CPU 单测断言偏移 512..607、flags、缺席槽默认值。
3. WGSL：`lobe_clearcoat.wgsl` 改写为 `gltfPbrClearcoatFresnel` + `gltfPbrClearcoatPunctualBRDF`（纯函数，无 bindgroup/纹理/uniform；含 D9 的 `ccRoughness<1e-6` 短路）；`gltfPBR.fs.wgsl` 采样三纹理、算 `weight`，punctual 与 IBL 分别按 §3 改 mix，emission 衰减；新增 binding22..27 声明与别名注册核对（无需新别名）。
4. 验证：`npm run test:browser`（5 renderMode WGSL 编译 + uniform 写入断言）→ 人工浏览器加载 `CompareClearcoat.glb` 与 `screenshot_Large.jpg` 逐项对照（单变量、结果说明、收口回退）→ 满足 `AGENTS.md` §三.5 后才可建 e2e 用例 → 局部重建该用例 GPU 基线 → `npm run e2e-index` → 提交前 `npm run ci`。

## 6. 验收标准

- 官方三球（x=−1.1 glossy / 0 rough / +1.1 clearcoat）完整入镜、白底、绿色可辨；**第三球相对第二球有可辨的清漆高光层**，不是三颗同像（用户人工对照 `screenshot_Large.jpg` 确认）。
- `clearcoatFactor=0` 时整层严格关闭；`clearcoatRoughness=0` 时清漆为尖锐镜面反射（不得被 `1e-4` 模糊化）。
- `test:browser` 通过；`npm run ci` 全绿（提交时）；既有基线零漂移。
- 纹理链单测通过（本官方资产不覆盖，不得只靠截图结案）。

## 7. 依赖 / 风险

- 依赖：D1 specular/ior 的 `gltfPbrIorToF0` 与 `specularIor` 槽已落地（P-01）；C-01 IBL 必须真实参与 `GltfPBRMaterial` 渲染，否则新增的清漆 IBL 分支无法验收。
- 被依赖：层覆盖序 clearcoat > sheen > base；改 `weight` 合成方式会影响同场景 sheen 用例，需 feature 门控隔离。
- 风险：① D1 的 F0 口径若选错，第三球 F0 会是 0.04 而非 0.05325，与官方 Viewer 有系统偏差（§9.3 定量差异 5.5%~33%）；② O3 与 O4 的 punctual Fresnel 位置不同，选错会让 punctual 高光形态偏移；③ 本资产清漆粗糙度默认 0，若误用基础层 `max(...,1e-4)` 会直接抹掉差异，若不短路 `D_GGX` 会在 `NdotH=1` 产生 NaN 像素（D9）；④ 8× IBL 补偿可能过曝掩盖清漆层差异，需单变量实验区分「IBL 强度」与「lobe 对比度」。

## 8. `CompareClearcoat.glb` 裸数据详解（2026-12-07）

> 只读解析：Node 逐字节读取 header / chunk / bufferView / accessor，浏览器 canvas 解码内嵌 JPEG 并统计通道；**未修改资产**。一次性脚本已删除。
> 结论：**三球几何与贴图完全相同，差异仅由 `roughnessFactor` 与扩展字段决定**，是干净的 clearcoat 单变量对照；同时暴露 2 项编码前必须登记的口径问题（D1/D5）。

### 8.1 GLB 容器与二进制结构

| 字段 / 区域 | 裸值 | 解读 |
| --- | --- | --- |
| 文件头 magic | `67 6c 54 46` = `glTF` | ✅ 合法 GLB |
| version | `2`（UInt32LE，偏移 4） | ✅ glTF 2.0 |
| length | `193920`（UInt32LE，偏移 8）= 实际文件长度 | ✅ 无尾随字节 |
| chunk[0] header | 偏移 12，length=`4236`，type=`"JSON"`（`4A 53 4F 4E`） | JSON 数据区 20..4256 |
| JSON chunk padding | 末 8 字节 `22 3a 31 7d 5d 7d 20 20` → `]}` + **2 个空格（0x20）** | ✅ 符合 GLB「空格填充」要求 |
| chunk[1] header | 偏移 4256，length=`189656`，type=`"BIN\0"`（`42 49 4e 00`） | BIN 数据区 4264..193920 |
| BIN chunk padding | 末 4 字节 `d9 00 00 00` → JPEG EOI `0xFFD9` + **3 个 0x00** | ✅ 符合 GLB「零填充」要求 |
| chunk 长度自洽 | `12 + (8+4236) + (8+189656) = 193920` | ✅ 完整覆盖文件 |
| `buffers[0].byteLength` | `189656` = BIN chunk 长度 | ✅ 单 buffer、无外部 URI |

顶层 JSON 键共 12 个：`accessors / asset / bufferViews / buffers / extensionsUsed / images / materials / meshes / nodes / scene / scenes / textures`。**无** `cameras` / `lights` / `samplers` / `extensionsRequired` / `skins` / `animations`。

### 8.2 JSON 对象逐项

**asset 与扩展**
- `asset.version = "2.0"`；`generator = "Created by RapidCompact v6.8.1 | www.rapidcompact.com"`；`copyright` 含 CC0 + glTF logo。
- `extensionsUsed = ["KHR_materials_clearcoat","KHR_materials_ior"]`；`extensionsRequired` 缺席 → 不需要 required 拒载。

**scene / nodes（世界摆放）**

| node | mesh | 名称 | translation | rotation (x,y,z,w) | 解码 | 世界 X 范围 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 0 | GeoSphere001 | `[−1.1, 0, 0]` | `[0.7071068, 0, 0, −0.7071068]` | 轴 `(1,0,0)`，角 **270°**（≡ −90°） | `[−1.6, −0.6]` |
| 1 | 1 | GeoSphere002 | 缺席 → 0 | 同上 | 同上 | `[−0.5, 0.5]` |
| 2 | 2 | GeoSphere003 | `[+1.1, 0, 0]` | 同上 | 同上 | `[0.6, 1.6]` |

✅ 三球球心间距 1.1，球面半径 0.5，相邻球间隙 0.1；相机需覆盖 X ∈ [−1.6, 1.6]（C-04 的 ±1.1 跨度即由此而来）。三个节点**同旋转**，因此 UV / 球面朝向一致。

**meshes / accessors（逐 accessor 映射）**

| bufferView | accessor | 用途 | componentType | type | count | byteStride | 声明 min/max |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 0 | 球 0 索引 | 5123 `u16` | SCALAR | 3840 | — | 0..672 |
| 1 | 1 | 球 0 POSITION | 5126 `f32` | VEC3 | 673 | 12 | [−0.5,−0.5,−0.5]..[0.5,0.5,0.5] |
| 2 | 2 | 球 0 TEXCOORD_0 | 5126 `f32` | VEC2 | 673 | 8 | u −0.15..1，v 0..1 |
| 3 | 3 | 球 0 NORMAL | 5126 `f32` | VEC3 | 673 | 12 | [−1,−1,−1]..[1,1,1] |
| 4–7 | 4–7 | 球 1 索引 / 位置 / UV / 法线 | 同上 | 同上 | 同上 | 同上 | 同上 |
| 8–11 | 8–11 | 球 2 索引 / 位置 / UV / 法线 | 同上 | 同上 | 同上 | 同上 | 同上 |

三个 primitive 都是 `mode=4`（TRIANGLES），属性恰为 `POSITION/NORMAL/TEXCOORD_0`，**无 TANGENT / 无 morph / 无 skin / 无 COLOR_0**。

**textures / images / samplers**
- `textures = [{source:0},{source:1}]`，两处 `textureInfo` 都只有 `index`，无 `texCoord`、无 `KHR_texture_transform` → uv0 + 单位 T·R·S。
- `images` 均以 `bufferView` 内嵌：`image0` → JPEG / bufferView12；`image1` → JPEG / bufferView13。
- **`samplers` 字段完全缺席** → 全走 glTF 默认（`REPEAT` + `LINEAR_MIPMAP_LINEAR`）。结合 UV 的 u 有负值（24/673 顶点），`REPEAT` 是必需的；与 `gltfTextures.ts` 的缺省 REPEAT 修复一致。

### 8.3 BIN chunk 布局（14 个 bufferView）

| # | byteOffset | byteLength | end | 用途 | 4 字节对齐 |
| --- | --- | --- | --- | --- | --- |
| 0 | 0 | 7680 | 7680 | 球0 索引 | ✅ |
| 1 | 7680 | 8076 | 15756 | 球0 POSITION | ✅ |
| 2 | 15756 | 5384 | 21140 | 球0 UV | ✅ |
| 3 | 21140 | 8076 | 29216 | 球0 NORMAL | ✅ |
| 4 | 29216 | 7680 | 36896 | 球1 索引 | ✅ |
| 5 | 36896 | 8076 | 44972 | 球1 POSITION | ✅ |
| 6 | 44972 | 5384 | 50356 | 球1 UV | ✅ |
| 7 | 50356 | 8076 | 58432 | 球1 NORMAL | ✅ |
| 8 | 58432 | 7680 | 66112 | 球2 索引 | ✅ |
| 9 | 66112 | 8076 | 74188 | 球2 POSITION | ✅ |
| 10 | 74188 | 5384 | 79572 | 球2 UV | ✅ |
| 11 | 79572 | 8076 | 87648 | 球2 NORMAL | ✅ |
| 12 | 87648 | 48897 | 136545 | image0 baseColor JPEG | ✅（起点） |
| 13 | 136548 | 53105 | 189653 | image1 MR JPEG | ✅（起点，前留 3 B 对齐） |

- bufferView12 结束于 136545，bufferView13 起点 136548 → 中间 **3 字节对齐填充**；最后一张图结束于 189653，BIN 长 189656 → 尾部 **3 字节 0 填充**。
- 索引区每段 7680 B = 3840 × 2；POSITION 8076 B = 673 × 12；UV 5384 B = 673 × 8；NORMAL 8076 B = 673 × 12。布局无重叠、无异常空洞。

### 8.4 几何数据逐项验证（三球完全一致）

| 项 | 实测 | 含义 |
| --- | --- | --- |
| 索引 | 3840 个 u16 = **1280 三角形/球**；范围 0..672；首三角 `[0,1,2]`；**退化三角形 0** | 拓扑干净，673 顶点正好覆盖 0..672 |
| POSITION | 每顶点半径 **精确 0.5**（min=max=mean=0.5）；重心 `(0.0012, 0.011, −0.0001)`（浮点误差量级） | 单位球半径 0.5，与 node translation 组合得世界 X 范围 §8.2 |
| NORMAL | 长度 **精确 1**；与径向 POSITION 的点积 **精确 1** | 完美球面法线，无平滑/权重异常；几何法线即解析法线 |
| TEXCOORD_0 | u∈[−0.15,1]、均值 0.4812；v∈[0,1]、均值 0.5001；**24/673 个 u < 0**；唯一 u 519 个、唯一 v 77 个 | 经度接缝处 u 跨 0/1 且溢出到负值 → 必须 `REPEAT`，不能 `CLAMP_TO_EDGE` |
| 三球比对 | 上述所有统计量逐项相同（索引序列、顶点数据、UV 序列均同） | **几何不是变量**；任何视觉差异只能来自材质/扩展 |

### 8.5 内嵌贴图与色彩空间

| 图 | 尺寸 | 原始均值 (sRGB 字节/255) | 逐像素 sRGB→linear 后均值 | 分布特征 |
| --- | --- | --- | --- | --- |
| image0 → baseColor | 2048×1024 JPEG | R 0.2970、G 0.4160、B 0.1548、A 1 | **(0.0835, 0.1531, 0.0362)** | 98.39% 像素 G 最大 → 绿色主色；仅约 2% 高亮（logo / 白字） |
| image1 → metallicRoughness | 2048×1024 JPEG | R 0.0005、G 0.9681、B 0.9719、A 1 | (0.0001, 0.9529, 0.9615) | 97.83% 像素 G/B > 0.9 → 高粗糙度、高金属度；R≈0 说明 AO 通道未使用 |

- baseColor 必须按 **sRGB** 采样（GPU 格式 `rgba8unorm-srgb`）；MR 必须按**线性**采样（`rgba8unorm`）。注意「先取均值再解码」得 ≈(0.072,0.144,0.021)，与逐像素解码均值 (0.0835,0.1531,0.0362) 不同，方案采用后者。
- MR 通道语义：G=roughness、B=metallic、R=occlusion（本资产 R≈0，且 `occlusionTexture` 缺席，不参与）。
- 两张图被三个球**完全共用**，因此有效材质差异只来自 factor / 扩展字段。

### 8.6 材质有效参数与官方描述对照

| material | 名称 | roughnessFactor × MR.G | metallicFactor × MR.B | clearcoat | ior → F0 | 角色 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | green glossy | `0 × 0.9681 = 0` | `1 × 0.9719 = 0.9719` | 无扩展 → 0 | 1.5 → 0.04 | 镜面金属基准 |
| 1 | green rough | `0.5 × 0.9681 = 0.484` | `1 × 0.9719 = 0.9719` | 无扩展 → 0 | 1.5 → 0.04 | 半粗糙金属基准 |
| 2 | green clearcoat | `0.5 × 0.9681 = 0.484` | `1 × 0.9719 = 0.9719` | `factor=1`、`roughness` 缺席→**0** | **1.6 → 0.05325** | 同球 1 + 镜面清漆层 |

- `metallicFactor` 与 `baseColorFactor` 在所有材质中都缺席 → 取 glTF 核心默认 **1 / [1,1,1,1]**；这不是「非金属」，官方 README 也明确写的是 "metallic spheres"。
- `clearcoatRoughnessFactor` 缺席 → O2/O4 都定义为默认 **0**；O3 renderer 直接传 `undefined`（跳过 uniform，等价于 GL 初值 0）。
- 球 2 与球 1 的**唯一差异**是 `KHR_materials_clearcoat.factor=1` 与 `KHR_materials_ior.ior=1.6`；后者只影响清漆 F0（0.04 → 0.05325），因 metallic≈0.972 几乎不影响 base F0。
- 与官方 README "three states: metallic spheres with zero roughness, half roughness, and half roughness plus clearcoat" 逐字吻合；**截图差异应完全来自清漆层**，无需考虑贴图、几何、金属度差异。
- `cameras` / `lights` 均缺席 → 官方截图由 Babylon.js Sandbox 外部配置生成，只能做定性视觉核对，不做像素级基线。

### 8.7 核对后的方案修正

1. **D5 被裸数据证实为硬约束**：`clearcoatRoughnessFactor` 缺席 = 0，若沿用基础层 `max(roughness,1e-4)` 的写法会把清漆从镜面变成微粗糙，第三球差异将被抹掉。§3 已明确分离两条粗糙度路径。
2. **对照实验干净**：三球共用 baseColor/MR 贴图、同几何、同 metallic，只有 `roughnessFactor` 与扩展字段不同。因此第三球相对第二球的任何可见差异都可直接归因于 clearcoat 层。
3. **视觉验收盲区**：本资产没有 clearcoat 三张纹理，也没有 emissive；纹理链、法线 scale、emission 衰减均无法在本模型上验证，必须靠单测（或另建合法用例）覆盖，不能写进「已验证」结论。
4. **IBL 是必要条件**：GLB 无灯光，官方截图靠环境反射；现有 WGSL 只在 punctual 循环里加清漆、IBL 分支完全没有清漆 → 这正是「三球贴黑、无法判断 clearcoat 是否有效」的直接技术根因。§3 已把 IBL clearcoat 列为新增项。
5. **现有实现数值错误**：`lobe_clearcoat.wgsl` 当前把 Fresnel 放进 BRDF 并以 `+= cc*factor` 叠加，既与 O3 的 `mix(...,weight)` 不符，也会重复计能量；同时用了 base `normal` 而非 `geometricNormal`。§3 已逐行改写。
6. **UV 边界风险**：24 个顶点 u<0，MR / baseColor 采样必须 REPEAT；若后续为 clearcoat 三张纹理接入 UV，须沿用同一 T·R·S + 默认 REPEAT 口径（§4）。

### 8.8 需用户确认的裁决点（确认前不编码）

- **Q1（F0 口径）**：采用 O3/O4 的 ior 推导（本资产 0.05325）还是 O2 规范性固定的 0.04？**建议 O3**（与 P-01 及官方 Viewer 一致，且资产显式带 ior=1.6）。
- **Q2（punctual Fresnel 位置）**：采用 O3 1.1.0（BRDF 内无 F，外层 `mix(weight)`）还是 O4 1.0.10（BRDF 内含 F，外层只乘 factor）？**建议 O3**。
- **Q3（纹理链范围）**：本次是否一并补全 clearcoat 三张纹理的 parser/uniform/sampler 链？**建议纳入**（扩展完整性；本资产的视觉验收只覆盖 factor 路径，纹理链用单测兜底）。若用户要求最小改动，可只做 factor 路径，但需在风险表登记「纹理链未实现」。

## 9. 裸数据 ↔ 公式闭环论证（双向互证）

> 把 §8 的实测数值代入 §2 的公式，并反过来用公式解释 §8 的每一处差异。**正向**：公式输入 → 裸数据取值 → 数值结果 → 可观测后果；**反向**：裸数据差异 → 公式变量 → 预期视觉 → 错误实现的暴露方式。不能由本资产闭合的项单列 §9.5，不以「环境差异」结案。
> 所有数值均已按 §8 的字节级 / 通道级实测值实算，非估计。

### 9.1 正向闭环：公式的每个输入都能在裸数据中定位

| 公式变量（§2.2） | 裸数据来源（§8） | 代入数值 | 由公式推出的结果 | 可观测后果 |
| --- | --- | --- | --- | --- |
| `clearcoatFactor` | material2 `KHR_materials_clearcoat.clearcoatFactor=1`；球 0/1 无该扩展 | 球 0/1 → 0；球 2 → 1 | 球 0/1 feature bit20 未置 → `weight=0`；球 2 `weight=1×Fresnel` | 前两球必须保持 base 原样；只有第三球有清漆层 |
| `clearcoatRoughness` | 球 2 的 `clearcoatRoughnessFactor` **缺席** → 默认 0；无 roughnessTexture | `clamp(0×1,0,1)=0` → `α=0²=0`；IBL `lod=0×mipCount=0` | punctual `D_GGX` 退化（§9.4）；IBL 取 **mip 0 最锐** prefiltered 环境 | 第三球的高光必须是**锐利**的第二层，而不是模糊晕 |
| `ccNormal` | 三球无 `clearcoatNormalTexture`、无 `normalTexture`；NORMAL 与径向点积精确 1 | `ccNormal = geometricNormal`（球面径向） | `Fresnel = F(ccF0, 1, dot(ccNormal,V))` 只随视角 `NdotV` 变化，无切线方向扰动 | 清漆高光应沿球面弧度连续变化，不应出现贴图法线纹理 |
| `ccF0` | material2 `KHR_materials_ior.ior=1.6`；球 0/1 缺省 1.5 | `((1.6−1)/(1.6+1))² = 0.05325`；球 0/1 `0.04` 但 `factor=0` → `weight=0` | 球 2 清漆法向反射率比 O2 固定值高 **33.1%**（§9.3） | 第三球高光强度与官方 Viewer 对齐与否，取决于 Q1 裁决 |
| `weight` | 由以上两项合成 | `weight = 1 × F(0.05325,1,NdotV)`，`NdotV∈[0.3,0.9]` 时 ≈ **0.0533…0.2124** | `mix(base, ccIBL, weight)` 与 `mix(l_base,l_cc,weight)` 同权重 | 球 2 = 球 1 的 base 加上约 5%~21% 的锐利环境反射 |
| 基础 `roughness` | `roughnessFactor × MR.G`：球 0 `0×0.9681=0`、球 1/2 `0.5×0.9681=0.484` | `α_base = 0 / 0.234` | 球 0 镜面金属、球 1/2 半粗糙金属 | 球 0 与球 1 的差异必须先可见，才能把球 1→2 的差异归因于清漆 |
| `metallic` | `metallicFactor` 缺席→默认 1 × MR.B≈0.9719 | `metallic ≈ 0.9719` | base 几乎全金属；介电 F0 只占约 2.8% → **ior 对 base 几乎无影响**，只通过 `ccF0` 影响清漆 | 变量被资产天然隔离：Q1 只影响第三球清漆，不会污染前两球 → 裁决可独立验证 |
| `baseColor` | image0 逐像素 sRGB→linear 均值 `(0.0835,0.1531,0.0362)`；98.39% 像素 G 最大 | 绿色线性底色 × metallic≈0.972 | 三球都应呈绿色金属，不是灰/黑 | 若三球发黑，先查 IBL 是否生效（C-01），不要误判为 clearcoat 错误 |
| UV / sampler | 24/673 顶点 u<0；`samplers` 缺席 → 默认 REPEAT | 单位 T·R·S + REPEAT | 贴图跨 u=0 接缝连续 | 若改成 CLAMP_TO_EDGE 会在球背面出现拉伸条带（非 clearcoat 变量） |
| 光源 | JSON 无 `cameras` / `lights` | 场景照明只能来自 IBL | **清漆 IBL 分支是第三球可见差异的唯一来源**（因 punctual `D_GGX` 退化） | 若只实现 punctual 清漆，三球视觉无差别 —— 与历史复核现象完全吻合 |

### 9.2 反向闭环：裸数据的每处差异都能被公式解释

| 对比 | 裸数据差异 | 公式中变化的变量 | 预期视觉 | 若实现错误会怎样（可被裸数据暴露） |
| --- | --- | --- | --- | --- |
| 球 0 → 球 1 | `roughnessFactor` 0 → 0.5 | `α_base` 0 → 0.234；`lod_base` 0 → 0.484×mipCount | 镜面反射 → 模糊反射 | 若 MR.G 未乘入 roughness，两球同像 → 直接暴露纹理链缺失 |
| 球 1 → 球 2 | 唯一差异：clearcoat 扩展 + ior | `weight` 0 → 0.0533…0.2124；新增 `ccIBL`（mip0） | 第三球在原半粗糙绿色之上多一层锐利高光 | 若清漆 IBL 分支缺失（**当前现状**）→ 两球同像；若用 `+= cc*factor` 而非 `mix` → 能量叠加、底色被抬高 |
| 球 2 的 ior | 1.5 → 1.6 | `ccF0` 0.04 → 0.05325 → `F` 上移（§9.3） | 第三球高光更强 | 若按 O2 固定 0.04 → 高光偏暗；差异大小可定量预测，不能只凭肉眼归因「环境差异」 |
| 球 2 清漆粗糙度 | 缺席 → 0 | `α_cc=0`、`lod_cc=0` | 锐利镜面清漆 | 若套基础层 `max(...,1e-4)` → `lod_cc≈0.001×mipCount`，虽仍接近 mip0，但 punctual `α` 从 0 变 1e-8 量级，D 成为人为尖峰；若不做 D9 短路 → `NdotH=1` 处 NaN 像素 |
| 三球 metallic | 均为 `1 × 0.9719` | base 走金属 BRDF，`ior` 不进入 base F0 | 三球同为绿色金属 | 若把 ior 误用于 base F0，球 0/1 也会变色 → 与裸数据「球 0/1 无 ior 扩展」直接冲突 |

### 9.3 定量闭环：两种 F0 口径在裸数据上的可观测差异（Q1 依据）

`F(NdotV) = F0 + (1−F0)·(1−NdotV)^5`，`weight = clearcoatFactor × F = 1 × F`（本资产 factor=1）。

| NdotV | O2 固定 `F0=0.04` | O3/O4 `ior=1.6 → F0=0.05325` | 绝对差 | 相对差 |
| --- | --- | --- | --- | --- |
| 0.3 | 0.20135 | 0.21237 | 0.01103 | 5.5% |
| 0.5 | 0.07000 | 0.08284 | 0.01284 | 18.3% |
| 0.7 | 0.04233 | 0.05556 | 0.01322 | 31.2% |
| 0.9 | 0.04001 | 0.05326 | 0.01325 | 33.1% |

- `F0` 本身相差 0.01325（**33.1%**）；由于 `metallic≈0.972` 把 ior 对 base 的影响压到可忽略，**这 5.5%~33.1% 的差全部落在第三球清漆层**，是单一变量。
- 结论：Q1 不是「微小实现细节」，而是可用第三球高光强度直接检验的口径差异；建议按 O3 取 0.05325，但必须由用户在视觉对照中确认。

### 9.4 定量闭环：`clearcoatRoughness=0` 的退化与 IBL 必要性（D5 / D9 依据）

以 WE3D 现有 `brdf_d.wgsl:5-15` 与 `brdf_g.wgsl:28-37` 逐式代入裸数据实测值 `ccRoughness=0`：

| 表达式 | 代入 `ccRoughness=0` | 实测/实算结果 |
| --- | --- | --- |
| `a = roughness²` | `0² = 0` | — |
| `a2 = a²` | `0` | — |
| `D_GGX = a2 / (π·(NdotH²·(a2−1)+1)²)` | 分子恒 0 | `NdotH=0.9/0.99/0.999` → **D = 0**；`NdotH=1` → **0/0 = NaN** |
| `geometrySmithHeightCorrelated` | `gv=NdotL·NdotV`，`gl=NdotV·NdotL`，分母 `max(2·NdotV·NdotL,1e-5)` | `G ≈ 1`（有限，无奇点） |
| punctual `l_cc` | `NdotL · D · G / max(4·NdotV·NdotL,1e-4)` | 除奇异点外 **≈ 0**，奇异点 NaN |
| IBL `lod` | `ccRoughness × mipCount = 0 × mipCount` | **0 → 取 mip 0（最锐 prefiltered 环境）** |

闭环结论（三条互相支撑，缺一不可）：
1. **IBL 清漆分支是必需品**：GLB 无灯光（§8.2），而 punctual 清漆在 `ccRoughness=0` 下数学上≈0 → 第三球唯一可见的清漆高光只能来自 IBL。这解释了现状「只实现 punctual 清漆 → 三球看不出差异」，也验证 §3 新增 IBL 分支的必要性。
2. **不得把 `1e-4` 套到清漆粗糙度**：IBL `lod` 必须保持真实 0 才能取最锐 mip；套 `1e-4` 会引入人为模糊/尖峰，破坏与官方 Viewer 的一致性。
3. **punctual 必须短路**：在 `ccRoughness < 1e-6` 时直接返回 0，既保留 O3「除奇异点外为 0」的数学结果，又避免 WGSL 在 `NdotH=1` 产生 NaN 像素（D9）。

### 9.5 闭环缺口（本资产无法闭合，需单测或另建用例）

| 项 | 裸数据中缺失什么 | 为什么本资产闭不上 | 补闭环手段 |
| --- | --- | --- | --- |
| clearcoat 三张纹理 | `clearcoatTexture` / `clearcoatRoughnessTexture` / `clearcoatNormalTexture` 全缺席 | 公式中 `factor.r ×` / `roughness.g ×` / `ccNormal= TBN·(...)` 三个乘子都没有数据可代入 | CPU 单测构造带 textureInfo 的 description，断言 flags、UV vec4、scale 与采样分支 |
| `clearcoatNormalTexture` 的 D4 语义 | 本资产同时无 base `normalTexture` | `ccNormal=geometricNormal` 与「错误地用 base shading normal」**数值相同**，视觉无法区分 | 另建带 base normal map 的合法用例，或单测断言传入的是 `geometricNormal` |
| emission 衰减（D8） | 无 `emissiveFactor` / `emissiveTexture` | `(1−weight)` 乘子在截图中不可见 | 单测断言 emissive 路径乘了 `(1−weight)` |
| O3 vs O4 punctual Fresnel 位置（Q2） | GLB 无灯光，且 `ccRoughness=0` 使 punctual 退化 | 两种实现在本资产上**几乎不可区分**，截图无法裁决 | 用户按官方实现口径裁决；另建带 punctual light 且 `clearcoatRoughness>0` 的用例 |
| ior 对 base F0 的影响 | `metallic≈0.9719`（几乎全金属） | 介电 F0 仅占约 2.8%，ior 对 base 的影响被资产本身压没 | 这正是变量隔离优势（Q1 只影响第三球）；base 联动另用单测覆盖 |
| 像素级一致性 | 无 `cameras` / `lights`，官方截图来自 Babylon.js Sandbox 外部配置 | 只能定性对照，不做 GPU 基线逐帧比对 | 人工截图对照 + 上述定量表共同判定，不以「环境差异」泛化结案 |

> **闭环判据**：§9.1 每个公式输入都有实测值、§9.2 每处裸数据差异都有公式解释、§9.3/§9.4 两个关键裁决已定量、§9.5 缺口均有单测/裁决兜底 —— 四者齐备才算「裸数据与公式相互论证」。

## 10. 实施与验证记录（2026-12-07）

- 已按 §4/§5 完成编码（已提交 git：`5f25672`）：
  - `gltfMaterialParser.ts` 新增 `normalizeClearcoatTextures()`（R/G/RGB 线性，normal 默认 `scale=1`）并接入解析流程；`gltfMaterials.ts` 加载三张纹理。
  - `GltfPBRMaterial.ts` uniform **512 → 608 B**，新增 6 个 UV vec4（512..607）、`clearcoat.w` 纹理 flag bit0/1/2、`clearcoat.z` 取 normal scale；绑定 22/23、24/25、26/27。
  - `lobe_clearcoat.wgsl` 改写为 `gltfPbrClearcoatFresnel` + `gltfPbrClearcoatPunctualBRDF`（含 D9 短路，GGX 实参直接传 `ccRoughness`，避免双重平方）；`gltfPBR.fs.wgsl` 补三纹理采样、punctual/IBL 双 `mix(weight)`、emission 衰减，5 个 renderMode 复用同一别名。
  - 单测：parser 纹理规范化、uniform 608 B 写入与 flags、shaderRegister lobe 断言均已同步。
- 门禁：`npm run ci:no-e2e` 全绿（lint / format:check / check:quality / typecheck / test:run 254/254 / test:browser 96/96 / check:exports / build:lib）；`npm run test:e2e` **94/94 全绿**，`git status` 中 `tests/e2e/baseline` 无变更 → 既有基线零漂移。
- 浏览器自检：`examples/gltfPbr/extensions/ext_clearcoat.html`，900×600、真实 GPU WebGPU，三球完整入镜、白底、绿色可辨、无 NaN/黑屏；绿色像素 G 均值左/中/右 = **22.3 / 26.0 / 30.2**，第三球相对第二球有可测的额外清漆贡献。控制台仅 favicon 404，无 WebGPU / shader 错误。自检截图仅用于开发者核对，**已删除，不作为基线**。
- e2e 收口（用户确认示例后）：新增 `e2e-cases/gltfPbr/ext_clearcoat.{html,ts}`，与人工复核通过的示例**同相机 / IBL / 光照 / tone mapping**；`npm run e2e-index` 刷新索引至 **94 cases**（16 目录）；仅对该新用例执行 `npx playwright test --update-snapshots -g "ext_clearcoat"`，局部生成 GPU 基线 `tests/e2e/baseline/examples.spec.ts-snapshots/gltfPbr-ext-clearcoat.png`（600×600，三球完整入镜、第三球清漆高光可辨），**未做全量基线更新**，其余 93 张基线未改；`npm run ci` 全绿（e2e **95/95**）。
- 示例 IBL 调整（2026-12-07 追加）：`examples/gltfPbr/extensions/ext_helper.ts` 的 IBL 从 `sky/golden_gate_hills` 换成 **`pine_attic_2k`**（SH 取 `public/IBL/pine_attic_2k/ktx1/sh.txt` 原值），并把该示例的 `gltfPbrIblIntensity` 设为 **8×**（引擎默认仍 1×）。单变量自检：仅换环境、保持 1× 时三球更暗（绿色区域 G 均值 26.8 / 27.7 / 31.3）；再单独把强度提到 8× 后环境反射可辨（49.4 / 72.1 / 78.0），第三球相对第二球仍有额外清漆贡献。仅改 `examples/`，e2e 用例与基线不受影响。
- git：编码 + 示例 IBL 调整已提交 `5f25672`；本轮新增的 e2e 用例 / 索引 / 局部基线 / 方案记录待提交，由人工按仓库约定执行。

## 11. 契约预留回填（2026-12-07）

> 依据 `../../gbuffer/README.md` §2。本节**只补契约**，不重做实现、不改已验证的数值路径、不新增 GPU 基线。

| 契约项 | 内容 | 状态 |
| --- | --- | --- |
| 字段清单 | `clearcoatFactor` / `clearcoatRoughness` / `clearcoatNormal`(3，可降级)；层序 `clearcoat > sheen > base` | ✅ 已登记 |
| 位宽 / 默认值 | `factor=0` 关闭整层；roughness 需 ≥ f16；normal 缺席时回退几何法线 | 🔵 待 S5 defer 兼容路径定 lobe 通道格式 |
| defer 消费点 | 独立 GGX 层 + 层序覆盖（S5 defer 兼容路径独占文件） | ⬜ S5 |
| S2 侧验收 | 断言 `factor=0` 在 defer 下同样关闭整层；层序默认值写进 `commonGBufferValue.wgsl`；5 renderMode 编译 smoke | ⬜ 待实施 |

- 涉及 S1 冻结契约的变更按 `../../s1/f2-review-record.md` §4 第 3 条走 RFC 修订登记；本节不改 `src/we`。
