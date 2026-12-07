# 契约预留方案 · P-01/02/03 补齐与 defer / lobe GBuffer（2026-12-07）

> **状态**：实施级方案（定契约，不改生产代码）；S2 补充方案，新 S3 的前置输入。
> **阶段口径**：`22f984f` 已把 S3 改为 deferRender 主线（IBL + gltfPbr 全屏光照 / GBuffer 扩展），原 S3→S4（性能）、S4→S5（扩展第二期）、S5→S6、S6→S7。
> **关联**：`S2-工作方案.md`、`../gltfPbr架构增补方案-20261207.md`、`../透明三路径设计方案.md`、`../s1/rfc-01-material-schema.md`、`../s1/rfc-04-extensions-and-alpha.md`、`../s1/rfc-gltf-pbr-v2-lighting.md`、`plans/P-01-specular.md` / `P-02-clearcoat.md` / `P-03-sheen.md` §12、`design/gbuffer/gbuffer-design.md`、`src/we/core/gbuffers/base.ts`（裸路径均相对仓库根）。
> **定位**：只冻结「字段清单 / 位宽 / 默认值 / 读取契约 / 验收断言」。**不实现 GBuffer 扩容、不改 `deferRender.fs.wgsl` / `DeferDrawCommandGenerator.ts` / GBuffer 编码**——这三处由新 S3 独占（`S2-工作方案.md` §三「S2/S3/S4 边界」）。

---

## 1. 复核结论：`E_GBufferNames.pbr` 的真实容量

### 1.1 字段 ↔ bit 表（逐位）

`pbr` 的 format 是 **`rgba32uint` = 4 × u32 = 128 bit = 16 B**（`src/we/core/gbuffers/base.ts:122-130`），shader 侧为 `@location(3) pbr : vec4u`（`src/we/core/shaders/gbuffers/st_gbuffer.fs.wgsl:3-13`）。打包函数 `encode_vec3f_and_u8_to_u32(rgb, u8a)` = `(r<<24)|(g<<16)|(b<<8)|a`（`src/we/core/shaders/function/encodeAndDecode.wgsl:3-12`），写入见 `src/we/core/shaders/gbuffers/replace_gbuffer_output.fs.wgsl:15-19`：

| 分量 | bit 31..24 | bit 23..16 | bit 15..8 | bit 7..0 |
| --- | --- | --- | --- | --- |
| `pbr.r` | `roughness` | `metallic` | `ao` | `materialKind` |
| `pbr.g` | `albedo.r` | `albedo.g` | `albedo.b` | `acceptlight` |
| `pbr.b` | `emissiveRGB.r` | `emissiveRGB.g` | `emissiveRGB.b` | `acceptShadow` |
| `pbr.a` | `emissiveIntensity.r` | `emissiveIntensity.g` | `emissiveIntensity.b` | `shadowKind` |

- 数值字段全部为 8bit 量化（`clamp(u32(x*255+0.5),0,255)`），解包 `decode_u32_to_u8x4()` + `decode_u8_to_f32()=f32(u)/255.0`（`encodeAndDecode.wgsl:5-10, 28-38`）。
- 4 个标志字段名义占 32bit，实际有效位极少：`materialKind` 仅 0/1/2、`acceptlight` / `acceptShadow` 为 0/1、`shadowKind` 默认 0；`deferRender.fs.wgsl:54-90` 解包后 `acceptShadow` / `shadowKind` 未参与光照。
- 读取端唯一消费者是 `deferRender.fs.wgsl`（`DeferDrawCommandGenerator.ts:108-112, 176-183` 以 `sampleType:'uint'` 绑定）；MSAAinfo 写 `pbr` 但 MSAA 主 pass **不读**（`bindgroup_Msaa.wgsl:1-2`、`msaa.wgsl:3-4` 只有 `id` / `normal`）。
- `gltfPBR.fs.wgsl:580-588` 只写上述通用字段（`materialColor` / `RMAO` / `emissive` / `materialKind`）；**8 个批 B lobe 参数一个都没进 GBuffer**，它们只在 `forward/Msaa/blend/transmission` 分支传给 `gltfPbrLight()`，`:638-645` 的 `defer/MsaaInfo` 分支只写 GBuffer 不算光照。

### 1.2 对用户口径的判定

| 用户判断 | 复核结果 |
| --- | --- |
| `pbr` = RMAO + albedo + emissive + emissiveIntensity 四项 | **方向正确**：这是 4 个 u32 分量的语义组（`base.ts:31-34` 注释「取消 worldPosition，把 RMAO、albedo、emissive、emissiveIntensity 合并为一个通道」）；但不是 4 个字段，实为 16 个 8bit 字段，另有 `materialKind` / `acceptlight` / `acceptShadow` / `shadowKind` 四个标志 |
| 「已经超过 32bit」 | **方向正确、量级需修正**：不是刚超 32bit，而是 `rgba32uint` = **128bit / 16B，且已全部占满**；挤掉标志冗余最多回收约 24bit，远不够 8 项 lobe |
| 可以增加新的 GBuffer 存 lobe 参数 | **成立**，但受 36B 预算与格式约束，见 §2 |

**结论**：`pbr` 已 128bit 满、8 项 lobe 零进入 GBuffer、`featureMask` 未落 GBuffer（`plans/P-03-sheen.md` §12.2 已登记此缺口）。新增独立 lobe 数据通道是必要的；S2 必须先把「有哪些字段、谁读、怎么读」冻结，否则新 S3 做 defer 全屏光照时必然返工到 P-01/02/03 的 uniform 布局。

---

## 2. 容量核算与通道选型（S3 决策项，本方案只登记约束）

### 2.1 8 项 lobe 参数量

| 扩展 | 需进 defer 光照的参数 | 标量数 |
| --- | --- | --- |
| `specular` + `ior` F0 | `specularColorFactor`(3) / `specularWeight`(1) / `ior`(1) / compat flag(1) | 6 |
| `clearcoat` | `factor`(1) / `roughness`(1) / `normal`(3，可降级) | 2–5 |
| `sheen` | `color`(3) / `roughness`(1) / `sheenFlags`(1) | 5 |
| `iridescence` | `factor`(1) / `ior`(1) / `thicknessMin` / `thicknessMax` | 4 |
| `anisotropy` | `strength`(1) / `rotation`(1) | 2 |
| `transmission` | `factor`(1)（背景采样见 `../透明三路径设计方案.md`） | 1 |
| `volume` | `thickness`(1) / `attenuationDistance`(1) / `attenuationColor`(3) | 5 |
| 通用 | `featureMask`（64bit，有效位 17–31 / 47） + 层序 + 互斥清位 | 2 + 标志 |
| **合计** | | **约 27–30 标量 + mask** |

### 2.1.1 逐 lobe 透传清单（2026-12-07 代码复核）

**结论：不是全部都要透传。** 按用户决策「透明永远 forward 叠加、不进 GBuffer」，8 项中 **5 项必须透传**（`specular`+`ior` / `iridescence` / `anisotropy` / `clearcoat` / `sheen`）；`transmission` 本体不进；`volume` 取决于 S3 前的规范裁决；另有 2 个**跨 lobe 公共量**必须透传（`featureMask`、`gltfPbrIblIntensity`）。

#### A · 逐项判定

| lobe | 不透明 forward 是否生效 | defer 透传判定 | 代码证据 |
| --- | --- | --- | --- |
| `specular` + `ior` | 是（`gltfPBR.fs.wgsl:207-212, 271-277, 354-359`） | **必须** | defer 的 F0 是常量 `vec3f(0.04)`（`deferRender.fs.wgsl:185`），无法表达 iorF0 / specularWeight / f90 |
| `iridescence` | 是（`:214-221` 修 F0） | **必须** | 在 specular F0 之前叠加，defer 无 F0 调制入口 |
| `anisotropy` | 是（`:226-231, 263-265, 336-347`） | **必须** | defer 只有各向同性 `DistributionGGX`（`deferRender.fs.wgsl:222`）；方向量不可从 GBuffer 恢复 |
| `clearcoat` | 是（`:190-193, 312-316, 391-399, 402`） | **必须** | defer 无 `mix` 覆盖层；`ccNormal` 是独立法线贴图结果 |
| `sheen` | 是（`:195-199, 301-309, 369-380`） | **必须** | defer 无 Charlie 分布 / sheen LUT；缺 `sheenColor` / `sheenRoughness` |
| `transmission` | **否**（`:286` `&& applyTransmission`，forward 传 `false` 于 `:623`；背景 mix 仅 `#renderMode blend transmission` `:648-668`） | **本体不进**（走透明通道 forward 叠加） | 但其借槽字段 `pbr.transmission.z` 是全局 IBL 强度，见公共量 |
| `volume` | **是**（`:383-387, 400` 在 `gltfPbrLight` 内**无条件**乘 `direct`，forward 不透明也生效） | **待裁决**：① 复现当前 forward → 必须透传 3 参数；② 按规范归为透射附属（无 transmission 时只告警不推断）→ 修 `:400` 后不进 | 当前代码属**规范偏离**，S3 接入 defer 前必须裁决，不能默认跳过 |
| `featureMask` | — | **必须** | defer 全屏 pass 无 `u_gltfPbr_uniform`（`DeferDrawCommandGenerator.ts:70-118, 193-207`），`gltfPbrHasFeature()` 只在几何 pass 可读（`gltfPBR.fs.wgsl:130-135`） |
| `gltfPbrIblIntensity` | 是（影响所有 lobe 的 IBL，`:358,362,376,397`） | **必须** | 现**借 `pbr.transmission.z` 槽位**（`GltfPBRMaterial.ts:443-444`）；S3 给 defer 接 IBL 时若漏掉，所有 lobe IBL 漂移。建议独立槽 |

#### B · 必须透传的参数明细（按 lobe）

| lobe | 参数 | 来源 | 类型 / 精度 | 备注 |
| --- | --- | --- | --- | --- |
| `specular` + `ior` | `specularWeight` | `specularFactor × specularTexture.a`（纹理采样结果） | f32 → ≥ f16 | 同时是 `f90`；IBL split-sum 权重 |
| | `f0Base` | `min(iorF0 × specularColorFactor × specularColorTex.rgb, 1)` | vec3f → RGB 8bit 或 f16 | 8bit 精度须登记容差 |
| | `iorF0`（或 `ior` + compat） | `gltfPbrIorToF0(ior, compat)`（`lobe_specular.wgsl:7-14`） | f32 → f16 | **clearcoat 的 ccF0 也复用**，只传一份 |
| | `compatibilityMode` | `ior==0` 兼容模式 | 1 bit | compat 时 iorF0 恒为 1 |
| `iridescence` | `factor` / `iridescenceIor` / `thicknessMin` / `thicknessMax` | uniform `pbr.iridescence.xyzw` | 4 标量；厚度 **nm 100–400，8bit 不足，须 f16 或 10bit** | 当前厚度固定 `mix(min,max,0.5)`（`:215`），纹理未消费（见 D） |
| `anisotropy` | `strength` / `rotation` | uniform `pbr.anisotropy.xy`（弧度） | 2 标量 → f16 | rotation 弧度 8bit 不够 |
| | `anisotropyDir` | `anisotropyTexture.rg × 2 − 1`（`:558`） | vec2f（有符号） | 几何 pass 采样后透传值，不传纹理 |
| | `tangent` + `bitangent`（世界空间） | 顶点 TANGENT + handedness（`lobe_anisotropy.wgsl:34-65`） | 2 × vec3f 或压缩帧 | **GBuffer 只有 normal，无 tangent**；不可由相机反算 |
| | `geometricNormal` | `normalize(fsInput.normal)`（`:485`） | vec3f | **GBuffer normal 已被法线贴图扰动**（`:562-574`），anisotropy frame 用的是几何法线；不传则接受近似 |
| `clearcoat` | `ccFactor` | `pbr.clearcoat.x × clearcoatTexture.r`（采样后） | f32 → ≥ f16 | `factor=0` 关整层，defer 必须同样短路 |
| | `ccRoughness` | `pbr.clearcoat.y × clearcoatRoughnessTexture.g`（采样后） | f32 → ≥ f16 | `<1e-6` 直接 return 0（`lobe_clearcoat.wgsl:24-26`） |
| | `ccNormal` | `clearcoatNormalTexture` + `getTBN_ForNormalMapSafe(...)`（`:517-520`） | vec3f（世界空间单位法线） | **独立第二张法线贴图结果**，无法从 GBuffer normal 恢复；IBL 反射也依赖它 |
| | `ccF0` | 复用 `iorF0` | 不重复传 | 见 specular 行 |
| `sheen` | `sheenColor` | `pbr.sheen.rgb × sheenColorTexture.rgb`（采样后） | vec3f → RGB 8bit | 能量削减 `max3(color)` 可在 defer 重算 |
| | `sheenRoughness` | `pbr.sheen.a × sheenRoughnessTexture.a`（采样后） | f32 → f16 | Charlie αg = r² |
| | `sheenFlags` | `sheenFlags:u32`（bit0/1=贴图存在） | 2 bit | **门控按 feature bit，不是贴图存在性**（P-03 §12.1 风险 4） |
| | normal | 复用 GBuffer `normal` | — | sheen **无独立法线**，用基础 normal |
| `transmission` | 本体不进 | 见 A 表 | — | 透明链路在 `transparent` pass 内完成，背景取 copy 的 snapshot |
| `volume` | `thickness` / `attenuationDistance` / `attenuationColor` | `pbr.volume.xy` + `volumeColor.rgb` | 3 标量；距离/厚度须 f16 | 仅在 A 表裁决为「复现 forward」时才需要 |
| 公共 | `featureMask` | `GltfPBRMaterial.ts:391-393`（低 32 位含 bit18–26，bit47 在高 32 位） | 64 bit（低 32 足够覆盖当前 8 项） | 逐像素写入 lobe 通道或按 `id` 查表 |
| 公共 | `gltfPbrIblIntensity` | 现借 `pbr.transmission.z` | f32 → f16 | 建议独立槽，避免与 transmission 语义混淆 |

#### C · 纹理采样必须在几何 pass 完成（defer 只能拿结果）

`specularTexture.a`、`specularColorTexture.rgb`、`clearcoatTexture.r`、`clearcoatRoughnessTexture.g`、`clearcoatNormalTexture.rgb`、`sheenColorTexture.rgb`、`sheenRoughnessTexture.a`、`anisotropyTexture.rg` 共 **8 类纹理**。UV 变换（`uvSpecular` / `uvClearcoat*` / `uvSheen*` / `uvAnisotropy`）只决定采样地址，**不需要透传**；需透传的是采样并与 factor 相乘后的**世界空间结果**。

#### D · 两个既有缺口（影响透传清单完整性）

- `iridescenceTexture`（R）与 `iridescenceThicknessTexture`（G）：handler 已解析（`gltfExtensionHandlers.ts:232, 236-238`），但**无 uniform 槽 / 纹理槽 / UV / 采样**（`gltfPBR.fs.wgsl:215` 固定 `0.5`）；当前无需透传纹理派生项，补齐纹理链后须重新登记。
- `volume.thicknessTexture`：同上（`gltfExtensionHandlers.ts:304`，无采样路径）。

#### E · 与 §2.1 参数量表的口径差异

§2.1 的「约 27–30 标量」是**含 transmission / volume 与部分可 defer 重算量**的上界估算；本节按用户决策裁剪后，**不透明 lobe 实际透传量约 20–24 标量 + featureMask**，其中方向量（tangent/bitangent/ccNormal）与几何法线占比较大，应优先评估「按 `id` 查 per-material 参数表 + 少量逐像素方向量」的混合方案（选项 D）。

### 2.2 通道选项（`maxColorAttachmentBytesPerSample` 现为 36B，`scene.ts:152-164`）

| 选项 | 增量 | forward 预算 | 判定 |
| --- | --- | --- | --- |
| A · 1 × `rgba32uint`（16 个 8bit 槽） | +16B | 36 → **52B** | 槽位不足；`gltfPbr_batch_b` 全启用场景不成立 |
| B · 2 × `rgba16float`（8 个 f16 槽） | +16B | 36 → **52B** | 精度够、槽位更少 |
| C · 2 × `rgba32uint`（32 槽） | +32B | 36 → **68B** | 容量够，但可能超常见适配器 `maxColorAttachmentBytesPerSample=64`，须实测 `adapter.limits` |
| D · 由 GBuffer 的 `id` 通道（拾取 id，`r32uint`）经 `id → materialId` 映射查 per-material 参数表（storage buffer / 纹理） | **+0B** | 36B 不变 | 不占 color attachment 预算、扩展位无上限；代价是新增 group1 资源、CPU 侧上传与 id 映射（或新增 `materialId` 字段）。**推荐 S3 优先评估** |

> 本方案**不替 S3 选定格式**，只冻结「字段清单 + 精度要求 + 读取契约」。S3 方案必须先实测 `adapter.limits.maxColorAttachmentBytesPerSample`（`scene.ts:473-479` 会先拦住不支持的适配器）再定 A/B/C/D。

### 2.3 精度硬要求（写进契约，不可事后补）

- `iridescence.thickness*` 为 nm 量级（100–1000nm），8bit 量化会失真；`ior` 与 `specularWeight` 需 ≥ f16 或归一化到有界区间后量化。
- `sheenColor` / `attenuationColor` 为线性颜色，8bit 量化须登记为「有意偏离」并给出容差。
- `featureMask` 必须**与 lobe 参数同通道可达**：defer 全屏 pass 靠它判断哪些 lobe 启用（P-03 §12.2 登记的缺口）。

### 2.4 全链路牵动清单（任何 A/B/C 选项都成立）

| 环节 | 文件 / 位置 |
| --- | --- |
| 枚举与格式 | `src/we/core/gbuffers/base.ts:19-36, 63-131`（顺序须与 shader `@location` 一致） |
| 字节预算 / 硬件校验 | `src/we/core/scene/scene.ts:152-164, 473-479, 488-491` |
| 纹理 / RPD | `src/we/core/gbuffers/GBuffers.ts:134-177, 209-217, 289-307`（getter 遍历派生，MSAAinfo 同步涨） |
| shader 结构 / 输出 | `shaders/gbuffers/st_gbuffer.fs.wgsl`、`st_MSAAinfo_gbuffer.fs.wgsl`、`replace_gbuffer_output.fs.wgsl`、`replace_MSAAinfo_gbuffer_output.fs.wgsl`、`commonGBufferValue.wgsl` |
| 打包 / 解包 | `shaders/function/encodeAndDecode.wgsl` |
| 材质侧赋值 | `shaders/material/gltfPBR/gltfPBR.fs.wgsl:580-588`（含 `defer/MsaaInfo` 分支保留计算） |
| defer 读取 | `shaders/defer/deferRender.fs.wgsl:14-24, 54-58, 125-139`（**binding 8 已被相机 uniform 占用，须顺延或重排**）、`camera/DeferDrawCommandGenerator.ts:108-118, 176-183` |
| 契约文档 | `design/gbuffer/gbuffer-design.md:52-60, 108-118`、`design/gbuffer/normal-buffer-format.md:86-104`、`design/scene/scene-configuration.md` |

`depth32float` 不计入字节预算；`maxColorAttachments` 默认 8，forward 5 张不超数量上限；`cameraManager.getGBufferTextureByUUID()` 按 key 通用取值，无需改。

---

## 3. 与 S3 / S2 的边界

- S3（deferRender 主线，`22f984f`）目标：给 `DeferDrawCommandGenerator` 增加 group3(IBL) bindGroup、扩 GBuffer 编码 sheen/featureMask、`deferRender.fs.wgsl` 接入 IBL + Charlie sheen + 批 B lobe、forward 与 defer 统一。依据 `plans/P-03-sheen.md` §12.2 与 `../README.md` 阶段表。
- **S2 侧本方案的产出只有契约**：本文档 + 三个 plan 的回填小节 + S2 工作方案的挂接条目 + 验收断言口径。不改 `src/we`，不新增 GPU 基线。
- 新 S3 独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`；S2 不得与之并行改同一文件（`S2-工作方案.md` §三）。
- P-03 §12.1 决策「sheen LUT 保留 group3」在 S3 下产生新契约：defer 全屏 pass 当前 pipeline layout 只有 group0 + group1，S3 必须把 group3 接入，否则 defer 下 sheen 仍无法复现。

---

## 4. P-01 / P-02 / P-03 契约预留回填清单（本次补齐）

> 三项均已编码完成（P-01 specular + ior F0、P-02 clearcoat 已提交 `5f25672`、P-03 sheen 已提交 `dbe7953`）。「补齐契约预留」= 在不重做实现的前提下，补齐下列**文档级契约 + 断言**，使 S3 可直接消费。

| 项 | 已落地参数 / 资源 | 需冻结的契约字段 | 默认值 / 精度 | defer 侧消费点（S3） | S2 侧补齐动作 |
| --- | --- | --- | --- | --- | --- |
| P-01 specular（含 ior F0） | `specularColorFactor` / `specularFactor` / `ior` / compat `+∞` / F0 clamp | 6 标量 + 1 flag；`featureMask` bit23/24 | `ior=1.5`、F0 clamp ≤1、8bit 不足时 ≥f16 | `deferRender.fs.wgsl` 的 F0 / dielectric Fresnel 分支 | 数据契约测试加「F0 与 specularWeight 在 forward / defer 口径一致」断言；5 renderMode 编译 smoke |
| P-02 clearcoat | `clearcoatFactor` / `clearcoatRoughness` / 法线（可降级） | 2–5 标量；层序 `clearcoat > sheen > base` | `factor=0` 关整层；roughness ≥f16 | 独立 GGX 层 + 层序 | 断言 `factor=0` 在 defer 下同样关闭整层；层序契约写进 `commonGBufferValue.wgsl` 默认值 |
| P-03 sheen | `sheenColor`(3) / `sheenRoughness` / `sheenFlags` / Charlie LUT（group3 binding5/6） | 5 标量 + LUT 归属 + fallback | 未注入 LUT 时 1×1 零占位；`E(x)` 取 LUT R、IBL 取 B | IBL + `lambdaSheen` + Charlie LUT；**依赖 S3 把 group3 接进 defer** | 登记「LUT 归属 group3、门禁按 feature bit 而非贴图存在性」（§12.1 风险）；断言 defer 下 sheen 不外推 |
| 三项共用 | uniform 608 → 688 B、按需绑定 D11、`sheenFlags:u32` | `featureMask` 低 32 位 + 未启用扩展的 fallback 语义 | 未启用时数值路径与批次 2/3 一致 | 全屏 pass 按 mask 门控 lobe | 每个 P 的验收加一条 defer smoke：5 个 renderMode WGSL 可编译、defer 下无错误像素；**不新增 GPU 基线** |

### 4.1 P-04 ~ P-08 的预留要求（同样适用，开工前先补）

每项 plan 的 §4 数据契约段须先列出：参数清单 → 位宽 / 量化误差 → 默认值 → 未启用 fallback → lobe 通道落位（§2 选型） → defer 消费点 → 互斥清位（`unlit > spec-gloss > 批 B > 批 A`）。`transmission` / `ior` 透明语义 / `volume` 三项另须先满足 `../透明三路径设计方案.md` 的 copy 链路前置。

---

## 5. 通用契约（8 项共用）

| 契约 | 内容 |
| --- | --- |
| C1 可达性 | lobe 参数与 `featureMask` 必须在几何 pass 写入、defer 全屏 pass 可读；`materialKind` 只区分材质族，不替代 mask |
| C2 层序 | `clearcoat > sheen > base`；`transmission` 削减 diffuse；`volume` 只作用于透射链 |
| C3 互斥 | required 拒载 / used 按 `unlit > spec-gloss > 批 B > 批 A` 忽略并告警；unlit 清全部 lobe 位 |
| C4 精度 | 8bit 量化仅用于 [0,1] 有界量；nm 量级、ior、距离类量须 ≥f16 或归一化并登记容差 |
| C5 退化 | 未启用扩展时数值路径与批次 2/3 完全一致；legacy `material.pbr.*` 5 别名 / `materialKind=1` 零改动 |
| C6 验证 | 数据契约测试先行、视觉基线后置；gltfPbr 新 e2e 用例与 GPU 基线须先经用户人工复核 `examples/gltfPbr/`（`AGENTS.md` §三.5） |

---

## 6. 执行步骤（文档级）

| 步 | 内容 | 退出判据 |
| --- | --- | --- |
| C-1 | `pbr` 容量复核（本文档 §1） | 逐位表与用户口径判定齐备 ✅ |
| C-2 | 冻结 8 项字段清单 / 位宽 / 默认值（§2.1、§5） | 每项无空项；精度偏离已登记 |
| C-3 | 三个 plan 追加「契约预留回填」小节，指向本文档 | P-01/02/03 各有一节，状态可追溯 |
| C-4 | `S2-工作方案.md` 挂接本方案；`s2/README.md` / 主 RFC 登记索引 | 索引与目录一致 |
| C-5 | 新 S3 方案：实测 `adapter.limits` → 定 A/B/C/D → 扩 GBuffer 与 defer 光照 | 由 S3 独占文件，不在 S2 执行 |
| C-6 | 每个 P 的验收补 defer smoke | 不改 S3 文件、不新增基线 |

---

## 7. 门禁与不做

- 本轮只改 `design/**/*.md`，按 `AGENTS.md` §三.1 非源代码改动跑 `npm run ci:no-e2e` 即可；**不改 `src/we`、不新增 / 更新 GPU 基线**。
- 涉及 S1 冻结契约（feature 位表、bindgroup 布局、像素容差、E4 边界）的变更须走 **RFC 修订并登记**（`f2-review-record.md` §4 第 3 条），不得边写边改。
- 不实现 GBuffer 扩容、不实现 defer 光照、不实现 lobe 参数写入；不替 S3 选定通道格式。
- 不实现 A-Buffer / OIT（独立立项）；不考虑 OpenPBR。

---

## 8. 待用户确认

1. lobe 数据通道选型倾向（推荐 D：按 `id` 查 per-material 参数表，零字节增量）或 C（2 × `rgba32uint`，须先实测 68B 是否被适配器支持）。
2. 8bit 量化对 `sheenColor` / `attenuationColor` 的容差是否可接受；`iridescence.thickness` 是否统一走 f16。
3. P-01/02/03 的 defer smoke 是否作为 S2 退出条件的附加项（当前 §四退出条件未含 defer 校验）。
4. **`volume` 规范裁决（S3 前置）**：当前 `gltfPBR.fs.wgsl:400` 把 `volumeAtten` 无条件乘到 `direct`，forward 不透明材质也生效，与 `KHR_materials_volume` 应依附透射链的语义不符。二选一：① 修代码归为透射附属（无 transmission 时只告警不推断）→ defer **不进** GBuffer；② 保持当前行为 → defer 必须透传 `thickness` / `attenuationDistance` / `attenuationColor`。未裁决前 S3 不得默认跳过。
5. `gltfPbrIblIntensity` 现借 `pbr.transmission.z` 槽位影响所有 lobe 的 IBL；S3 给 defer 接 IBL 时是否改为独立槽（避免与 transmission 本体语义混淆）。
