# P-05 · KHR_materials_anisotropy 实现方案

> 状态：**D-1 已实施并验证（2026-12-08）；D-3/D-4/D-5 仍待裁决**。执行与环境排障记录见 §10。
> 历史实验与视觉复核记录已归档至 `../_archive/`，不作为实现依据，仅作偏差溯源。
> 依赖顺序：见 `../S2-工作方案.md` §S2-D「8 项扩展实现顺序」。
> 执行依据：`../WGSL编码硬性流程.md`（强制步骤 1→2→3→4，顺序不可颠倒）；本文件 §2/§3/§4 对应步骤 1/2，§5 为步骤 3 门禁，§6/§7 为步骤 4。
>
> **现状校正**：代码库已存在完整实现链路（S2-D2），本方案不是「从头实现」，而是「在现有实现上按 O2/O3/O4 对齐并修正已识别偏差」。现状证据见 §5.1。

---

## 1. 扩展定义与官方依据

| 代号 | 来源 | 路径 / 链接 |
| --- | --- | --- |
| O2 | 规范 | `https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_anisotropy/README.md`（已抓取 2026-12-08，状态 Complete/Ratified） |
| O3 | 官方参考实现 | `d:\tools\tom\gltf\glTF-Sample-Renderer\glTF-Sample-Renderer-1.1.0\source\Renderer\shaders\`：`material_info.glsl`、`brdf.glsl`、`ibl.glsl`、`textures.glsl`、`pbr.frag` |
| O4 | 官方对照资产 | `public/models/gltf/base/extensions/CompareAnisotropy/CompareAnisotropy.glb` + 官方截图 `screenshot_Large.jpg` |
| 项目现状 | 已实现代码 | `src/we/core/shaders/function/brdf/lobe_anisotropy.wgsl`、`src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`、相关 TS 链路（§5.1） |

---

## 2. 原理与数据流（步骤 1 · 编码前必填）

### 2.1 O2 规范条文（权威）

1. `anisotropyStrength`：`number`，默认 0，范围 [0,1]；「When the anisotropy texture is present, this value is multiplied by the texture's blue channel.」
2. `anisotropyRotation`：`number`，默认 0，单位弧度，从切线方向**逆时针**旋转；存在贴图时提供附加旋转。非规范性示例初始化为 `u_AnisotropyRotation = [cos(rotation), sin(rotation)]`。
3. `anisotropyTexture`：`textureInfo`，RG 为切线/副切线空间方向，反量化后 **MUST** 映射 `R[0,1] → X[-1,1]`、`G[0,1] → Y[-1,1]`；B 为 strength 因子 [0,1]，不做重映射；线性传输函数。未提供贴图时默认反量化纹素 `(1.0, 0.5, 1.0)` → 方向 `(1,0)`、强度因子 1。
4. 方向语义：**方向向量即高光被拉伸的方向**（微沟槽方向与之垂直）。
5. 各向异性粗糙度：默认拉伸方向（切线）的 alpha roughness 按
   `directionAlphaRoughness = mix(materialAlphaRoughness, 1.0, strength²)` 增大；
   `materialAlphaRoughness = materialRoughness²`；垂直方向（默认副切线）保持 material roughness。
6. NDF（规范性）：
   `D(h) = 1 / (π·α_t·α_b·( (h·t)²/α_t² + (h·b)²/α_b² + (h·n)² )²)`。
7. 切线空间（MUST）：primitive 必须有 `NORMAL`+`TANGENT` 属性，或 base material 有 normalTexture；glTF 2.0 不规定切线推导算法，故 SHOULD 始终提供 `NORMAL`+`TANGENT`。
8. UV：当 `normalTexture` 与 `anisotropyTexture` 同时存在时，二者 SHOULD 使用相同纹理坐标（同一切线空间、纹素相关）。O2 README **未出现** `KHR_texture_transform` 条文——变换规则来自 `textureInfo` 通用定义（O3 中 `getNormalUV()` / `getAnisotropyUV()` 各自应用自身 transform）。
9. IBL（**非规范性**）：PMREM 单采样可用 bentNormal 近似：
   `bentNormal = cross(anisotropicB, viewDir); bentNormal = normalize(cross(bentNormal, anisotropicB)); a = pow2(pow2(1 - anisotropy*(1-roughness))); bentNormal = normalize(mix(bentNormal, normal, a)); reflectVec = reflect(-viewDir, bentNormal);`
   并建议 `reflectVec = normalize(mix(reflectVec, bentNormal, roughness²))` 以避免粗糙物体从切平面后方收光。O3 `ibl.glsl:125-145` 未含最后一行 mix。

### 2.2 完整数据流表

| 项 | 内容 |
| --- | --- |
| **输入字段** | glTF 材质：`anisotropyStrength`(f32,[0,1])、`anisotropyRotation`(f32,弧度)、`anisotropyTexture`(textureInfo: RG=方向/B=强度因子)；primitive：`NORMAL`+`TANGENT` 或 normalTexture 提供切线空间；`roughnessFactor` 或 `metallicRoughnessTexture.g`。<br>O3 侧：`u_Anisotropy = (cosθ, sinθ, strength)`、`u_AnisotropySampler/UVSet/UVTransform`。 |
| **数学公式** | ① 方向解码：`dir = 2·texture.rg − 1`（无贴图默认 `(1,0)`）；② 旋转：`dir' = (c·dx − s·dy, s·dx + c·dy)`，`c=cosθ,s=sinθ`（逆时针）；③ 强度：`S = clamp(strengthFactor·B, 0, 1)`（无贴图 B=1）；④ `α=roughness²`；⑤ `α_t = mix(α, 1, S²)`，`α_b=α`；⑥ NDF 见 §2.1-6；⑦ IBL bentNormal 见 §2.1-9。 |
| **坐标系 / 单位** | 方向 `(dx,dy)` 在切线空间；`dir'` 经 `mat3(t,b,n)` 变为世界空间各向异性切线 `T_a`；`B_a = cross(n_g, T_a)`（O3 用**几何**法线叉乘，见 §3.2 D-2）。O3 所有光照向量世界空间；`rotation` 弧度；`roughness` 线性；贴图方向线性无 sRGB；UV V 轴 WebGPU 与 WebGL 相反（项目在安全 TBN 内处理）。 |
| **采样点与权重** | 直接光：每光源 1 次 NDF + 1 次可见性，无方向多点采样；IBL：O2 非规范性建议沿 `anisotropicT` 按 α_t 布连续多点（更准），O3 与本项目均只用 bentNormal **单次** PMREM 采样；`lod = roughness·(mipCount−1)`（用感知粗糙度，非 α）。 |
| **退化保护** | O3：`ab = clamp(α, 0.001, 1)`、`NdotH = clamp(dot(n,h), 0.001, 1)`、`V = clamp(v,0,1)`、UV 导数 `length≤1e-2` 时分量替换；本项目 WGSL：`α=max(roughness²,1e-4)`、除数为 `max(α_t/α_b,1e-4)`、最终 `max(...,1e-4)`、切线退化 `dot<1e-6` 时换轴/回退（§3.2 D-5）。 |
| **输出如何进入后续链路** | `T_a/B_a/S/α_t/α_b` → 直接光 `BRDF_specularGGXAnisotropy` 返回 `V·D`，再乘 `NdotL·lightColor`（O3 `pbr.frag:308`）；IBL `getIBLRadianceAnisotropy` 返回单次 PMREM 采样 rgb，再乘 Fresnel（O3 `pbr.frag:189`）。本项目：NDF 替换 `DistributionGGX`（`gltfPBR.fs.wgsl:282-284`）；IBL bentNormal 反射替换 `reflect(-wo,normal)`（`:363-375`）；`specNoF = NDF·G/(4·NoV·NoL)` 继续走原有 Fresnel/金属/介电链路（`:286-302`）。 |

---

## 3. GLSL → WGSL 逐行对照（步骤 2 · 编码前必填）

> 官方入口：`material_info.glsl:getAnisotropyInfo` / `getNormalInfo`、`brdf.glsl:D_GGX_anisotropic / V_GGX_anisotropic / BRDF_specularGGXAnisotropy`、`ibl.glsl:getIBLRadianceAnisotropy`、`textures.glsl:getAnisotropyUV`。

### 3.1 逐行/逐块对照表

| 官方 GLSL（文件:行） | 拟写 / 现有 WGSL（文件:行） | 偏离说明 |
| --- | --- | --- |
| `textures.glsl:391` `vec3 uv = vec3(u_AnisotropyUVSet<1?v_texcoord_0:v_texcoord_1, 1.0)` | `gltfPBR.fs.wgsl:628-630` `gltfPbrSelectUv(uv, uv1, pbr.uvAnisotropyExtra.z)` → `pbr.uvAnisotropy` | 等价：texCoord 索引由 uvTransformExtra.z 传入；无语义偏离。 |
| `textures.glsl:393` `uv = u_AnisotropyUVTransform * uv` | `gltfPBR.fs.wgsl:628-630` `gltfPbrTransformUv(...)`（函数体 `:150-158`） | **已核对等价**：TS 侧 `GltfPBRMaterial.ts:155-173` 写 `extra=[cosθ,sinθ,...]`、`uvParams=[tx,ty,sx,sy]`，WGSL 展开 `u'=sx·c·u−sy·s·v+tx, v'=sx·s·u+sy·c·v+ty`，与 O3 列主序 `mat3 * vec3(uv,1)` 一致；无转置偏差（复核 2026-12-08，原「待确认」已消除）。 |
| `material_info.glsl:410` `direction = vec2(1.0,0.0)` | `gltfPBR.fs.wgsl:623` `var anisotropyDir = vec2f(1.0,0.0)` | 一致。 |
| `material_info.glsl:413-415` `anisotropySample = texture(...).xyz; direction = xy*2-1; strengthFactor = z` | `gltfPBR.fs.wgsl:631` `textureSample(...).rg*2-vec2f(1.0)` | **部分实现**：WGSL 只读 `.rg`，未读 `.b` 乘 strength（当前资产 `.b≡1` 无像素差，但通用 glTF 不成立）。见 §3.2 D-1。 |
| `material_info.glsl:417-419` `rotationMatrix = mat2(c,s,-s,c); direction = R*direction` | `lobe_anisotropy.wgsl:27-31` `gltfPbrRotateAnisotropyDirection` 返回 `(c*x−s*y, s*x+c*y)` | **数学等价**：GLSL `mat2` 列主序，`R·d = (c·dx−s·dy, s·dx+c·dy)`；WGSL 直接写分量，无矩阵转置风险。 |
| `material_info.glsl:421` `T_a = mat3(t,b,n)*normalize(vec3(direction,0))` | `lobe_anisotropy.wgsl:57-63` `tangent = baseTangent*dir.x + cross(N,baseTangent)*dir.y*handedness`，再投影回 N 切平面并归一化 | **有意偏离**：①无 TANGENT 时不用屏幕 UV 导数，改用固定世界轴回退（§3.2 D-2）；②`handedness` 来自 vertexTangent.w（O3 无手性）；③切线锁在**几何法线**切平面，避免法线贴图环纹扭曲方向。 |
| `material_info.glsl:422` `B_a = cross(normalInfo.ng, T_a)` | `lobe_anisotropy.wgsl:64` `mat3x3f(tangent, normalize(cross(N,tangent))*handedness, N)` | 偏离：多了 handedness；`N` 为几何法线，与 O3 `ng` 一致。 |
| `material_info.glsl:423` `S = clamp(u_Anisotropy.z*strengthFactor, 0,1)` | `GltfPBRMaterial.ts:454-457` 写 `views.anisotropy[0]=strength`；`gltfPBR.fs.wgsl:365` 直接读 `pbr.anisotropy.x` | 差异：未乘贴图 B（同 D-1；当前资产 B≡1 数值一致）。 |
| `pbr.frag:121` `alphaRoughness = perceptualRoughness²` | `lobe_anisotropy.wgsl:22` `alpha = max(roughness²,1e-4)` | 等价 + 下限保护。 |
| `brdf.glsl:192` `at = mix(alphaRoughness,1,anisotropy²)` | `lobe_anisotropy.wgsl:23` `alphaT = mix(alpha,1,strength²)` | 完全一致。 |
| `brdf.glsl:193` `ab = clamp(alphaRoughness,0.001,1)` | `lobe_anisotropy.wgsl:24` `alphaB = alpha` | 偏离：WGSL 无 `clamp(...,0.001,1)`，但 `alpha=max(r²,1e-4)` 与 TS 侧 roughness clamp 已覆盖下溢；上溢 roughness≤1 保证。 |
| `brdf.glsl:171-177` `D_GGX_anisotropic`: `a2=at*ab; f=(ab*Th, at*Bh, a2*Nh); w2=a2/dot(f,f); return a2*w2²/π` | `lobe_anisotropy.wgsl:6-19` `gltfPbrAnisotropicD`：`t=Th/max(αt,1e-4); b=Bh/max(αb,1e-4); n=max(Nh,0); denom=t²+b²+n²; return 1/max(π·αt·αb·denom²,1e-4)` | **数学等价**（§4.6 数值验证最大相对误差 4.3e-16）：令 `a2=αt·αb`，`denom=(ab²Th²+at²Bh²+a2²Nh²)/a2²`，代入即 `a2³/(π·(...)²)` = 官方式。三重 clamp 只在 α 逼近下限时改变尾部。 |
| `brdf.glsl:181-187` `V_GGX_anisotropic`：`GGXV=NoL·length(at·Tv, ab·Bv, Nv)`，`GGXL=NoV·length(at·Tl, ab·Bl, Nl)`，`v=0.5/(GGXV+GGXL)`，`clamp(v,0,1)` | `gltfPBR.fs.wgsl:285` `geometrySmithHeightCorrelated(normal, wo, wi, roughness)`（各向同性 G） | **实质偏差 D-3**：WGSL 未使用各向异性可见性，仅 NDF 各向异性；V 仍按各向同性 roughness 计算。理由：当前 S2-D2 收口选择，需用户确认是否按 O3 补齐 `V_GGX_anisotropic`。 |
| `brdf.glsl:189-202` `BRDF_specularGGXAnisotropy` 返回 `vec3(V*D)` | `gltfPBR.fs.wgsl:281-286` NDF 替换 + `specNoF=(NDF*G)/max(4*NoV*NoL,1e-4)` | 结构等价（Fresnel 在外层按材质分支计算，O3 同）；`max(...,1e-4)` 为额外保护。 |
| `ibl.glsl:125-145` `getIBLRadianceAnisotropy`: `anisotropicTangent=cross(dir,v); anisotropicNormal=cross(tangent,dir); bend=1-S*(1-rough); a=bend⁴; bent=mix(anisoN,n,a); R=reflect(-v,bent); samplePMREM(R,rough)` | `gltfPBR.fs.wgsl:363-378` 内联 bentNormal + `textureSampleLevel(u_ibl_prefiltered,...)` | 一致（无独立函数），仅传参 `dir = tbn[1]`（anisotropicB）与 O3 `pbr.frag:189` 相同。 |
| O2 README（非规范性）`reflectVec = normalize(mix(reflectVec, bentNormal, roughness²))` | 无对应行 | **偏差 D-4**：O3 `ibl.glsl` 与本项目均无最后一次 mix；属 O2 建议项而非 MUST，待确认是否补齐。 |
| `ibl.glsl:136` `lod = roughness * (u_MipCount-1)` | `gltfPBR.fs.wgsl:376` `mipLevel = roughness * f32(u_ibl_base_info.mip_level)` | 一致。 |

### 3.2 有意偏离清单（逐项理由与依据）

| 编号 | 偏离 | 理由 / 依据 | 状态 |
| --- | --- | --- | --- |
| D-1 | 未用 `anisotropyTexture.b` 逐像素乘 strength | 当前对照资产 B≡1（§4.5 实测），像素无差；通用 glTF 违背 O2 MUST 条文 | **已修复**（§10.1） |
| D-2 | 无 TANGENT 时切线基用固定世界轴回退，非 O3 屏幕 UV 导数 | ⚠️ 旧结论已推翻：用户 2026-12-08 报告球面反射扭曲 + 端面 X 形。定量定位：spiral 端面 1888 顶点（44.34%）`N≈±X` 触发 X→Z 硬切换；grooved 球面 322 顶点 `|Nx|≈0.9` 进入高梯度区。agent 内 `getTBN_ForNormalMapSafe`（TBN.wgsl:149-157）早已用连续混合修过同类问题，两套 TBN 不一致。按「方案 B」对齐官方重写 | **已修复**（§11） |
| D-3 | 可见性 V 用各向同性 Smith，非 `V_GGX_anisotropic` | S2-D2 收口时未实现；需按 O3 补齐以完全对齐 | **待确认** |
| D-4 | IBL 未做 `mix(reflect, bentNormal, roughness²)` | O2 非规范性建议，O3 1.1.0 亦未做 | 待确认（优先级低） |
| D-5 | alpha 保护用 `1e-4` 而非 O3 `0.001` | 更宽松；小 roughness 下保留更多能量，有数值测试覆盖 | 保留，需在 e2e 中关注低粗糙度场景 |
| D-6 | IBL 强度借道 `transmission.z`，默认 1× | 归档 `P-01:74-101`：4×/8× 已废弃，1× 对齐 O3 `u_EnvIntensity`；`IV_IBL.intensity` 正规化暂缓 | 带到期条件的临时项 |

---

## 4. CompareAnisotropy.glb 裸数据解析与公式互证（步骤 1/2 的事实底座）

> 解析方法：Python 直接读取 GLB 容器（header + JSON chunk + BIN chunk），按 glTF 2.0 accessor/bufferView 定义解引用；PNG 纹理由自写解码器（IHDR/PLTE/IDAT + 0~4 filter 反滤波）逐像素读取，未使用任何引擎代码。解析结果可被复现。

### 4.1 容器与结构

| 项 | 值 |
| --- | --- |
| Header | `glTF` / version 2 / total 1,085,084 B（与实际文件长度一致） |
| Chunk 0 | `0x4E4F534A` JSON，6,688 B |
| Chunk 1 | `0x004E4942` BIN，1,078,368 B |
| extensionsUsed | `["KHR_texture_transform", "KHR_materials_anisotropy"]`；extensionsRequired 缺失（均可降级） |
| Mesh | 4 个 primitive（2 个 anisotropy + 2 个对照），全部 tris，索引数 30720 / 24576 |
| 顶点属性 | **全部仅 `POSITION`/`NORMAL`/`TEXCOORD_0`，无 `TANGENT`**（accessor 1/2/3、5/6/7、9/10/11、13/14/15） → O2 §2.1-7 的「normalTexture 提供切线空间」分支生效；O3 走 `getNormalInfo()` 导数 TBN 分支 |

### 4.2 材质参数（JSON chunk 原文事实）

| 材质 | 扩展字段 | 其他相关字段 |
| --- | --- | --- |
| `grooved-anisotropy` (mat0) | `{"anisotropyStrength":0.5,"anisotropyRotation":0}`（**无 anisotropyTexture**） | `normalTexture.index=2, scale=0.5, extensions.KHR_texture_transform.scale=[6,2]`；`metallicRoughnessTexture.index=3` |
| `spiral-anisotropy` (mat1) | `{"anisotropyStrength":0.5,"anisotropyRotation":0,"anisotropyTexture":{"index":4}}` | `normalTexture.index=0, scale=0.5`（无 transform）；`roughnessFactor=0.1`（无 MR 纹理） |
| `grooved` / `spiral` (mat2/3) | 无扩展（对照） | 与对应 anisotropy 材质完全相同的几何与其它材质参数 |

### 4.3 纹素级数据（BIN chunk 解码）

| 纹理 | 来源 | 尺寸/格式 | 解码统计 |
| --- | --- | --- | --- |
| anisotropyTexture (image4) | bufferView20 @ 1,052,392，25,974 B | 256×256 PNG RGB | R/G 均值 0.503/0.495，覆盖 [0,1] 全域（方向各向均匀）；`2R−1, 2G−1` 覆盖 [-1,1]²；**B 通道 65,536 个纹素全部 = 1.0**；角度直方图近似均匀（螺旋方向逐纹素变化） |
| metallicRoughnessTexture (image3) | bufferView19 @ 1,038,360，14,032 B | 2048×1024 PNG RGBA | G 通道（roughness）：**65/255=0.254902 占 96.23%**，191/255=0.749020 占 3.77%；min 0.254902 / max 0.749020 |
| normalTexture grooved (image2) | bufferView18 | JPEG（未逐像素解码） | 由 `scale=[6,2]` 控制平铺密度 |
| Sampler0 | 全部 5 张纹理共用 | — | `magFilter=9729 (LINEAR)`, `minFilter=9987 (LINEAR_MIPMAP_LINEAR)`，**未设 wrapS/wrapT** → glTF 规范缺省 REPEAT（项目已修复此缺省，见归档 `P-01B:184`；与 D-2 切线回退是两件独立的事） |

### 4.4 裸数据 → 公式代入（闭环正向）

以 `anisotropyStrength=0.5`、`anisotropyRotation=0` 为常量：

1. **spiral-anisotropy（roughness=0.1，有 anisotropyTexture）**
   - `α = roughness² = 0.01`；`S = clamp(0.5 × B,0,1) = 0.5 × 1.0 = 0.5`；
   - `α_t = mix(0.01, 1, 0.5²) = 0.2575`；`α_b = 0.01`（O2 条文 5 / O3 `brdf.glsl:192-193` / WGSL `lobe_anisotropy.wgsl:21-25` 三处一致）；
   - 方向：`dir = (2R−1, 2G−1)`，旋转 `θ=0 → (c,s)=(1,0) → dir'=dir`（逐纹素方向随螺旋变化）；
   - WGSL 对应：`gltfPBR.fs.wgsl:631` 采样 `.rg*2−1`（与 O2 去量化一致），`:623→693→245-249` 传 `lobe_anisotropy.wgsl:27-31/21-25`。

2. **grooved-anisotropy（roughness 来自 MR 纹理 G，无 anisotropyTexture）**
   - 96.23% 纹素 `roughness=0.254902 → α=0.064975 → α_t=0.298731, α_b=0.064975`；
   - 3.77% 沟槽纹素 `roughness=0.749020 → α=0.561030 → α_t=0.670773, α_b=0.561030`；
   - 无贴图 → O2 默认纹素 `(1,0.5,1)` → `dir=(1,0)`、`strengthFactor=1` → `S=0.5`（WGSL `anisotropyDir` 默认 `(1,0)` 一致）；
   - `normalTexture.scale=[6,2]` 由 `gltfPbrTransformUv(uvNormal, ...)` 应用（O3 `textures.glsl:getNormalUV()` 同频变换）；螺旋材质无 transform，走原始 UV。

### 4.5 公式 → 裸数据反查（闭环逆向）

| 公式量 | 由公式反推的 glb 期望 | glb 实测 | 判定 |
| --- | --- | --- | --- |
| `α_t > α_b`（高光沿切线拉伸） | 需 `strength>0` | 两个 anisotropy 材质 `strength=0.5`；对照材质无扩展 | ✅ |
| `α_t = α_b` 当 `strength=0` | 对照材质应无拉伸 | grooved/spiral 对照材质 `extensions=null` | ✅ |
| 无 anisotropyTexture → 方向固定 +X | grooved 材质高光方向一致（横纹） | grooved 无贴图；人工复核横纹满布（归档 `P-01B:181-189`） | ✅ |
| anisotropyTexture B 通道必须 ≡1 才能忽略 `.b` | B 恒为最大值 | 65,536/65,536 纹素 B=1.0 | ✅（但通用性不成立，D-1 仍须修） |
| rotation=0 → 旋转矩阵为单位阵 | 方向与贴图方向一致 | 两材质 rotation 均为 0 | ✅ |
| 需要切线空间 | primitive 必须有 NORMAL+TANGENT 或 normalTexture | 4 个 primitive 均无 TANGENT，但 4 个材质均有 normalTexture | ✅ |
| 高光方向 = 方向向量（非沟槽方向） | spiral 贴图方向逐纹素变化 → 高光成螺旋 | 贴图角度全域近似均匀；人工复核端面放射纹保留 | ✅ |
| IBL bentNormal `bend=1−S(1−rough)` | 螺旋粗糙度 0.1、S=0.5 → bend=0.55 → `a=0.0915`；沟槽粗糙度 0.255 → bend=0.6275 → `a=0.1552`，即螺旋弯曲更强 | Shader 用 `pbr.anisotropy.x=0.5`、`roughness` 由各自材质输入，公式可反推（§4.4） | ✅ |

### 4.6 NDF 数值等价验证（公式级闭环）

对 O3 `D_GGX_anisotropic` 与 WGSL `gltfPbrAnisotropicD` 代入 §4.4 的**真实 glb 参数**，在 5 组 `(NdotH,TdotH,BdotH)` 上逐点计算：

| 参数组 | α / α_t / α_b | 最大相对误差 |
| --- | --- | --- |
| spiral roughness=0.1 | 0.01 / 0.2575 / 0.01 | 2.83e-16 |
| grooved roughness=65/255 | 0.064975 / 0.298731 / 0.064975 | 4.33e-16 |
| grooved roughness=191/255 | 0.561030 / 0.670773 / 0.561030 | 2.63e-16 |

结论：在无 clamp 生效的正常输入域内，**两式为同一数学函数**（相对误差为浮点舍入量级）。这证明 `lobe_anisotropy.wgsl` 的 NDF 不是「另一套近似」，而是 O2 规范性公式的代数改写。clamp 影响仅在 α→下限的极端角，须在 e2e 中保持关注（D-5）。

---

## 5. 数据契约（现状证据）

### 5.1 现有实现链路（步骤 3 前置取证）

| 层 | 路径与证据 |
| --- | --- |
| handler | `src/we/model/gltf/gltfExtensionHandlers.ts:245-264`：`anisotropyStrength/rotation/texture` 读入，`features:['ext.anisotropy']` |
| parser | `gltfMaterialParser.ts:409-438` 归一化 texture（RG 线性、BA 忽略）；`:621-630` 汇聚 description/featureId；`:164-166` feature mask |
| feature 位 | `variantKey.ts:26` `'ext.anisotropy': 19`；WGSL `gltfPBR.fs.wgsl:133` `V_BIT_ANISOTROPY=19u`；4 个门控点 `:245/:282/:364/:624` |
| texture | `gltfMaterials.ts:62-66,106` 加载为 `rgba8unorm` |
| uniform | `GltfPBRMaterial.ts:383-389,454-457`：`anisotropy[0]=strength, [1]=rotation(rad), [2]=texture?1:0`；`@160` 裸偏移；`uvAnisotropy @384/uvAnisotropyExtra @400` |
| VS→FS | `include.ts:574-577` → `code_entity_output.vs.wgsl:22` → `st_vertex_output.wgsl:17 @location(6) tangent:vec4f` → `shaderRegister.ts:423-427` 世界空间变换 |
| lobe WGSL | `lobe_anisotropy.wgsl` 4 函数；`gltfPBR.fs.wgsl:245-249/282-284/363-375/622-633` 调用 |

### 5.2 契约要点

- handler 注册：feature id `ext.anisotropy`（bit 19），依赖 C-01 IBL + 切线空间（NORMAL/TANGENT 或 normalTexture）。
- description 字段：`anisotropyStrength` / `anisotropyRotation` / `anisotropyTexture`；uniform 槽位 `@160` vec4（x=strength, y=rotation, z=hasTexture, w=保留），`@384/@400` uvTransform。
- feature 门控：`gltfPbrHasFeature(V_BIT_ANISOTROPY)`；纹理采样块 `//#ifTexture anisotropy` 由 `_filterInactiveTextureBlocks` 裁剪，binding 从 14 起动态分配。

---

## 6. 实现 / 执行步骤（步骤 3→4）

1. **用户确认**：§2 原理与数据流、§3 逐行对照与偏离清单须经用户明确确认；未确认不得修改任何 gltfPbr WGSL（硬性流程 §3）。
2. **按确认结论处理偏差**：
   - 必做 D-1（**修复范围为 4 处，非仅 :631**）：`gltfPbrLight()` 在 `:173-197` 声明、`:199` 内部自行读取 `u_gltfPbr_uniform`，且 strength 在 `:249`（alphas）与 `:365`（IBL）被使用；而 `.b` 采样发生在函数**外**的 `:631`。因此须：①在 `:622-633` 增加 `var anisotropyStrength = pbr.anisotropy.x * textureSample(...).b`（并 `clamp(0,1)`）；②给 `gltfPbrLight` 增加 `anisotropyStrength : f32` 形参（`:173-197`）；③把 `:249`/`:365` 的 `pbr.anisotropy.x` 替换为该形参；④在两处调用点 `:693`/`:704` 传入。仅改 :631 无法把 B 通道传到 alphas/IBL。对齐 O2 MUST；当前资产像素零变化，可用既有 e2e 零漂移验证。
   - 待用户裁决 D-3（V_GGX_anisotropic）、D-4（IBL 最后 mix）、D-5（clamp 阈值）；每一项单独变量、单独人工复核。
   - 保留 D-2 / D-6（已有理由与到期条件）。
3. **数据契约**：若确认字段扩展（如 `.b` 采样），同步 TS handler/parser 与 uniform 写入，不新增导出符号（避免 `check:exports` 漂移；若新增则按 AGENTS.md §二.4 入 barrel）。
4. **WGSL 改动**：仅碰 `lobe_anisotropy.wgsl` / `gltfPBR.fs.wgsl` 的指定行；遵守 `design/shaders/wgsl-authoring-guide.md`（bindgroup 2 不写 wgsl、struct 命名、`//#ifTexture` 宏）与 `shader-register-mechanism.md`（`#includeFile` / `#weStart`）。
5. **验证**：`npm run test:browser`（编译）+ 人工浏览器对照官方截图（过程自检，**不构成收口**）。
6. **收口**：按 AGENTS.md §三.1 / 硬性流程 §4，**必须** `npm run test:e2e` 或 `npm run ci`（含 e2e）全绿；仅 `ci:no-e2e` 不算。渲染结果变更须用 GPU 硬件版局部更新基线并与代码同提交；新增/改 gltfPbr e2e 用例须先满足 AGENTS.md §三.5 人工复核硬门槛，增删后跑 `npm run e2e-index`。

---

## 7. 验收标准（步骤 4）

- O2 规范性条文逐条映射（§2.1/§3.1），GLSL→WGSL 对照无未标注偏离（§3.2）。
- glb 裸数据 → 公式正向代入 + 公式 → 裸数据反查闭环成立（§4.4/§4.5），NDF 数值等价误差 ≤ 浮点舍入量级（§4.6）。
- 官方对照模型与截图一致（**用户人工确认**，不可用程序化截图替代）。
- `test:browser` 通过；`npm run ci`（含 e2e）全绿；不影响其他扩展用例。

---

## 8. 依赖 / 风险

- 依赖：硬依赖 C-01 IBL + 核心几何（`NORMAL`/`TANGENT` 或 normalTexture）；与 specular/ior 独立（feature 位 19 独立）。
- 被依赖：无；渲染层序在 base 之上。
- 风险 1：D-1 修复引入逐像素 `.b` 采样 → 需确认 binding 裁剪（`//#ifTexture anisotropy`）在 `hasTexture=0` 时不采样。
- 风险 2：D-3 若补齐各向异性 V，将改变直接光能量，须作为单变量人工复核 + 局部基线更新。
- 风险 3：低粗糙度（spiral r=0.1，α=0.01）下 WGSL `max(...,1e-4)` 与 O3 `clamp(...,0.001,1)` 的差异可能改变高光尾部（D-5），e2e 需覆盖。
- 风险 4：O2 未规定 `KHR_texture_transform` 与 anisotropyTexture 的交互，当前按 O3 各自 transform 处理；若资产出现 anisotropyTexture 带 transform 而 normalTexture 不带，需按 O2「SHOULD 同坐标」人工复核。

---

## 9. 复核记录（2026-12-08）

对方案本身做了一轮证据级复核，结论与修正如下：

| 复核项 | 结果 |
| --- | --- |
| O3 行号（material_info 410/413-419/421-423、brdf 171-202、ibl 125-145、pbr.frag 121/189/308） | ✅ 逐行核对原文一致 |
| WGSL 行号（:150-158/:173-197/:245-249/:282-285/:363-376/:622-633/:693/:704） | ✅ 与源码一致 |
| NDF 代数等价推导 `a2³/(π·S²)`（S=ab²Th²+at²Bh²+a2²Nh²） | ✅ 推导正确；三组真实 glb 参数最大相对误差 4.33e-16 |
| GLB 事实（chunk 长度、材质字段、无 TANGENT、anisotropyTexture B≡1、MR roughness 双峰、sampler 无 wrap 缺省） | ✅ 重新解析一致；两组对照 primitive 的 POSITION/NORMAL/TEXCOORD/INDICES 均**逐字节相同**，「几何完全相同」成立 |
| UV transform 转置疑虑 | ✅ 已消除：TS `writeUvTransformViews` 与 WGSL `gltfPbrTransformUv` 展开式与 O3 列主序一致，不再是待确认项 |
| 文档内部交叉引用 | ⚠️ 已修正 6 处（§3.4×1、§3.6×4 → §3.2；sampler wrap 错误溯源 → `P-01B:184`） |
| D-1 修复范围 | ⚠️ 已修正：原表述「仅 :631 采样 .b」不足；须新增 `anisotropyStrength` 形参贯穿 `gltfPbrLight`（4 处改动），否则 alphas/IBL 拿不到贴图 B 通道 |
| O2 bentNormal 数值（bend 0.55/0.6275，a 0.0915/0.1552） | ✅ 复算一致；螺旋 a 更小即弯曲更强，方向性结论成立 |

复核未发现影响 §2/§3 原理与 GLSL→WGSL 对照正确性的错误；上述两处 ⚠️ 为方案可执行性缺陷，已就地修正。

---

## 10. 执行记录（2026-12-08）

### 10.1 D-1 实施（已完成）

用户确认后仅执行已列明的必做项 D-1；D-3/D-4/D-5 保持待裁决（单变量纪律）。实际改动 5 处，位于 `src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`：

| # | 位置 | 改动 |
| --- | --- | --- |
| 1 | `:180` | `gltfPbrLight` 新增形参 `anisotropyStrength : f32` |
| 2 | `:625` | 主 FS 声明 `var anisotropyStrength = pbr.anisotropy.x`（无贴图时保持原值） |
| 3 | `:633-636` | 单次采样 `anisotropySample`，`.rg` 解码方向、`.b` 乘 strength 并 `clamp(0,1)`（O2 MUST） |
| 4 | `:250` / `:366` | alphas 与 IBL bentNormal 改用形参（原 `pbr.anisotropy.x` 的 2 处读取全部替换） |
| 5 | `:698` / `:709` | 两个调用点（forward Msaa / blend transmission）传入新形参 |

`//#ifTexture anisotropy` 宏块被裁剪时，`anisotropyStrength` 仍保留 `pbr.anisotropy.x` 初值，无未定义变量。GLB 裸数据 B≡1，故对照资产像素零变化。

### 10.2 门禁与环境排障

1. 首次 `npm run ci`：非 e2e 门禁（lint/format/quality/typecheck/test:run/test:browser/check:exports/build:lib）全绿；e2e 96 用例报 `504 Outdated Optimize Dep`（console error 硬失败）。
2. 根因：两个残留 Vite dev server 同时监听 5173——PID 34760（IPv4 `127.0.0.1`，11:38 启动）与 PID 7816（IPv6 `[::1]`，9:17 启动）；`playwright.config.ts:66 reuseExistingServer: true` 复用了缓存过期的旧 server。**与 D-1 代码改动无关**。
3. 处置：停止两个进程 + 清除 `node_modules/.vite`，由 Playwright 启动全新 server。
4. 重跑 `npm run test:e2e`：**95 passed / 2 failed**，504 全部消失。
5. 2 个失败为 `gltfPbr/ext_sheen` 与 `gltfPbr/ext_specular` 截图比对。对照实验（`git stash` 还原 WGSL 至 HEAD 后仅跑这两例）**同样 2 failed**，证明为预存基线漂移，非 D-1 引入。

#### 漂移根因调查（2026-12-08）

| 证据 | 结论 |
| --- | --- |
| git log：sheen 基线创建于 `8c9b2c0`（12-08 09:27），specular 基线创建于 `140b61b`（12-04） | 基线都早于 `4586e98`（12-08 11:42） |
| `4586e98` 提交说明 + diff：修复 `gltfPbrLight` final **二次乘 baseColor**（暗金属全黑）；同时把 `e2e-cases/gltfPbr/ext_sheen.ts` 的 `gltfPbrIblIntensity` 从 **8 → 1**（注释「shader 修复二次 baseColor 衰减后不再需要提亮」），并把默认强度从 4× 改 1×（`GltfPBRMaterial.ts:468 ?? 1`） | **同一次提交内两个改变亮度的修改叠加**，sheen/specular 材质路径整体响应变了 |
| `4586e98` 的 `--stat`：仅新增 `gltfPbr-ext-iridescence.png`，**未包含** `gltfPbr-ext-sheen.png` / `gltfPbr-ext-specular.png` | 该提交漏更新受影响基线，违反 AGENTS.md §三.3「渲染结果变更必须同步更新受影响用例基线并与代码同提交」 |
| 截图像素量化：两例背景角区 `delta=0.00`（环境/相机/tone mapping 完全一致），左右球体 `delta=+24~+33` 亮度、`diff>8` 约 65% | 差异是**球体整体提亮**，与「二次 baseColor 衰减被移除 + IBL 强度重标定」的净效果方向一致；非环境或随机噪声 |
| 对照实验：把 shader 还原到 `4586e98^` 且 sheen 用例还原 8× IBL，差异从 10% **扩大到 30%** | 不能据此断言「还原即通过」——还原仅覆盖 `gltfPBR.fs.wgsl`，未同步还原 iridescence 的 uniform 布局（688→768 B）与 TS 侧写入，存在布局错位；也可能受 dev server 缓存干扰。故只作为「这两项修改确实改变渲染」的旁证 |

**结论：是关联代码修改造成的，不是本次 D-1/D-2 引入。** 直接原因是 `4586e98`（iridescence 提交）在修复 baseColor 二次乘与重标定 IBL 强度时，没有按 §三.3 同步更新 sheen/specular 基线。正确处理是按 §三.3 由人工核对后**局部更新这两张基线**（不是全量 `test:baseline`），更新应与修复该遗漏的代码提交同一次；在更新前 `npm run ci` 不会全绿。
6. 按 AGENTS.md §三.3，不得因环境差异擅自全量更新基线；用户 2026-12-08 确认 `4586e98` 的 baseColor/IBL 修复正确后，已用 GPU 硬件版**局部**更新这两张基线（见 §10.2 根因调查）。

### 10.3 收口结论

- D-1 代码改动本身：非 e2e 门禁全绿；两例预存失败经对照实验排除因果关系；基线局部更新后 `npm run ci` 全绿（单测 255/255、browser 98/98、e2e 97/97）。
- `ext_anisotropy` 用例尚未创建（`e2e-cases/` 无此用例，符合 AGENTS.md §三.5 硬门槛），故本次无新增用例、无需 `e2e-index`；基线仅更新 §10.2 确认的两张受影响文件。

---

## 11. D-2 修复：球端面各向异性反射扭曲（2026-12-08）

### 11.1 问题现象与定量根因

用户人工复核反馈：球面反射式扭曲（两个球都有），端面各向异性反射呈 X 形。

| 证据 | 数据 |
| --- | --- |
| spiral 端面 | NORMAL 4258 顶点中 **1888（44.34%）`N≈±X`**（`|Nx|≈1`，`ny/nz∈[-0.06,0.06]`），全部触发旧代码 `dot(baseTangent,baseTangent)<1e-6 → 切 Z 轴` 的硬分支 |
| grooved 球面 | 5313 顶点中 322 个 `|Nx|≈0.9`，X 轴投影 `sqrt(1−0.9²)=0.436` 进入方向高梯度区，反射被拉伸扭曲 |
| 切线基不一致 | `TBN.wgsl:149-157` 的法线贴图 TBN 早已用 `smoothstep(wY/(wX+wY))` 连续混合替代硬切换（注释明写「硬切换会在球顶形成圆形区域」），而 anisotropy frame 仍是遗留硬轴切换——同一资产两套切线基行为不同 |

根因：旧 `gltfPbrAnisotropyFrame` 的 `worldPosition`/`uv` 形参**声明却从未使用**，未接入 O3 的 UV 导数 TBN，靠固定世界轴 + 硬阈值续命。

### 11.2 方案 B（对齐官方）实施内容

按 `WGSL编码硬性流程.md` §3，原理与 GLSL→WGSL 对照经用户确认后编码。仅改 `lobe_anisotropy.wgsl::gltfPbrAnisotropyFrame` 函数体：

| O3 `getNormalInfo()` | 项目 `getTBN_ForNormalMapSafe` | 新 WGSL |
| --- | --- | --- |
| `uv_dx=dFdx(UV); uv_dy=dFdy(UV)` | `st1=dpdx(uv); st2=dpdy(uv)` | 同左，`Q1/Q2=dpdx/dpdy(worldPosition)` |
| `t_=(uv_dy.t·dFdx(P)−uv_dx.t·dFdy(P))/det` | `T=f·(Q1·st2.y−Q2·st1.y)` | 同项目写法（乘 f 而非除 f，符号由 handedness 吸收） |
| `length(uv_dx)≤1e-2 → 分量替换` | `abs(f)<1e-8 → Y/X 连续混合` | 同项目写法：`smoothstep(wY/(wX+wY))` 混合 `xProj/yProj` |
| `b=cross(ng,t)` 无手性 | `handedness=select(1,-1,f<0)` | 无 TANGENT 用 UV 行列式定手性；有 TANGENT 用 `w` 分量 |
| — | — | 顶点 TANGENT 投影优先；缺席才用连续混合 |

未改动 uniform / 数据契约 / 函数签名；`dpdx/dpdy` 在 uniform control flow 内先行计算。

配套修正：`src/we/core/SHR/shaderRegister.test.ts:194-200` 原测试断言「anisotropy 切线基用固定世界轴投影、不含 UV 导数」是 D-2 旧设计的快照，方案 B 后已过时，改为校验 `dpdx(worldPosition)`/`dpdx(uv)`/`smoothstep` 连续混合存在。

### 11.3 验证与收口状态

- `npm run test:browser`：98/98 通过，WGSL 编译通过（2026-12-08）。
- `npm run ci`：单测 255/255、browser 98/98 全绿；e2e 97 例中 95 passed / 2 failed，失败仍是 `ext_sheen`/`ext_specular`（§10.2 预存基线漂移，已用 HEAD shader 对照实验证明非本次改动引入）。
- 编码后须经**用户人工浏览器复核**确认球面扭曲 / 端面 X 形消除；复核前不视为验收通过。
- **e2e 已全绿**：用户确认 `4586e98` 的 baseColor/IBL 亮度修复正确（§10.2 根因调查）后，按 §三.3 用 GPU 硬件版对 `ext_sheen`/`ext_specular` **局部**更新基线（仅这两张 `.png` 变更，未全量更新），重跑 `npm run ci`：单测 255/255、browser 98/98、e2e 97/97 全绿（2026-12-08）。
- 尚待用户人工浏览器复核 D-2 方案 B 的视觉效果（球面扭曲 / 端面 X 形是否消除）；复核通过后本项才算完整验收。
- `ext_anisotropy` 用例按 §三.5 门槛办理；2026-12-16 用户复核已通过，`defer_gltfPbr_anisotropy` e2e + 局部 GPU 基线已建（见 S5-6 D8 诊断记录）。本条为 2026-12-08 当时状态，不重写历史。
