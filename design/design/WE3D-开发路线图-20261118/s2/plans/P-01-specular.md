# P-01 · KHR_materials_specular 实现方案

> 状态：**编码前原理与 GLSL→WGSL 对照已完成（2026-12-04），待用户明确确认后方可编码**。历史实验与视觉复核记录已归档至 `../_archive/`，不作为实现依据。
> 依赖顺序：见 `../S2-工作方案.md` §S2-D「8 项扩展实现顺序」（D1：specular 先行；ior 的 F0/数据契约随本阶段落地，透明语义延后至 P-06）。
> 本轮只写本文件；未修改任何 `src/we/**/*.wgsl` / `*.ts`。

## 1. 扩展定义与官方依据

- 规范：O2 `KHR_materials_specular` README（2026-12-04 复核 `main` 快照）；`KHR_materials_ior` README（ior=0 兼容模式与 `f0` 公式）。
- 官方参考实现（O3）：`d:\tools\tom\gltf\glTF-Sample-Renderer\glTF-Sample-Renderer-1.1.0\source\Renderer\shaders\`：
  - `material_info.glsl:278-293` `getSpecularInfo()`；`material_info.glsl:398-404` `getIorInfo()`；
  - `brdf.glsl:11-14` `F_Schlick(vec3 f0, vec3 f90, VdotH)`；
  - `pbr.frag:58-65,261,266,315-316,334,198-202,219` 介电/金属 Fresnel 与合成；
  - `ibl.glsl:26-43` `getIBLGGXFresnel()`。O4 Sample Viewer 同为官方 oracle。
- 口径裁决：README 的 Implementation 段标注 **non-normative**；规范性语义（字段、默认值、互斥、纹理色彩空间、clamp 到 1）以 README 为准，数值实现以 O3 GLSL 为准；两者不一致处在本文件 §2.3 逐条登记。
- 官方对照资产：`public/models/gltf/base/extensions/CompareSpecular/CompareSpecular.glb` + 官方截图 `screenshot_Large.jpg`。已核对该 GLB 的 JSON：两个材质，第二个启用 `KHR_materials_specular`，`specularFactor=1`、`specularColorFactor=[10,10,10]`，`specularTexture` 与 `specularColorTexture` 均指向 image 1（png）；因此**纹理采样链是 P-01 验收的必需项，不能只做 factor**。

## 2. 原理与数据流（编码前必填）

### 2.1 原理

`KHR_materials_specular` 不改 metal BRDF，只给 dielectric BRDF 两个自由度：`specular`（强度/权重，乘到 Fresnel 上限与 F0 上）与 `specularColor`（F0 颜色）。核心是 **F0 先由 IOR 推导并与 specularColor 相乘、clamp 到 1，再乘 specular 权重**；F90 等于权重；介电 Fresnel 以 `mix(F0, F90, Schlick^5)` 同时缩放高光与抑制漫反射；金属路径保持不变，最后按 metallic 合成。

### 2.2 完整公式链

```text
specularWeight = specularFactor * a(specularTexture)                    // 无纹理时纹理项=1
specularColor  = specularColorFactor * srgbDecode(rgb(specularColorTexture)) // 无纹理时纹理项=1
iorF0          = compatibilityMode(ior=0) ? 1 : ((ior-1)/(ior+1))^2     // ior=0 → +∞ → IOR 导出项=1
f0Base         = min(iorF0 * specularColor, vec3(1))                    // 能量守恒，先 clamp
f0             = f0Base * specularWeight                                // 介电法向入射 F0
f90            = vec3(specularWeight)                                   // 掠射角上限

F_dielectric(θ) = f0 + (f90 - f0) * pow(clamp(1 - |V·H|, 0, 1), 5)
                = specularWeight * (f0Base + (1 - f0Base) * pow(clamp(1 - |V·H|, 0, 1), 5))
L_dielectric    = (1 - maxComponent(F_dielectric)) * L_diffuse + F_dielectric * L_specNoF
L_metal         = F_Schlick(baseColor, vec3(1), |V·H|) * L_specNoF
L               = mix(L_dielectric, L_metal, metallic)

// IBL（O3 ibl.glsl:26-43，split-sum + 多次散射补偿；LUT 只采样一次）
NdotV    = clamp(dot(n,v), 0, 1)
ab       = texture(DFG_LUT, clamp(vec2(NdotV, perceptualRoughness), 0, 1)).rg
kS       = f0Base + (max(vec3(1-roughness), f0Base) - f0Base) * pow(1-NdotV, 5)
FssEss   = specularWeight * (kS * ab.x + ab.y)
Ems      = 1 - (ab.x + ab.y)
F_avg    = specularWeight * (f0Base + (1 - f0Base) / 21)
FmsEms   = Ems * FssEss * F_avg / max(1 - F_avg * Ems, 1e-5)
F_ibl    = FssEss + FmsEms
L_ibl    = mix(mix(L_diffuseIBL, prefiltered, F_ibl),
               getIBLGGXFresnel(n,v,roughness,baseColor,1) * prefiltered,
               metallic)
```

| 项 | 内容 |
| --- | --- |
| 输入字段 | JSON：`specularFactor`(默认 1)、`specularTexture`(A)、`specularColorFactor`(默认 [1,1,1]，可 >1)、`specularColorTexture`(RGB sRGB)、`ior`(默认 1.5；0=spec-gloss 兼容模式，非法 <1 由 handler 告警回退)。派生：`specularWeight`、`specularColor`、`iorF0`、`f0Base`、`f0`、`f90`。 |
| 数学公式 | 见 §2.2。归一化顺序：`min(iorF0*specularColor,1)` **先** clamp，再乘 `specularWeight`；粗糙度 `perceptualRoughness` 用于 IBL LUT 与 Fresnel，D/G 用 `α=roughness²`（现有链路）。 |
| 坐标系 / 单位 | 光照向量 n/v/h 为**世界空间单位向量**（沿用 `gltfPBR.fs.wgsl`，本扩展无切线空间量）；`|V·H|` 取绝对值（O3 `pbr.frag:259,261`）。因子无量纲、线性；`specularColorFactor` 为线性 RGB，`specularColorTexture` RGB 经 `rgba8unorm-srgb` 由 GPU 解码；`specularTexture` 的 A 为线性，**不得**做 sRGB 解码。UV 沿用 glTF 的 V 轴方向，不手工翻转（现有纹理链口径）。 |
| 采样点与权重 | 每片元 3 次采样：`specularTexture` 1 次取 A、`specularColorTexture` 1 次取 RGB、DFG LUT 1 次取 rg；prefiltered env 1 次（现状保留）。两张纹理各自走 `KHR_texture_transform` 的 T·R·S 与 `texCoord` 选择，UV 点 = `gltfPbrTransformUv(gltfPbrSelectUv(uv0,uv1,texCoord), uvSlot, uvSlotExtra)`；缺省纹理分量恒 1，采样权重即 `specularFactor` / `specularColorFactor`。DFG 采样点固定 `clamp(vec2(NdotV, perceptualRoughness),0,1)`。 |
| 退化保护 | `NdotV/NdotL=max(dot,0)`；高光分母 `max(4*NdotV*NdotL, 1e-4)`（沿用现状）；`1 - F_avg*Ems` 分母 `max(..., 1e-5)`（新增，O3 未保护）；`roughness=max(pbr.mrAlpha.y,1e-4)`（沿用现状）；`ior=0` 直接取 `iorF0=1`，不进 pow；`specularColorFactor` 可 >1 但 `f0Base` clamp 到 1；`specularWeight` 不 clamp（O3 口径）。 |
| 输出如何进入后续链路 | `specularWeight/f0Base/f90` 由 FS 纹理采样后作为参数传入 `gltfPbrLight()`；光循环产出 `L_dielectric/L_metal` 按 metallic 合成，再叠加 sheen/clearcoat、transmission 削减、volume attenuation（既有层序不变）；IBL 分支用同一组 F0/weight 走新的 `gltfPbrIblGgxFresnel`，替换当前 `fresnelSchlickRoughness + gltfPbrEnvBRDF`。`ext.ior` 的 ior 仍供透射 `eta=1/max(ior,1.0001)` 使用（现有代码）。**两个 feature 位都未置时保持现有数值路径逐字节不变**（既有 90+ 基线零漂移）。 |

### 2.3 与官方实现的有意偏离（逐条登记）

| # | 官方口径 | 拟实现 | 理由与依据 |
| --- | --- | --- | --- |
| D1 | O2 README non-normative：`f0 = min(iorF0*color,1)*specular`、`f90=specular`；O3 `getSpecularInfo` 存的是未乘 weight 的 `f0_dielectric`，在 `pbr.frag:261` 乘 weight | 采用 O3 存储形态（`f0Base` 与 `specularWeight` 分离），punctual 数学结果与 README 完全等价：`weight*(f0Base+(1-f0Base)*Schlick^5)` | O3 官方实现的形态可直接喂给 IBL 多次散射公式；README 该段标注 non-normative |
| D2 | O2 README `fresnel_mix` 只给单次散射 | IBL 采用 O3 `getIBLGGXFresnel` 的 FssEss+FmsEms（含多次散射能量补偿） | O3 官方参考实现；specular/roughness 视觉对照以此为准 |
| D3 | O3 `FmsEms = .../(1 - F_avg*Ems)` 无除零保护 | 分母 `max(1 - F_avg*Ems, 1e-5)` | 纯数值保护，不改变正常输入结果 |
| D4 | O2 `KHR_materials_ior`：`ior=0` 永久兼容模式，「Fresnel 项=1」指 **IOR 导出的法向反射项=1**；O2 specular §9.2 由此令 F0 完全由 specularColor 控制 | `iorF0=1`；角依赖 Schlick 保留为 `specularColor↔specularWeight`（即 spec-gloss 模型本身的角依赖），不把最终 Fresnel 强制成常数 1 | 与 O3 `getIorInfo` 的 `pow((0-1)/(0+1),2)=1` 及 O2 specular §9.2 转换规则一致 |
| D5 | O3 `getSpecularUV()/getSpecularColorUV()` + `sampleLinear` | WE3D 现有 `gltfPbrTransformUv/gltfPbrSelectUv` + 纹理格式 `rgba8unorm` / `rgba8unorm-srgb` | 同一 glTF §5.30 语义；sRGB 由 GPU 格式解码，alpha 天然线性 |
| D6 | O3 在贡献层 `mix(l_dielectric_brdf, l_metal_brdf, metallic)`；现状 WGSL 先把 F0 按 metallic 混合再算一次 Fresnel | **仅当 specular/ior 位启用时**改为 O3 的「介电/金属分别算 Fresnel → 按 metallic 混贡献」；未启用时保持现状 | 修正 F0 与 metallic 混合顺序错误；功能门控保证其他用例与既有基线零漂移 |

## 3. GLSL → WGSL 逐行对照（编码前必填）

| 官方 GLSL（文件:行） | 拟写 WGSL（文件/函数） | 偏离说明 |
| --- | --- | --- |
| `material_info.glsl:281` `vec4 specularTexture = vec4(1.0)` | `gltfPBR.fs.wgsl`：`var specularA=1.0; var specularRGB=vec3f(1.0);` 仅当 `specularIor.w` 相应 flag 置位才采样 | 无纹理分量恒 1（O1 §3.9.2）；flag 使用保留槽，不改冻结 feature 位表 |
| `material_info.glsl:283` `specularTexture.a = texture(u_SpecularSampler, getSpecularUV()).a` | `textureSample(u_texture_specular, u_sampler_specular, uvSpecularT).a`；纹理格式 `rgba8unorm`（A 线性） | UV 改走 WE3D T·R·S（D5）；binding 16/17 |
| `material_info.glsl:286` `specularTexture.rgb = texture(u_SpecularColorSampler, getSpecularColorUV()).rgb` | `textureSample(u_texture_specularColor, u_sampler_specularColor, uvSpecularColorT).rgb`；纹理格式 `rgba8unorm-srgb` | sRGB→linear 由 GPU 格式完成（D5）；binding 18/19；与上一行各自独立 UV/transform |
| `material_info.glsl:289` `info.f0_dielectric = min(info.f0_dielectric * u_..._specularColorFactor * specularTexture.rgb, vec3(1.0))` | `lobe_specular.wgsl` 新函数 `gltfPbrSpecularF0Base(iorF0, specularColorFactor, texRGB) -> min(iorF0*specularColorFactor*texRGB, vec3f(1.0))` | 逐行等价；删除现有 `gltfPbrSpecularF0` 中「先乘 weight 再 clamp 再 mix metallic」的错误顺序（D1/D6） |
| `material_info.glsl:290-291` `info.specularWeight = factor*tex.a; info.f90_dielectric = vec3(weight)` | FS 计算 `specularWeight = pbr.specularIor.x * specularA`，`f90 = vec3f(specularWeight)`，传入 `gltfPbrLight()` | 现有链路完全没有 weight/f90，本次新增（D1） |
| `material_info.glsl:401` `info.f0_dielectric = vec3(pow((u_Ior-1.0)/(u_Ior+1.0), 2.0))` | `lobe_specular.wgsl:gltfPbrIorToF0(ior)`；兼容模式直接返回 1.0，否则 `(ior-1)/(ior+1)` 平方并 clamp | 现有函数形态保留；补 `ior=0 → 1` 明确分支（D4）；illegal ior<1 已由 handler 回退 |
| `brdf.glsl:11-14` `F_Schlick(vec3 f0, vec3 f90, float VdotH)` | `lobe_specular.wgsl` 新函数 `gltfPbrSpecularFresnelSchlick(f0, f90, VdotH)`：`x=clamp(1-abs(VdotH),0,1); x2=x*x; f0+(f90-f0)*x2*x2*x` | 不修改 `brdf_f.wgsl:fresnelSchlick`（legacy f90=1 冻结）；新函数仅供 specular 路径 |
| `pbr.frag:261` `F_Schlick(f0_dielectric*specularWeight, f90_dielectric, abs(VdotH))` | `let Fd = gltfPbrSpecularFresnelSchlick(f0Base*specularWeight, vec3f(specularWeight), abs(dot(halfVector,wo)))` | 逐行等价；现有 `fresnelSchlick(max(dot(halfVector,wo),0), F0)` 仅在未启用扩展时保留 |
| `pbr.frag:266,316` `l_diffuse = ...; l_dielectric_brdf = mix(l_diffuse, l_specular_dielectric, dielectric_fresnel)` | `let specNoF = NDF*G / max(4*NdotV*NdotL, 1e-4); let dielectric = mix(diffuse, specNoF, Fd)` | 分母保护沿用现状 1e-4；O3 的 `BRDF_specularGGX` 不含 Fresnel，故把 F 从 specular 项移到 mix 权重 |
| `pbr.frag:262,315,334` `F_Schlick(baseColor,1,abs(VdotH)); l_metal_brdf=...; mix(l_dielectric_brdf,l_metal_brdf,metallic)` | `let Fm = gltfPbrSpecularFresnelSchlick(albedo, vec3f(1.0), abs(VdotH)); let metal = Fm*specNoF; let base = mix(dielectric, metal, metallic)` | D6；sheen/clearcoat/transmission/volume 叠加逻辑与层序不动 |
| `ibl.glsl:30-35` `NdotV=clampedDot(n,v); ab=texture(u_GGXLUT, clamp(vec2(NdotV,roughness),0,1)).rg; Fr=max(1-roughness,F0)-F0; kS=F0+Fr*pow(1-NdotV,5); FssEss=weight*(kS*ab.x+ab.y)` | FS 采样 `envBRDF = textureSample(u_ibl_dfg_lut, u_sampler_ibl_dfg_lut, vec2f(max(NdotV,0.0), roughness)).rg`；新函数 `brdf_ibl.wgsl:gltfPbrIblGgxFresnel(NdotV, roughness, f0Base, weight, ab)` 内做同样的 `kS/FssEss` | LUT 采样点相同（perceptual roughness，非 α）；纯函数不持有纹理/uniform（SHR 契约） |
| `ibl.glsl:37-42` `Ems=1-(ab.x+ab.y); F_avg=weight*(F0+(1-F0)/21); FmsEms=Ems*FssEss*F_avg/(1-F_avg*Ems); return FssEss+FmsEms` | 同函数内：`let Ems=1.0-(ab.x+ab.y); let Favg=weight*(F0+(vec3f(1.0)-F0)/21.0); let Fms=Ems*Fss*Favg/max(vec3f(1.0)-Favg*Ems, vec3f(1e-5)); return Fss+Fms` | D2/D3：新增多次散射与除零保护 |
| `pbr.frag:198-202,219` `F_ibl_dielectric=getIBLGGXFresnel(...,f0_dielectric,weight); mix(f_diffuse,f_specular_dielectric,F); F_metal_ibl=getIBLGGXFresnel(...,baseColor,1.0); mix(dielectric,metal,metallic)` | `gltfPBR.fs.wgsl` IBL 分支：`Fdi = gltfPbrIblGgxFresnel(NdotV,roughness,f0Base,weight,envBRDF); Fme = gltfPbrIblGgxFresnel(NdotV,roughness,albedo,1.0,envBRDF); specularIbl = mix(prefiltered*Fdi, prefiltered*Fme, metallic)`；漫反射用 `(1-max(Fdi))*ambientIbl` | D6；specular 启用时不再调用 `fresnelSchlickRoughness` + `gltfPbrEnvBRDF`（避免 LUT 二次应用）；未启用时保持现状 |
| `pbr.frag:58-65` 默认 `ior=1.5; f0_dielectric=0.04; specularWeight=1; f90=1` | 两 feature 位均未置：沿用 `gltfPbrF0()` / `fresnelSchlick()` / `gltfPbrEnvBRDF()` 原路径 | 基线冻结；未启用扩展的场景像素路径不变 |

## 4. 数据契约

- handler：`gltfExtensionHandlers.ts` 已注册 `KHR_materials_specular`（feature `ext.specular`，bit 23）与 `KHR_materials_ior`（feature `ext.ior`，bit 24，`dependencies: []`，与 `unlit` / `pbrSpecularGlossiness` 冲突）；字段解析与默认值无需重做，`asFactor3` 不会 clamp `[10,10,10]`。
- **parser 缺口（裸数据核对发现）**：`parseExtensions()` 只把 handler 的 `block` 原样写入 `description.extensions`，`specularTexture` / `specularColorTexture` 目前仍是裸 `{index:1}` 记录，不是 `I_GltfTextureRef`（只有 anisotropy 走 `normalizeAnisotropyTexture()`）。必须新增 `normalizeSpecularTextures()`，按 anisotropy 同款流程调 `parseTextureRef(..., 'a-linear'/'rgb-srgb', ...)` 并 `trackTextureFeatures()`，否则 GPU 侧拿不到 colorSpace / channels / sampler / transform。
- description 字段 / uniform 槽位：
  - 现有 `specularIor` = `[specularFactor, ior, compatibilityMode, 保留]` → 将 `.w` 定义为纹理 flag：`bit0=specularTexture 存在`、`bit1=specularColorTexture 存在`；`specularColor.rgb` 为 factor（纹理乘子在 FS 内乘）。
  - 新增 4 个 vec4f：`uvSpecular/uvSpecularExtra`、`uvSpecularColor/uvSpecularColorExtra`（T·R·S + cos/sin + texCoord）；uniform 416 B → **480 B**，追加在现有 `uvAnisotropyExtra` 之后，core 80 B 与批 B 144 B 偏移不变。
  - 纹理槽新增 `specular`(binding16/17) 与 `specularColor`(binding18/19)，格式分别 `rgba8unorm` / `rgba8unorm-srgb`；缺席槽用默认纹理+采样器占位；`gltfMaterials.ts` 按 description 的 TextureRef 加载。
- feature 位与门控：冻结位表不动（不新增 bit）；进入新 F0/Fresnel 路径的门控为 `has(bit23) || has(bit24)`；两张扩展纹理的采样各自由 `specularIor.w` 的 bit0/bit1 控制；`specularWeight` 为 0 时高光归零、漫反射不被抑制（自然退化）。

## 5. 实现步骤

1. **原理与对照表经用户确认**（本文件 §2/§3；未完成不得编码）。
2. 数据契约补齐：先加 `normalizeSpecularTextures()`（裸 textureInfo → `I_GltfTextureRef`，channels/colorSpace 分别为 `a-linear` / `rgb-srgb`）；再补 `GltfPBRMaterial` 新 UV vec4 + 纹理 flag 写入 + 两组纹理槽/绑定；`gltfMaterials.ts` 按规范化 ref 加载两张纹理；CPU 单测断言 uniform 偏移 416..479 与 flag。
3. WGSL：`lobe_specular.wgsl` 写 `gltfPbrSpecularF0Base` / `gltfPbrIorToF0(compat)` / `gltfPbrSpecularFresnelSchlick`；`brdf_ibl.wgsl` 写 `gltfPbrIblGgxFresnel`；`gltfPBR.fs.wgsl` 采样两纹理并把 `specularWeight/f0Base/f90` 传入 `gltfPbrLight()`，punctual/IBL 按 §3 改路径（feature 门控）。
4. 验证：`npm run test:browser`（5 renderMode 编译 + uniform 写入断言）→ 人工浏览器加载 `CompareSpecular.glb` 与官方 `screenshot_Large.jpg` 对照（单变量实验，结果说明，收口回退）→ e2e 新用例/局部基线 → `npm run e2e-index` → 提交前 `npm run ci`。

## 6. 验收标准

- 官方对照模型 `CompareSpecular` 两球差异（无色 vs 染色/强度）可见且与官方截图一致（用户人工确认）。
- `test:browser` 通过；`npm run ci` 全绿（提交时）；既有基线零漂移。
- 不影响其他扩展用例；`specularFactor=0` 时介电高光消失、金属球不受影响。

## 7. 依赖 / 风险

- 依赖：与 ior 共 `specularIor` vec4，须同批（D1）实现；D1 先行硬约束；P-02 的 ior 实现复用本文件的 `iorF0` 口径，不得二次改 F0 公式。
- 被依赖：被全部 lobe（F0 基础）；改变 F0 合成顺序会影响 iridescence/transmission，需以 feature 门控隔离并回归。
- 风险：`CompareSpecular.glb` 同时使用两张纹理且 `specularColorFactor=[10,10,10]`，clamp 顺序错误会直接产生过曝/偏色；纹理格式选错（A 被 sRGB 解码）会改变 `specularWeight`。

## 8. `CompareSpecular.glb` 裸数据核对（2026-12-04）

> 只读解析 GLB JSON chunk 与内嵌图片；未修改资产。结论：**绝大多数裸数据与方案预期一致，但发现 1 项数据契约缺口（parser 未规范化 specular 纹理）**，已回写 §4/§5。

### 8.1 逐项核对

| 裸数据 | 实测值 | 与预期 |
| --- | --- | --- |
| GLB / asset | glTF 2.0；`extensionsUsed=["KHR_materials_specular"]`；无 `extensionsRequired` | ✅ 只需一个 handler，无 required 拒载 |
| scene / nodes | 1 scene、2 nodes：x=−0.525 / +0.525，同旋转四元数；各挂 mesh 0/1 | ✅ 左右双球对照，与官方截图构图一致 |
| meshes | 每球 1 primitive，`mode=4`，属性 `POSITION/NORMAL/TEXCOORD_0`，2625 顶点 / 15360 索引；两球几何相同 | ✅ 无 TANGENT / 无 morph / 无 skin；本扩展不涉及切线空间 |
| material 0（左） | `glTF Logo`；`metallicFactor=0`、`roughnessFactor=0.4`、`baseColorTexture.index=0`；**无 extensions** | ✅ 默认 F0=0.04、weight=1，走未启用路径，正好作基线对照 |
| material 1（右） | `glTF Logo Specular`；同样的 MR 数值；`specularFactor=1`、`specularColorFactor=[10,10,10]`、`specularTexture.index=1`、`specularColorTexture.index=1` | ✅ 与 §1 预期一致；`>1` 的 color factor 是规范允许（O2 明确最终 clamp 到 1），`asFactor3` 未 clamp |
| textures / images | texture0→image0 JPEG 2048×1024（baseColor，sRGB）；texture1→image1 PNG 1024×512 RGBA8（两张 specular 纹理共用） | ✅ 两张扩展纹理必须走 T·R·S 与各自色彩空间；共用 image 不是假定，是裸数据事实 |
| samplers | **无 `samplers` 字段** → 全走 glTF 默认（REPEAT + LINEAR_MIPMAP_LINEAR） | ✅ 与 `gltfTextures.ts` 缺省 REPEAT 修复一致；TEXCOORD_0 的 u 范围 [−0.15,1]，正是需要 REPEAT 的情形 |
| textureInfo | 两处均只有 `index`，无 `texCoord`、无 `KHR_texture_transform` | ✅ uv0 + 单位 T·R·S；无需新 UV 语义分支 |
| image1 通道（解码统计） | R∈[52,255] 均值 144、G∈[0,234] 均值 4.8、B∈[0,93] 均值 1.3；A∈[0,255] 均值 126 | ✅ 非二值遮罩：alpha 平滑变化 → `specularWeight` 平均≈0.494；RGB 深红 → 染色高光 |
| 按公式折算 | `srgbDecode(RGB)` 均值≈(0.315,0.011,0.001)，`f0Base=min(0.04×10×rgb,1)` 均值≈(0.126,0.004,0.000)，R 峰值 0.4 | ✅ 右球应呈红色调高光、左球为中性 0.04；与 `screenshot_Large.jpg` 的视觉差异方向一致 |
| 相机 / 光照 | GLB 内无 camera / light；官方截图由 Babylon.js Sandbox 外部配置生成 | ⚠️ 只能做定性视觉核对，不做像素级基线（与 S2 E3 口径一致） |

### 8.2 核对后的方案修正

1. **数据契约缺口（阻断编码前必须补）**：`specularTexture` / `specularColorTexture` 在 `description.extensions` 里目前是裸 `{index:1}`。需在 `gltfMaterialParser.ts` 增 `normalizeSpecularTextures()`（仿 `normalizeAnisotropyTexture()`），把两者转成 `I_GltfTextureRef`（channels `a-linear` / `rgb-srgb`），并 `trackTextureFeatures()`；否则 `gltfMaterials.ts` 无法按 ref 加载、UV transform/sampler 语义丢失。
2. **D6 的验证盲区**：本资产 `metallicFactor=0`，「介电/金属按 metallic 混贡献」的差异在此模型上看不出来；D6 需靠单测或另建 metallic>0 + specular 的用例验证，不能只用 `CompareSpecular` 结案。
3. **两张纹理共用 image 的实现选择**：可共享一张 sRGB 纹理同时取 RGB/A（sRGB 格式不解码 alpha），但那会引入「按 index 相同与否分支」的资产相关逻辑；按 §4 维持两个通用纹理槽，不用特例优化。
4. **现状错因被裸数据证实**：现有 `gltfPbrSpecularF0()` 只算 `0.04×1×[10,10,10]=[0.4,0.4,0.4]` 且不采样纹理，右球会得到**均匀中性 0.4 高光**；裸数据要求的是随 PNG alpha/RGB 变化的**深红图案化高光**（R 均值≈0.126、G/B≈0）。这正是 P-01 必须重建纹理链与 F0 合成顺序的直接证据。

## 9. 实施与验证记录（2026-12-04）

- 已按 §4/§5 完成编码（未提交 git）：`gltfMaterialParser.ts` 新增 `normalizeSpecularTextures()`；`GltfPBRMaterial.ts` 扩到 480 B、新增 4 个 UV vec4、flag 写入与 binding16–19；`gltfMaterials.ts` 按 `rgba8unorm` / `rgba8unorm-srgb` 加载两纹理；`lobe_specular.wgsl` / `brdf_ibl.wgsl` / `gltfPBR.fs.wgsl` 按 §3 改 F0、Fresnel 与 IBL；相关单测/snapshot 断言已同步。
- 门禁：`npm run ci:no-e2e` 全绿（lint / format:check / check:quality / typecheck / test:run / test:browser / check:exports / build:lib）；`test:browser` 中 `GltfPBRShader.browser.test.ts` 通过，5 renderMode WGSL 编译正常。
- 运行时自检（agent-browser 打开 `ext_specular.html`）：material 1 的 `uniformGPUBufferSize=480`、`specularIor=[1,1.5,0,3]`（flag bit0+bit1）、`specularColor=[10,10,10,0]`、两张 specular 纹理槽均已加载、UV 为单位变换；控制台无 WebGPU / 纹理加载错误。
- 人工浏览器验证：用户对照官方 `screenshot_Large.jpg` 复核后判定**通过**（2026-12-04）。
- e2e 收口：新增 `e2e-cases/gltfPbr/ext_specular.{html,ts}`（与人工验证页同相机 / 光照 / tone mapping）。按用户「examples 人工复核通过后才可建对应 e2e」的约束，逐项确认后只保留 `ext_specular` / `gltfPbr_core_mr` / `gltfPbr_basic_mr` 三个已复核示例的 e2e；删除未复核的 `ext_anisotropy` / `gltfPbr_batch_b` 用例与基线，并删除非示例的 `tests/e2e/gltfPbr.spec.ts` 及其专用快照。`npm run e2e-index` 刷新至 **93 cases**；最终新增 GPU 基线 3 张，**未做全量更新**，legacy 的 `examples.spec.ts-snapshots/material-pbr-sphere.png` 未改。
- 提交前门禁：`npm run ci` 全绿（lint / format:check / check:quality / typecheck / test:run / test:browser / check:exports / build:lib / test:e2e，e2e **94/94**）。本轮**未提交 git**，由人工按 §六 约定提交。

## 10. 契约预留回填（2026-12-07）

> 依据 `../../gbuffer/README.md` §2。本节**只补契约**，不重做实现、不改已验证的数值路径、不新增 GPU 基线。

| 契约项 | 内容 | 状态 |
| --- | --- | --- |
| 字段清单 | `specularColorFactor`(3) / `specularFactor` / `ior` / compat flag；`featureMask` bit23 / bit24 | ✅ 已登记 |
| 位宽 / 默认值 | `ior=1.5`、F0 clamp ≤ 1；`ior` / `specularWeight` 需 ≥ f16 或归一化后量化并登记容差（8bit 不足） | 🔵 待 S5 defer 兼容路径定 lobe 通道格式 |
| defer 消费点 | `deferRender.fs.wgsl` 的 F0 / dielectric Fresnel 分支（S5 defer 兼容路径独占文件） | ⬜ S5 |
| S2 侧验收 | 数据契约测试补「F0 与 specularWeight 在 forward / defer 口径一致」断言；5 renderMode 编译 smoke | ⬜ 待实施 |

- 涉及 S1 冻结契约的变更按 `../../s1/f2-review-record.md` §4 第 3 条走 RFC 修订登记；本节不改 `src/we`。


