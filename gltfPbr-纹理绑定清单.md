# WE3D · gltfPbr 渲染路径纹理绑定清单

> 生成日期：2026-12-07；2026-12-16 由 S6-4 校正扩展槽数（9→12）、源码行号与理论上限（19→22）。
> 范围：gltfPbr forward 路径下 FS 实际采样的**纹理**绑定（不含 uniform / storage / sampler）。
> 按 bindgroup 分组：group0=system / group1=entity / group2=material / group3=IBL。
> 每项给出：binding 号、WGSL 纹理声明字符串、GPUTextureFormat、用途、缺席 fallback。
> **权威清单**：feature → slot → 采样点 → IBL 组合的完整清单见 [S6-4-纹理链采样清单.md](design/design/WE3D-开发路线图-20261118/s6-gltfpbr-material-perf/S6-4-纹理链采样清单.md)；本文件只做 binding 视角速查，两者冲突时以 S6-4 为准。

---

## 采样纹理预算（P-03 教训）

WebGPU 默认 `maxSampledTexturesPerShaderStage = 16`，统计的是 pipeline layout 中 FRAGMENT 可见的 `texture` binding 数量（不含 sampler）。gltfPbr 全量绑定时：核心 5 + 透射背景 1 + 扩展 **12** + IBL 3 + 阴影 1 = **22**，超限触发 `CreatePipelineLayout` validation error。`GltfPBRMaterial.getEntriesOfBindGroupLayout()`（`GltfPBRMaterial.ts:762-773`）有运行时硬校验，超限直接抛错。

现行方案（P-03 D11）：**扩展纹理按需绑定**——只为材质实际加载的扩展槽声明/绑定纹理，缺席槽由 `GltfPBRMaterial._filterInactiveTextureBlocks()` 按 `//#ifTexture` 标记裁掉采样块。CompareSheen（无 sheen 贴图）实测材质纹理绑定从 15 降到 6。

---

## group(0) · system — 1 张纹理

WGSL 来源：`src/we/core/shaders/system/system.wgsl:23`。

| binding | WGSL 声明字符串                                                                 | GPUTextureFormat                                             | 用途                                                                                | fallback                                                 |
| ------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 3       | `@group(0) @binding(3) var u_shadowmap_depth_texture : texture_depth_2d_array;` | `depth32float`（`V_weShadowMapFormat`，`coreDefine.ts:130`） | 阴影深度图，cube 布局（right=0,left=1,up=2,down=3,back=4,front=5）；PCSS 采样可见度 | `lightsManager.ts:155-174` 必建 1 层 depth array，无缺席 |

---

## group(1) · entity — 无纹理

gltfPbr forward 路径的 group1 只有 uniform + storage buffer，**没有任何纹理绑定**。

---

## group(2) · material — 6 常驻 + 最多 12 按需

WGSL 声明由 `GltfPBRMaterial.getGroupAndBindingString()`（`GltfPBRMaterial.ts:871-894`）运行时注入，模板：

```ts
@group(2) @binding(${binding++}) var u_texture_${slot} : texture_2d<f32>;   // 核心槽
@group(2) @binding(12) var u_transmissionBackground : texture_2d<f32>;       // 透射背景
@group(2) @binding(${b}) var u_texture_${slot} : texture_2d<f32>;             // 按需扩展槽
```

### 3.1 核心 5 张（binding 2/4/6/8/10 固定，缺席仍绑定白纹理占位）

| binding | WGSL 变量                     | GPUTextureFormat（`gltfMaterials.ts:89-99`） | 通道 / 用途                               | fallback                          |
| ------- | ----------------------------- | -------------------------------------------- | ----------------------------------------- | --------------------------------- |
| 2       | `u_texture_baseColor`         | `rgba8unorm-srgb`                            | RGBA × baseColorFactor                    | 1×1 白纹理；feature bit0=0 不采样 |
| 4       | `u_texture_metallicRoughness` | `rgba8unorm`                                 | B=metallic、G=roughness                   | 同上；bit1=0                      |
| 6       | `u_texture_normal`            | `rgba8unorm`                                 | RGB 切线空间法线 × normal.scale，安全 TBN | 同上；bit2=0                      |
| 8       | `u_texture_occlusion`         | `rgba8unorm`                                 | R=AO × strength                           | 同上；bit3=0                      |
| 10      | `u_texture_emissive`          | `rgba8unorm-srgb`                            | RGB × emissiveFactor                      | 同上；bit4=0                      |

### 3.2 透射背景（binding 12 常驻）

| binding | WGSL 变量                  | 格式                                                   | 用途                                                                           | fallback                                                                                                                         |
| ------- | -------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 12      | `u_transmissionBackground` | 场景注入纹理（缺省回退 baseColor 白纹理 `rgba8unorm`） | 折射 UV 采样场景背景，与材质色 mix（`gltfPBR.fs.wgsl:342-355`，采样在 `:350`） | `transmissionBackground ?? fallback`；仅 `materialType=TT` 且 `viewport.zw>0` 时走；defer 空退避（`deferRender.fs.wgsl:85-101`） |

### 3.3 扩展 12 张（binding 14+ 按需连续分配，缺席不绑定/不声明）

`_activeExtraBindings()`（`GltfPBRMaterial.ts:649-657`）从 14 起，每槽占两个 binding（纹理 `b` + sampler `b+1`），下表只列纹理的 `b`。全激活时的 binding 号；实际只为本材质加载了纹理的槽分配（连续、紧凑）；`transmissionViewportBinding = 14 + 2 × activeExtraSlots.length`（`:700-702`）随激活数浮动。

| 全激活 binding | WGSL 变量                        | GPUTextureFormat（`gltfMaterials.ts:100-136`） | 通道 / 用途                           | 缺席时                                           |
| -------------- | -------------------------------- | ---------------------------------------------- | ------------------------------------- | ------------------------------------------------ |
| 14             | `u_texture_anisotropy`           | `rgba8unorm`                                   | RG×2−1 = 各向异性方向                 | 无声明/无绑定，采样块裁掉，`anisotropyDir=(1,0)` |
| 16             | `u_texture_specular`             | `rgba8unorm`                                   | A（线性）= specular 强度              | 不绑定，`specularA=1`                            |
| 18             | `u_texture_specularColor`        | `rgba8unorm-srgb`                              | RGB（sRGB→linear）= F0 染色           | 不绑定，`specularColorTex=(1,1,1)`               |
| 20             | `u_texture_transmission`         | `rgba8unorm`                                   | R = 逐像素透射强度                    | 不绑定，`transmissionTex=1`                      |
| 22             | `u_texture_clearcoat`            | `rgba8unorm`                                   | R = clearcoat 强度                    | 不绑定，仅用 factor                              |
| 24             | `u_texture_clearcoatRoughness`   | `rgba8unorm`                                   | G = 清漆粗糙度（独立 clamp[0,1]）     | 不绑定，仅用 factor                              |
| 26             | `u_texture_clearcoatNormal`      | `rgba8unorm`                                   | RGB 切线空间法线 × clearcoat.scale    | 不绑定，用几何法线                               |
| 28             | `u_texture_sheenColor`           | `rgba8unorm-srgb`                              | RGB（sRGB→linear）= sheen 颜色        | 不绑定，仅用 factor                              |
| 30             | `u_texture_sheenRoughness`       | `rgba8unorm`                                   | A（线性）= sheen 粗糙度               | 不绑定，仅用 factor                              |
| 32             | `u_texture_iridescence`          | `rgba8unorm`                                   | R（线性）= 逐像素 iridescence 强度    | 不绑定，仅用 factor                              |
| 34             | `u_texture_iridescenceThickness` | `rgba8unorm`                                   | G（线性）= 逐像素厚度，mix(min,max,G) | 不绑定，`thickness=pbr.iridescence.w`            |
| 36             | `u_texture_volumeThickness`      | `rgba8unorm`                                   | G（线性）= 逐像素体积厚度             | 不绑定，`thickness=pbr.volume.x`                 |

按需绑定三处共用同一映射：`getEntriesOfBindGroupLayout()`（`:758-818`）、`getEntriesOfBindGroup()`（`:840-869`）、`getGroupAndBindingString()`（`:871-894`）；采样块裁剪 `_filterInactiveTextureBlocks()`（`:659-693`）。

---

## group(3) · IBL — 3 张纹理

WGSL 来源：`src/we/core/shaders/graphic/bindgroup3/bindgroup.wgsl:4,6,9`（`gltfPBR.fs.wgsl:5` include，仅编译期声明）。
TS：`src/we/core/ibl/ibl.ts` —— 3 张纹理在**同一个** bindGroup 内，不存在重复绑定。

| binding | WGSL 声明字符串                                                     | GPUTextureFormat                              | 用途                                                                                        | 占位（未加载时）                                                       |
| ------- | ------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1       | `@group(3) @binding(1) var u_ibl_prefiltered  : texture_cube<f32>;` | `rg11b10ufloat`（`prefilteredCubemap.ts:26`） | GGX 预滤波环境反射（mip=roughness×mipCount）；P-03 起 sheen / clearcoat 环境复用此图（D10） | `_prefilteredCubeMap`：1×1×6 `rg11b10ufloat`（`ibl.ts:131-138`），全零 |
| 3       | `@group(3) @binding(3) var u_ibl_dfg_lut  : texture_2d<f32>;`       | `rgba32float`（`HDRTexture.ts:41` 默认）      | split-sum BRDF LUT：RG = envBRDF                                                            | `_brdfLUT`：1×1 `rgba32float`（`ibl.ts:119-129`），全零                |
| 5       | `@group(3) @binding(5) var u_ibl_sheen_lut : texture_2d<f32>;`      | `rgba32float`（同上）                         | Charlie sheen LUT：R=E(x) 做 albedo scaling 能量削减；B=IBL brdf                            | `_sheenLUT`：1×1 `rgba32float`（`ibl.ts:141-150`），全零               |

真实资源 URL：DFG = `getRuntimeAssetsConfig().iblDfgLutUrl`；sheen = `/IBL/sheen/charlie_lut.hdr`（P-03 新增）；prefiltered = `input.ibl.prefilteredCubeMap`。getter fallback（`ibl.ts:369-413`）：有真实资源用真实，否则用占位，保证布局稳定。

---

## 汇总

| group      | 纹理数             | 明细                                        |
| ---------- | ------------------ | ------------------------------------------- |
| 0 system   | 1                  | 阴影深度图 ×1                               |
| 1 entity   | 0                  | 无                                          |
| 2 material | 6 常驻 + 0~12 按需 | 核心 5 + 透射背景 1；扩展 12 按实际加载纹理 |
| 3 IBL      | 3                  | 预滤波 cubemap + DFG LUT + sheen LUT        |

最大配置 1 + 6 + 12 + 3 = **22** 张纹理（触发默认 16 上限，故 P-03 引入按需绑定；超限由 `GltfPBRMaterial.ts:769-773` 运行时抛错拦截）。

## 参考源码

| 主题               | 文件                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| group0 纹理声明    | `src/we/core/shaders/system/system.wgsl`                                                                   |
| group0 资源格式    | `src/we/core/base/coreDefine.ts`、`src/we/core/light/lightsManager.ts`                                     |
| group2 声明与绑定  | `src/we/core/material/gltfPbr/GltfPBRMaterial.ts`                                                          |
| group2 纹理格式    | `src/we/model/gltf/gltfMaterials.ts`                                                                       |
| 默认白纹理         | `src/we/core/texture/defaultTexture.ts`                                                                    |
| group3 声明        | `src/we/core/shaders/graphic/bindgroup3/bindgroup.wgsl`                                                    |
| group3 资源 / 格式 | `src/we/core/ibl/ibl.ts`、`src/we/core/texture/HDRTexture.ts`、`src/we/core/texture/prefilteredCubemap.ts` |
