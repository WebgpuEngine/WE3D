# P-07 · KHR_materials_ior 实现方案（透明语义部分）

> 状态：**F0/数据契约明确部分已随 P-01 specular 提交；本文记录 ior 的透明语义部分（eta 折射 / 透射 Fresnel / compat +∞ / clearcoatF0），并入 D3 transmission 阶段落地**。历史实验与视觉复核记录已归档至 `../_archive/`，不作为实现依据。
> 依赖顺序：见 `../S2-工作方案.md` §S2-D「8 项扩展实现顺序」（二次审计：ior 从 D1 移到 D3；透明语义依赖透射链路存在）。
> 本文件 §2/§3 的 F0 公式部分作为 P-01 的既有依据保留；eta/compat/clearcoatF0 的验证归 P-06 transmission。代码中的实现痕迹不作为流程依据，仅用于现状对照。

## 1. 扩展定义与官方依据

- **O2 规范**：`KHR_materials_ior` README（2026-12-04 复核 `main` 快照）。
  - `ior` 为可选 number，默认 **1.5**；正常有效值 **≥1**，**0 是特殊允许值**；典型 1～2，罕见 >2。
  - 不得与 `KHR_materials_pbrSpecularGlossiness`、`KHR_materials_unlit` 用于同一材质。
  - `ior=0` 是 **specular-glossiness 永久兼容模式**：有效 IOR = +∞；Fresnel 项必须恒为 1.0，与视线/光线方向无关；所有材质特性必须把 IOR 视为 +∞；不可动态切换，动画采样器禁止 0 或 <1。
  - 与 `KHR_materials_specular` 同用时，Fresnel 被 `specular` / `specularColor` 进一步缩放；与 `transmission` / `volume` 同用时影响透射强度与折射。
  - Implementation 段明确 **non-normative**：`dielectric_f0 = ((ior-1)/(ior+1))^2`，`ior=1.5 → 0.04`。
- **O3 参考实现**：`d:\tools\tom\gltf\glTF-Sample-Renderer\glTF-Sample-Renderer-1.1.0\source\Renderer\shaders\`
  - `material_info.glsl:398-405` `getIorInfo()`；`material_info.glsl:378` `clearcoatF0` 由 `info.ior` 推导；
  - `pbr.frag:58-65,72-74,261,266,291-295,315-334` 默认值、宏门控、Fresnel、透射与层合成；
  - `brdf.glsl:11-14` `F_Schlick(vec3 f0, vec3 f90, VdotH)`；
  - `ibl.glsl:26-43` `getIBLGGXFresnel()`；`ibl.glsl:59-65,70-119` 透射采样/折射/体积衰减；
  - `functions.glsl:81-86` `applyIorToRoughness()`（透射粗糙度按 IOR 缩放）；`punctual.glsl:76-93,128-141` `getPunctualRadianceTransmission()` / `getVolumeTransmissionRay()`。
- **O4 交叉核对**：`d:\tools\tom\gltf\glTF-Sample-Viewer\glTF-Sample-Viewer-1.0.10\source\Renderer\shaders\`
  - `material_info.glsl:352-358` 同公式（旧命名为 `f0`）；`material_info.glsl:327-333` 同样由 `info.ior` 推 clearcoatF0；`pbr.frag:231` 透射光线同样 `1.0/ior`。O4 仅为旁证，数值口径以 O3 1.1.0 为准。
- **口径裁决**：规范性语义（字段、默认值、取值范围、互斥、兼容模式）以 O2 README 为准；数值实现以 O3 GLSL 为准；两者不一致处登记在 §2.3。
- **官方对照资产**：`public/models/gltf/base/extensions/CompareIor/CompareIor.glb` + `screenshot/screenshot_Large.jpg`（Babylon.js Sandbox 截图，只能定性核对）。

## 2. 原理与数据流（编码前必填）

### 2.1 原理

`KHR_materials_ior` 只有一个标量 `ior`，不引入纹理。它同时影响三条链路：

1. **介电 Fresnel / F0**：`ior` 推导法向入射反射率 `F0 = ((ior-1)/(ior+1))^2`，进入 `fresnel_mix(diffuse, specular)`；`ior=0` 时该 IOR 导出项取 1（+∞ 极限），O2 要求整体 Fresnel 与视角无关。
2. **clearcoat F0**：O3/O4 均用同一个 `info.ior` 推 clearcoat F0，而不是固定 0.04。
3. **transmission / volume 折射**：折射率比 `eta = 1/ior` 进入 `refract(-v, n, eta)`，同时 O3 用 `applyIorToRoughness(alphaRoughness, ior)` 调整透射粗糙度。

WE3D 中 ior 与 specular 共用 `specularIor` vec4 与同一条 F0/Fresnel 通路：ior 只提供 `iorF0`，`specularColor` / `specular` 在其上做 clamp 与权重缩放；未启用两个 feature 位时保持核心 MR 数值路径不变。

### 2.2 完整公式链

```text
ior = material.extensions.KHR_materials_ior.ior        // 默认 1.5；0=兼容模式；0<ior<1 告警回退 1.5
compat = (ior === 0)
iorF0  = compat ? 1 : clamp(((ior-1)/(ior+1))^2, 0, 1)  // ior=1.5 → 0.04；ior=2.42 → 0.1724

// 与 specular 共用（无 specular 时 factor=1 / color=1 / texture=1）
f0Base        = min(iorF0 * specularColorFactor * specularColorTexture.rgb, 1)  // 先 clamp
specularWeight= specularFactor * specularTexture.a
f90           = specularWeight

// punctual（O3 pbr.frag:261,266,315-334）
F_d = F_Schlick(f0Base * specularWeight, f90, abs(V·H))
F_m = F_Schlick(baseColor, 1, abs(V·H))
L_d = (1 - F_d) * L_diffuse + F_d * L_specNoF
L_m = F_m * L_specNoF
L   = mix(L_d, L_m, metallic)

// IBL（O3 ibl.glsl:26-43，split-sum + Fdez-Aguera 多次散射；现状 gltfPbrIblGgxFresnel 逐行等价）
ab    = DFG_LUT(NdotV, perceptualRoughness).rg           // 每片元 1 次
Fr    = max(vec3(1 - perceptualRoughness), f0Base) - f0Base
kS    = f0Base + Fr * pow(1 - NdotV, 5)
Ems   = 1 - (ab.x + ab.y)
FssEss= specularWeight * (kS * ab.x + ab.y)
F_avg = specularWeight * (f0Base + (1 - f0Base)/21)
F_ibl = FssEss + Ems*FssEss*F_avg / max(1 - F_avg*Ems, 1e-5)  // O3 无 max 保护，WE3D 加 1e-5

// clearcoat（O3 material_info.glsl:378）
// 注意：clearcoatF0 必须由「原始 ior」推导（=iorF0），不得用已被 specularColor 调制的 f0Base；
//       O3 执行顺序 getIorInfo → getClearCoatInfo → getSpecularInfo，clearcoat 在 specular 之前读取 info.ior。
clearcoatF0 = compat ? 1 : iorF0                         // +∞ 极限 = 1；当前 WGSL 仍固定 0.04（D5）

// transmission / volume
eta       = 1 / ior                                      // compat=+∞ → eta→0；当前 WGSL 用 1/max(ior,1.0001)（D1）
refracted = refract(-viewDir, normal, eta)               // eta=0 时 refracted=-normal（光折向面法线），无 NaN
exit      = worldPos + refracted * thickness * modelScale // O3 thickness 在 local space，需 modelMatrix 缩放
alpha_t   = applyIorToRoughness(alphaRoughness, ior)      // = roughness * clamp(ior*2-2, 0, 1)；O3 functions.glsl:81-86

```

### 2.3 与官方实现的有意偏离 / 待确认差异（逐条登记）

> 分级说明：以下偏离并非全部是「故意不看齐官方」。
> - **待修缺口（D1 / D5）**：违反 O2 的 `MUST`（compat 全特性 +∞、clearcoatF0 由 ior 推导），本方案正是为了补齐。
> - **已等价看齐（D2 / D3 / D7）**：数值与 O3 逐行一致，仅写法更明确。
> - **架构简化（D4）**：WE3D 透射用屏幕空间单次折射替代 O3 的完整体积 BTDF，属 S2-E1 立项边界，非本方案可顺带解决。
> - **等价门控（D6）**：feature 位与 O3 宏都是「启用才走该路径」，行为等价；未启用时保留旧 MR 路径仅为零漂移。

| # | 官方口径 | 拟实现 / 现状 | 理由与依据 |
| --- | --- | --- | --- |
| D1 | O2：compat 下 Fresnel 恒 1，所有特性把 IOR 视为 +∞ | 基础介电 F0=1、f90=weight 已由 D1 覆盖；但 transmission 当前 `eta=1/max(ior,1.0001)`（ior=0 → ≈0.9999，等同空气），clearcoat 也未走 +∞ | **待修正**：符合 O2「所有材质特性」；需用户确认后改 compat 分支 `eta→0` 与 clearcoatF0→1 |
| D2 | O2 Implementation 段 non-normative；O3/O4 数值一致 | 采用 O3 公式 `pow((ior-1)/(ior+1),2)`，正常范围逐行等价 | README 该段标注 non-normative；数值以 O3 为准 |
| D3 | O3 `getIorInfo` 不特判 ior=0，`pow((-1)/(1),2)=1` 天然得到 1 | 显式 compat 分支返回 1，并避免 `ior+1=0` 类退化 | 与 O3 数值一致，同时落实 O2 恒 1 语义 |
| D4 | O3 透射含 `applyIorToRoughness`、modelMatrix 缩放、GGX LUT 的 `f0/f90`；O4 同 | WE3D 现状是屏幕空间单次 `refract` + 背景采样，`max(thickness,0.2)` 下限，`transmissionFactor` 削减漫反射/最终混合 | S2-E1 既有简化；`CompareIor` 只能定性核对；`max(thickness,0.2)` 非规范，收口前应评审移除。`applyIorToRoughness=roughness*clamp(ior*2-2,0,1)`，本资产 ior=1.5/2.42 均使 `clamp`=1，故该子项在本用例视觉差异为 0；真正的 D4 差异来自 modelScale 与 GGX LUT Fresnel |
| D5 | O3/O4 clearcoatF0 由 `info.ior` 推导 | `lobe_clearcoat.wgsl:18` 固定 `0.04 + 0.96*...` | 资产不含 clearcoat，不影响本用例；但 ior+clearcoat 组合需补，待确认后修 |
| D6 | O3 先算介电/金属 Fresnel 再按 metallic 混贡献 | 现状仅在 `bit23 || bit24` 时走该路径；未启用时保留核心 MR 原路径 | 保证既有基线零漂移；P-01 D6 同口径 |
| D7 | O2 禁止动态切换 compat 模式 | WE3D 无材质扩展字段动画通道，handler 只在解析时产出 compat | 无需运行时切换逻辑；后续若支持动画须拒绝 targeting ior<1 |

### 2.4 填表项

| 项 | 内容 |
| --- | --- |
| 输入字段 | JSON：`KHR_materials_ior.ior`（默认 1.5，≥1 或 0；0<ior<1 告警回退 1.5）。派生：`compat`、`iorF0`、`clearcoatF0`、`eta`。与 `KHR_materials_specular` 共用 `specularIor` vec4；无 IOR 纹理。 |
| 数学公式 | 见 §2.2。正常范围 F0 逐行等价 O3；compat 为 +∞ 极限；`metallic` 合成顺序按 D6 门控。 |
| 坐标系 / 单位 | `n/v/h` 为世界空间单位向量（沿用 `gltfPBR.fs.wgsl`）；`V·H` 由 `pbr.frag:259` `clampedDot` 计算、`261` 传 `abs(VdotH)`（现状 WGSL 在 `gltfPbrSpecularFresnelSchlick` 内取 `abs`，等价）；`ior` / `F0` / `eta` 无量纲；`thickness` 为 local space 长度（O3 需乘 modelScale，现状未做，见 D4）；UV 沿用 glTF V 轴与 T·R·S，不手工翻转。 |
| 采样点与权重 | IOR 本身**不采样**。每片元 IBL DFG LUT 1 次，点 `clamp(vec2(NdotV, perceptualRoughness),0,1)`，权重由 `f0Base/specularWeight` 通过 `gltfPbrIblGgxFresnel` 施加；prefiltered cube 1 次；transmission 背景 1 次（折射点 NDC→UV）。`CompareIor` 的 transmissionTexture 乘子为 R 通道，非二值。 |
| 退化保护 | `compat=1 → iorF0=1`，不走普通 pow；`ior<1 && ior!==0 → 1.5`；`eta` 分母现状 `max(ior,1.0001)`，D1 修正后 compat 走 `eta=0`；`NdotV/NdotL=max(dot,0)`；高光分母 `max(4*NdotV*NdotL,1e-4)`；多次散射分母 `max(1-F_avg*Ems,1e-5)`；`roughness=max(mrAlpha.y,1e-4)`；`specularWeight=0` 自然消光。 |
| 输出如何进入后续链路 | `iorF0 → f0Base`（P-01 通路）→ punctual `F_Schlick` 与 IBL `gltfPbrIblGgxFresnel` → 按 metallic 合成 → sheen/clearcoat/transmission/volume 既有层序不变；`ior → eta` 进入 transmission pass；`ior → clearcoatF0` 为待补链路（D5）。两 feature 位都未置时数值路径逐字节不变。 |

## 3. GLSL → WGSL 逐行对照（编码前必填）

| 官方 GLSL（文件:行） | 拟写 / 现状 WGSL（文件/函数） | 偏离说明 |
| --- | --- | --- |
| `pbr.frag:58-65` 默认 `ior=1.5; f0_dielectric=0.04; specularWeight=1; f90=1` | `gltfPBR.fs.wgsl:167-176` 初始化 `F0/f0Base/specularWeight/f90`，门控 `hasSpecular = bit23 || bit24` | 默认值等价；GLSL 宏改为 feature 位门控 |
| `pbr.frag:72-74` `#ifdef MATERIAL_IOR materialInfo = getIorInfo(...)` | FS 在 `hasSpecular` 分支调用 `gltfPbrIorToF0(pbr.specularIor.y, pbr.specularIor.z)` | bit24 可单独启用；不新增宏 |
| `material_info.glsl:398-405` `f0_dielectric = vec3(pow((u_Ior-1)/(u_Ior+1),2)); info.ior = u_Ior` | `lobe_specular.wgsl:gltfPbrIorToF0`：compat → 1；否则 `clamp(f*f,0,1)`；`info.ior` 对应 `specularIor.y` | D2/D3：正常范围逐行等价；compat 显式分支；clamp 为数值保护 |
| `material_info.glsl:289-291` `f0=min(f0*specularColorFactor*tex.rgb,1); weight=factor*tex.a; f90=weight` | `gltfPbrSpecularF0Base()` + FS `specularWeight = pbr.specularIor.x * specularA` | ior 单独启用时两乘子均为 1，退化为 `iorF0`；顺序与 P-01 一致 |
| `brdf.glsl:11-14` `F_Schlick(f0, f90, VdotH)` | `gltfPbrSpecularFresnelSchlick()`：`x=clamp(1-abs(VdotH),0,1); f0+(f90-f0)*x^5` | 逐行等价；不修改 legacy `brdf_f.wgsl` |
| `pbr.frag:261,266,315-334` 介电/金属分别 Fresnel 再 `mix(...,metallic)` | FS `235-247,256`：`Fd/Fm → diffuse/specular/metalLayer → mix(baseLayer,metalLayer,metallic)`（`250-252` 为 transmission 削减漫反射） | D6：仅 `hasSpecular` 时走新路径 |
| `ibl.glsl:26-43` `NdotV; ab=LUT(NdotV,roughness).rg; kS; FssEss; FmsEms` | `brdf_ibl.wgsl:gltfPbrIblGgxFresnel(NdotV,roughness,f0Base,weight,ab)`；FS `302-310` 采样 LUT 一次 | 数学等价；LUT 点相同（perceptual roughness）；多次散射分母 1e-5 保护 |
| `material_info.glsl:378` `clearcoatF0 = vec3(pow((info.ior-1)/(info.ior+1),2))` | `lobe_clearcoat.wgsl:18` 固定 `0.04 + 0.96*pow(1-VdotH,5)` | **D5 偏差**：需确认后把 `iorF0/compat` 传入 clearcoat；本资产无 clearcoat |
| `pbr.frag:291-295` `transmissionRay = getVolumeTransmissionRay(n,v,thickness,ior,modelMatrix); getPunctualRadianceTransmission(...,f0,f90,ior)` | FS `250-252` 削减漫反射 + `471-485` 屏幕折射 `eta=1/max(ior,1.0001)` | **D4 偏差**：无 `applyIorToRoughness` / modelScale / GGX LUT Fresnel；`max(thickness,0.2)` 非规范 |
| `functions.glsl:81-86` `applyIorToRoughness(alpha,ior)`（定义）+ `punctual.glsl:79,87-89` 调用并进入 GGX BTDF | 未实现独立函数；现状透射路径不经过 GGX BTDF | D4：现状用同一 `roughness` 与固定屏幕采样；需单列决策，不混入本次最小修正 |
| `ibl.glsl:70-119` `refract(-v,n,1/ior)` + attenuation + `f0*brdf.x + f90*brdf.y` | FS `473-485`：`refract(-viewDir,normal,eta)` + `gltfPbrVolumeAttenuation`；透射路径不再乘 GGX LUT Fresnel | D1/D4：compat 的 `eta` 需改为 +∞ 极限；attenuationColor 默认白色时无衰减 |
| O2 compat「Fresnel MUST 1.0；所有特性 IOR=+∞；不可动态切换」 | ior=0 → `f0Base=1`、`f90=weight`；transmission 仍 `eta≈0.9999`；无动画通道 | **D1 待修**：基础 Fresnel 已满足，transmission/clearcoat 未满足；动画限制天然满足 |
| O4 `material_info.glsl:352-358 / 327-333`（旧命名 `f0`） | 与 O3 同公式、同 clearcoat 推导 | 旁证一致；无新增偏离 |

## 4. 数据契约

- **handler**：`gltfExtensionHandlers.ts` 已注册 `KHR_materials_ior`，feature `ext.ior`（bit 24，`dependencies: []`，与 `unlit` / `pbrSpecularGlossiness` 冲突）；`ior` 缺省 1.5，`0<ior<1` 告警回退，`ior=0` 产出 `compatibilityMode=true`。本轮无需新增 handler。
- **description / uniform 槽位**：`description.extensions['KHR_materials_ior']` → `GltfPBRMaterial.ts` 写入 `specularIor = [specularFactor, ior, compatibilityMode, textureFlag]`（偏移 80..95）；`specularColor.rgb` 为 factor。ior 无纹理、无新 uniform、无新 binding；当前 uniform 仍为 480 B。
- **feature 位与门控**：冻结位表不动；F0/Fresnel 新路径门控 `has(bit23) || has(bit24)`；透射门控 `bit25 && transmission.y>0.5`；volume 门控 `bit26`。`specularIor.w` 的 bit0/bit1 仅属于 P-01 两张 specular 纹理，ior 单独启用时为 0。
- **待补契约**：D1 修正需在 `gltfPbrLight` 可见 `pbr.specularIor.z`，transmission pass 已可读取；D5 需把 `iorF0` 作为 `gltfPbrClearcoatBRDF` 的新参数或由 FS 计算后传入，不改变 uniform 布局。

## 5. 实现步骤

1. **用户确认本文件 §2/§3**（硬性流程第 3 步；未完成不得改 WGSL）。
2. 确认后做**最小修正**：compat 下 `eta=0`（不得再走 `max(ior,1.0001)`）；clearcoatF0 使用 iorF0；补 CPU 单测断言 `specularIor.y/z` 与 feature 位。
3. 单变量实验（调试态，收口回退）：不透明球 `ior=1.0/1.5/2.42` 验证纯 F0；`ior=0` 验证 compat；`ior+clearcoat` 验证 D5；每次只改一个变量并记录结果。
4. `npm run test:browser`（WGSL 可编译）+ 人工浏览器对照 `CompareIor.glb` 与官方截图；按 `备忘录-glTF规则化与调试纪律.md` §一收口回退实验开关。
5. e2e 与基线另受 `AGENTS.md` §三.5 硬门槛约束：对应 `examples/gltfPbr/extensions/ext_ior.html` 人工复核通过后才能建用例/出基线；提交前 `npm run ci`。

## 6. 验收标准

- 官方 `CompareIor` 两球：左球默认 `ior=1.5`（F0=0.04，eta≈0.6667），右球 `ior=2.42`（F0≈0.1724，eta≈0.4132），右球折射放大/明暗与官方截图方向一致（用户人工确认）。
- `ior=0` 时基础介电 Fresnel 与视角无关；透射/clearcoat 按 +∞ 处理（D1 修正后）。
- `npm run test:browser` 通过；`npm run ci` 全绿（提交时）；既有 e2e 基线零漂移。
- 不引入 IOR 纹理采样；两 feature 位都未置时像素路径不变。

## 7. 依赖 / 风险

- 依赖：与 specular 共 `specularIor` vec4，D1 同批；本方案复用 P-01 的 `iorF0/f0Base` 口径，**不得二次改 F0 公式**。
- 被依赖：clearcoat（F0）、transmission / volume（折射 eta）、iridescence（在 `f0Base` 上叠加；现状 FS 无厚度纹理时取 `mix(min,max,0.5)`，与官方 O3 `material_info.glsl:337` 取 maximum 不一致，属 iridescence 方案偏离，**不在 P-02 范围**）。
- 风险：`CompareIor.glb` 同时启用 transmission + volume，无法单独验证纯 F0；必须另做不透明单变量用例。D4 的屏幕空间折射与 O3 完整透射差异较大，不能据该资产做像素级基线。D5 在本资产不可见，需独立用例。

## 8. `CompareIor.glb` 裸数据核对（2026-12-04）

> 只读解析 GLB 头 / JSON chunk / BIN chunk 与内嵌 JPEG（未修改资产）。结论：**IOR 相关裸数据与方案预期一致（右球 ior=2.42，左球缺省 1.5），但该资产把 IOR 与 transmission/volume 绑定，无法隔离 F0；同时确认 clearcoat/compat 两处现状缺口**，已回写 §2/§3/§4/§5。

### 8.1 逐项核对

| 裸数据 | 实测值 | 与预期 / 影响 |
| --- | --- | --- |
| GLB / asset | magic `46546c67`，version 2，声明长度=实际长度=213104；chunks：JSON 4580 B + BIN 208496 B；generator `RapidCompact v6.8.1` | ✅ 完整单 GLB；无需外部 .bin |
| extensions | `extensionsUsed=["KHR_materials_transmission","KHR_materials_volume","KHR_materials_ior"]`；**无 `extensionsRequired`** | ✅ 只需注册三个 handler；无 required 拒载 |
| scene / nodes | scene 0；node0/1 各挂 mesh0/1，x=−0.55 / +0.55，同四元数；node2 为 mesh2（checker），z=−1 | ✅ 左右双球 + 棋盘背板，与官方截图构图一致 |
| meshes | 每球 1 primitive，`mode=4`，属性 `POSITION/NORMAL/TEXCOORD_0`，673 顶点 / 3840 索引；checker 4 顶点 / 6 索引；无 TANGENT / morph / skin | ✅ IOR 无切线空间依赖；索引 uint16 |
| material 0（左） | `glTF Logo Transmission`；`alphaMode=MASK`；`metallicFactor=0`、`roughnessFactor=0.69999`；`baseColorTexture.index=1`、`metallicRoughnessTexture.index=2`；扩展 `transmissionFactor=1`、`transmissionTexture.index=3`；**无 ior** | ✅ IOR 走默认 1.5；alphaMode MASK 但 image1 A=255，不触发 discard |
| material 1（右） | `glTF Logo Transmission IOR`；基础参数同上；扩展 `ior=2.42` + `transmissionFactor=1` + `transmissionTexture.index=3` + `volume.thicknessFactor=1`、`attenuationDistance=1` | ✅ 右球是唯一启用 bit24 的材质；`attenuationColor` 缺失→默认 [1,1,1]，无染色衰减 |
| material 2（背板） | `checker`；`baseColorTexture.index=0`；`metallicFactor=0`、`roughnessFactor=0` | ✅ 仅作折射背景参照 |
| textures / images | 4 个 texture 分别指向 image0/1/2/3；全部 JPEG 内嵌 BIN；尺寸：image0 64×64，image1/2/3 均 2048×1024 | ✅ baseColor(sRGB) 与 MR/transmission(linear) 必须按通道语义分开 |
| samplers | **无 `samplers` 字段** → glTF 默认 REPEAT + LINEAR_MIPMAP_LINEAR | ✅ checker UV v∈[−3,1]、球 UV u∈[−0.15,1]，必须 REPEAT；与既有 sampler 缺省修复一致 |
| textureInfo | 所有 `baseColorTexture` / `metallicRoughnessTexture` / `transmissionTexture` 仅含 `index`，无 `texCoord`、无 `KHR_texture_transform` | ✅ 全走 uv0 + 单位 T·R·S；IOR 本身无纹理语义 |
| accessors | 球 POSITION ∈[−0.5,0.5]³，NORMAL 近单位，TEXCOORD_0 u∈[−0.15,1]、v∈[0,1]；checker POSITION x∈[−1.5,1.5]、y∈[−0.75,0.75]，UV u∈[0,8]、v∈[−3,1] | ✅ UV 值域证实 REPEAT 必需；无异常 accessor |
| image 通道（jpeg-js 解码原始 8bit） | image0 灰棋盘 R=G=B∈[101,155]，均值 128.13；image1 baseColor 均值 (252.49,253.79,251.06)，A=255；image2 MR：R∈[0,117] 均值 1.09，G∈[0,255] 均值 6.15；image3 transmission R/G/B∈[0,255] 均值 248.82，A=255 | ✅ image2 R≈0 → metallic 0；G≈0.024×0.69999 → 极低粗糙度；image3 R 非二值 → transmissionFactor 随图案变化，logo 区域更不透明 |
| 按公式折算 | 左：`iorF0=0.04`、`eta=1/1.5≈0.6667`；右：`iorF0=((2.42-1)/(2.42+1))²≈0.1724`、`eta≈0.4132` | ✅ 右球应同时有更强 Fresnel 反射与更明显折射放大，与截图中右球背景畸变更强一致 |
| camera / light | GLB 内无 camera / light；截图来自 Babylon.js Sandbox 外部配置 | ⚠️ 只能定性视觉核对；不生成像素级基线 |

### 8.2 核对后的方案修正

1. **IOR 本身无纹理，无需新增纹理槽**：右球差异全部来自 `ior=2.42` 标量；`specularIor.w` 纹理 flag 为 0，`f0Base=iorF0`，`specularWeight=1`。
2. **资产无法隔离纯 F0**：左右球都启用 transmission=1，且右球额外启用 volume；视觉差异主要来自折射链路，`f0Base` 0.04→0.1724 的纯 Fresnel 差异被透射掩盖。必须另建不透明单变量用例验证 §2.2 的 F0 段。
3. **compat 与 clearcoat 缺口被确认**：本资产不含 `ior=0` / clearcoat，D1（transmission eta）与 D5（clearcoatF0）不会在官方截图中暴露；不能据本用例结案。
4. **D4 风险被裸数据放大**：`transmissionTexture` 是非二值图案且球为极低粗糙度，屏幕空间单次折射与 O3 的 modelScale / GGX LUT Fresnel 差异会在边缘与 logo 区域明显；本轮只做定性对照，不把差异误判为 ior 错误。经公式复核，`applyIorToRoughness` 在本资产（ior=1.5/2.42）被 `clamp(ior*2-2,0,1)` 钳到 1，故该项不对本用例产生额外视觉差异。
5. **现状 `max(thickness,0.2)` 本例无影响**：资产 `thicknessFactor=1`，但该下限非规范，收口时应评审移除（见 D4）。

## 9. 编码前检查清单

- [x] 已读 O2 README 与 O3/O4 官方 GLSL，并写出实现原理与数据流（§2）
- [x] 已列 GLSL → WGSL 逐行对照表（公式 / 坐标系 / 单位 / 采样 / 退化 / 门控）（§3）
- [x] 每处偏离已注明理由与依据（§2.3）
- [x] `CompareIor.glb` 裸数据已解析并与规范、截图对照分析（§8）
- [ ] 原理与对照表已获用户明确确认（硬性流程第 3 步）
- [ ] 编码后 `npm run test:browser` 通过 + 人工浏览器验证通过
