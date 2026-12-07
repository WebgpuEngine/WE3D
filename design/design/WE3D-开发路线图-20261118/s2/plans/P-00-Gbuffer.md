# P-00 · GBuffer 设计与改造（deferRender / lobe 透传底座）

> **状态**：设计定稿（2026-12-07），待 S3 实施；**P-01~P-08 的前置项**。
> **归属**：S2 定契约（本文件），**实现归新 S3**（`../../s3/README.md`；S3 独占 `deferRender.fs.wgsl` / GBuffer 编码 / `DeferDrawCommandGenerator`，见 `../S2-工作方案.md` §三）。
> **关联**：`../契约预留方案-defer与lobeGBuffer.md`（容量复核 / 逐 lobe 透传清单 / 字段精度）、`../../gltfPbr架构增补方案-20261207.md`（总方案）、`../../透明三路径设计方案.md`（透明交接面）、`../../s1/rfc-03-lighting-and-shadow.md` §C4（`materialKind` 3bit 冻结）、`../../../gbuffer/gbuffer-design.md`（现状底座）、`../../../../src/we/core/gbuffers/base.ts`。

---

## 1. 现状：已落地的 GBuffer 构造

### 1.1 附件构成（`src/we/core/gbuffers/base.ts:63-131, 271-308`）

| render pass | getter | 附件 | 字节 |
| --- | --- | --- | --- |
| forward / defer | `getColorAttachmentTargetsOfForward()` | `color` rgba16float(8) + `id` r32uint(4) + `normal` rgba16float(8) + `pbr` rgba32uint(16) | **36 B / 4 attachments** |
| MSAAinfo | `getColorAttachmentTargetsOfMSAAinfo()` | `id` + `normal` + `pbr` | 28 B / 3 |
| MSAA | `getColorAttachmentTargetsOfMSAA()` | `color`（sampleCount=4） | 8 B/样本 |
| blend / transparent | `getColorAttachmentTargetsOfBlend()` | `color` | 8 B |

`depth` 为 `depth32float` 的 depthStencil，**不计入** `maxColorAttachmentBytesPerSample`（`scene.ts:154-159`）。

### 1.2 `pbr` 现状位表（改造前）

`src/we/core/shaders/gbuffers/replace_gbuffer_output.fs.wgsl:15-19` 用 `encode_vec3f_and_u8_to_u32(rgb, u8)` = `(r<<24)|(g<<16)|(b<<8)|a`（`encodeAndDecode.wgsl:3-12`）：

| 分量 | bit31..24 | bit23..16 | bit15..8 | bit7..0 |
| --- | --- | --- | --- | --- |
| `pbr.r` | roughness | metallic | ao | **materialKind**（3bit 有效，0=unlit / 1=PBR / 2=Phong） |
| `pbr.g` | albedo.r | albedo.g | albedo.b | acceptlight（0/1，零消费） |
| `pbr.b` | emissiveRGB.r | emissiveRGB.g | emissiveRGB.b | **acceptShadow**（0/1，零消费） |
| `pbr.a` | emissiveIntensity.r | emissiveIntensity.g | emissiveIntensity.b | **shadowKind**（3bit，零消费） |

- 默认值：`commonGBufferValue.wgsl:24-27` `acceptShadow=1 / shadowKind=0 / acceptlight=1 / materialKind=0`。
- 显式赋值仅 3 处：`PBR.fs.wgsl:238-241`（kind=1）、`phongcolor.fs.wgsl:92-95`（kind=2）、`gltfPBR.fs.wgsl:582-586`（kind=select(1,0,unlit)）。
- **零消费确认**：`deferRender.fs.wgsl:82/89` 解包 `acceptShadow` / `shadowKind`，但 `calcLightAndShadow()` 的形参与调用（`:125-139, 165-177`）均**不含**二者；旧打包路径 `:93-98` 整段注释。测试层 `**/*.test.ts` 对 pbr 编码/标志位 **0 断言**（无回归保护）。

### 1.3 已完成的历史改造（`../../../gbuffer/gbuffer-design.md`）

1. `worldPosition` / 独立 `RMAO` / `albedo` / `emissiveIntensity` 四个附件**注释弃用**（`base.ts:101-120`），合并进 `pbr` 的 4 个 u32。
2. `normal` 从 `rgb10a2unorm` 改为 `rgba16float`：UNORM 会 clamp 掉负法线分量（`normal-buffer-format.md`）。
3. `maxColorAttachmentBytesPerSample` 申请值从默认 32 改为 **36**（`scene.ts:154-164`），回归 forward / defer / MSAA 三种模式。
4. GBuffer 生成 / RPD / targets 分派统一由 `V_*GBufferNames` 派生（`GBuffers.ts:134-177, 209-232`、`DrawCommandGenerator.ts:583-593`）。

---

## 2. 改造 A：合并 `acceptShadow` + `shadowKind`，腾出一个 8bit

### 2.1 新位表

| 分量 | bit31..24 | bit23..16 | bit15..8 | bit7..0 |
| --- | --- | --- | --- | --- |
| `pbr.r` | roughness | metallic | ao | materialKind（**不动**） |
| `pbr.g` | albedo.r | albedo.g | albedo.b | acceptlight（**不动**） |
| **`pbr.b`** | emissiveRGB.r | emissiveRGB.g | emissiveRGB.b | **`shadow`**（合并字段） |
| **`pbr.a`** | emissiveIntensity.r | emissiveIntensity.g | emissiveIntensity.b | **`lobeFlags`**（新，供 lobe 透传） |

`shadow` 字节内部：

```text
bit7      = acceptShadow  (1bit)
bit6..4   = shadowKind    (3bit)
bit3..0   = 保留 0        (4bit，sub-kind / 阴影强度预留)

打包: shadow = ((acceptShadow & 1u) << 7u) | ((shadowKind & 7u) << 4u)
解包: acceptShadow = (p >> 7u) & 1u;  shadowKind = (p >> 4u) & 7u
默认值: acceptShadow=1, shadowKind=0 → shadow = 0x80 (128u)
```

> 不得直接复用 `encodeLightAndShadowFromU8x4ToU8bit`（`encodeAndDecode.wgsl:228-242`）——该函数把 `materialKind` / `acceptlight` 一并编进同一字节，会与现行 `pbr.r` / `pbr.g` 落位产生二义。**只使用上面的 a+s 专用表达式**。

### 2.2 全链路改动清单（4 个 shader 必改，3 个材质 fs 清理）

| # | 文件 | 改动 |
| --- | --- | --- |
| 1 | `shaders/gbuffers/commonGBufferValue.wgsl:24-25` | 新增 `var shadow:u32 = 128u;`；保留 `acceptShadow`/`shadowKind` 供材质赋值，或二者合一后改所有赋值点 |
| 2 | `shaders/gbuffers/replace_gbuffer_output.fs.wgsl:17-19` | `.b` 第二实参 `acceptShadow` → `shadow`；`.a` 第二实参 `shadowKind` → `lobeFlags` |
| 3 | `shaders/gbuffers/replace_MSAAinfo_gbuffer_output.fs.wgsl:12-14` | 同上两行同步（MSAAinfo 也写 pbr，编码必须一致） |
| 4 | `shaders/defer/deferRender.fs.wgsl:82, 89` | `.b` 解包为 `shadow` 并拆出 `acceptShadow`/`shadowKind`；`.a` 改名 `lobeFlags`（S3 消费前可不读） |
| 5 | `shaders/function/encodeAndDecode.wgsl` | 新增 `encodeShadowToU8bit()` / `decodeShadowFromU8bit()`；旧 7 组保留并注记「新 pbr 布局不再使用」 |
| 6 | `material/PBR/PBR.fs.wgsl:238-243`、`material/phong/phongcolor.fs.wgsl:92-97`、`material/gltfPBR/gltfPBR.fs.wgsl:582-587` | 各增/改 `shadow = ...` 赋值；清理死代码 `defer_4xU8InF16 = encodeLightAndShadow...` |
| 7 | 新增 GBuffer 编解码契约单测（S3） | `shadow=0x80 → acceptShadow=1,shadowKind=0`；`pbr.a` 低 8bit 可恢复 `lobeFlags` |

**风险与判定**：`acceptShadow`/`shadowKind` 在 defer 端零消费，本次改造**像素零变化**；`materialKind`（`pbr.r` 低 8bit）是真消费字段（`deferRender.fs.wgsl:141/144/201/239/264/269`），**位置绝不可动**。`rgba32uint` / `vec4u` / `sampleType:'uint'` / attachment 格式 / 字节预算全部不变 → **不触发 WebGPU validation error，pipeline layout 与 bindGroupLayout 无需改动**。

---

## 3. 改造 B：8 个 lobe 的透传设计

### 3.1 总判定（按用户决策「透明永远 forward 叠加、不进 GBuffer」）

| lobe | 是否透传 | 透传参数（共享后） |
| --- | --- | --- |
| `specular` + `ior` | **必须** | `specularWeight`(= factor × specTex.a，兼作 f90 与 IBL split-sum 权重)、`f0Base`(= iorF0 × colorFactor × colorTex.rgb)、`iorF0`、`compat` |
| `iridescence` | **必须** | `factor` / `iridescenceIor` / `thicknessMin` / `thicknessMax`（**nm，8bit 不足，需 f16 或 10bit**；厚度纹理当前未消费，固定 `mix(min,max,0.5)`） |
| `anisotropy` | **必须** | `strength` / `rotation`(弧度)、`anisotropyDir`(vec2 有符号)、**tangent + bitangent**(世界空间)、**geometricNormal** |
| `clearcoat` | **必须** | `ccFactor`、`ccRoughness`、**`ccNormal`**（独立第二张法线贴图结果）；`ccF0` 复用 `iorF0` |
| `sheen` | **必须** | `sheenColor`(vec3)、`sheenRoughness`、`sheenFlags`；法线复用 GBuffer `normal`（sheen 无独立法线） |
| `transmission` | **本体不进** | 仅 `applyTransmission=true`（blend/transmission）生效（`gltfPBR.fs.wgsl:286, 623, 648-668`）；factor / tex / eta / 背景采样全在 transparent pass（见 `../../透明三路径设计方案.md`） |
| `volume` | **待裁决** | 当前 `gltfPBR.fs.wgsl:400` 把 `volumeAtten` 无条件乘 `direct`，forward 不透明也生效（规范偏离）。① 修为透射附属 → **不进**；② 保持行为 → 透传 `thickness` / `attenuationDistance` / `attenuationColor` |
| 公共 | **必须** | `featureMask`（64bit，8 个 lobe 在 bit19–26；defer 全屏无 uniform，须逐像素透传低 32 位）、`gltfPbrIblIntensity`（现借 `pbr.transmission.z` 槽，影响所有 lobe IBL，S3 接 IBL 时须独立槽） |

### 3.2 复用关系（减少槽位的关键）

| 共享参数 | 被谁复用 | 证据 |
| --- | --- | --- |
| `iorF0` / `ior` / `compat` | specular F0 + clearcoat `ccF0` + transmission `eta` | `gltfPBR.fs.wgsl:191, 208, 653-655` |
| `specularWeight` | 同时是 `f90` 和 IBL split-sum 权重 | `lobe_specular.wgsl:25`、`gltfPBR.fs.wgsl:354-359` |
| `volumeAttenuation` 三参数 | 不透明 direct 衰减与透射背景衰减同公式 | `gltfPBR.fs.wgsl:383-387, 400, 663-665` |
| `featureMask` | 8 个 lobe 共用**一个**位图 | `variantKey.ts:26-33` |
| GBuffer `normal` / `roughness` / `metallic` / `ao` / `albedo` / `emissive` | 所有 lobe 的基础层 | 已在 `pbr` target 中 |

**可 defer 侧重算、不占槽**：`alphaT/alphaB`（由 roughness + strength 派生，`lobe_anisotropy.wgsl:21-25`）、`f90`、`max3(sheenColor)`、`ccWeight`、UV 变换矩阵、iridescence 对 F0 的调制。

**必须独立占槽、不可复用**：`ccNormal`（独立法线贴图）、`anisotropyDir` + `tangent/bitangent` + `geometricNormal`（GBuffer `normal` 已被基础法线贴图扰动，anisotropy frame 用几何法线）、`sheenColor/sheenRoughness`、`iridescence` 4 个 nm 标量、`ccFactor/ccRoughness` 采样后结果。

### 3.3 8 类纹理须在几何 pass 采样完再透传结果

`specular.a`、`specularColor.rgb`、`clearcoat.r/g/normal`、`sheenColor.rgb`、`sheenRoughness.a`、`anisotropy.rg` —— UV 变换只决定采样地址，**不需透传**；透传的是与 factor 相乘后的世界空间结果。

### 3.4 IBL 追加的 sheen（S3 接入时必做）

- sheen IBL 依赖 Charlie LUT（group3 binding5/6，`public/IBL/sheen/charlie_lut.hdr`）与 prefiltered env；当前 defer 全屏 pass 的 pipeline layout **只有 group0 + group1**（`DeferDrawCommandGenerator.ts:204-207`），**无 group3**（`P-03-sheen.md` §12.1/§12.2）。
- S3 必须：① 给 `DeferDrawCommandGenerator` 增加 group3(IBL) bindGroup 与 layout；② 在 `deferRender.fs.wgsl` 按透传的 `sheenColor/sheenRoughness` + `sheenFlags` 接 Charlie LUT + `lambdaSheen` + `E(x)` 能量削减；③ 门控按 **feature bit**（不是贴图存在性，P-03 §12.1 风险 4）。
- 追加来源：`u_ibl_sheen_lut` R/B 通道 + `u_ibl_prefiltered`（`gltfPBR.fs.wgsl:197-199, 365-380`）。

### 3.5 数据结论

§2.1 的「27–30 标量」为含透明 lobe 的上界；按本节复用 + 裁剪后，**不透明 lobe 实际约 20–24 标量 + featureMask**，其中方向量占比大。

---

## 4. 改造 C：WebGPU 限制与预算

| 限制 | 规范 / 实现口径 | 本项目 |
| --- | --- | --- |
| `maxColorAttachments` | **最大数量 8**（规范默认 8） | 现用 4（forward/defer）；新增 2 张后为 6，**不超限** |
| `maxColorAttachmentBytesPerSample` | 规范默认 **32B**；**可申请更大，上限 128B**（须以 `adapter.limits` 实测，超限触发 validation error） | 现申请 **36B**（`scene.ts:154-164`）；新增 2 张 `rgba32uint` 后为 **68B**，在 128B 上限内 |

**预算推演**（`depth32float` 不计入）：

| 方案 | 新增 | forward/defer | MSAAinfo | attachments |
| --- | --- | --- | --- | --- |
| 现状 | — | 36 B | 28 B | 4 / 3 |
| 1 × `rgba32uint` lobe | +16 B | 52 B | 44 B | 5 / 4 |
| **2 × `rgba32uint` lobe（本方案）** | **+32 B** | **68 B** | **60 B** | **6 / 5** |
| 2 × `rgba32uint` + 1 × `rgba16float` | +40 B | 76 B | 68 B | 7 / 6 |

> 68B / 76B 均 < 128B 可申请上限；但**必须先实测 `adapter.limits.maxColorAttachmentBytesPerSample`**（`scene.ts:473-479` 会先校验），不支持则回退到「按 `id` 查 per-material 参数表」（`契约预留方案` §2.2 选项 D）。

---

## 5. 新 GBuffer 构造（目标态）

### 5.1 附件表

| key | format | 字节 | 改动 |
| --- | --- | --- | --- |
| `color` | rgba16float | 8 | 不变 |
| `id` | r32uint | 4 | 不变（可作 per-material 查表索引） |
| `normal` | rgba16float | 8 | 不变（存扰动后法线；几何法线另在 lobe 区） |
| `pbr` | rgba32uint | 16 | **位重编码**：`.b.a` → `shadow`；`.a.a` → `lobeFlags` |
| **`lobe0`** | **`rgba32uint`** | **16** | **新增**：featureMask + 共享参数池 |
| **`lobe1`** | **`rgba32uint`** | **16** | **新增**：方向量 + 剩余 lobe 参数 |
| **合计** | | **68 B / 6 attachments** | |

MSAAinfo：`[id, normal, pbr, lobe0, lobe1]` = 60 B / 5 attachments。MSAA 主 pass / blend / toneMapping 不变。

### 5.2 `lobe0` / `lobe1` 槽位分配（每 u32 = 4 × 8bit 槽；需高精度的量用 2 槽拼 f16 或归一化）

| 目标 | 槽位 | 内容 |
| --- | --- | --- |
| `featureMask` | `lobe0.x`（完整 u32） | bit0–31（含 lobe 19–26、unlit 18）；bit47 在高 32 位，当前 8 项不涉及 |
| specular/ior | `lobe0.y` 4 槽 | `specularWeight`(8) / `iorF0`(8 或 f16 占 2 槽) / `f0Base.rgb`(3×8) |
| iridescence | `lobe0.z` + `lobe0.w` 部分 | `factor` / `iridescenceIor` / `thicknessMin` / `thicknessMax`（**nm 须 f16 或 10bit**） |
| clearcoat | `lobe0.w` + `lobe1.x` | `ccFactor` / `ccRoughness` / `ccNormal`(octahedral 编码 2×8) |
| sheen | `lobe1.y` | `sheenColor.rgb`(3×8) / `sheenRoughness`(8)；`sheenFlags` 可由 feature bit 替代 |
| anisotropy | `lobe1.z` + `lobe1.w` | `strength` / `rotation`(f16) / `anisotropyDir`(2×8 有符号) / `tangent`+`bitangent`(octahedral) / `geometricNormal`(octahedral) |
| `pbr.a` 低 8bit | `lobeFlags` | lobe 组快速开关 / `featureMask` 低 8 位镜像（便于全屏 pass 早退） |

> 方向量优先用 octahedral 编码压到 2×8bit；若精度不足再升 f16。具体槽位可在 S3 实测后微调，但**字段清单与精度要求按 §3 冻结**，不得边写边改。

### 5.3 写入 / 读取契约

- **写入**：几何 pass FS 在 `#renderMode defer / MsaaInfo` 分支把 §3.1 的透传参数写入 `output.lobe0` / `output.lobe1`；与 `forward` 分支调用同一 `gltfPbrLight()` 的参数来源保持一致（`gltfPBR.fs.wgsl:619-634`）。
- **读取**：`deferRender.fs.wgsl` 通过 `DeferDrawCommandGenerator` 新增 binding（**binding 8 已被相机 uniform 占用，须顺延到 9/10 或重排**）采样 `lobe0/lobe1`，`sampleType:'uint'`；`calcLightAndShadow()` 按 `featureMask` 门控消费 lobe。
- **全链路同步清单**：`gbuffers/base.ts:19-36, 63-131, 271-308`、`scene.ts:152-164, 473-491`、`GBuffers.ts:134-177, 209-217, 289-307`、`DrawCommandGenerator.ts:583-593`、`st_gbuffer.fs.wgsl:3-13`、`st_MSAAinfo_gbuffer.fs.wgsl:3-10`、`replace_*_gbuffer_output.fs.wgsl`、`commonGBufferValue.wgsl`、`encodeAndDecode.wgsl`、`deferRender.fs.wgsl:14-24, 54-58, 125-139`、`DeferDrawCommandGenerator.ts:108-118, 176-183`、`design/gbuffer/gbuffer-design.md`、`design/scene/scene-configuration.md`。

---

## 6. 实施顺序与门禁

| 步 | 内容 | 归属 |
| --- | --- | --- |
| 0 | 本文档定稿 + 挂接 S2 工作方案 / 索引 / 主 RFC | S2（文档级，本次） |
| A | shadow 合并（§2）：4 shader + 3 材质 fs + 契约单测；**像素零变化**，可独立提交 | S3 |
| B | 新增 `lobe0/lobe1` target + 36→68B limit + RPD/targets 派生 | S3 |
| C | 几何 pass 写 lobe（§5.3），forward 零漂移 | S3 |
| D | defer 全屏 pass 接 group3(IBL) + lobe BRDF + sheen IBL | S3 |
| E | 三模式回归（forward / defer / MSAA）+ 局部 GPU 基线 + `npm run ci` | S3 |

- 门禁：任何 `src/we` 改动提交前 `npm run ci`（含 e2e）；渲染结果变更按 `AGENTS.md` §三.3 **只对受影响用例局部出 GPU 基线**，既有基线零改动。
- gltfPbr 新 e2e 用例与 GPU 基线须先经用户人工复核 `examples/gltfPbr/`（`AGENTS.md` §三.5）。
- `materialKind` 3bit 语义是 S1 冻结契约（RFC-03 C4）；本次不动，如需变更走 RFC 修订登记。

---

## 7. 待确认

1. `volume` 规范裁决（透射附属 → 不进 / 保持行为 → 透传 3 参数）。
2. `adapter.limits.maxColorAttachmentBytesPerSample` 实测是否 ≥ 68B；否则回退选项 D（按 `id` 查表）。
3. lobe 参数槽位分配（§5.2）中 `iorF0` / `iridescence.thickness` / `rotation` 用 8bit+归一化还是 f16。
4. 方向量 octahedral 编码精度（8bit 是否够）与 `geometricNormal` 是否透传（若不传接受近似）。
5. `gltfPbrIblIntensity` 是否从 `pbr.transmission.z` 借槽改为独立字段。
