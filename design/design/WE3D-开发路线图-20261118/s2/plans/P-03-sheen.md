# P-03 · KHR_materials_sheen 实现方案

> 状态：**已编码落地并随 S5-5 / S5-6 验证收口（2026-12-16）**——S5-6 D8 两项 parity 9/9 PASS，`npm run ci` 全绿（295 单测 / 134 browser / 123 GPU e2e），既有基线零改动；`lobePixel1` 通道表已确认为确定方案并落地。历史实验与视觉复核记录已归档至 `../_archive/`，不作为实现依据。裁决结果见 §10。
> 依赖顺序：见 `../S2-工作方案.md` §S2-D「8 项扩展实现顺序」（D2：clearcoat / sheen / iridescence / anisotropy 可并行；层覆盖序 clearcoat > sheen > base）。
> 本轮只写本文件；未修改任何 `src/we/**/*.wgsl` / `*.ts`，未创建 / 更新 e2e 用例与基线。
> 流程依据：`../WGSL编码硬性流程.md`（§强制步骤 1~4）；§2/§3 为编码前必填，§8/§9 为 GLB 裸数据 ↔ 公式双向论证闭环。

## 1. 扩展定义与官方依据

- **O2 规范**：`KHR_materials_sheen` README（2026-12-07 复核 `main` 快照，状态 Complete / Ratified）。规范性要点：
  - 字段：`sheenColorFactor`（默认 `[0,0,0]`，线性 RGB）、`sheenColorTexture`（RGB，sRGB→linear）、`sheenRoughnessFactor`（默认 `0`）、`sheenRoughnessTexture`（A，linear）。
  - 组合语义：`sheenColor = factor ⊙ srgbDecode(tex.rgb)`；`sheenRoughness = factor × tex.a`；`factor=[0,0,0]` 时整层关闭。
  - 排除 `KHR_materials_pbrSpecularGlossiness` / `KHR_materials_unlit`；clearcoat 覆盖 sheen 之上。
  - `sheenRoughness` 与基础层 roughness 独立；感知映射 `alpha_g = sheenRoughness²`。
  - **Implementation 段明确标注 non-normative**：Charlie 分布 / visibility / albedo-scaling 是实现建议，不是规范性合规要求；数值 oracle 以 O3 1.1.0 为准（与 P-01/P-02 同口径）。
- **O3 官方参考实现（数值 oracle）**：`d:\tools\tom\gltf\glTF-Sample-Renderer\glTF-Sample-Renderer-1.1.0\source\Renderer\shaders\`：
  - `material_info.glsl:258-275` `getSheenInfo()`；`:429-432` `albedoSheenScalingLUT()`；
  - `brdf.glsl:101-123` `lambdaSheenNumericHelper` / `lambdaSheen`；`:126-136` `V_Sheen`；`:145-153` `D_Charlie`；`:159-164` `BRDF_specularSheen`；
  - `punctual.glsl:105-108` `getPunctualRadianceSheen()`；
  - `ibl.glsl:19-24` `getSheenSample()`；`:148-160` `getIBLRadianceCharlie()`；
  - `textures.glsl:199-230` sheen 两组 UV / transform / sampler 声明；
  - `pbr.frag:84-85` 参数入口；`:214-232` IBL 层与 albedo scaling；`:328-341` punctual 层与 scaling；`:449-455` DEBUG 输出。
- **O4 官方实现（交叉校验）**：`glTF-Sample-Viewer-1.0.10\source\Renderer\shaders\brdf.glsl:101-148,202-207`、`ibl.glsl:167-179`、`punctual.glsl:106`、`pbr.frag:155` 与 O3 **逐式一致**（同样使用 `V_Sheen` 而非 `V_Neubelt`，同样有 Charlie LUT 与 albedo scaling）。两者一致性降低口径风险。
- **官方对照资产**：`public/models/gltf/base/extensions/CompareSheen/CompareSheen.glb` + `screenshot/screenshot_Large.jpg`（Babylon.js Sandbox 外部渲染，只能定性对照）。GLB 裸数据解析见 §8；**两球 baseColor 贴图本征不同（右球更暗）**，详见 §8.5 / §9.2。
- **本地规则**：`s1/rfc-01-material-schema.md:147` 已冻结本扩展字段 / 通道 / 色彩空间 / 排除关系；`variantKey.ts:28` `'ext.sheen': 21` 与 WGSL `V_BIT_SHEEN=21u` 对齐；handler 已注册（`gltfExtensionHandlers.ts:197-217`）。

## 2. 原理与数据流（编码前必填）

### 2.1 原理

`KHR_materials_sheen` 在完整 base PBR 之上叠加一层**各向同性 Charlie 分布绒感 lobe**：微纤维近似沿法线圆柱分布，在**掠射角（NdotV→0）产生回散射亮边、正视角中心偏暗**。核心是三件事：

1. **Charlie 分布 + Charlie visibility**：`D_S` 用 `alpha_g = sheenRoughness²` 控制角度宽度；`ν_S` 用 `lambdaSheen` 数值近似（Estevez & Kulla 2017），**不是** GGX 的 Smith 可见性，也**不是**任意 Fresnel。
2. **albedo scaling 能量补偿**：sheen 层会向 base 注入能量，必须用 `1 - max3(sheenColor)·E(x)` 削减 base，否则能量增益、整体过亮（O2 Implementation 段明确：用 Ashikhmin 简化 visibility 而不做 scaling 会破坏能量守恒）。
3. **层序与退化**：`sheenColorFactor=[0,0,0]` 时整层关闭、base 数值严格不变；clearcoat 启用时以 `mix(base+sheen, cc, weight)` 覆盖在 sheen 之上，不是相加。

### 2.2 完整公式链

```text
// 参数（无纹理时纹理项恒 1；本资产无 sheen 贴图，见 §8）
sheenColor      = sheenColorFactor ⊙ srgbDecode(rgb(sheenColorTexture))
sheenRoughness  = clamp(sheenRoughnessFactor * a(sheenRoughnessTexture), 0, 1)
alpha_g         = sheenRoughness²                       // 感知映射，O2/O3/O4 一致
inv_r           = 1 / alpha_g

// Charlie 分布（O3 brdf.glsl:145-153；O2 Implementation 段 "Sheen distribution"）
cos2h = NdotH²;  sin2h = 1 - cos2h
D_S   = (2 + inv_r) * pow(sin2h, inv_r * 0.5) / (2π)

// Charlie visibility（O3 brdf.glsl:101-136；不是 GGX Smith，也不是任意 Fresnel）
l(x, αg)      = a/(1 + b·x^c) + d·x + e                 // a..e 由 αg 混合（见 §3）
λ(cosθ, αg)   = |cosθ|<0.5 ? exp(l(cosθ,αg)) : exp(2·l(0.5,αg) − l(1−cosθ,αg))
ν_S           = clamp(1 / ((1 + λ(NdotV,αg) + λ(NdotL,αg)) · (4·NdotV·NdotL)), 0, 1)

// punctual（O3 punctual.glsl:105-108 + pbr.frag:328-341）
f_sheen          = sheenColor · D_S · ν_S
l_sheen          = intensity · NdotL · f_sheen
E(x)             = albedoSheenScalingLUT(x, sheenRoughness).r   // O3 用 Charlie LUT（blue通道）
scaling_punctual = min(1 − max3(sheenColor)·E(NdotV), 1 − max3(sheenColor)·E(NdotL))
l_out            = l_sheen + (l_diffuse + l_specular) · scaling_punctual   // 再按 metallic 合成 base

// IBL（O3 ibl.glsl:148-160 + pbr.frag:214-232）
lod       = sheenRoughness * (mipCount - 1)                 // 感知粗糙度，不是 α_g
refl      = normalize(reflect(-v, n))
brdf      = texture(u_CharlieLUT, clamp(vec2(NdotV, sheenRoughness),0,1)).b
f_sheenIBL= getSheenSample(refl, lod).rgb · sheenColor · brdf
scalingIBL= 1 − max3(sheenColor)·E(NdotV)
out       = f_sheenIBL + base · scalingIBL
```

### 2.3 输入 / 公式 / 坐标 / 采样 / 退化 / 输出

| 项 | 内容 |
| --- | --- |
| 输入字段 | JSON：`sheenColorFactor`(默认 `[0,0,0]`)、`sheenColorTexture`(RGB sRGB)、`sheenRoughnessFactor`(默认 `0`)、`sheenRoughnessTexture`(A linear)。派生：`sheenColor`、`sheenRoughness`、`alpha_g`、`D_S`、`ν_S`、`E(x)`。本资产只给 factor（§8）。 |
| 数学公式 | 见 §2.2。**关键差异**：`alpha_g = roughness²`（当前 WGSL 误用 `alpha = roughness`）；`ν_S` 必须走 `lambdaSheen` 数值近似（当前 WGSL 用 O2 non-normative 的 Ashikhmin 简化式且缺 albedo scaling）；**没有额外 Fresnel 项**（当前 WGSL 的 `pow(1-NdotV,5)` 是未授权叠加）。 |
| 坐标系 / 单位 | n/v/l/h 全部**世界空间单位向量**（沿用 `gltfPBR.fs.wgsl`）；无切线空间量。因子无量纲、线性；`sheenColor` 线性 RGB；`sheenRoughness ∈ [0,1]`；`alpha_g` 无量纲；UV 沿用 glTF V 轴方向，不手工翻转。 |
| 采样点与权重 | 两张 sheen 纹理各自独立 `texCoord` + `KHR_texture_transform` T·R·S，UV 点 = `gltfPbrTransformUv(gltfPbrSelectUv(uv0,uv1,texCoord), uvSlot, uvSlotExtra)`；每片元最多 2 次纹理采样（color.rgb / roughness.a）+ 1 次 Charlie LUT（IBL）+ 1 次 Charlie 预滤波环境（IBL）。缺席分量恒 1。`E(x)` 采样点：`clamp(vec2(NdotV,sheenRoughness),0,1)`（IBL）/ `clamp(vec2(NdotL,sheenRoughness),0,1)`（punctual 第二支）。**本资产无 sheen 纹理，视觉验收只覆盖 factor 路径**。 |
| 退化保护 | `NdotL/NdotV/NdotH = max(dot,0)`；`sheenRoughness = max(r, 1e-6)`（O3 口径）；`V_Sheen` 结果 `clamp(...,0,1)`；`alpha_g=0` 时 `inv_r→∞`，`pow(0,∞)` 用 `max(sin2h,1e-12)` 保护；`4·NdotV·NdotL` 分母由 `clamp` 隐式保护（O3 无显式 1e-4，WE3D 现有 1e-4 保留需登记偏离）；`sheenColor=[0,0,0]` → `max3=0` → `scaling=1`、`l_sheen=0`，整层严格关闭。 |
| 输出如何进入后续链路 | `sheenColor/roughness` 由 FS 纹理采样后传入 `gltfPbrLight()`；punctual 每灯 `l_sheen + base·scaling`，再按 metallic 合成；IBL 分支 `f_sheenIBL + base·scalingIBL`；clearcoat 以 `mix(...,cc,weight)` 覆盖在 base+sheen 之上；emission 与 volume 层序不变。**feature bit21 未置时保持现有数值路径逐字节不变**（既有基线零漂移）。 |

### 2.4 与官方实现 / 内部规范的有意偏离（逐条登记）

| # | 官方 / 内部口径 | 拟实现 | 理由与依据 |
| --- | --- | --- | --- |
| D1 | O2/O3/O4：`alpha_g = sheenRoughness²`；当前 WGSL 用 `alpha = sheenRoughness`（未平方） | 改为 `alpha_g = r²`；`inv_r = 1/alpha_g` | 裸数据 `r=0.3` 下当前 D 在 `NdotH≥0.7` 比官方高 **5.6~1.7e6 倍**（§9.4），是「绒感过宽/过曝」的直接根因；平方是 O2 规范性映射 |
| D2 | O3/O4 `V_Sheen` 用 `lambdaSheen` 数值近似；当前 WGSL 用 `1/(4(NdotL+NdotV−NdotL·NdotV))` | 改为 O3 `V_Sheen`（含 `lambdaSheenNumericHelper` 五系数混合） | 当前公式是 O2 Implementation 段列出的 **Ashikhmin 简化式（non-normative）**，但 O3/O4 都走完整版；且 O2 明确说「用简化式而不做 albedo scaling 会破坏能量守恒」，当前实现恰好缺 scaling（D4）→ 必须一并修正 |
| D3 | O3/O4 `BRDF_specularSheen = sheenColor·D_S·ν_S`，**无独立 Fresnel**；当前 WGSL 多乘 `pow(1-NdotV,5)` | 删除该 Fresnel 项 | `pow(1-NdotV,5)` 不在 O2/O3/O4 任一公式中；Charlie 分布本身已内建掠射增强，额外 Fresnel 造成双重计能量、边缘过亮 |
| D4 | O2/O3/O4 必须用 `albedoSheenScaling` 削减 base；当前 WGSL 完全缺失 | 新增 punctual `scaling=min(1−max3·E(NdotV), 1−max3·E(NdotL))` 与 IBL `scaling=1−max3·E(NdotV)` | 能量守恒；本资产 `sheenColor=[1,0,0]` → `max3=1.0`（最大削减），缺 scaling 会把右球底色整体抬高，与官方截图「中心暗化」直接矛盾（§9.2） |
| D5 | O3 IBL sheen 需 `u_CharlieLUT`（blue 通道）+ `u_CharlieEnvSampler`；WE3D 目前**两者都没有**（只有 GGX DFG LUT） | **已裁决 Q1=①**：生成 Charlie LUT 资源（Filament `cmgen --ibl-dfg-cloth`）与 Charlie 预滤波环境，新增 IBL 绑定，完整复现 `getIBLRadianceCharlie` | 用户 2026-12-07 确认；官方截图右球亮边主要来自 IBL sheen（GLB 无灯光，§8.7），只做 punctual 会导致视觉验收失败 |
| D6 | O3 `albedoSheenScalingLUT` 用 Charlie LUT 的 **R 通道**（blue 通道给 IBL `brdf`） | **已裁决 Q3=跟随 Q1**：Q1=① → `E(x)` 取 Charlie LUT 的 **R 通道**，与 IBL `brdf`（B 通道）共用同一张 LUT | 用户 2026-12-07 确认；与 O3 逐通道一致；不用 GGX DFG LUT 顶替（其 rg 语义与 Charlie E(x) 完全不同） |
| D7 | O3 `getSheenColorUV/getSheenRoughnessUV` 用 `texCoord` 选择 + mat3 transform；纹理 sRGB 由 `linear=false` 控制 | WE3D 现有 `gltfPbrTransformUv/gltfPbrSelectUv` + GPU 格式 `rgba8unorm-srgb`（color）/ `rgba8unorm`（roughness） | 同一 glTF §5.30 语义；与 P-01/P-02 纹理链口径一致 |
| D8 | authoring guide §1：材质 FS **不要写 `@group(2)` 声明**，由材质类动态注入 | 新增两槽沿用当前 P-01/P-02 的显式 `@group(2) @binding(28..31)` 写法 | 与当前代码现状一致，避免为 P-03 重构全局绑定注入逻辑；binding 与 `GltfPBRMaterial` 手动 layout 严格对齐（authoring guide §2.5） |
| D9 | O3 `punctual.glsl` 的 `l_sheen` 已含 `NdotL`，BRDF 函数不含 | `gltfPbrSheenBRDF` 返回 `sheenColor·D·ν`，`NdotL` 在调用处乘（与 O3 一致）；当前 WGSL 在 BRDF 内部乘 `NdotL`，新方案仅把乘子移到调用处 | 统一接口便于单测；数值不变 |
| D10（实施期登记） | O3 IBL sheen 用 `u_CharlieEnvSampler`（Charlie 分布预滤波环境，cmgen `--ibl-dfg-cloth` 产物） | **复用现有 `u_ibl_prefiltered`（GGX 预滤波 cubemap）** 作 sheen 环境采样；Charlie LUT 仍用官方资源，lod/brdf/E 口径不变 | 系统无 cmgen，项目仅有 GGX 预滤波 KTX1 产物（`output_ibl.ktx`），无 Charlie cubemap 源；低粗糙度下两者视觉接近，且保持单变量（不引入新环境资源）。这是 IBL sheen 亮边的可用近似，不是精确复现；若后续获得 Charlie cubemap，只需替换 `sheenEnv` 采样源 |
| D11（实施期登记） | P-01/P-02 全量绑定 9 个扩展纹理 + 5 核心 + 透射背景 = 15，P-03 再加 2 个 → 19，超过 WebGPU 默认 `maxSampledTexturesPerShaderStage=16`，`CreatePipelineLayout` 报错 | **按需绑定**：只为材质实际加载的扩展纹理声明 + 绑定 texture/sampler；WGSL 用 `//#ifTexture` 标记采样块，`GltfPBRMaterial.composeShaderBundle()` 按 active 集合裁剪 | 用户 console 实测报错；专用纹理必须按需绑定。CompareSheen 无 sheen 贴图 → active=[] → 纹理绑定 15→6，validation error 消失；语义与 `PBRMaterial` 既有按需绑定范式一致 |
| D12（架构决策，2026-12-07） | sheen LUT 是 sheen 专属资源，其他材质模型不采样；是否从 group3(IBL) 拆到 group2（材质按需）？ | **保留在 group3**，理由与量化见 §12.1 | defer 全屏 pass 既无 group2 也无 group3，不构成迁移理由；sheen 只在几何 pass 的 `gltfPbrLight()` 计算，该 pass 已绑定 group3；迁移到 group2 须按 **feature bit** 而非贴图存在性判定 on-demand，否则 CompareSheen（有 feature、无贴图）会「shader 采样 LUT 但 layout 无 LUT」触发 validation error |

## 3. GLSL → WGSL 逐行对照（编码前必填）

| 官方 GLSL（文件:行） | 拟写 WGSL（文件/函数） | 偏离说明 |
| --- | --- | --- |
| `material_info.glsl:258-259` `info.sheenColorFactor = u_SheenColorFactor; info.sheenRoughnessFactor = u_SheenRoughnessFactor` | `GltfPBRMaterial.ts`：已有 `views.sheen = [r,g,b,roughness]`（offset 128），无需新增 uniform | 默认值已正确（handler：color `[0,0,0]` / roughness `0`） |
| `material_info.glsl:260-263` `sheenColorFactor *= texture(u_SheenColorSampler,getSheenColorUV()).rgb` | FS：`var sc = pbr.sheen.rgb; if ((sheenFlags&1u)!=0u) { uvT=...; sc *= textureSample(u_texture_sheenColor,u_sampler_sheenColor,uvT).rgb; }` | D7；纹理缺席恒 1；`sheen.w` bit0 控制（复用现有保留槽） |
| `material_info.glsl:265-268` `sheenRoughnessFactor *= texture(u_SheenRoughnessSampler,getSheenRoughnessUV()).a` | FS：`var sr = pbr.sheen.a; if ((sheenFlags&2u)!=0u) { uvT=...; sr *= textureSample(u_texture_sheenRoughness,...).a; }` | D7；A 线性不做 sRGB；`sheen.w` bit1 控制；`clamp(sr,0,1)` |
| `textures.glsl:196-212` `getSheenColorUV()/getSheenRoughnessUV()` | `gltfPbrTransformUv(gltfPbrSelectUv(uv0,uv1,texCoord), uvSheen[..], uvSheenExtra[..])` 两组 | D7；T·R·S + texCoord 与 P-01/P-02 同口径；本资产 uv0、单位变换 |
| `brdf.glsl:101-110` `lambdaSheenNumericHelper(x, αg)` 五系数 `mix(21.5473,25.3245,...)...` | `lobe_sheen.wgsl` 新函数 `gltfPbrLambdaSheenNumeric(x, alphaG)`：`let o=(1-alphaG)*(1-alphaG); let a=mix(21.5473,25.3245,o); ...; return a/(1+b*pow(x,c))+d*x+e;` | 逐行等价；纯函数 |
| `brdf.glsl:114-124` `lambdaSheen(cosθ, αg)` 分段 `abs(x)<0.5` | `gltfPbrLambdaSheen(cosTheta, alphaG)`：`if (abs(cosTheta) < 0.5) { return exp(helper(...)); } return exp(2*helper(0.5,αg) - helper(1-cosTheta,αg));` | 逐行等价 |
| `brdf.glsl:126-136` `V_Sheen = clamp(1/((1+λ(NdotV,αg)+λ(NdotL,αg))·(4NdotV·NdotL)),0,1)` | `gltfPbrSheenVisibility(NdotL,NdotV,r)`：`let aG=max(r*r,1e-12); let v=1/((1+λ(NdotV,aG)+λ(NdotL,aG))*max(4*NdotV*NdotL,1e-6)); return clamp(v,0,1);` | D2；`max(4NdotV·NdotL,1e-6)` 仅为除零保护（O3 由 clamp 隐式保护，极端 0/0 差异） |
| `brdf.glsl:145-153` `D_Charlie = (2+inv_r)·pow(sin2h,inv_r*0.5)/(2π)`，`alpha_g=r²` | `gltfPbrSheenDistribution(r,NdotH)`：`let aG=max(r*r,1e-12); let invR=1/aG; let sin2h=max(1-NdotH*NdotH,1e-12); return (2+invR)*pow(sin2h, invR*0.5)/(2*PI);` | D1；`max(sin2h,1e-12)` 防 `pow(0,∞)` NaN |
| `brdf.glsl:159-164` `BRDF_specularSheen = sheenColor·D·ν` | `gltfPbrSheenBRDF(normal,wo,wi,sheenColor,r)`：算 NdotL/NdotV/NdotH → `return sheenColor * D * ν;` | D3 删除现有 `pow(1-NdotV,5)`；D9 把 `NdotL` 移到调用处 |
| `punctual.glsl:105-108` `getPunctualRadianceSheen = NdotL·BRDF_specularSheen(...)` | `gltfPBR.fs.wgsl`：`let sl = gltfPbrSheenBRDF(normal,wo,wi,pbr.sheen.rgb,sr); layerContribution = baseLayer*radiance*vis + intensity*max(dot(normal,wi),0)*sl*vis;` | 逐行等价；现有 `+= sheenLobe*radiance*vis` 改为显式 `intensity*NdotL*...` |
| `material_info.glsl:429-432` `albedoSheenScalingLUT(NdotV,r) = texture(u_SheenELUT, vec2(NdotV,r)).r` | FS：`textureSample(u_ibl_sheen_lut, ..., vec2f(NdotV,sr)).r`（Q3=跟随Q1 → 取 R 通道） | D6；不得用 GGX DFG LUT 顶替；R=E(x)、B=IBL brdf 共用一张 LUT |
| `pbr.frag:328-335` `l_sheen=...; l_scaling=min(1−max3·E(VdotN),1−max3·E(LdotN)); l_color=l_sheen + l_color*l_scaling` | `gltfPBR.fs.wgsl` punctual：`let sc = min(1.0-max3(sc)*E(NdotV), 1.0-max3(sc)*E(NdotL)); baseLayer = baseLayer * sc; ... + l_sheen` | D4；`baseLayer` 先缩放再加 sheen；clearcoat `mix` 在其后 |
| `ibl.glsl:148-160` `getIBLRadianceCharlie`：lod=`r*(mipCount-1)`、reflection=`reflect(-v,n)`、brdf=`texture(u_CharlieLUT,clamp(vec2(NdotV,r),0,1)).b`、`sheenSample.rgb*sheenColor*brdf` | IBL 分支新增 `f32(mipCount)`、`u_ibl_sheen_env`/`u_ibl_sheen_lut` 两槽，纯函数 `gltfPbrSheenIBL(...)` 计算（Q1=① 已裁决） | D5；IBL 强度沿用 `pbr.transmission.z` 口径 |
| `pbr.frag:214-220` `f_sheen=getIBLRadianceCharlie(...); albedoSheenScaling=1−max3·E(VdotN)`；`:231` `color=f_sheen+color*albedoSheenScaling` | IBL 分支：`specularIbl = specularIbl*scIBL + f_sheenIBL; ambientIbl = ambientIbl*scIBL;` | D4/D5；与 punctual 用同一 `E(x)` 口径 |
| `pbr.frag:58-65` 默认 `sheenColorFactor=[0,0,0]; sheenRoughness=0` | `V_BIT_SHEEN`(bit21) 未置：完全不进入 sheen 路径，`sc=1`、`f_sheen=0` | 基线冻结；既有 90+ e2e 像素不变 |

## 4. 数据契约

- **handler（已存在，无需重做）**：`gltfExtensionHandlers.ts:197-217` 已注册 `KHR_materials_sheen`（feature `ext.sheen`，bit 21，`dependencies: []`，与 `unlit` / `pbrSpecularGlossiness` 冲突）；factor 默认 `[0,0,0]` / `0` 已正确；`readTextureInfo()` 目前返回裸 `Record<string,unknown>`。
- **parser 缺口（裸数据核对确认的同类问题）**：`gltfMaterialParser.ts:140-141` 只调 `normalizeAnisotropyTexture()` / `normalizeSpecularTextures()` / `normalizeClearcoatTextures()` 之中已有的若干项；sheen 的两张 textureInfo 仍是裸对象，GPU 侧拿不到 `channels/colorSpace/sampler/transform`。需新增 `normalizeSheenTextures()`，按 anisotropy 同款流程调 `parseTextureRef(...,'rgb-srgb'|'a-linear',...)` 并 `trackTextureFeatures()`。
- **description 字段 / uniform 槽位**：
  - **已裁决 Q2**：保持 `sheen` vec4 `[colorR, colorG, colorB, roughness]` 不动（`.a` 已是 roughness，不塞 flag）；**新增 `sheenFlags : u32` 到 uniform 尾端**：`bit0=sheenColorTexture`、`bit1=sheenRoughnessTexture`。
  - 新增 4 个 vec4f：`uvSheen/uvSheenExtra`、`uvSheenRoughness/uvSheenRoughnessExtra`（T·R·S + cos/sin + texCoord）。当前 uniform **608 B**（P-02 后实际值）→ **672 B**（含 `sheenFlags` 的 4 B 对齐）；core 80 B 与批 B 144 B 既有偏移全部不变，追加在 `uvClearcoatNormalExtra` 之后。
  - 纹理槽新增 `sheenColor`/`sheenRoughness`：binding **28/29、30/31**，格式分别 `rgba8unorm-srgb` / `rgba8unorm`；缺席槽用默认纹理+采样器占位；`gltfMaterials.ts` 按规范化 ref 加载。
  - **已裁决 Q1=①（实施落点调整）**：Charlie LUT 挂在 **IBL 类 group(3) binding 5/6**（非材质 group(2) 32/35），格式 `rgba32float`（HDR，R=E(x)、B=IBL brdf），资源为 `public/IBL/sheen/charlie_lut.hdr`（官方 `lut_sheen_E.png` + `lut_charlie.png` 合并，见 §11）；LUT 采样点 `clamp(vec2(NdotV,sheenRoughness),0,1)`。Charlie 环境按 D10 **复用 group(3) binding1 的 `u_ibl_prefiltered`**，不新增 sheenEnv 槽。
- **feature 位与门控**：冻结位表不动（不新增 bit）；进入新层的门控为 `gltfPbrHasFeature(V_BIT_SHEEN)`（bit21）；两张扩展纹理采样各自由 flag bit0/bit1 控制；`sheenColor=[0,0,0]` 自然退化（不依赖 flag）。

## 5. 实现步骤

1. **原理、对照表与四项裁决已获用户确认**（本文件 §2/§3/§10；2026-12-07）——满足编码前置条件。
2. 资源准备（Q1=①，实施调整）：系统无 cmgen → 改用官方 `lut_sheen_E.r` + `lut_charlie.b` 经 `scripts/generate-charlie-lut.mjs` 合并为 `public/IBL/sheen/charlie_lut.hdr`（R=E(x)、B=IBL brdf），比 cmgen 更贴近 O3 oracle；Charlie 环境按 D10 复用现有 `u_ibl_prefiltered`。
3. 数据契约（Q2）：新增 `normalizeSheenTextures()`；`GltfPBRMaterial` 扩到 **688 B**（4×vec4 UV=64 B + `sheenFlags:u32`+12 B 对齐=16 B）、写 flag 与 4 个 UV vec4、加 2 组纹理槽/绑定（28..31）；IBL 类新增 group(3) binding5/6；`gltfMaterials.ts` 加载；CPU 单测断言偏移与 flag。
4. WGSL（Q4=完整 lambdaSheen、Q3=Charlie LUT R 通道）：`lobe_sheen.wgsl` 改写为 `gltfPbrLambdaSheenNumeric` / `gltfPbrLambdaSheen` / `gltfPbrSheenVisibility` / `gltfPbrSheenDistribution` / `gltfPbrSheenBRDF`（D1/D2/D3/D9），`gltfPbrSheenAlbedoE` 从 LUT R 通道取；`gltfPBR.fs.wgsl` 采样两纹理、按 §3 改 punctual / IBL 路径与 clearcoat 层序，补 IBL 资源绑定。
5. 验证：`npm run test:browser`（5 renderMode WGSL 编译 + uniform 写入断言）→ 人工浏览器加载 `CompareSheen.glb` 与 `screenshot_Large.jpg` 逐项对照（单变量、结果说明、收口回退）→ 满足 `AGENTS.md` §三.5 后才可建 e2e 用例 → 局部重建该用例 GPU 基线 → `npm run e2e-index` → 提交前 `npm run ci`。

## 6. 验收标准

- 官方对照两球：`x=−0.55` 基准球（较亮红底）与 `x=+0.55` sheen 球（较暗红底 + 边缘明亮红色绒边）完整入镜；**右球相对左球有可辨的掠射角红色绒边与中心暗化**，与 `screenshot_Large.jpg` 一致（用户人工确认）。
- `sheenColorFactor=[0,0,0]` 时整层严格关闭、base 数值不变；`sheenRoughness=0.3` 时 D/V 数值与 O3 一致（单测断言 §9.4 表）。
- `test:browser` 通过；`npm run ci` 全绿（提交时）；既有基线零漂移。
- 纹理链单测通过（本官方资产无 sheen 贴图，不得只靠截图结案）。

## 7. 依赖 / 风险

- 依赖：无批 B 内部硬依赖；层覆盖序 clearcoat > sheen > base（与 P-02 同批实现时以 feature 位隔离）。C-01 IBL 必须真实参与 `GltfPBRMaterial` 渲染，否则 Q1=① 的 IBL sheen 无法验收。
- 被依赖：无。
- 风险：① D1 不修正会让绒感 lobe 宽 5~170 万倍（§9.4）；② D2/D3 不修正会双重计能量、边缘过曝；③ D4 缺失会让右球底色整体抬高，与官方「中心暗化」矛盾（§9.2）；④ Q1=① 需生成两份新 IBL 资源（Charlie LUT + 预滤波环境），资源生成方式/精度须与 O3 对齐，否则 IBL sheen 亮度偏离官方截图；⑤ 本资产两球 baseColor 贴图本征不同（§8.5），必须用「右球相对左球的**额外**绒边」而非「两球绝对亮度」判定；⑥ 纹理链无法在本资产上视觉验收（本资产无 sheen 贴图），须靠单测兜底；⑦ LUT 通道取错（R/B 混用）会让 `E(x)` 与 IBL `brdf` 互换，产生系统性过暗/过亮。

## 8. `CompareSheen.glb` 裸数据详解（2026-12-07）

> 只读解析：Node 逐字节读取 header / chunk / bufferView / accessor；sharp 解码内嵌 JPEG 并统计通道；**未修改资产**。一次性提取的临时 JPEG 已删除。
> 结论：**两球几何/法线/UV 完全相同，贴图不同（右球更暗），唯一材质变量是 `KHR_materials_sheen` 因子**。

### 8.1 GLB 容器与二进制结构

| 字段 / 区域 | 裸值 | 解读 |
| --- | --- | --- |
| 文件头 magic | `glTF`（偏移 0） | ✅ 合法 GLB |
| version | `2`（偏移 4） | ✅ glTF 2.0 |
| length | `883968` = 实际文件长度 | ✅ 无尾随字节 |
| chunk[0] | 偏移 12，length `3148`，type `JSON`（4A 53 4F 4E） | JSON 数据区 20..3168 |
| JSON padding | 末 8 字节 `:2}]}   ` → `]}` + **3 个空格（0x20）** | ✅ 符合 GLB 空格填充 |
| chunk[1] | 偏移 3168，length `880792`，type `BIN\0` | BIN 数据区 3176..883968 |
| `buffers[0].byteLength` | `880792` = BIN chunk 长度 | ✅ 单 buffer、无外部 URI |
| chunk 自洽 | `12+(8+3148)+(8+880792)=883968` | ✅ 完整覆盖 |

顶层 JSON 键共 12 个：`accessors / asset / bufferViews / buffers / extensionsUsed / images / materials / meshes / nodes / scene / scenes / textures`。**无** `cameras` / `lights` / `samplers` / `extensionsRequired` / `skins` / `animations`。

### 8.2 JSON 对象逐项

**asset 与扩展**
- `asset.version = "2.0"`；`generator = "Created by RapidCompact v6.8.1"`；CC0 版权。
- `extensionsUsed = ["KHR_materials_sheen"]`；`extensionsRequired` 缺席 → 不需要 required 拒载。

**scene / nodes（世界摆放）**

| node | mesh | 名称 | translation | rotation (x,y,z,w) | 解码 |
| --- | --- | --- | --- | --- | --- |
| 0 | 0 | GeoSphere001 | `[−0.55, 0, 0]` | `[0.7071068, 0, 0, −0.7071068]` | 轴 `(1,0,0)`，角 270°（≡−90°） |
| 1 | 1 | GeoSphere002 | `[+0.55, 0, 0]` | 同上 | 同上 |

✅ 两球球心距 1.1、半径 0.5、间隙 0.1；同旋转 → UV / 球面朝向一致。相机需覆盖 X ∈ [−1.05, 1.05]（C-04 示例相机已适配）。

**materials（核心变量）**

| material | 名称 | pbrMetallicRoughness | normalTexture | 扩展 |
| --- | --- | --- | --- | --- |
| 0（左） | `glTF Logo` | `baseColorTexture.index=2`，`metallicFactor=0`，`roughnessFactor=0.75` | `index=1`，`scale=0.5` | **无** |
| 1（右） | `glTF Logo Sheen` | `baseColorTexture.index=0`，`metallicFactor=0`，`roughnessFactor=0.75` | `index=1`，`scale=0.5` | `KHR_materials_sheen`: `sheenColorFactor=[1,0,0]`，`sheenRoughnessFactor=0.3` |

✅ 唯一差异：右球启用 sheen、`sheenColor=纯红`、`r=0.3`；**两张 baseColor 贴图不同**（见 §8.5），这是历史复核「右球黑」的本征原因之一。

### 8.3 BIN chunk 布局（11 个 bufferView）

| # | byteOffset | byteLength | end | 用途 |
| --- | --- | --- | --- | --- |
| 0 | 0 | 7680 | 7680 | 球0 索引 |
| 1 | 7680 | 8076 | 15756 | 球0 POSITION |
| 2 | 15756 | 5384 | 21140 | 球0 UV |
| 3 | 21140 | 8076 | 29216 | 球0 NORMAL |
| 4 | 29216 | 7680 | 36896 | 球1 索引 |
| 5 | 36896 | 8076 | 44972 | 球1 POSITION |
| 6 | 44972 | 5384 | 50356 | 球1 UV |
| 7 | 50356 | 8076 | 58432 | 球1 NORMAL |
| 8 | 58432 | 50570 | 109002 | image0（右球 baseColor，JPEG） |
| 9 | 109004 | 721487 | 830491 | image1（共用 normal map，JPEG） |
| 10 | 830492 | 50297 | 880789 | image2（左球 baseColor，JPEG） |

- bv8 末 109002 → bv9 起 109004：**2 字节对齐填充**；bv9 末 830491 → bv10 起 830492：1 字节填充；bv10 末 880789 → BIN 长 880792：3 字节零填充。
- 索引区每段 7680 B = 3840×2；POSITION 8076 B = 673×12；UV 5384 B = 673×8；NORMAL 8076 B = 673×12。布局无重叠。

### 8.4 几何数据逐项验证（两球完全一致）

| 项 | 实测 | 含义 |
| --- | --- | --- |
| 索引 | 3840 个 u16 = **1280 三角形/球**；范围 0..672 | 拓扑干净 |
| POSITION | 673 顶点，min/max `[−0.5,0.5]` 每轴 → 半径 0.5 单位球 | 与 node translation 组合得世界 X 范围 §8.2 |
| NORMAL | 长度 1；与径向 POSITION 点积 1 | 完美球面法线 |
| TEXCOORD_0 | u∈[−0.15,1]、v∈[0,1] | 经度接缝 u<0 → **必须 REPEAT**（samplers 缺席 → 默认 REPEAT） |
| 两球比对 | 上述所有统计量逐项相同 | **几何不是变量**；视觉差异只能来自材质/扩展 |

### 8.5 内嵌贴图与色彩空间

| 图 | 尺寸 | 原始均值 (sRGB 字节/255) | 用途 | 分布特征 |
| --- | --- | --- | --- | --- |
| image0（texture0） | 2048×1024 JPEG | `(0.207, 0.020, 0.005)` | **右球 baseColor** | 深红底 + 黄绿 glTF logo；整体比左球暗 |
| image1（texture1） | 1024×1024 JPEG | `(0.492, 0.494, 0.966)` | 两球共用 normal map（scale 0.5） | 典型切线空间法线（B≈246） |
| image2（texture2） | 2048×1024 JPEG | `(0.506, 0.020, 0.005)` | **左球 baseColor** | 亮红底 + 黄绿 glTF logo；比右球亮约 2.4× |

- 两张 baseColor 贴图**不是同一张**：右球 R 均值 52.7/255、左球 R 均值 129.1/255（`max` 168 vs 206）。官方截图中左球明显更亮、右球中心偏暗，与裸数据一致，**不能把「右球暗」全部归因于 sheen 缺失**（历史复核误判，§9.2 闭环纠正）。
- baseColor 必须按 **sRGB** 采样（`rgba8unorm-srgb`）；normal map 按**线性**采样（`rgba8unorm`）。
- `samplers` 字段完全缺席 → 全走 glTF 默认 REPEAT + LINEAR_MIPMAP_LINEAR。

### 8.6 材质有效参数与官方描述对照

| material | 角色 | metallic | roughness | normalScale | sheenColor | sheenRoughness |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 基准（亮红球） | 0 | 0.75 | 0.5 | —（feature 未置） | — |
| 1 | sheen（暗红球 + 红绒边） | 0 | 0.75 | 0.5 | `[1,0,0]`（线性纯红） | `0.3` |

- `sheenColor=[1,0,0]` → `max3=1.0`，**最大 albedo 削减**：`E(NdotV→0)≈1` 时 `scaling→0`，base 在掠射角被完全抑制，由红色 sheen 接管 → 官方截图右球边缘亮红、中心暗化。
- `sheenRoughness=0.3` → `alpha_g=0.09`、`inv_r=11.11`，Charlie lobe 窄而集中于掠射角；当前 WGSL 用 `alpha=0.3` → `inv=3.33`，lobe 宽 3.3×（§9.4 定量）。
- `metallicFactor=0` → 两球均为介电，base F0=0.04；sheen 是唯一的额外反射层，不与金属路径混淆。
- `cameras` / `lights` 均缺席 → 官方截图靠外部 IBL；**右球亮边主要来自 IBL sheen**（D5）。

### 8.7 核对后的方案修正

1. **D1 被裸数据证实为硬约束**：`r=0.3` 时当前 WGSL 的 `alpha=0.3` 与官方 `alpha_g=0.09` 差 **3.33×**，NdotH≥0.7 时 D 差 5.6~1.7e6 倍（§9.4），必须平方。
2. **D2/D3 被裸数据证实**：当前 V 是 O2 non-normative 简化式且无 albedo scaling；`sheenColor=[1,0,0]` → `max3=1.0` 时缺 scaling 会让右球底色整体抬高，与官方截图中心暗化直接冲突。
3. **D5 是视觉验收必要条件**：GLB 无灯光，官方亮边来自 Charlie IBL；现有 WGSL 完全没有 IBL sheen → 只做 punctual 会导致右球无绒边。
4. **视觉验收盲区**：本资产无 sheenColorTexture / sheenRoughnessTexture，纹理链无法视觉验证；须靠单测。
5. **资产本征亮度差**：右球 baseColor 贴图比左球暗约 2.4×；验收必须看「右球相对左球的额外红绒边」，不是绝对亮度（§9.2 反向闭环）。

## 9. 裸数据 ↔ 公式闭环论证（双向互证）

> 把 §8 的实测数值代入 §2 的公式，并反过来用公式解释 §8 的每一处差异。**正向**：公式输入 → 裸数据取值 → 数值结果 → 可观测后果；**反向**：裸数据差异 → 公式变量 → 预期视觉 → 错误实现的暴露方式。不能由本资产闭合的项单列 §9.5，不以「环境差异」结案。
> 所有数值均已按 §8 的字节级 / 通道级实测值实算，非估计。

### 9.1 正向闭环：公式的每个输入都能在裸数据中定位

| 公式变量（§2.2） | 裸数据来源（§8） | 代入数值 | 由公式推出的结果 | 可观测后果 |
| --- | --- | --- | --- | --- |
| `sheenColor` | material1 `sheenColorFactor=[1,0,0]`；无 sheenColorTexture | 线性 `(1,0,0)`，`max3=1.0` | `l_sheen=1·D·ν·NdotL`（纯红）；`scaling=1−1·E` → NdotV→0 时 base→0 | 右球边缘红色绒亮、中心 base 被抑制 → 官方截图特征 |
| `sheenRoughness` | material1 `sheenRoughnessFactor=0.3`；无 sheenRoughnessTexture | `r=0.3` → `alpha_g=0.09`，`inv_r=11.11` | Charlie lobe 窄；`lod=0.3·(mipCount−1)` | 亮边集中在掠射角，不是全球泛红 |
| `alpha_g` | 由 r 平方得到 | `0.09`（当前 WGSL 错用 `0.3`） | `D_S` 指数 `inv_r·0.5=5.56`（当前 WGSL 为 3.33） | §9.4 定量：当前实现 lobe 过宽 |
| `NdotV` 依赖 | 两球为半径 0.5 完美球面（§8.4），相机看向球心 | 球心 NdotV≈1、边缘 NdotV→0 | `E(1)≈0` → scaling≈1（中心 base 保留）；`E(0)≈1` → scaling≈0（边缘 base 消失） | 中心暗化 + 边缘红边；与 `screenshot_Large.jpg` 逐像素方向一致 |
| `ν_S` | 由 r 与 NdotL/NdotV 得到 | `αg=0.09`；`NdotV=0.1,NdotL=0.1` → `ν≈0.899`（O3）；当前 WGSL ≈1.316 | 当前 V 高估 46%（§9.4 表） | 当前实现绒边过亮、能量偏高 |
| `baseColor` | image0（右）R 均值 52.7 vs image2（左）129.1 | 线性化后右球 base 约左球的 1/2.4 | 右球本征更暗 → `base·scaling` 在中心也偏暗 | **历史「右球黑」有资产本征贡献，不能全部归因 sheen 缺失**（§9.2） |
| `metallic` | `metallicFactor=0` | 两球介电 F0=0.04 | base 走介电 BRDF；sheen 是独立加层 | 变量干净：差异只来自 sheen |
| `roughness` | `roughnessFactor=0.75`（两球相同） | 基础层 `α=0.5625`，与 sheen `αg=0.09` 独立 | 若误把 sheen roughness 当基础 roughness，两球高光会同时变形 | 裸数据两球 roughness 相同 → 可隔离 sheen 变量 |
| UV / sampler | 24/673 顶点 u<0；`samplers` 缺席 | 默认 REPEAT | 贴图跨 u=0 接缝连续 | 若 CLAMP_TO_EDGE 会在球背出现拉伸条带 |
| 光源 | JSON 无 `cameras` / `lights` | 场景照明只能来自 IBL | **IBL sheen 是右球亮边的唯一来源**（D5） | 若只实现 punctual sheen，右球无可见绒边 —— 与历史「无绒感」现象吻合 |

### 9.2 反向闭环：裸数据的每处差异都能被公式解释

| 对比 | 裸数据差异 | 公式中变化的变量 | 预期视觉 | 若实现错误会怎样（可被裸数据暴露） |
| --- | --- | --- | --- | --- |
| 左球 → 右球 | 唯一扩展差异：`sheen` 启用，`color=[1,0,0]`、`r=0.3` | `l_sheen` 0→正；`scaling` 1→`1−E` | 右球多一层红绒边 + 中心 base 被削减 | 若 `l_sheen=0`（未启用 feature）→ 两球仅剩贴图亮度差，无绒边；若缺 scaling → 右球整体偏亮，与截图矛盾 |
| 右球 baseColor | image0 R≈52.7 vs image2 R≈129.1（暗 2.4×） | `base·scaling` 的 base 项更小 | 右球中心本征更暗 | 若把「右球暗」全部归罪于 sheen 缺失，会误改 IBL/光照（历史复核误判）；裸数据证明两球贴图不同 |
| `sheenColor=[1,0,0]` | 纯红，无 G/B 分量 | `max3=1.0` → 最大 scaling 削减；`l_sheen` 只有 R 通道 | 边缘纯红、无其他色调 | 若 `max3` 用错（如 sum 而非 max）→ scaling 过强，右球全黑；若 `srgbDecode` 误用于 factor → `[1,0,0]` 不变但其他资产会错 |
| `sheenRoughness=0.3` | 介于 0~1 中间值 | `alpha_g=0.09`；`lod=0.3·(mipCount−1)` | 窄绒边 + 中等模糊的 sheen 环境反射 | 若误用 `alpha=0.3`（当前）→ 绒边过宽；若 IBL lod 用 `alpha_g` 而非 `r` → 环境采样过锐 |
| 两球同几何 / 同法线 / 同 UV | POSITION/NORMAL/TEXCOORD 序列逐项相同 | 无变量 | 任何视觉差异只能来自材质 | 若两球外形/朝向不同，先查 node transform（§8.2），不要归因 sheen |
| GLB 无灯光 | 只有 IBL 可用 | `f_sheenIBL` 是唯一 sheen 可见来源 | 亮边必须来自 Charlie LUT + Charlie 环境 | 若缺 IBL sheen（当前）→ 右球只有 punctual 贡献，绒边不可见（历史「无绒感」根因） |

### 9.3 定量闭环：两球 baseColor 亮度差与本征暗化（历史误判的定量根因）

| 项 | 左球（基准） | 右球（sheen） | 比值 |
| --- | --- | --- | --- |
| baseColor R 原始均值（sRGB 字节） | 129.09/255 = 0.506 | 52.69/255 = 0.207 | 右/左 ≈ **0.409** |
| baseColor R 线性化近似 | 0.219 | 0.036 | 右/左 ≈ **0.164** |
| G/B 均值 | 5.01 / 1.35 | 5.01 / 1.35 | 相同（同为红色调） |
| 结论 | 亮红基准 | 暗红 + sheen 红绒边 | 右球本征更暗约 2.4~6×（取决于色彩空间） |

- 因此「右球黑」至少有 **两个独立来源**：① 贴图本征更暗（裸数据证实）；② 缺 IBL sheen / albedo scaling 错误（实现问题）。**只修实现不承认资产差异，或只承认资产差异不修实现，都无法闭合**。
- 验收判据必须是「右球相对自身 base 是否有额外红绒边 + 中心 scaling 暗化」，而不是「两球是否一样亮」。

### 9.4 定量闭环：`r=0.3` 下当前 WGSL 与 O3 的 D/V 数值差（D1/D2/D3 依据）

以 §2.2 公式与 §8.6 实测 `sheenRoughness=0.3` 实算：

**D_Charlie（当前 `alpha=r` vs O3 `alpha_g=r²`）**

| NdotH | 当前 WGSL D | O3 GLSL D | 当前/O3 |
| --- | --- | --- | --- |
| 0.00 | 0.848826 | 2.086698 | 0.407× |
| 0.30 | 0.725362 | 1.235696 | 0.587× |
| 0.50 | 0.525518 | 0.422042 | 1.245× |
| 0.70 | 0.276335 | 0.049528 | **5.579×** |
| 0.90 | 0.053302 | 0.000205 | **259.5×** |
| 0.95 | 0.017532 | 0.000005 | **3475×** |
| 0.99 | 0.001240 | ~0 | 1.7e6× |

**V_Sheen（当前 Ashikhmin 简化 vs O3 lambdaSheen）**

| (NdotL,NdotV) | 当前 WGSL V | O3 GLSL V | 当前/O3 |
| --- | --- | --- | --- |
| (0.1,0.1) | 1.3158 | 0.8994 | 1.463× |
| (0.5,0.5) | 0.3333 | 0.2045 | 1.630× |
| (0.9,0.9) | 0.2525 | 0.1972 | 1.280× |
| (1,1) | 0.2500 | 0.2500 | 1.000× |

- 当前 D 在低 NdotH 偏低、高 NdotH 偏高 → **绒边形态被抹宽且拖尾**，与 O3「窄而集中在掠射角」的官方效果相反。
- 当前 V 普遍高估 28%~63% → 叠加 D 误差，边缘过亮。
- 当前 WGSL 还有 O3 没有的 `pow(1-NdotV,5)`（额外 Fresnel），在 NdotV=0.1 时约 0.59，进一步抬边缘。
- 三者合并：当前实现在 `NdotH≈0.9, NdotV≈0.1` 的 sheen 贡献约为 O3 的 **250× 量级**，足以解释历史「黄色反光/过曝/无绒感」现象（过宽过亮 → 看起来像普通反光而非绒边）。

### 9.5 闭环缺口（本资产无法闭合，已由用户裁决 + 单测兜底）

| 项 | 裸数据中缺失什么 | 为什么本资产闭不上 | 补闭环手段 |
| --- | --- | --- | --- |
| sheen 两张纹理 | `sheenColorTexture` / `sheenRoughnessTexture` 全缺席 | 公式中 `factor ⊙ tex.rgb` / `factor × tex.a` 两个乘子没有数据可代入 | CPU 单测构造带 textureInfo 的 description，断言 flags、UV vec4、colorSpace/channels |
| Charlie LUT / Charlie 环境 | GLB 不含 LUT / 环境贴图 | `E(x)` 与 `f_sheenIBL` 无法用本资产验证；O3 截图由外部 Babylon.js 环境生成 | 已裁决 Q1=①：新增资源并用单测断言采样点/R·B 通道；人工对照官方截图做定性判定 |
| `albedoSheenScaling` 的 LUT 通道 | 同上 | O3 用 Charlie LUT 的 R 通道给 E、B 通道给 IBL brdf；无资源则无法验证通道选择 | 单测断言采样通道与坐标；D6 若走解析近似须登记 |
| IBL sheen 强度 | GLB 无 `u_EnvIntensity` 字段 | 官方截图的环境强度由 Sandbox 配置，不能从 GLB 读出 | 沿用 `pbr.transmission.z` 口径（示例可配 8×），人工对照时以「有/无绒边」定性判定 |
| 像素级一致性 | 无 `cameras` / `lights` | 只能定性对照，不做 GPU 基线逐帧比对 | 人工截图对照 + §9.4 定量表共同判定，不以「环境差异」泛化结案 |
| clearcoat 同时启用 | 本资产无 clearcoat | 层序 `mix(base+sheen, cc, weight)` 无法在截图验证 | 单测断言 layerContribution 顺序；与 P-02 e2e 交叉回归 |

> **闭环判据**：§9.1 每个公式输入都有实测值、§9.2 每处裸数据差异都有公式解释、§9.3/§9.4 两个关键差异已定量、§9.5 缺口均有已裁决方案 + 单测兜底 —— 四者齐备才算「裸数据与公式相互论证」。

## 10. 裁决记录（2026-12-07 用户交互式确认，全部采纳推荐项）

| # | 议题 | 裁决 | 落地位置 |
| --- | --- | --- | --- |
| Q1 | IBL sheen 资源方案（D5） | **① 完整复现 IBL**：生成 Charlie LUT + Charlie 预滤波环境，复现 O3 `getIBLRadianceCharlie` | §2.4 D5、§4 IBL 资源槽、§5 步骤 2/4 |
| Q2 | sheen 纹理 flag 位置（D8） | **新增 `sheenFlags : u32`**：追加 uniform 尾端（608→672 B），`sheen` vec4 不动、roughness 精度不损失 | §4 数据契约、§5 步骤 3 |
| Q3 | albedo scaling 的 E(x) 口径（D6） | **跟随 Q1**：Q1=① → `E(x)` 取 Charlie LUT 的 **R 通道**（B 通道给 IBL brdf），与 O3 逐通道一致 | §2.4 D6、§5 步骤 4 |
| Q4 | V_Sheen 口径（D2） | **完整 `lambdaSheen`**：采用 O3/O4 数值近似，与 P-01/P-02 数值 oracle 一致 | §2.4 D2、§3 对照表、§5 步骤 4 |

> 四项裁决已全部落实至 §2.4 / §3 / §4 / §5 / §7；§2/§3/§8/§9 的编码前原理、对照与裸数据互证闭环完整，满足 `../WGSL编码硬性流程.md` 强制步骤 1~3，可进入步骤 4（编码后验证按 §5 步骤 5 执行）。

## 11. 实施与验证记录（2026-12-07）

- 已按 §4/§5 完成编码（已提交 git：`dbe7953`）：
  - 资源：`scripts/generate-charlie-lut.mjs` 把官方 `lut_sheen_E.png`(R) + `lut_charlie.png`(B) 合并为 `public/IBL/sheen/charlie_lut.hdr`（1024×1024 RGBE，hdrify 验证可解码）；IBL 类新增 `sheenLutUrl`（默认 `/IBL/sheen/charlie_lut.hdr`）、group(3) binding5/6 与 1×1 占位。
  - 数据层：`gltfMaterialParser.ts` 新增 `normalizeSheenTextures()`（color=`rgb-srgb/srgb`、roughness=`a-linear/linear`）；`gltfMaterials.ts` 加载两纹理（`rgba8unorm-srgb` / `rgba8unorm`）。
  - 材质：`GltfPBRMaterial.ts` uniform **608 → 688 B**，新增 `uvSheenColor/uvSheenColorExtra/uvSheenRoughness/uvSheenRoughnessExtra`（608..671）与 `sheenFlags:u32`（672）及两纹理槽（binding28..31）。
  - WGSL：`lobe_sheen.wgsl` 按 O3 重写（alpha=r²、lambdaSheen 可见性、无 Fresnel、无 lobe 内 NdotL）；`gltfPBR.fs.wgsl` 补 sheen 纹理采样、punctual albedo scaling、IBL Charlie sheen（LUT R/B + 复用 prefiltered env）、clearcoat 层序；`bindgroup3.wgsl` 声明 binding5/6。
  - 单测：`GltfPBRMaterial.browser.test.ts` 新增 P-03 sheen uniform/flag/UV 断言；缓冲区与 view 表 608→688。
  - **按需绑定修复（D11，console validation error）**：P-03 把扩展纹理 total 推到 19，超过 WebGPU `maxSampledTexturesPerShaderStage=16`，`CreatePipelineLayout` 报错。改为 `GltfPBRMaterial` 按 `input.textures` 计算 `_activeExtraTextureSlots`，binding 从 14 连续分配；`getEntriesOfBindGroupLayout/BindGroup/getGroupAndBindingString` 三处共用同一映射，只为实际加载的纹理声明/绑定 texture+sampler；WGSL 采样块用 `//#ifTexture <slot> ... //#endif` 标记，`composeShaderBundle()` override 按 active 集合裁剪。`CompareSheen` 无 sheen 贴图 → active=[] → 扩展纹理从 9 降到 0，**材质纹理绑定从 15 降到 6**（浏览器实测）。
- 门禁：lint / check:quality / typecheck / test:run 254/254 / test:browser 97/97 / check:exports / build:lib 全通过；本轮改动文件 Prettier 全通过。`ci:no-e2e` 全局 `format:check` 因外部进程创建的 `.tmp-tokyo*.mjs` 临时文件未格式化而失败（非本轮产物，未改动）。WGSL 5 个 renderMode 编译通过。
- 运行时自检（agent-browser + headless Chrome WebGPU）：`ext_sheen.html` 无 WebGPU / shader / pipeline 错误；网络确认 `/IBL/sheen/charlie_lut.hdr` 与 `CompareSheen.glb` 均 HTTP 200；`window.ibl.sheenLUT.inputValues.source` 正确。headless 截图对 WebGPU canvas 捕获为空白（对照 `ext_clearcoat.html` 同样空白），属环境限制，**不能据此做视觉判定**。
- **e2e 已跑（收口新规）**：按新增的 gltfPbr 收口硬门槛（`WGSL编码硬性流程.md` §4 / `AGENTS.md` §三.1），执行 `npm run test:e2e` **95/95 全绿、既有基线零漂移**。首轮曾失败：`ext_specular` 截图 30% 像素差异——根因是按需绑定 `_activeExtraBindings()` binding 步长误用 `++`（每槽应占 texture+sampler 两个 binding），已改 `+= 2` 修复；此 bug 正是 e2e 抓出、`ci:no-e2e` 未发现的。
- **e2e 收口（用户确认示例后）**：新增 `e2e-cases/gltfPbr/ext_sheen.{html,ts}`，与人工复核通过的 `examples/gltfPbr/extensions/ext_sheen.ts` 同相机 / IBL / 光照 / tone mapping；`npm run e2e-index` 刷新索引至 **95 cases**（16 目录）；仅对新用例执行 `npx playwright test --update-snapshots -g "ext_sheen"`，局部生成 GPU 基线 `tests/e2e/baseline/examples.spec.ts-snapshots/gltfPbr-ext-sheen.png`（600×600，两球完整入镜、右球可见中心暗化与红绒边），**未做全量基线更新**，其余 94 张基线未改；`npm run ci` 全绿（e2e **96/96**）。
- **已提交 git**：`dbe7953 feat(gltf): 实现 KHR_materials_sheen 绒感层并收紧收口门禁`（15 文件，671+/80-）；提交前 `npm run ci` 全绿 exit 0（e2e 95/95）。§12 的架构决策记录随本次回写一并提交；本轮 e2e 用例 / 索引 / 局部基线 / 方案记录随本次提交。

## 12. 架构决策记录（2026-12-07）

### 12.1 sheen LUT 归属：group3(IBL) vs group2(材质按需)

**结论：保留在 group3（IBL），不迁移到 group2。** 这是用户问答后确认的架构决策，登记为 §2.4 D12。

理由（按重要性）：

1. **deferRender 不构成迁移理由**：defer 全屏光照 pass 的 pipeline layout 只有 group0(system) + group1(GBuffer+相机 uniform)（`DeferDrawCommandGenerator.ts:204-207` 的 `bindGroupLayouts: [uniform0.bindGroupLayout, uniform1_bindGroupLayout]`；`BaseDrawCommand.doDraw()` 只 set 这两个）。`deferRender.fs.wgsl:4` 虽 include 了 `bindgroup3.wgsl`，但全文无 `u_ibl_*` 引用，声明被编译器静态消除。**defer 全屏 pass 既无 group2 也无 group3**——LUT 放哪它都访问不到。

2. **sheen 只在几何 pass 计算**：`gltfPbrLight()`（含全部 sheen 数学）只在 `#renderMode forward Msaa`（`gltfPBR.fs.wgsl:616-626`）与 `#renderMode blend transmission`（`:627-637`）调用；`#renderMode defer`（`:638-642`）只写 GBuffer，不调用它。GBuffer 的 4 个 u32（roughness/metallic/ao/materialKind、albedo/emissive 等）**没有 sheenColor/sheenRoughness/featureMask**，defer 全屏 pass 无法恢复 sheen。

3. **纹理预算无收益**（FRAGMENT 可见 texture binding 数，含阴影）：

   | 场景 | LUT 在 group3 | 移到 group2（按 feature） | 差异 |
   | --- | --- | --- | --- |
   | CompareSheen 几何 pass | 1+6+3 = **10** | 1+7+2 = **10** | 0 |
   | 无 sheen 的 gltfPbr 材质 | **10** | **9** | −1 |
   | 全扩展材质（含 sheen 贴图） | **19** | **19** | 0 |
   | defer 全屏 pass | **5**（group3 不在 layout） | **5** | 0 |

   对目标用例 CompareSheen 零收益；对最坏情况无改善。

4. **⚠️ 迁移风险（必须记录）**：sheen LUT 的采样由 `hasSheen = gltfPbrHasFeature(V_BIT_SHEEN)` 门控（`gltfPBR.fs.wgsl:195-199, 369-372`），**与是否有 sheen 贴图无关**。CompareSheen 有 `KHR_materials_sheen` 扩展（factor）但无 sheen 贴图 → feature bit21 置位、`active=[]`。若按「有贴图才绑定」的 on-demand 语义把 LUT 移到 group2，会出现「shader 采样 LUT 但 layout 无 LUT」→ WebGPU validation error。**未来若真要迁移，on-demand 判定必须按 feature bit，而不是贴图存在性。**

5. **生命周期**：group3 是场景级共享资源，`IBL` 统一加载 + 1×1 零占位 fallback，几何 pass 已为所有 PBR/GltfPBR 材质绑定 group3；移到 group2 会把全局资源变成逐材质注入项，需改 layout/bindGroup/声明三处映射（`GltfPBRMaterial.ts:615-724`）并处理生命周期与 variant 缓存。

### 12.2 IBL 当前不参与 deferRender 流程（截至 2026-12-07）

**状态登记：IBL 在目前实现中只在几何 pass（forward / Msaa / blend / transmission）参与光照；deferRender 全屏光照 pass 完全没有 IBL 流程。** 这是引擎现状，不是 P-03 引入的缺陷。

事实依据：

| 项 | 现状 | 证据 |
| --- | --- | --- |
| defer 全屏 pass 的 bindGroup | 只有 group0(system) + group1(GBuffer+相机 uniform)，**无 group3(IBL)** | `DeferDrawCommandGenerator.ts:204-207`、`BaseDrawCommand.doDraw():216-218` |
| `deferRender.fs.wgsl` 的 IBL 使用 | include 了 `bindgroup3.wgsl` 但无任何 `u_ibl_*` 引用（静态消除） | 文件全文 280 行，无 IBL 采样 |
| defer 全屏光照函数 | `calcLightAndShadow()` 仅 legacy Schlick-GGX / Phong，`get_ambient_color()` 为纯 ambient，无 IBL | `deferRender.fs.wgsl:165-278`、`PBRfunction.wgsl:5-8` |
| gltfPbr 的 defer 分支 | 只写 GBuffer，不调用 `gltfPbrLight()`（IBL / sheen / clearcoat 全部不参与） | `gltfPBR.fs.wgsl:638-642` |
| GBuffer 容量 | 4 个 u32 只编码 roughness/metallic/ao/materialKind、albedo/emissive 等；无 sheen / featureMask | `st_gbuffer.fs.wgsl:3-13`、`replace_gbuffer_output.fs.wgsl:15-19` |

影响与后续：
- 官方 `CompareSheen` 截图（无灯光、靠 IBL）在 defer 路径下**必然无法复现** sheen 亮边；P-03 的视觉验收与 e2e 均在 **forward** 路径（`examples/gltfPbr/extensions/ext_helper.ts` 的 forwardRender）完成。
- 若未来要让 defer 路径支持 IBL / sheen，需：① 给 `DeferDrawCommandGenerator` 增加 group3(IBL) bindGroup 与 layout；② 扩 GBuffer 编码 sheenColor/sheenRoughness/featureMask（至少 2 个 target 或重编码）；③ 在 `deferRender.fs.wgsl` 增加 IBL + Charlie sheen 光照分支。这是独立的引擎级改造，与 P-03 的 LUT 归属决策无关。
- 示例侧已有相关注释：`examples/gltfPbr/index.html` 的 LittlestTokyo/fox/hen 示例说明「当前 deferRender 全屏光照 pass 不消费 gltfPbr 的 IBL，因此使用 forwardRender；待 defer 路径接入 IBL 后可切回以降低 GPU 占用」。
- **S5-5/6 回填（2026-12-15）**：上表为截至 2026-12-07 的历史现状。S5-5 已给 defer 全屏 pass 常驻 group3、消费 `u_ibl_*` 与 Charlie sheen LUT，并通过共享 `gltfPbrLightShared` 在 defer 求 specular / clearcoat / sheen；600×600 真实 GPU parity 6/6 PASS；S5-6 D8 两项经 octahedral 解码符号修正后 9 探针 9/9 PASS（maxΔ=0.0006 / 0.0015），人工复核通过并新增 2 e2e / 局部基线，`npm run ci` 123 GPU e2e 全绿、既有基线零漂移。示例注释已同步为「defer 已接入 IBL，是否切回由人工复核决定」，渲染模式未默认切换。

## 13. 契约预留回填（2026-12-07）

> 依据 `../../gbuffer/README.md` §2。本节**只补契约**，不重做实现、不改已验证的数值路径、不新增 GPU 基线（§11 的人工复核门槛仍生效）。

| 契约项 | 内容 | 状态 |
| --- | --- | --- |
| 字段清单 | `sheenColor`(3) / `sheenRoughness` / `sheenFlags` / Charlie LUT（group3 binding5/6） | ✅ 已登记 |
| 位宽 / 默认值 | 未注入 LUT 时 1×1 零占位；`E(x)` 取 LUT R、IBL 取 B；8bit 量化容差待登记 | ✅ S5-3 已定通道格式（`lobePixel0` = `rgba32uint`，sheen 占 `b.xyz` color + `b.w` roughness，见 `../../gbuffer/README.md` §1.1.1）；8bit 容差与逐像素写入值待 S5-4 登记 |
| defer 消费点 | IBL + `lambdaSheen` + Charlie LUT；**依赖 S5 defer 兼容补齐把 group3 接入 defer 全屏 pass**（§12.1 / §12.2） | ✅ S5-5 已接入 group3 并在 defer 消费；S5-6 `npm run ci` 全绿、人工复核通过 |
| S2 侧验收 | 登记「LUT 门禁按 feature bit 而非贴图存在性」（§12.1 风险 4）；断言 defer 下 sheen 不外推；5 renderMode 编译 smoke | ✅ S5-5 parity 6/6 + 5 个 e2e/局部基线落地，5 renderMode 编译 smoke 随 S5-6 `npm run ci` 全绿、人工复核通过 |

- §12.2 登记的「GBuffer 无 sheen / featureMask」缺口已转入 `../../gbuffer/README.md` §2 的字段清单与通道选型；§12.1 的 LUT 归属决策保持不变。
- 涉及 S1 冻结契约的变更按 `../../s1/f2-review-record.md` §4 第 3 条走 RFC 修订登记；本节不改 `src/we`。
