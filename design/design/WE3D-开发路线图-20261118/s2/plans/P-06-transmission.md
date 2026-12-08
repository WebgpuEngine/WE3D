# P-06 · KHR_materials_transmission 执行方案

> 状态：原理、GLSL → WGSL 对照与官方 GLB 裸数据闭环已完成，待用户确认 §2–§3 后编码。流程见 [WGSL 编码硬性流程](../WGSL编码硬性流程.md)。D3 的依赖顺序见 [S2 工作方案](../S2-工作方案.md)，背景快照的 T1–T5 归属见 [透明 / 透射方案](../../transparent/README.md)。

## 1. 扩展定义与官方依据

| 来源 | 本方案采用的依据 |
| --- | --- |
| O2 规范 | [KHR_materials_transmission](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_transmission/README.md) 的 Properties、Tinting、Refraction、Blend Mode、Transparent Metals 和 Transmission BTDF。Implementation Notes 给出非规范性的 GGX BTDF 参考。字段、覆盖率和薄面语义以 O2 为准。 |
| O3 参考实现 | 本地 `glTF-Sample-Renderer-1.1.0/source/Renderer/` 的 `renderer.js`、`shaders/{material_info,textures,functions,ibl,punctual,brdf}.glsl` 和 `shaders/pbr.frag`。实时背景采样及 BRDF/BTDF 层序以 O3 为参考。 |
| O4 交叉核对 | 本地 `glTF-Sample-Viewer-1.0.10/source/Renderer/shaders/` 的 `material_info.glsl:276–284`、`ibl.glsl:68–102`、`punctual.glsl:128–141` 同样使用 R 通道、折射出射点及粗糙度 LOD。`pbr.frag` 的最终层合成按 O3 1.1.0 核对。 |
| 对照资产 | [CompareTransmission](../../../../../public/models/gltf/base/extensions/CompareTransmission/README.md) 和 [官方截图](../../../../../public/models/gltf/base/extensions/CompareTransmission/screenshot/screenshot_Large.jpg)。截图来自 Babylon.js Sandbox，用于人工比对材质对照关系。 |
| 相邻扩展 | [P-07 IOR](P-07-ior.md) 提供 IOR、兼容模式与 Fresnel 契约。P-08 volume 提供厚度、模型缩放和距离衰减的数据链。transmission 可使用 glTF 默认 IOR 1.5，JSON 无需声明 IOR 扩展。 |

## 2. 原理与数据流

### 2.1 规范语义和合成顺序

- `transmissionFactor` 是已经进入表面的光中改走 BTDF 的比例，默认 0，范围 [0,1]。贴图存在时乘线性 R，缺席时乘 1。这个系数在整个 [0,1] 区间连续。扩展与 unlit、pbrSpecularGlossiness 互斥。
- `alphaMode` 控制覆盖率。OPAQUE 的输出覆盖率为 1，MASK 以 `alphaCutoff` 决定是否保留片元，保留时覆盖率为 1，BLEND 以 baseColor alpha 执行直 alpha over。透射材质三种模式均沿用各自覆盖规则。
- 介电分支先在漫反射与透射之间按 `t` 混合，再按 Fresnel 叠加镜面反射。金属分支参与最终 metallic 混合，故 `metallic=1` 时透射贡献为零。线性 `baseColor.rgb` 对透射光着色，光学透射和镜面反射均在材质内合成，之后应用 sheen、clearcoat 及 emissive 的既有层序。
- 无 volume 或有效厚度为零时，薄面出射点等于表面点。粗糙度仍通过微表面透射使背景模糊。有厚度时，才使用 IOR 求出的折射方向及体积路径长。 [透射规范](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_transmission/README.md)

### 2.2 公式

```text
t              = clamp(transmissionFactor * (hasTexture ? sample(linearR, UVt) : 1), 0, 1)
coverage       = OPAQUE ? 1 : MASK ? (alpha >= alphaCutoff ? 1 : discard) : alpha
baseColor      = baseColorFactor.rgb * linear(baseColorTexture.rgb) * vertexColor.rgb
r              = clamp(roughnessFactor * MR.g, 0, 1)
alphaGGX       = r²
m              = clamp(metallicFactor * MR.b, 0, 1)
F0             = ((ior - 1) / (ior + 1))²
eta            = 1 / ior
iorScale       = clamp(2 * ior - 2, 0, 1)
alphaBTDF      = alphaGGX * iorScale

ray            = thickness > 0 ? normalize(refract(-V, N, eta)) * thickness * modelScale : 0
exitWorld      = worldPosition + ray
clip           = VP * vec4(exitWorld, 1)
snapshotUV     = (0.5 + 0.5 * clip.x / clip.w, 0.5 - 0.5 * clip.y / clip.w)
lod            = clamp(log2(snapshotWidth) * r * iorScale, 0, mipCount - 1)
L_back         = sampleLevel(snapshot, snapshotUV, lod)
AB             = GGX_LUT(clamp(N·V, 0, 1), r).rg
S_tx           = F0_dielectric * AB.x + f90 * AB.y
T_env          = (1 - S_tx) * L_back * volumeAttenuation * baseColor
D_env_tx       = mix(D_env, T_env, t)
C_dielectric   = mix(D_env_tx, S_env, F_ibl)
C_environment  = mix(C_dielectric, C_metal, m)
C_out          = coverage * C_surface + (1 - coverage) * C_destination
```

`D_env` 是已乘 baseColor 的环境漫反射，`S_env` 是未经外层介电 Fresnel 加权的环境镜面辐射，`F_ibl` 是 O3 的多次散射 Fresnel 混合权重。O3 的 `S_tx` 是背景 BTDF 里的 LUT 项，`F_ibl` 是介电层混合权重，须分别与 O3 对照。两者可共享同一 UV 的 GGX LUT 读数。兼容模式按 O2 取有效 IOR 为 +∞，`eta=0`、`iorScale=1`、Fresnel 恒 1，透射贡献归零。 [IOR 规范](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_ior/README.md)

直接光的透射分支在出射点更新光向量，反射分支以入射表面点为准。设单位向量 `L` 指向光源，`L_mirror = L - 2*N*dot(L,N)`，`H_t = normalize(L_mirror + V)`。按 O3 求 `T_direct = lightIntensity * (1-F_Schlick(V·H_t)) * baseColor * D_GGX(N·H_t, alphaBTDF) * V_GGX(N·L_mirror, N·V, alphaBTDF) * volumeAttenuation`。点光和聚光沿用现有强度/距离衰减契约，射线和光向量使用世界空间。逐光源先做 `mix(D_direct,T_direct,t)` 再合成外层介电镜面和金属分支。O2 Implementation Notes 的可见性为可分离 Smith 形式，O3 用相关 Smith `V_GGX`，本方案采用 O3 参考实现。

### 2.3 坐标、采样与退化处理

| 项 | 拟实施契约 |
| --- | --- |
| 纹理空间 | `UVt=T·R·S(TEXCOORD_n)`，`KHR_texture_transform.texCoord` 优先于贴图自身 `texCoord`，缺省 UV0。材质纹理沿用 glTF UV。MR 走线性 G/B，baseColor 和 emissive 的 RGB 走 sRGB 解码，baseColor alpha 与 transmission R 保持线性。 |
| 世界与屏幕空间 | 表面点和单位 N、V、L 用世界空间。IOR、粗糙度、权重无量纲。正厚度在模型空间定义，沿 O3 以模型矩阵前三列 xyz 长度构成 `modelScale`。WebGPU 帧缓冲 UV 的 Y 由 `0.5-0.5*ndc.y` 得到。若快照保存整张相机纹理，须把 NDC 先映射到相机 viewport，再除以快照尺寸。 |
| 采样和权重 | 透射图存在时每片元 1 次，读 R。非色散背景每透射片元 1 次 `textureSampleLevel`，线性纹理间及 mip 间过滤，LOD 权重由 r/IOR 决定。GGX LUT 与镜面环境立方体沿用已有资源。直接 BTDF 按有效光源求值，无额外纹理采样。 |
| 退化保护 | 厚度为零直接返回零位移。正厚度时仅在折射向量长度平方大于 `1e-12` 后归一化，否则回到表面采样。若出射点 `clip.w <= 1e-5`，改取当前片元的快照坐标。有效 UV 用 clamp-to-edge。直接光的 `L_mirror+V` 长度平方不大于 `1e-12` 时贡献取零。GGX 运算使用现有粗糙度/分母保护，保护只作用于直接 BRDF/BTDF 的计算，背景 LOD 保留精确零。 |
| 流程与输出 | 相机完成不透明渲染和 MSAA resolve，延迟路径在合成回写后取源。按需复制一张线性快照并生成 mip，透明 pass 统一调度 alpha 与 transmission。透射材质的 OPAQUE 与 MASK 保留片元写深度，BLEND 执行深度测试和覆盖率混合。材质内完成合成后输出 coverage，最后统一 tone mapping。 |

## 3. GLSL → WGSL 逐块对照

| O3 文件与语句 | 拟落到 WE3D 的实现 | 偏离及依据 |
| --- | --- | --- |
| `textures.glsl:279–286` 选 UV0/UV1 并乘 transform，`material_info.glsl:298–307` 读取 factor，采 1 次贴图乘 `.r` | parser 统一交给 `parseTextureRef`，FS 复用 `gltfPbrSelectUv/TransformUv`，`//#ifTexture transmission` 裁剪缺席贴图，bit 25 门控，`t=clamp(factor*R,0,1)` | WGSL 限幅用于防御非法输入。正常输入逐项等价。 |
| `renderer.js:305–337` 额外绘制环境、不透明和 alpha BLEND 到共享 framebuffer，resolve 后生成 mip。 `339–371` 分组绘制 | T1/T2 由相机先复制已合成的线性不透明颜色。独立纹理使用 `COPY_DST \| TEXTURE_BINDING` 并具备 mip 生成所需用法。所有透射 draw 共享该相机快照，和普通 BLEND 继续共用距离排序的 transparent pass | WE3D 采用透明方案 U1–U3 的共享快照。O3 快照额外包含 alpha BLEND，WE3D 只捕获不透明相机结果，因而重叠透明物体及互相透射属于该方案的可见差异。O2 允许实时实现只显示不透明背景。 |
| `punctual.glsl:128–141` 用 `refract(-v,n,1/ior)`，乘厚度及模型矩阵列长度 | 纯函数复用 normal/position、P-07 的 IOR 契约。薄面令 ray=0，正厚度沿相同公式，经 P-08 契约接入本地有效厚度及实例 modelScale | 显式处理零厚度、零向量和 IOR 兼容模式，纠正当前 `max(thickness,0.2)`。后者会改变本资产采样位置，见 §5.3。 |
| `ibl.glsl:97–111` 计算出射点、clip.xy/w、GL UV，采 1 次 framebuffer，应用衰减 | FS 用相机 VP 与 WebGPU Y 映射，调用 `textureSampleLevel`。无 volume 时 attenuation=1；正厚度衰减走 P-08 | Y 映射适配帧缓冲坐标，clip 退化回到当前片元。P-06 对照资产走非色散分支，一次 RGB 采样。 |
| `functions.glsl:81–86` 缩放粗糙度，`ibl.glsl:59–65` 用 `log2(width)*rEffective` 设 LOD | 与 O3 保持同一粗糙度公式，按快照实际宽度和 mip 数限幅。T1/T2 的相机快照仅在需要透射时生成全链 mip | 限幅匹配 WebGPU 有效 mip 区间。重点验证 r=0 的 LOD 0 和粗糙区域的非零 LOD。 |
| `ibl.glsl:113–119` 计算 `(1-(F0*AB.x+f90*AB.y))*L_back*baseColor`。 `pbr.frag:167–202,219–221` 将该值混入漫反射再合成 GGX 镜面、金属、sheen、clearcoat | 在 `gltfPbrLight` 的环境分支计算该项并替换漫反射输入。复用已有 DFG LUT 与镜面 cubemap，透射分支按 O3 的 dielectric IBL Fresnel 合成。场景快照可用时，即使环境 IBL 关闭仍求背景透射，关闭的环境漫反射和镜面项分别取零 | 移除最后对已合成 RGB 做 `mix(color,background,t)` 的路径。该旧路径在 t=1 时将镜面、emissive 及 tint 一并覆盖。 |
| `punctual.glsl:76–93` 与 `pbr.frag:288–316` 用镜像光向量及 GGX 求 BTDF，透射结果混入直接漫反射 | 在 `lobe_transmission.wgsl` 落地纯数学 helper，复用可对齐 O3 的 GGX D/V 与 Schlick 函数，FS 使用世界空间出射点及相应光向量 | 当前标量 `t*(1-(1-N·V)^5)` 无法提供该 BTDF。直接光保留项目光照/阴影契约，GGX 退化保护见 §2.3。资产缺省无灯，需独立验证。 |
| `pbr.frag:39–42,345–373` OPAQUE 强制 alpha=1，MASK 丢弃并强制保留片元 alpha=1，最后写 RGB 与覆盖 alpha | FS 以 `pbr.alphaMode` 判定 coverage。用材质级 `transmissionFactor>0` 调度透明 draw，移除 `t<0.5` 分片元双通道与末尾硬写 alpha=1 | GL 宏映射到 feature 位和 alphaMode。去掉硬切恢复连续混合，避免 0.49/0.51 两个输入落入不同 pass，透射与 BLEND 同用时保留实际覆盖率。 |

## 4. 当前链路与拟改数据契约

| 层 | 已核对现状与执行项 |
| --- | --- |
| 扩展描述 | `gltfExtensionHandlers.ts:266–284` 已登记 `ext.transmission`、默认 factor 0、textureInfo 和互斥项。现有 parser 的扩展纹理归一化入口未包含 transmission，需接入 `parseTextureRef` 的 `r-linear/linear` 契约，验证缺席或无效引用回落到中性乘子 1。 |
| 纹理与 uniform | `gltfMaterials.ts:116–121` 已按 `rgba8unorm` 加载透射纹理。沿用 bit 25、材质 group(2) 的 20/21 和动态裁剪。`GltfPBRMaterial.ts` 的 768 B uniform 中 `transmission @176` 为 factor、背景可用标志、现有 IBL 强度、贴图标志，`uvTransmission @480` 与 `uvTransmissionExtra @496` 承载 UV 变换和索引。`uvTransmissionExtra.w` 现存 0.5 阈值，去除双通道后恢复保留位。 |
| 相机快照 | 当前 `transmissionBackground` 来自外部静态纹理，示例还注入了不同于真实场景颜色的棋盘贴图。T1/T2 需先落实每相机资源、copy、mip 序列和尺寸/视图变更管理。材质 binding 12/13 由 TS 注入，T3 按相机资源绑定。`CopyCommandT2T.copy` 和下采样命令共用 RenderManager 的 encoder。 |
| 调度 | `GltfPBRMaterial.ts` 目前设置 `needDualPassOfTransmission`，`entityBundleMaterial.ts` 追加 forward draw。P-06 在快照与新合成链同时可用后取消这条透射专用双 draw，保留 `t=0` 的核心覆盖路径。对有透射扩展且 `factor=0` 的 OPAQUE/MASK 走正常不透明通道。 |
| 组合边界 | P-06 交付薄面背景、粗糙度及直接灯 BTDF。P-07 复核 IOR 默认值、兼容模式和 Fresnel。P-08 复核正厚度、modelScale 与距离衰减。组合接入沿 §2 公式，薄面用例可独立验收。 |

渲染通道、copy/mip 命令顺序、相机资源生命周期和材质绑定见 [WE3D 物理透射背景落地](../../transparent/README.md#61-we3d-物理透射背景落地)。透射 alphaMode 在原 transparent pass 解析，copy 源取当前相机完成不透明阶段后的单采样线性颜色。

## 5. CompareTransmission.glb 裸数据与公式闭环

### 5.1 容器与几何

- 本地 GLB 与本机 `glTF-Sample-Assets-main.zip` 中 Khronos 原件逐字节相同。SHA-256 为 `012a3ace61050f4aef77b416c56b3f8f313e1fa68c9040ce3d5037f67eea484f`。
- header 为 `glTF` / version 2 / 357,024 B。JSON chunk 从文件偏移 20 开始，长度 6,808 B。BIN chunk 从文件偏移 6,836 开始，长度 350,188 B。`extensionsUsed=["KHR_materials_transmission"]`，缺省 `extensionsRequired`，无内置相机及灯光。
- 5 个三角形 primitive，顶点输入均为 POSITION、NORMAL、TEXCOORD_0。按 accessor/bufferView 地址读取后，左球主体的 index/POSITION/UV/NORMAL（accessor 4–7）与右球主体（16–19）逐值相同，各 2,732 顶点、5,248 个三角形。金色部件（8–11 对 12–15）也逐值相同，各 390 顶点、640 个三角形。两球模型坐标相同，父矩阵执行相同的 X 轴旋转，平移分别为世界 X=-0.525、+0.525，列长度均为 1。
- 棋盘 primitive 有 6 个顶点和 2 个三角形。背板局部 X=[-1.5,1.5]，Y≈[-0.758,0.745]，Z≈-0.8153。主体经父矩阵变换后的世界 Z=[-0.5,0.5]，默认示例从 +Z 看，背板在球体后方。背板 UV 的 U≈[0,8]、V≈[-3.005,1.003]，依赖默认 REPEAT。GLB 无显式 sampler，过滤按引擎对缺省字段的实现，纹素级统计以原始解码像素为准。

### 5.2 材质、bufferView 与逐通道统计

| 材质 | 原始字段及缺省展开 |
| --- | --- |
| 0 · checker | OPAQUE；baseColor texture 2，metallicFactor=0，roughnessFactor 默认 1。 |
| 1 · glTF Alpha | BLEND，无透射扩展；baseColor texture 1，MR texture 0，metallicFactor=0，roughnessFactor 默认 1；emissive texture 3 × [0.25,0.25,0.25]。 |
| 2 · gold | 双面 OPAQUE；baseColorFactor≈[0.882353,0.592157,0.250980,1]，roughnessFactor=0.2，metallicFactor 默认 1；两球共用。 |
| 3 · glTF Transmission | alphaMode 默认 OPAQUE；`transmissionFactor=1`，缺席 transmissionTexture、baseColorTexture、volume、IOR；baseColor 默认 [1,1,1,1]，IOR 默认 1.5；MR、emissive 和 metallicFactor 与材质 1 相同。 |

`textures[n].source=n`。每张图从 BIN 中截取并独立解码，偏移相对 BIN 起点。JPEG 表中是 Windows System.Drawing 解码后的 8 位值，其他解码器对 JPEG 个别通道可能有量化舍入差异。

| image / bufferView | 偏移 / 长度（B） | 尺寸与实测数据 |
| --- | --- | --- |
| 0 / 20，MR JPEG | 270,668 / 32,730 | 2048×1024。G=0–141，其中 0 有 1,460,624 个（69.648%），44 有 385,918 个（18.402%），43 有 165,766 个（7.904%）。B=157–255，乘 metallicFactor=0 后两球恒为 0。R=0–47，材质无 occlusion 引用。 |
| 1 / 21，baseColor PNG | 303,400 / 30,802 | 2048×1024。RGB 全为 255，A=13–77 共 65 个等级。A=13 有 715,867 个（34.135%），A=77 有 169,350 个（8.075%）。只被左球引用。 |
| 2 / 22，棋盘 PNG | 334,204 / 97 | 64×64 的 2×2 棋格，灰度 102 和 153 各 2,048 个，alpha 全为 255。sRGB 解码后两档灰度约 0.132868、0.318547，场景光照及 tone mapping 会再改变最终像素。 |
| 3 / 23，emissive JPEG | 334,304 / 15,884 | 2048×1024。解码后为灰度 RGB，范围 0–255，值 1 占 97.264%，值 255 共 34,191 个。两球用同一纹理与 0.25 系数绘制发光标记。 |

### 5.3 裸数据 → 公式

1. **覆盖与透射。** 左球的未过滤 A 为 13–77，故 coverage=0.050980–0.301961，直 alpha over 的背景权重为 0.698039–0.949020。右球恒为 coverage=1，而 `t=1×1=1`，背景经 BTDF 进入介电内部，`D_env_tx=T_env`。两球都因 `metallicFactor=0` 进入纯介电分支。缺省 IOR=1.5 得 `F0=0.04`、`eta=2/3`、`iorScale=1`。用普通 Schlick 估算同一法向光照的镜面权重，右球权重为 0.04，左球再乘 coverage 后为 0.002039–0.012078。此数仅演示覆盖率的作用，实际 IBL 用 GGX LUT。
2. **粗糙度。** 以下坐标是未过滤的纹素中心坐标，表中取 1024 像素宽的假定快照，因而 `log2(width)=10`。三张 2048×1024 纹理在同一 UV 下可直接对照。实际 GPU 读数随插值和 mip 改变。

   | 纹素 (x,y) | MR.G | 左球 A | emissive 灰度 | r | αGGX | 右球背景 LOD |
   | --- | --- | --- | --- | --- | --- | --- |
   | (128,512) | 0 | 13 | 1 | 0 | 0 | 0 |
   | (128,768) | 44 | 30 | 1 | 0.172549 | 0.029773 | 1.725490 |
   | (1023,511) | 84 | 43 | 195 | 0.329412 | 0.108512 | 3.294118 |
   | (904,400) | 124 | 51 | 255 | 0.486275 | 0.236463 | 4.862745 |

   全图 MR.G 最大为 141，按相同宽度的最大 LOD 为 5.529412。左球共用 r 计算镜面粗糙度，覆盖合成直接读取目标背景。右球因粗糙度变化而采不同背景 mip，因而棋格边缘应在有效高 G 区域更模糊。
3. **几何位移。** 右球无 volume，故 `ray=0`、`exitWorld=worldPosition`。用右球索引 16 和 POSITION/UV/NORMAL 17–19，对纹素 (904,400) 的中心 UV 找到三角形索引 1088（从零开始，顶点 625/627/630）。重心系数约 [0.482097,0.252278,0.265626]，世界位置约 [0.356691,0.167415,0.438888]，法线约 [-0.337371,0.335033,0.879735]。代入示例相机 [0,0,2.4]、FOV=2π/7 及 1024×1024 测算视口，正确背景 UV≈(0.688841,0.411366)。现行厚度下限 0.2 给出 UV≈(0.694963,0.425523)，相差约 (+6.27,+14.50) 像素。此位移由引擎补出的厚度单独引入。
4. **发光标记和背板。** (904,400) 的 emissive 灰度 255，解码入线性空间后两球材质均提供 0.25 的发光项。左球该纹素的覆盖率是 51/255，故发光项对合成的贡献为 0.05，右球覆盖率 1，贡献为 0.25。右球 `t=1` 时现行末尾 `mix(color,background,t)` 会把这项和反射同时覆盖。棋盘是独立不透明 primitive，正好验证快照确实采到相机画出的场景几何。

### 5.4 公式 → 裸数据反查

| 公式要求的对照条件 | 从 JSON / BIN 反查的结果 | 可据此检验 |
| --- | --- | --- |
| 仅改变背景进入材质的机制时，两球主体应有相同拓扑、UV、法线、MR、emissive、金属度 | 两组主体 accessor 的逐值比较通过，金色部件也相同。透明球 RGB 由白色纹理或白色缺省提供，差异集中在覆盖和透射入口 | 左球以覆盖率压低反射与发光，右球保有材质内反射和发光 |
| 若 t 恒 1 且 coverage 恒 1，则右球内部介电基底全走 BTDF，并保留外层反射 | factor=1、贴图缺席、OPAQUE、金属度 0、IOR 缺省 1.5 四项均满足 | `t=1` 时保留反射和发光。直接把 `t` 作为 alpha 或整层 mix 会破坏对照 |
| 若薄面共用同一背板，未过滤背景坐标应对准后方棋格，且粗糙区域才改变模糊程度 | 无 volume，模型存在后置不透明棋盘。G 同时包含 0 和非零，且两球使用同一 MR 图。用 LOD=4.862745 反推 `G=255*LOD/10≈124`，与 (904,400) 的 MR 纹素一致 | 背景几何对齐及粗糙度 LOD 可分别核对，§5.3 给出了位置和数值 |
| 若标记来自发光，则应能独立找到 emissive 槽与高值纹素 | 两材质引用同一 image 3、同一 0.25 系数。右球 transmissionTexture 缺席 | (904,400) 处用发光贡献反推左球 `A=255*0.05/0.25=51`，与 PNG 相符。右球 `t` 始终为 1 |
| 若要检验线性 R 相乘、baseColor tint、正厚度或非默认 IOR，则各量要有可变输入 | 本资产右球全局 t=1、白色 tint、无 volume/IOR；网格内无光源 | R、tint、金属度、兼容 IOR、正厚度和直接灯 BTDF 由 §6 的独立输入验证 |

### 5.5 复算方法

在仓库根目录用 Python 的 `struct` 读取 `<4sII` GLB 头和 `<I4s` chunk 头。对每个 accessor，用 `BIN 起点 + bufferView.byteOffset + accessor.byteOffset + i*byteStride` 定位元素，缺省 offset 为 0，缺省 stride 为元素字节数，以 `<H/<2f/<3f` 读回。图像按对应 bufferView 的 offset 和 length 截取，用 PowerShell `System.Drawing.Bitmap` 读 PNG/JPEG 的内存流并对每通道 256 档计数。纹素中心 UV 为 `((x+0.5)/width,(y+0.5)/height)`。将该 UV 用右球三角形的重心坐标插值 POSITION/NORMAL，应用父节点矩阵，归一化法线，最后套用 §2 投影和 §5.3 给定的视口参数即可复算位移。纹理统计按全图纹素计数，样本不代表可见像素的覆盖比例。

## 6. 执行顺序与验收

P-06 的材质接入从 T3 开始，前置的相机快照资源和 copy/mip 调度按 [T1/T2 透射背景快照落地方案](../../transparent/T1-T2-transmission-backdrop.md) 实施并验收。

1. **代码前**。提交本文件的原理、逐块对照与偏离依据，按 [硬性流程第 3 步](../WGSL编码硬性流程.md) 取得用户明确确认。核对透明方案 T1/T2 的相机快照前置项，验证 resolve/defer 后且 transparent 前 copy，检查尺寸调整、多相机和同帧 mip 更新。
2. **建立回归基线**。运行现有 `npm run ci` 并检查既有 GPU e2e，区分环境故障与既有像素漂移。记录当前示例右球背景位置、粗糙度及反射、标记的表现，固定相机、环境和曝光。
3. **实现链路**。先收拢 parser 和 textureInfo 契约，其次接快照 binding 与动态裁剪。然后在 FS 实现连续透射、薄面投影、显式 mip、tint 和介电/金属合成，添加直接光 BTDF，最后移除 0.5 双通道及示例静态纹理注入。渲染入口检查 forward、MSAA resolve、transparent，defer 按透明方案的回写前置条件验证。
4. **验证矩阵**。在开发示例中以单变量检查 t=0、0.49、0.5、0.51、1，线性贴图 R=0、0.5、1，`factor=0.8,R=0.5 → t=0.4`。用有色 baseColor 和已知背景验证透射乘积，`metallic=1` 验证 BTDF 为零，MASK/BLEND 验证覆盖率。用实景移动不透明物体验证同帧快照，用单灯验证直接光 BTDF，使用 P-07/P-08 的组合数据检验 IOR=1/1.5/兼容模式和非零厚度。
5. **人工验收和 GPU 门禁**。先运行 `npm run test:browser` 并跑现有真实 GPU e2e。由用户在 `examples/gltfPbr/extensions/ext_transmission.html` 核对左球覆盖、右球保留镜面和发光、棋格清晰/模糊区域以及无额外薄面位移。人工明确复核通过后，才能建对应 `e2e-cases/gltfPbr/ext_transmission.html` 与局部 GPU 基线。增加用例后运行 `npm run e2e-index`。最终 `npm run ci` 全绿才可提交，受影响的既有基线仅按仓库规则局部更新。

## 7. 实现与验证记录

部件通道、深度策略、后续 mesh 的遮挡及硬编码核对见 [P-06 渲染通道与深度行为记录](../../transparent/P-06-渲染通道与深度行为记录.md)。

| 环节 | 代码与验证 |
| --- | --- |
| 材质输入 | parser 将透射图归一化为线性 R 的 `TextureRef`，保留采样器与 T·R·S 的 UV 覆盖。缺图时以 1 调制 factor。浏览器在真实材质中写入 R=0/125/128/130/255，读回线性颜色验证 0.5 两侧连续，`factor=0.8, R=128/255` 与两端点的插值一致。 |
| 快照输入 | TT 按相机 UUID 从 T1/T2 取得本帧快照和 viewport uniform。每个快照的 viewport buffer 与对应纹理一起创建、更新与销毁。材质按快照 view 缓存 bind group，uniform buffer 地址改动时重建。场景复用默认纹理和零 viewport 处理快照未就绪。MSAA 场景的 TT 管线使用 resolve 后的单采样颜色与深度测试。 |
| 覆盖率和光照 | 材质使用 `COLOR_0` 的 RGB 和可选 A，VEC3 的 A 为 1。Forward 和 MSAA 的 GPU 读回验证 MASK、BLEND、发光、金属分支、单盏背光的 BTDF，以及移动不透明背板后当帧的背景更新。WGSL 数值探针分别验证 viewport 投影、IOR 与 mip、零厚度和模型缩放、法向背照的 GGX BTDF 值。 |
| 官方资产 | `CompareTransmission.glb` 的左球由 alpha 图决定覆盖率，右球的 `OPAQUE + t=1` 走介电背景 BTDF。示例移除了旧的静态纹理注入与外加的全屏棋盘，只绘制 GLB 内嵌的 `Checker` 背板。右球采样相机绘制的棋格，并保留球缘反射。1280×720 的相机快照有 11 级 mip，与 §5.3 的 LOD 上限 10 一致。该观察记录供人工复核使用。 |
| 重叠表面 | 右球发光标记来自 `emissiveTexture=3`。旧 TT 深度状态使远层三角形可在同一 draw 内覆盖近层的发光。OPAQUE、MASK 透射 draw 现在使用可写的深度状态，在有覆盖的像素保留最近表面的着色。Forward 和 MSAA 浏览器测试构造同一 draw 内先近后远的重叠三角形，分别校验 OPAQUE、MASK 和 BLEND 的线性像素值。 |

直接灯的点光和聚光衰减使用出射点，阴影可见度沿用表面点的一次采样。厚度已按实例模型矩阵列长度计算出射位移，并以实际路径长调用既有体积衰减函数。体积衰减上限与厚度纹理留在 P-08 复核范围内。用户对官方示例的逐项人工复核待确认。
