# gltfPbr GBuffer 方案（唯一入口）

> **状态**：S2 定语义 / S5 defer 兼容实施；2026-12-07 二次重排后同步；S5-6 已收口（2026-12-16）——D8 两项 9 探针 9/9 PASS，人工复核通过并已建 2 e2e + 局部基线；`lobePixel1` 通道表已确认为确定方案并落地。
> **本文件已合并**：此前 GBuffer 前置、契约预留、架构增补、缺陷补充中所有 GBuffer、defer、lobe 透传相关文档。旧分散文件已删除，**任何引用请只指向本文件**。
> **关联**：`../s2/S2-工作方案.md`、`../s3-clustered-forward/README.md`、`../s4-transparent/README.md`、`../s5-deferRender/README.md`、`../transparent/README.md`、`../../../gbuffer/gbuffer-design.md`（项目级现状底座）、`../../../../src/we/core/gbuffers/base.ts`。
> **阅读顺序**：路线图总 README → S2 工作方案 → S3 Clustered Forward → S4 透明 → 本文件（S5 defer 兼容投影）→ S5 README。
> **扩展理解**：`./关于lobePixel的扩展理解.md` 展开说明方案 A / B / B+、纯 `materialID` 的边界，以及多 lobe 组合下的 `lobePixel` 容量与分档建议；`./关于ClusteredForward的GBuffer扩展理解.md` 说明 S3 Clustered Forward 对 GBuffer 的最小依赖、透明保留项与共存成本；`./lobePixel2-id-normal打包候选方案.md` 记录未实施的 id/normal 合并打包候选（不属现行契约）。

---

## 0. 范围与阶段口径

- **S2**：冻结全 lobe 语义（feature 位表、默认值、精度、层序、互斥、fallback），不改 `src/we`；forward 路径是语义基准。
- **S3 Clustered Forward**：继承 S2 forward，不消费本文件里的 defer lobe GBuffer 方案；最小附件见 `./关于ClusteredForward的GBuffer扩展理解.md`。
- **S4 透明独立补齐**：三路径 / copy / snapshot 链独立；本文件只在交接面依赖「transparent 开始时 `gbuffers.color` 已是正确不透明结果」。
- **S5 deferRender 兼容补齐**：独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`；按本文件把已冻结语义投影到 defer 全屏 pass，并与 S2/S3 parity。

阶段顺序按 `../README.md`；`22f984f` 曾把 defer 提前为 S3，现仅作历史锚点，不再作为实施顺序。

---

## 1. 现状底座

### 1.1 附件构成

| render pass | getter | 附件 | 字节 |
| --- | --- | --- | --- |
| forward / defer | `getColorAttachmentTargetsOfForward()` | `color` rgba16float(8) + `id` r32uint(4) + `normal` rgba16float(8) + `pbr` rgba32uint(16) + `lobePixel0` rgba32uint(16) + **`lobePixel1` rgba32uint(16)** | **68 B / 6 attachments**（S5-6 D8 现行；S5-5 为 56 B / 6，S5-3 为 52 B / 5） |
| MSAAinfo | `getColorAttachmentTargetsOfMSAAinfo()` | `id` + `normal` + `pbr` + `lobePixel0` + **`lobePixel1`**（无 color） | **60 B / 5**（S5-6 D8；S5-5 为 48 B / 5，S5-3 为 44 B / 4） |
| MSAA | `getColorAttachmentTargetsOfMSAA()` | `color`（sampleCount=4） | 8 B/样本 |
| blend / transparent | `getColorAttachmentTargetsOfBlend()` | `color` | 8 B |

`depth32float` 是 depthStencil，**不计入** `maxColorAttachmentBytesPerSample`（`scene.ts:154-159`）。

#### 1.1.1 S5-6 D8 落地后的 68B 结构（现行唯一口径）

B+ 主线：per-material 常量进 group2 storage buffer，per-pixel 派生量进最小 `lobePixel0`；S5-3 只建资源与占位默认值，`lobePixel0` 全 0 → 像素零变化，真实派生量在 S5-4 写入。S5-5 增 `lobePixel1 r32float`（4B）承载全精度 NdotV，修复 DFG LUT 采样偏差；S5-6 D8 将 `lobePixel1` 扩为 `rgba32uint`（16B），承载 NdotV/strength 与 octahedral `ta/tb`，并经 octahedral 解码符号修正消除端面楔形，anisotropy / iridescence 9 探针 9/9 PASS。通道表为确定方案（见 §1.1.1）。

**forward / defer · 68 B / 6 attachments**（`base.ts` 的 `V_ForwardGBufferNames`，遍历顺序即 `@location` 顺序）：

| @location | key | format | 字节 | 语义 / 现状 |
| --- | --- | --- | --- | --- |
| 0 | `color` | `rgba16float` | 8 | 线性 HDR 颜色（premultiplied alpha 可选） |
| 1 | `id` | `r32uint` | 4 | 拾取 `entityID`，也是 defer 查 `materialId` 的键 |
| 2 | `normal` | `rgba16float` | 8 | 世界空间法线（float 保留负值） |
| 3 | `pbr` | `rgba32uint` | 16 | 4×u32 合并通道，位表见 §1.2 / §3.1 |
| 4 | `lobePixel0` | `rgba32uint` | 16 | 16 个固定 8bit 槽的逐像素 lobe 派生量 |
| 5 | **`lobePixel1`** | **`rgba32uint`** | **16** | **S5-5/S5-6：承载 NdotV / anisotropyStrength / iridescenceFactor / octahedral `ta`、`tb`；几何 pass 写 forward 同款值，defer 全屏 pass 读回；通道表见 §1.1.1，为确定方案** |
| — | `depth` | `depth32float` | — | depthStencil，不计入 68B |

对应 WGSL 输出结构 `st_gbuffer.fs.wgsl`：`@location(0) color: vec4f` / `(1) id: u32` / `(2) normal: vec4f` / `(3) pbr: vec4u` / `(4) lobePixel0: vec4u` / **`(5) lobePixel1: vec4u`**。三个几何材质 fs（PBR / phong / gltfPBR）经 `#tag gbuffers_output` 注入 `replace_gbuffer_output.fs.wgsl`，后者写 `output.lobePixel0` 与 `output.lobePixel1 = packAnisoLobe1(...)`（gltfPBR 在法线扰动后赋真实值，其余材质留默认）。

**MSAAinfo · 60 B / 5 attachments**（无 color）：`@location(0) id: u32` / `(1) normal: vec4f` / `(2) pbr: vec4u` / `(3) lobePixel0: vec4u` / **`(4) lobePixel1: vec4u`**（`st_MSAAinfo_gbuffer.fs.wgsl`；输出片段 `replace_MSAAinfo_gbuffer_output.fs.wgsl` 同步写同一打包结果）。

**`lobePixel1` 消费链（S5-5/S5-6）**：defer 全屏 pass `deferRender.fs.wgsl` 用 `@group(1) @binding(10) var u_lobePixel1: texture_2d<u32>`（`sampleType: 'uint'`，只能 `textureLoad`），`unpackAnisoLobe1()` 解出 NdotV/strength/iridescenceFactor/ta/tb（通道表见 §1.1.1，为确定方案）；NdotV 写入 `st_gltfPbrLightParams.ndotvOverride`，共享函数 `gltfPbrLight.wgsl` 用 `select(max(dot(p.normal, wo), 0.0), p.ndotvOverride, p.ndotvOverride >= 0.0)` 取 NdotV——forward 薄包装传 `-1` 哨兵走原公式（零漂移）。anisotropy 分支用 `p.tbn=mat3x3f(ta,tb,n)` 与 `p.anisoAlphas=gltfPbrAnisoAlphas(roughness,strength)`，共享函数公式不变。

**`lobePixel0` 固定槽位语义**（1×`rgba32uint` = 16 个 8bit 槽，不随 featureMask 组合改变含义，未启用 lobe 写默认值 0；D3 / lobePixel 扩展 §5.1）：

```
rgba32uint 四分量，每分量 4 个 8bit 槽（低字节在前）：
  r: [specularTexture.a][specularColorTex.r][specularColorTex.g][specularColorTex.b]
  g: [ccFactorTex.r][ccRoughnessTex.g][ccNormal.octa.x][ccNormal.octa.y]
  b: [sheenColorTex.r][sheenColorTex.g][sheenColorTex.b][sheenRoughnessTex.a]
  a: [reserved][reserved][reserved][reserved]  // S5-5 起 anisoDir 改走 lobePixel1
```

槽位预算门禁（S5-3 落地值）：base 0 / clearcoat 4 / sheen 4 / specular+ior 4（ior 是 per-material 常量不占逐像素槽）/ cc+sheen 8 / spec+cc+sheen 12 / aniso+cc+sheen 13 / 满配 19 > 16 → 标超预算。现有 `lobePixel1 rgba32uint` 仅承载 S5-5 NdotV 与 S5-6 anisotropy frame/strength，不是 §5.1 的通用派生量第二通道；满配 lobe 仍需另立变更。

**配套 per-material storage buffer（非 color attachment，不计入 68B）**：`st_materialParams` stride **96 B**（`deferMaterialParams.wgsl` / `ST_materialParam_Size=96`，TS 与 WGSL 同源），绑定为 `@group(2) @binding(0) u_materialParams: array<st_materialParams>` + `@binding(1) u_entityMaterialId: array<u32>`（entityID → materialId）。字段：`featureMask vec2u` / `textureFlags u32` / `iblIntensity f32`（D4 独立字段）/ `specularColorFactor vec3f` / `specularWeight f32` / `ior f32` / `iorF0 f32` / `compat f32` / `pad0 f32` / `iridescence vec4f` / `anisotropy vec2f` / `clearcoat vec2f` / `sheenColor vec3f` / `sheenRoughness f32`。

**limits 同步**：`scene.ts` `maxColorAttachmentBytesPerSample` 历史 `36 → 52`（S5-3 加 `lobePixel0`）→ `56`（S5-5 加 `lobePixel1 r32float`）→ **68（S5-6 D8 扩 `lobePixel1 rgba32uint`，现行值）**，经 adapter 上限校验（68 > 规范默认 32，实测 adapter ≥ 68 方可启动）。§5 历史 A3 满配通用 lobe 通道仍未启用。

**自检入口**：`examples/deferRender/s5_step3_resource_probe.html`（console 逐条输出 12 项 PASS/FAIL，其中第 08 项以 `copyBufferToBuffer` + `mapAsync` 读回 GPUBuffer 的 `entityID → materialId` 与 `featureMask`，非零哨兵 `materialId=1` + 非零标记 `0x5a3d5a3d` 与 CPU 期望一致）；`getDeferResourceDiagnostics(scene)` 暴露上述数量/字节/binding/预算/读回；browser test `deferResources.browser.test.ts` 用真实 GPU 读回 `lobePixel0` 全 0 并断言 material ID 一致。两个 storage buffer 带 `COPY_SRC` 以支持 map 读回。

### 1.2 `pbr` 位表（改造前）

`replace_gbuffer_output.fs.wgsl:15-19` 用 `encode_vec3f_and_u8_to_u32(rgb, u8)` = `(r<<24)|(g<<16)|(b<<8)|a`（`encodeAndDecode.wgsl:3-12`）：

| 分量 | bit31..24 | bit23..16 | bit15..8 | bit7..0 |
| --- | --- | --- | --- | --- |
| `pbr.r` | roughness | metallic | ao | materialKind（3bit 有效：0=unlit / 1=PBR / 2=Phong） |
| `pbr.g` | albedo.r | albedo.g | albedo.b | acceptlight（0/1，零消费） |
| `pbr.b` | emissiveRGB.r | emissiveRGB.g | emissiveRGB.b | acceptShadow（0/1，零消费） |
| `pbr.a` | emissiveIntensity.r | emissiveIntensity.g | emissiveIntensity.b | shadowKind（3bit，零消费） |

- 默认值：`commonGBufferValue.wgsl:24-27` 为 `acceptShadow=1 / shadowKind=0 / acceptlight=1 / materialKind=0`。
- 显式赋值仅 3 处：`PBR.fs.wgsl:238-241`、`phongcolor.fs.wgsl:92-95`、`gltfPBR.fs.wgsl:582-586`。
- `materialKind` 是 S1 冻结契约（RFC-03 C4），**位置绝不可动**。
- 已完成历史改造：`worldPosition` / 独立 `RMAO` / `albedo` / `emissiveIntensity` 弃用并合入 `pbr`；`normal` 改 `rgba16float`；36B 预算申请落地。

### 1.3 缺口（S5-3 后状态）

- `pbr` = `rgba32uint` = 128bit / 16B / 16 个 8bit 字段仍占满；但 per-material lobe 常量已由 S5-3 的 `st_materialParams` storage buffer（§1.1.1）承载，per-pixel 派生量已有 `lobePixel0` 通道（本步写默认值 0，S5-4 写真实值）。
- `featureMask`（64bit，有效位 19–26）已由 S5-3 通过 `entityID → materialId → st_materialParams.featureMask` 在 defer 全屏可达（资源接线完成，WGSL 消费在 S5-5）。
- `deferRender.fs.wgsl` 已声明 group2 参数表 / group3 IBL layout；仍是 legacy PBR/Phong + 纯 ambient、无 lobe 光照——消费在 S5-5。
- `gltfPBR.fs.wgsl` 的 defer 分支仍只写 GBuffer，不调用 `gltfPbrLight()`（unlit 靠 `materialKind=0` 早退）——S5-4/5 处理。

---

## 2. lobe 参数契约（冻结）

### 2.1 8 项参数量

| 扩展 | 需进 defer 光照的参数 | 标量数 |
| --- | --- | --- |
| `specular` + `ior` F0 | `specularColorFactor`(3) / `specularWeight`(1) / `ior`(1) / compat flag(1) | 6 |
| `clearcoat` | `factor`(1) / `roughness`(1) / `normal`(3，可降级) | 2–5 |
| `sheen` | `color`(3) / `roughness`(1) / `sheenFlags`(1) | 5 |
| `iridescence` | `factor`(1) / `ior`(1) / `thicknessMin` / `thicknessMax` | 4 |
| `anisotropy` | `strength`(1) / `rotation`(1) | 2 |
| `transmission` | `factor`(1)（背景采样见透明方案） | 1 |
| `volume` | `thickness`(1) / `attenuationDistance`(1) / `attenuationColor`(3) | 5 |
| 通用 | `featureMask`（64bit，有效位 17–31 / 47） + 层序 + 互斥清位 | 2 + 标志 |

按用户决策裁剪后：**不透明 lobe 实际约 20–24 标量 + featureMask**。

### 2.2 逐 lobe 透传清单

| lobe | defer 透传判定 | 参数 / 说明 |
| --- | --- | --- |
| `specular` + `ior` | **必须** | `specularWeight`(= factor × specTex.a，兼作 f90 与 IBL split-sum 权重)、`f0Base`(= iorF0 × colorFactor × colorTex.rgb)、`iorF0`、`compat` |
| `iridescence` | **必须** | `factor` / `iridescenceIor` / `thicknessMin` / `thicknessMax`（nm，8bit 不足，需 f16 或 10bit） |
| `anisotropy` | **必须** | `strength` / `rotation`(弧度)、`anisotropyDir`(vec2 有符号)、`tangent` + `bitangent`（世界空间）、`geometricNormal` |
| `clearcoat` | **必须** | `ccFactor`、`ccRoughness`、`ccNormal`（独立第二张法线贴图结果）；`ccF0` 复用 `iorF0` |
| `sheen` | **必须** | `sheenColor`(vec3)、`sheenRoughness`、`sheenFlags`；法线复用 GBuffer `normal` |
| `transmission` | **本体不进** | 仅 `applyTransmission=true`（blend/transmission）生效；factor / tex / eta / 背景采样全在透明方案 |
| `volume` | **不进 GBuffer（S4 已裁定）** | S4 收口按 P-08 实现裁定「透射附属、不进 GBuffer」：厚度图线性 G + UV 变换，沿出射 ray 施加 Beer–Lambert，不透明 direct 不再消费体积吸收；defer 不聚合该项 |
| `featureMask` | **必须** | 方案 A 逐像素透传低 32 位；方案 B 由 `materialID` 查表获得（bit19–26 覆盖 8 项，unlit bit18） |
| `gltfPbrIblIntensity` | **必须** | 现借 `pbr.transmission.z` 槽，影响所有 lobe IBL；建议独立槽 |

### 2.3 共享 / 派生 / 独立

**可 defer 侧重算、不占槽**：`alphaT/alphaB`（由 roughness + strength 派生）、`f90`、`max3(sheenColor)`、`ccWeight`、UV 变换、iridescence 对 F0 的调制。

**必须逐像素保存**：`ccNormal`、`anisotropyDir` + `tangent/bitangent` + `geometricNormal`、采样后的 specular/sheen 结果、`ccFactor/ccRoughness` 采样后结果。方案 A 进 `lobe0/lobe1`；方案 B 进最小 `lobePixel`。`iridescence` 4 个 nm 标量属 per-material 常量，方案 B 进 storage buffer。

**复用关系**：`iorF0` 同时供 specular F0 / clearcoat ccF0 / transmission eta；`specularWeight` 同时是 f90 与 IBL split-sum 权重；`volumeAttenuation` 三参数被不透明 direct 与透射背景共用；`featureMask` 一个位图覆盖 8 lobe。

### 2.4 纹理采样必须在几何 pass 完成

`specular.a`、`specularColor.rgb`、`clearcoat.r/g/normal`、`sheenColor.rgb`、`sheenRoughness.a`、`anisotropy.rg` 共 8 类纹理：UV 变换只决定采样地址，**不透传**；透传的是与 factor 相乘后的世界空间结果。defer 全屏 pass 不重新采样材质纹理。

### 2.5 精度硬要求

- 8bit 量化仅用于 [0,1] 有界量；`sheenColor` / `attenuationColor` 线性色 8bit 须登记容差。
- `iridescence.thickness`（100–1000nm）、`ior`、`specularWeight`、`rotation`、`attenuationDistance` 须 ≥ f16 或归一化后量化。
- `featureMask` 必须与 lobe 参数同途径可达：方案 A 同 GBuffer 通道；方案 B 同 `materialID` 参数表。

---

## 3. 改造 A：合并 `acceptShadow` + `shadowKind`

### 3.1 新位表

| 分量 | bit31..24 | bit23..16 | bit15..8 | bit7..0 |
| --- | --- | --- | --- | --- |
| `pbr.r` | roughness | metallic | ao | materialKind（不动） |
| `pbr.g` | albedo.r | albedo.g | albedo.b | acceptlight（不动） |
| **`pbr.b`** | emissiveRGB.r | emissiveRGB.g | emissiveRGB.b | **`shadow`**（合并字段） |
| **`pbr.a`** | emissiveIntensity.r | emissiveIntensity.g | emissiveIntensity.b | **`lobeFlags`**（新） |

```text
bit7      = acceptShadow
bit6..4   = shadowKind
bit3..0   = 保留
打包: shadow = ((acceptShadow & 1u) << 7u) | ((shadowKind & 7u) << 4u)
解包: acceptShadow = (p >> 7u) & 1u;  shadowKind = (p >> 4u) & 7u
默认: acceptShadow=1, shadowKind=0 → shadow = 0x80
```

> 不得复用 `encodeLightAndShadowFromU8x4ToU8bit()`；它与现行 `pbr.r` / `pbr.g` 落位二义。只用上面的 a+s 专用表达式。

### 3.2 全链路改动点

1. `commonGBufferValue.wgsl:24-25`：新增 `shadow:u32 = 128u`。
2. `replace_gbuffer_output.fs.wgsl:17-19`：`.b` 改 `shadow`，`.a` 改 `lobeFlags`。
3. `replace_MSAAinfo_gbuffer_output.fs.wgsl:12-14`：同步。
4. `deferRender.fs.wgsl:82,89`：`.b` 拆出 `acceptShadow`/`shadowKind`；`.a` 改名 `lobeFlags`。
5. `encodeAndDecode.wgsl`：新增 `encodeShadowToU8bit()` / `decodeShadowFromU8bit()`。
6. `PBR.fs.wgsl` / `phongcolor.fs.wgsl` / `gltfPBR.fs.wgsl`：赋 `shadow`，清理死代码 `defer_4xU8InF16`。
7. S5 补 GBuffer 编解码契约单测（D-14）。

**风险判定**：`acceptShadow` / `shadowKind` 在 defer 端零消费，此改造**像素零变化**；格式 / 字节预算 / pipeline layout 均不变。

---

## 4. GBuffer 改造方向（两种）

> **方向判断**：方案 B（`storage buffer + materialID`）更符合当前 lobe 参数结构，**作为 S5 首选方向**；方案 A（GBuffer 全量透传）保留为对照 / 回退。
> **关键前提**：方案 B 只承载 **per-material 常量**；纹理采样后的 **per-pixel 派生量**（`ccNormal`、anisotropy frame、采样后的 specular/sheen 结果等）仍必须逐像素保存，不能由 `materialID` 反推。

### 4.1 方案 A · GBuffer 全量透传（历史默认 / 回退）

把 §2 的 lobe 常量与派生量全部编码进新增 MRT，defer 全屏 pass 直接读纹理。

| MRT 变体 | 增量 | forward 预算 | 判定 |
| --- | --- | --- | --- |
| A1 · 1 × `rgba32uint` | +16B | 52B | 槽位不足 |
| A2 · 2 × `rgba16float` | +16B | 52B | 精度够、槽位更少 |
| A3 · 2 × `rgba32uint` | +32B | 68B | 可表达全量，但顶到带宽预算 |

预算推演（`depth32float` 不计入）：

| 方案 | forward/defer | MSAAinfo | attachments |
| --- | --- | --- | --- |
| 现状 | 36 B | 28 B | 4 / 3 |
| A1 | 52 B | 44 B | 5 / 4 |
| **A3（历史默认）** | **68 B** | **60 B** | **6 / 5** |
| A3 + 1 × `rgba16float` | 76 B | 68 B | 7 / 6 |

`maxColorAttachments` 规范默认 8，现用 4，新增 2 张后为 6，不超限；但 `maxColorAttachmentBytesPerSample` 规范默认 32，68B 必须实测适配器支持（`scene.ts:473-479`）。优点是实现路径最短、不依赖 CPU 参数表；缺点是带宽高、8bit/f16 打包复杂、扩展新 lobe 仍要抢槽位。

### 4.2 方案 B · `storage buffer + materialID`（S5 首选方向）

把材质常量按 `materialID` 存入 storage buffer；defer 全屏 pass 从 GBuffer `id` 建立 `id → materialId` 映射后查表。逐像素派生量仍写一张**最小 lobePixel 通道**（具体格式 S5 定）。

**storage buffer 承载（per-material）**：`featureMask`、`ior` / `iorF0` / `compat`、`specularColorFactor`、`specularWeight`、iridescence 4 项、anisotropy `strength`/`rotation`、clearcoat `factor`/`roughness`、sheen `color`/`roughness`、`gltfPbrIblIntensity`、volume 3 项（若裁决保留）。

**最小 GBuffer 承载（per-pixel）**：纹理采样后的 `specularWeight` / `f0Base`、`ccFactor` / `ccRoughness` / `ccNormal`、sheen 采样结果、anisotropy `anisotropyDir` / `tangent` / `bitangent` / `geometricNormal`。`pbr` / `normal` 继续承载基础量。

| 维度 | 方案 B 表现 |
| --- | --- |
| attachment 增量 | 材质表 **+0B**；逐像素通道预计 **+8~16B**，低于 A3 的 +32B |
| 精度 | 材质常量可用 f32，避免 8bit / f16 量化妥协（尤其 nm、ior、rotation） |
| 扩展 | 新 lobe 优先加字段到表，不必抢 color attachment 槽位 |
| 带宽 | 材质常量不再每像素重复写入；只读一次表 |
| 代价 | 需要 `id → materialId` 映射、CPU 上传与版本管理、storage bindGroup；逐像素派生量仍需 GBuffer |
| 风险 | `id` 当前是拾取 id，不保证等于 materialId；动态实例 / per-object override 需用 materialInstanceId；逐像素 storage buffer 若替代 MRT 会变成大块带宽与同步风险，不建议 |

### 4.3 方向结论

**判断正确，但应表述为「B 为主、A 为备」**：

- 对 **per-material 常量**，方案 B 明确优于方案 A：零 attachment 增长、精度更好、扩展更稳、带宽更低。
- 对 **per-pixel 派生量**，方案 B 不能单独成立；必须保留最小逐像素通道，或退化为方案 A 的全量透传。
- 推荐 S5 采用 **B+**：`storage buffer + materialID` 管常量 + 最小 `lobePixel` GBuffer 管派生量；A3 仅在 ID 映射 / 参数表机制来不及或适配器不支持 storage 方案时作为回退。

---

## 5. 目标态 GBuffer 构造（按方案分列）

### 5.1 方案 A 附件表

| key | format | 字节 | 改动 |
| --- | --- | --- | --- |
| `color` | rgba16float | 8 | 不变 |
| `id` | r32uint | 4 | 不变 |
| `normal` | rgba16float | 8 | 不变（扰动后法线；几何法线另在 lobe 区） |
| `pbr` | rgba32uint | 16 | 位重编码：`.b.a` → `shadow`；`.a.a` → `lobeFlags` |
| **`lobe0`** | **rgba32uint** | **16** | **新增**：featureMask + 共享参数池 |
| **`lobe1`** | **rgba32uint** | **16** | **新增**：方向量 + 剩余 lobe 参数 |
| **合计** | | **68 B / 6 attachments** | |

`lobe0/lobe1` 槽位沿用原冻结表：`lobe0.x` = featureMask，`lobe0.y/z/w` + `lobe1.x/y/z/w` 分配 specular/ior、iridescence、clearcoat、sheen、anisotropy；方向量优先 octahedral 编码。MSAAinfo：`[id, normal, pbr, lobe0, lobe1]` = 60 B / 5 attachments。

### 5.2 方案 B 附件表（首选方向）

| key | format | 字节 | 改动 / 落地状态 |
| --- | --- | --- | --- |
| `color` | rgba16float | 8 | 不变 |
| `id` | r32uint | 4 | 不变，作为 `entityID → materialId` 查表键（S5-3 已接线） |
| `normal` | rgba16float | 8 | 不变 |
| `pbr` | rgba32uint | 16 | 位重编码：`.b.a` → `shadow`；`.a.a` → `lobeFlags`（S5-1 已落地） |
| **`lobePixel0`** | **`rgba32uint`（定稿）** | **16** | **新增**：仅逐像素派生量；S5-3 写默认值 0，S5-4 写真实值（§1.1.1） |
| **`lobePixel1`** | **`rgba32uint`（S5-6 D8 现行）** | **16** | **S5-5 为 r32float 存 NdotV；S5-6 扩为 rgba32uint，r/g=NdotV/strength 位模式、b/a=octahedral ta/tb**；非 §5.1 通用满配通道 |
| 合计 | | **68 B / 6 attachments**（S5-6 D8 现行） | 与 A3 预算相同但语义不同；§5.1 满配逐像素 lobe 通道仍未启用 |

storage buffer（非 color attachment，不计入 68B）：按 `materialId` 索引，存 §4.2 的 per-material 常量（`st_materialParams`，stride 96B）。GBuffer `id`(=`entityID`) 到 `materialId` 的映射由 CPU 表提供并通过 `@group(2) @binding(1) u_entityMaterialId` 上传，**不在 shader 里猜**（D5 / S5-3 已落地）。

### 5.3 写入 / 读取契约

- **方案 A**：几何 pass 写 `output.lobe0/lobe1`；defer 全屏 pass 新增 binding 9/10 读取 `sampleType:'uint'` 纹理。
- **方案 B**：几何 pass 只写 `lobePixel` 派生量；`DeferDrawCommandGenerator` 增加 storage buffer bindGroup，defer 全屏 pass 先由 `id` 查 `materialId`，再取材质常量 + `lobePixel`。
- **共有**：`pbr.a` 低 8bit 仍作 `lobeFlags` 快速开关；`binding 8` 已被相机 uniform 占用，新增 binding 须顺延；MSAAinfo 同步；全链路同步清单不变。

---

## 6. defer lobe 聚合契约

### 6.1 层序（参考 glTF-Sample-Renderer 1.1.0 `pbr.frag`）

```text
base = mix(dielectric, metal, metallic)
base = sheen + base * albedoSheenScaling
final = mix(base, clearcoat, clearcoatFactor * clearcoatFresnel)
final = emissive * (1 - clearcoatFactor * clearcoatFresnel) + final
```

- sheen 必须做能量削减；clearcoat 用 `mix` 覆盖而非相加。
- iridescence 在 Fresnel/F0 阶段接入；transmission 若未来接入，仍只削减 diffuse。
- `materialKind=0` 的 unlit 早退；AO / 阴影既有位置保持不变。
- 未启用 lobe 的数值路径必须与批次 2/3 一致（C5 退化契约）。

### 6.2 资源与门控

- `DeferDrawCommandGenerator` 必须接 group3(IBL)：SH / prefiltered / DFG / Charlie sheen LUT。
- sheen LUT 归属 group3；门控按 **feature bit**，不按贴图存在性。
- forward / defer 共用同一组 lobe 纯函数，defer 不另写一套公式；差异只在参数来源。

### 6.3 范围边界

聚合进 defer：base diffuse/specular、metal/dielectric、ior/specular、iridescence、anisotropy、clearcoat、sheen、emissive、unlit 早退。

暂不聚合：transmission、volume（继续走 `../transparent/README.md` 的透明链；volume 是否作为透射附属由 S4 透明阶段裁决，S5 前定稿）。

---

## 7. 实施顺序与门禁（S5）

> 下表是 §7 的五步骨架；S5 落地的六步顺序（含并入的非默认相机回写）以 [`../s5-deferRender/S5-工作方案.md`](../s5-deferRender/S5-工作方案.md) §3 为准。

| 步 | 内容 | 退出判据 |
| --- | --- | --- |
| 1 | shadow 合并（§3）：4 shader + 3 材质 fs + 契约单测 | 像素零变化，可独立提交 |
| 2 | 方案 A：新增 `lobe0/lobe1` target + 36→68B limit；方案 B：建 `id → materialId` 映射 + material storage buffer + 最小 `lobePixel` 通道 | 按选定方向完成资源与 RPD/targets 派生 |
| 3 | 几何 pass 写 lobe（§5.3） | forward 零漂移 |
| 4 | defer 全屏 pass 接 group3(IBL) + lobe BRDF + sheen IBL | lobe parity 通过 |
| 5 | 三模式回归（forward / defer / MSAA）+ 局部 GPU 基线 + `npm run ci` | 全绿；既有基线零改动 |

- 任何 `src/we` 改动提交前 `npm run ci`（含 e2e）；渲染结果变更按 `AGENTS.md` §三.3 **只对受影响用例局部出 GPU 基线**。
- gltfPbr 新 e2e 用例与 GPU 基线须先经用户人工复核 `examples/gltfPbr/`（`AGENTS.md` §三.5）。
- 涉及 S1 冻结契约（feature 位表、bindgroup 布局、像素容差、E4 边界、`materialKind` 3bit）的变更走 RFC 修订登记（`f2-review-record.md` §4 第 3 条）。
- S5 独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`；S2 不得并行改同一文件。

---

## 8. 缺陷登记（GBuffer / defer 相关）

| # | 缺陷 | 严重度 | 处置 | 状态 |
| --- | --- | --- | --- | --- |
| D-01 | deferRender 未纳入 gltfPbr 设计 | 阻断 | S5 defer 兼容补齐 + S2 契约预留 | ✅ S5-5 已消费 defer 聚合、S5-6 `npm run ci` 全绿、人工复核通过 |
| D-04 | `pbr` GBuffer 容量口径错误（实为 128bit 全满） | 阻断 | 逐位复核 + 容量核算 + 选项 A/B/C/D | ✅ 已复核 |
| D-05 | `acceptShadow` / `shadowKind` 各占 8bit 且零消费 | 中 | 合并为 1 字节 `shadow`（bit7=acceptShadow, bit6..4=shadowKind），`pbr.a` 低位改 `lobeFlags` | ✅ S5-1 已落地（像素零漂移，CI 全绿） |
| D-06 | `featureMask` defer 全屏不可读 | 阻断 | 方案 B：按 `entityID → materialId` 查 `st_materialParams.featureMask` | ✅ S5-3 资源链路 + S5-5 WGSL 消费均已落地；S5-6 `npm run ci` 全绿 |
| D-07 | `gltfPbrIblIntensity` 借 `pbr.transmission.z` 槽 | 中 | 登记公共量，建议独立槽 | ✅ S5-3 已落地（D4 裁决：`st_materialParams.iblIntensity` 独立 f32 字段） |
| D-08 | `volumeAtten` 无条件乘 `direct` | 中 | 裁决为透射附属或透传 3 参数 | ✅ S4 已裁定透射附属、不进 GBuffer（P-08 §6） |
| D-09 | iridescence / volume 厚度纹理链缺失 | 中 | 登记缺口，补齐后重登记透传项 | ⬜ S4/S9（原 S6，2026-12-10 三次重排后移为 S8，2026-12-16 四次重排后顺延为 S9） |
| D-10 | lobe 参数复用关系未系统化 | 低 | 共享 / 派生 / 独立对照（§2.3） | ✅ 已补 |
| D-11 | WebGPU 预算未前置 | 中 | 写清 32→128B 与 68B / 6 attachments | ✅ 已落地并逐步实测：S5-3 `maxColorAttachmentBytesPerSample` 36→52、S5-5 52→56（lobePixel1 r32float）、S5-6 D8 56→68（lobePixel1 扩为 rgba32uint），adapter 校验通过；browser 134 passed、既有 e2e 基线零改动，anisotropy / iridescence parity 9/9 |
| D-14 | GBuffer 编解码零回归保护 | 中 | 新增契约单测 | ✅ S5-1 已补（`gbufferEncoding.browser.test.ts`：真实 GPU 往返 / 默认 0x80 / 饱和 / 三材质 fs 与输出解包一致性） |
| D-15 | forward / defer shader 分裂 | 阻断 | S5 对齐 forward/forward+ | ✅ S5-6 已收口：机器门禁全绿、人工复核通过、既有基线零漂移、D8 两项已建 e2e / 局部基线 |
| D-18 | P-01/02/03 无契约回填 | 中 | 三个 plan 补「契约预留回填」小节 | ✅ 已补 |

透明路径相关缺陷 D-02 / D-12 / D-16 见 `../transparent/README.md`。

---

## 9. 裁决结论（2026-12-14 用户逐项拍板，已冻结）

> 六项均经用户「分析 + 说明 + 逐个选择」拍板，全部采纳推荐值；拍板结果与理由见 [`../s5-deferRender/S5-工作方案.md`](../s5-deferRender/S5-工作方案.md) §2（D1–D6）。下表记录结论，历史议题仅作追溯。

1. **主方向 = B+** ✅：`storage buffer + materialID` 管 per-material 常量 + 最小 `lobePixel` 管 per-pixel 派生量（§4.3）；A3 仅作不可解障碍时的回退。
2. **`volume` = 透射附属、不进 GBuffer** ✅：S4 收口已按 P-08 裁定，见 §2.2 / D-08；defer 不聚合。
3. 方案 A 回退时才需实测 `adapter.limits.maxColorAttachmentBytesPerSample` 是否 ≥68B；B+ 主路径无此阻塞。
4. B+ 下材质常量默认 **f32**（含 `iorF0` / `iridescence.thickness` / `rotation`），不受 8bit/f16 量化限制。
5. **`lobePixel0` = 1×`rgba32uint`** ✅：16 个固定 8bit 槽，满配再加 `lobePixel1`（同格式），方向量 octahedral；未启用写默认值。
6. **`gltfPbrIblIntensity` = material storage buffer 独立 f32 字段** ✅：不再借 `pbr.transmission.z` 槽。
7. **`id → materialId` 映射键 = `materialInstanceId`** ✅：由 draw 元数据 / CPU 表提供，支持 per-object override，不在 shader 猜。
8. **parity 口径 = 沿用 S3-5** ✅：HDR 探针逐通道 `≤ max(0.002, 0.005 × abs(S2))`，ID / pass 数 / 资源身份精确断言。

---

## 附录 A · 8 项扩展难度与覆盖率口径

8 项扩展难度分级（L/M/H）：

| 扩展 | 难度 | 主要改动面 | 返工风险 |
| --- | --- | --- | --- |
| `specular`（含 ior F0） | L | pure lobe + F0 组合 | 低 |
| `clearcoat` | L | 独立 GGX 层 + 层序 | 低 |
| `sheen` | M | Charlie LUT + IBL group3 + uniform 608→688 B | 中 |
| `iridescence` | M | 薄膜干涉 F0 + 厚度 nm 精度 | 中 |
| `anisotropy` | M | TANGENT / TBN 方向链 | 中 |
| `transmission` | H | 独立 BTDF + copy 链路 + 双 pass + 背景绑定 | 高 |
| `ior`（透明语义 eta / compat） | H | 依赖 transmission 链路存在 | 高 |
| `volume` | H | 强依赖 transmission；Beer-Lambert / 体积边界 | 高 |

覆盖率口径（O2 快照 2026-11-30）：8/14 ≈ 57%（材质类第一期）、8/16 = 50%、10/14 ≈ 71%（含批 A）、8/27 ≈ 30%（全部 KHR）；按已提交算 2/14 ≈ 14%，按已编码算约 21%。缺的 4 项为 `diffuse_transmission` / `dispersion` / `retroreflection` / `variants`。e2e 覆盖不足项按 `AGENTS.md` §三.5 先人工复核再局部出基线。
