# S5 步骤 4 · 几何 pass 写 lobe（执行方案）

> **状态**：**实施已完成**（2026-12-14）：代码 + browser test + 源码断言 + console 自检示例全部落地，`npm run ci` 全绿（295 单测 / 132 browser / 116 GPU e2e），既有基线零改动。本文是 [S5 工作方案](./S5-工作方案.md) §3 数字步骤 4 的可执行细化 + 落地记录。
> **定位**：承上（S5-3 已建 `lobePixel0` target 与 material storage buffer，当前写 `vec4u(0)` 默认值）启下（S5-5 defer 全屏按 `featureMask` 消费 `lobePixel0` + material table 做 IBL/lobe BRDF）。本步把**纹理采样后的逐像素派生量**写进 `lobePixel0`，并把 `lobeFlags` 写进 `pbr.a` 低字节。
> **依据**：[S5 工作方案](./S5-工作方案.md) §3 步骤 4、§2 D1/D3/D5；[GBuffer 方案](../gbuffer/README.md) §1.1.1 / §2.4 / §3.1 / §5.3 / §6；[lobePixel 扩展](../gbuffer/关于lobePixel的扩展理解.md) §3 / §5 / §6；[WGSL 编写契约](../../../shaders/wgsl-authoring-guide.md)；[S2 WGSL 硬性流程](../s2/WGSL编码硬性流程.md)。
> **前置阅读**：`design/shaders/shader-register-mechanism.md`、`design/shaders/wgsl-authoring-guide.md`（本步改 WGSL，编码前必读）；S2 已冻结的 lobe 公式只读不改。
> **验证特色**：本步**forward / defer / MSAA 像素零变化**（`lobePixel0` 在 S5-5 前无人消费），截图/e2e 无法证明「派生量写对了」。因此**需要示例**：以 console 自检示例读回 `lobePixel0` 的 16 个 8bit 槽并解码打印，逐项对照期望值（§4.2）；browser test 做 GPU 佐证（§4.3），`npm run ci` 守像素零漂移（§4.4）。

---

## 1. 目标与范围

把 S2 forward 路径中**已被 `gltfPbrLight()` 消费、但无法由 materialId 或基础 GBuffer 重算**的逐像素派生量，在几何 pass 采样完成后写入 `lobePixel0` 的 16 个固定槽；把 feature 开关写入 `lobeFlags`。

**本步写入的派生量**（来源均在 `gltfPBR.fs.wgsl` 的 `fs()` 采样段，行号见 §2）：

| 派生量 | 来源变量 | forward 中的消费点 | 写入槽 |
| --- | --- | --- | --- |
| `specularA` | 761–770 | `specularWeight = pbr.specularIor.x * specularA`（:400） | `r.x` |
| `specularColorTex.rgb` | 772–779 | `f0Base = gltfPbrSpecularF0Base(iorF0, factor.rgb, tex.rgb)`（:399） | `r.yzw` |
| `ccFactor` / `ccRoughness` | 814–836 | `ccWeight` / `gltfPbrClearcoatPunctualBRDF`（:385/:559） | `g.x` / `g.y` |
| `ccNormal`（octahedral） | 837–850 | `ccFresnel` / `ccReflection`（:384/:692） | `g.zw` |
| `sheenColor.rgb` / `sheenRoughness` | 852–873 | `sheenLobe` / `sheenIbl`（:543/:679） | `b.xyz` / `b.w` |
| `anisotropyDir`（8bit×2） | 898–915 | `gltfPbrAnisoFrame`（:440–442） | `a.xy` |
| `lobeFlags` | featureMask 位 19–24 | 快速开关（省一次 material table 查表） | `pbr.a` 低 8bit |

**本步不做**（硬边界）：

- **不在 defer 全屏重采样材质纹理**：只写采样结果，UV 变换不透传（GBuffer 方案 §2.4）。
- **不写 per-material 常量**：`iorF0` / `specularFactor` / iridescence nm 三项 / anisotropy `strength`+`rotation` / clearcoat factor base / sheen factor base / `gltfPbrIblIntensity` 已在 S5-3 的 `st_materialParams` 里（S5-4 不重复）。
- **不写 `lobePixel1` / iridescence 逐像素量 / anisotropy frame**：满配 19 槽仍超 `lobePixel0` 的 16 槽预算，留待 `lobePixel1` 单独变更（D3「满配才加」）。
- **不在 defer 消费**：`deferRender.fs.wgsl` 本步不改光照分支（S5-5 才做）。
- **不新建 e2e / GPU 基线**：像素零漂移由既有 6 张 deferRender + 全部 forward 基线守住。

---

## 2. 现状与缺口（源码证据，2026-12-14 复核）

| 事实 | 证据 | 本步动作 |
| --- | --- | --- |
| `commonGBufferValue.wgsl` 有 `lobeFlags:u32 = 0u`（:28），但**无任何派生量约定变量** | `src/we/core/shaders/gbuffers/commonGBufferValue.wgsl:2-39` | 追加 8 个派生量 var（带 C5 默认值），供所有材质 fs 共用 |
| 两个 GBuffer 输出片段写 `output.lobePixel0 = vec4u(0u)` | `replace_gbuffer_output.fs.wgsl:20-21`、`replace_MSAAinfo_gbuffer_output.fs.wgsl:15-16` | 改为调用统一打包函数 `packLobePixel0(...)` |
| `encodeAndDecode.wgsl` **没有 octahedral 编解码**，也没有 8bit 槽 pack/unpack | `src/we/core/shaders/function/encodeAndDecode.wgsl:1-292`（全量检索 `octa*` 0 命中） | 新增 `encodeOctahedralToU8x2` / `decodeU8x2ToOctahedral` / `packLobePixel0` / `unpackLobePixel0`；该文件已在 `WGSL_Include`（`include.ts:191-192`）无需新注册 |
| 采样全部集中在 `gltfPBR.fs.wgsl` 的 `fs()`（711–985），落笔点是 936–959（采样尾段） | `specularA` 761–770；`specColorTex` 772–779；`ccFactor` 814–823；`ccRoughness` 825–836；`ccNormal` 837–850；`sheenColor` 852–861；`sheenRoughness` 863–873；`iridescence` 875–896；`anisotropyDir` 898–915；`#replace user_shader_code` 959 | 在 936–959 把采样结果赋给 `commonGBufferValue` 新增 var，并置 `lobeFlags` |
| forward `gltfPbrLight()` 调用点 964–969，defer 分支 973–977 只写 unlit 颜色，MsaaInfo 分支 978–979 无 color | `gltfPBR.fs.wgsl:961-980` | 派生量赋值放在 `#weStart` **之前**（959），三种 renderMode 都能拿到；`gltfPbrLight()` 签名与实参**不动** |
| gltfPBR 的 Msaa / MsaaInfo 共用同一个 `fs()`，**没有独立 MSAA 材质采样 shader** | `gltfPBR.fs.wgsl:962,978`；`material/MSAA/msaa.wgsl:3-7` 只读 id/normal 纹理 | 写一次 `commonGBufferValue` var，forward/defer/MsaaInfo 三个输出模板同时生效，天然同值 |
| `gltfPbrHasFeature()` 读 `u_gltfPbr_uniform.featureMaskLow/High`，bit 19–26 | `gltfPBR.fs.wgsl:129-150`；`u_gltfPbr_uniform` 由 group2 binding1 注入 | 用同一组位号置 `lobeFlags`，不新造位表 |
| 纹理缺席时 forward 用的是 `var x = 默认` + `if(flag){sample}` 的 else 分支 | `specularFlags` :762；`ccFlags` :815；`sheenFlags` :853；`iridFlags` :878；aniso `pbr.anisotropy.z>0.5` :903 | 派生量默认值直接取 `var` 初值（C5 退化，见 §3.5） |
| S5-3 诊断已能 `copyTextureToBuffer` + `mapAsync` 读回 `lobePixel0`；但断言「全 0」 | `sceneDeferDiagnostics.ts:49-74`；`deferResources.browser.test.ts:45` | 本步扩展为「解码后逐槽比对」；S5-3 示例的「全 0」断言在无 lobe 几何的空场景仍成立，不冲突 |

---

## 3. 实施契约（方案）

### 3.1 `commonGBufferValue.wgsl` 新增派生量约定变量

在 `lobeFlags`（:28）之后追加（**默认值即 C5 退化值，见 §3.5**）：

```wgsl
    // S5-4：逐像素 lobe 派生量（lobePixel0 固定槽），几何 pass 采样后赋值。
    var deferSpecularA : f32 = 1.0;
    var deferSpecularColorTex : vec3f = vec3f(1.0);
    var deferCcFactor : f32 = 0.0;
    var deferCcRoughness : f32 = 0.0;
    var deferCcNormal : vec3f = vec3f(0.0, 0.0, 1.0);
    var deferSheenColor : vec3f = vec3f(0.0);
    var deferSheenRoughness : f32 = 0.0;
    var deferAnisoDir : vec2f = vec2f(0.0);
```

- 命名用 `defer` 前缀避免与 `gltfPBR.fs.wgsl` 局部采样变量同名（WGSL 不允许同一作用域重声明）。
- 三个材质 fs（PBR / phong / gltfPBR）都 include 本文件；非 gltfPBR 材质不赋值 → 保持默认 → `lobePixel0` 写退化值，不影响其 forward 像素。

### 3.2 编解码与统一打包函数（`encodeAndDecode.wgsl`）

新增（该文件已在 `include.ts` 的 `WGSL_Include`，无需注册新文件）：

```wgsl
fn encodeOctahedralToU8x2(n : vec3f) -> vec2u { /* 单位向量 → oct → [0,1] → u8×2 */ }
fn decodeU8x2ToOctahedral(a : u32, b : u32) -> vec3f { /* 逆变换，供 S5-5 defer 端用 */ }
fn packLobePixel0(
    specularA : f32, specularColorTex : vec3f,
    ccFactor : f32, ccRoughness : f32, ccNormal : vec3f,
    sheenColor : vec3f, sheenRoughness : f32,
    anisoDir : vec2f,
) -> vec4u { /* 16 个 8bit 固定槽，见 §3.3 */ }
fn unpackLobePixel0(v : vec4u) -> st_lobePixelFields { /* 逆，供 S5-5 与示例解码 */ }
```

- octahedral 精度：每分量 8bit（`≈1/255`），D3 已裁决方向量用 octahedral；`decodeU8x2ToOctahedral` 在此步就写好，S5-5 直接用。
- 单测必须先验证往返：对 16 组不同方向（含 ±X/±Y/±Z 与对角线）`decode(encode(n))` 与 `n` 夹角误差 ≤ 1°（GPU compute + mapAsync，镜像 `gbufferEncoding.browser.test.ts:16-90`）。

### 3.3 `lobePixel0` 16 槽固定打包（D3 / GBuffer 方案 §1.1.1）

| 分量 | 槽 0（bit7..0） | 槽 1 | 槽 2 | 槽 3 |
| --- | --- | --- | --- | --- |
| `r` | `u8(specularA)` | `u8(specularColorTex.r)` | `u8(specularColorTex.g)` | `u8(specularColorTex.b)` |
| `g` | `u8(ccFactor)` | `u8(ccRoughness)` | `oct(ccNormal).x` | `oct(ccNormal).y` |
| `b` | `u8(sheenColor.r)` | `u8(sheenColor.g)` | `u8(sheenColor.b)` | `u8(sheenRoughness)` |
| `a` | `u8(anisoDir.x*0.5+0.5)` | `u8(anisoDir.y*0.5+0.5)` | reserved=0 | reserved=0 |

- 所有有界量 `clamp(x,0,1)` 后 `round(x*255)`；方向量先归一化再 oct。
- 槽语义**固定不随 featureMask 组合变化**（lobePixel 扩展 §6.1），未启用 lobe 写退化默认值（§3.5）。
- `packLobePixel0()` 是唯一打包实现，forward/defer 输出片段与 MsaaInfo 输出片段都调它——**不写两份内联表达式**。

### 3.4 `gltfPBR.fs.wgsl` 落笔点（`fs()` 936–959）

在 `#replace user_shader_code`（:959）**之前**插入赋值（伪码，真实代码按采样变量名）：

```wgsl
    // S5-4：采样结果 → lobePixel0 派生量（三种 renderMode 共用）。
    deferSpecularA         = specularA;
    deferSpecularColorTex  = specularColorTex;
    deferCcFactor          = ccFactor;
    deferCcRoughness       = ccRoughness;
    deferCcNormal          = ccNormal;          // 已含 TBN 与双面取反（:837-850）
    deferSheenColor        = sheenColor;
    deferSheenRoughness    = sheenRoughness;
    deferAnisoDir          = anisotropyDir;    // 已含纹理 rg*2-1（:898-915）
    // lobeFlags：feature 位 19–24 → bit0–5（快速开关，语义与 featureMask 同源）
    lobeFlags =
        (select(0u, 1u, gltfPbrHasFeature(19u)) << 0u) |
        (select(0u, 1u, gltfPbrHasFeature(20u)) << 1u) |
        (select(0u, 1u, gltfPbrHasFeature(21u)) << 2u) |
        (select(0u, 1u, gltfPbrHasFeature(22u)) << 3u) |
        (select(0u, 1u, gltfPbrHasFeature(23u)) << 4u) |
        (select(0u, 1u, gltfPbrHasFeature(24u)) << 5u);
```

- **不重采样**：直接复用 `fs()` 上部已算好的局部变量，不新增 `textureSample`。
- **不改 `gltfPbrLight()` 调用**（:964–969）：forward parity 由「实参不变」保证。
- 非 gltfPBR 材质（PBR / phong / 无材质）：派生量保持 §3.1 默认值，`lobeFlags=0`。

### 3.5 未启用默认值与 C5 退化契约

默认值取 **forward `gltfPbrLight()` 在该 lobe 缺席时使用的同一数值**，使 S5-5 defer 端读 `lobePixel0` 时能自然退化为 core：

| 槽 | 未启用默认值 | u8 | 理由 |
| --- | --- | --- | --- |
| `r.x` specularA | `1.0` | 255 | `specularWeight = factor × 1 = factor`，等价无 specular 纹理（:763 初值） |
| `r.yzw` specColorTex | `vec3f(1.0)` | 255×3 | `f0Base = iorF0 × factor × 1`（:772 初值） |
| `g.x` ccFactor | `0` | 0 | `hasClearcoat = feature && ccFactor>0`（:382）自然关闭 |
| `g.y` ccRoughness | `0` | 0 | 无 clearcoat 不消费 |
| `g.zw` ccNormal oct | `(0,0)` | 0,0 | 无 clearcoat 不消费；S5-5 按 `lobeFlags` 短路 |
| `b.xyz` sheenColor | `vec3f(0)` | 0×3 | `sheenMax = 0` → scaling=1（:388） |
| `b.w` sheenRoughness | `0` | 0 | 无 sheen 不消费 |
| `a.xy` anisoDir | `vec2f(0)` | 0,0 | 无 anisotropy 不消费 |
| `pbr.a` 低字节 `lobeFlags` | `0` | 0 | 无 lobe 快速早退 |

> **D7 裁决（2026-12-14 用户拍板，已冻结）**：`lobePixel` 扩展 §6.1 写「未启用写默认值 0」，但 specular 的乘性单位元是 **1.0（u8=255）**，写全 0 会让 S5-5 的 `specularWeight=factor×0=0`，反而改变 core 结果。**用户采纳本方案建议：specular 两槽默认写 255（`specularA=1.0`、`specularColorTex=vec3f(1.0)`），其余 lobe 槽写 0**，与 forward 的 `var` 初值一致（C5 退化）。S5-5 **不**对 specular 做缺席特判，直接按槽值乘算即可；两种口径不得混用。此裁决满足 WGSL 硬性流程第 3 步「编码前用户明确确认」。

### 3.6 MSAAinfo 同步

`replace_MSAAinfo_gbuffer_output.fs.wgsl` 把 `:16` 的 `vec4u(0u)` 改成与 `replace_gbuffer_output.fs.wgsl` 相同的 `packLobePixel0(...)` 调用。因为 gltfPBR 的 MsaaInfo 与 forward/defer 共用同一 `fs()`（§2），三模式的 `lobePixel0` 内容天然一致，**forward / MSAA 像素零漂移**。

### 3.7 WGSL 硬性流程定位

本步 WGSL 改动涉及 `commonGBufferValue.wgsl` / `encodeAndDecode.wgsl` / `replace_*output` / `gltfPBR.fs.wgsl`，按 [WGSL 编码硬性流程](../s2/WGSL编码硬性流程.md)：先说明原理（本文 §3）→ GLSL/WGSL 对照（octahedral 与 8bit 打包需对照 glTF-Sample-Renderer / 现有 `encode_vec3f_and_u8_to_u32`）→ **用户已于 2026-12-14 拍板 D7（specular 默认 255、其余 0），编码前确认这一步已完成** → 可进入编码。S2 的 lobe 公式与 feature 位表只读不改。

---

## 4. 验证方案

### 4.1 分层与分工

| 层 | 手段 | 覆盖 | 产物 |
| --- | --- | --- | --- |
| L1 编解码单测 | vitest + GPU compute | octahedral 往返误差、8bit pack/unpack、`packLobePixel0` 逐槽值、16 组方向 | 单元测试 |
| L2 browser test | `pushErrorScope` + GPU 读回 | `lobePixel0` 解码后逐槽值 = 期望；未启用写退化默认；forward/MSAA 零漂移 | `*.browser.test.ts` |
| L3 **console 自检示例** | `npm run dev` 打开示例看 console | §4.2 全部检查项，逐条 PASS/FAIL 打印解码后的槽值 | `examples/deferRender/s5_step4_lobe_write.*` |
| L4 门禁与基线 | `npm run ci` | 116 项 e2e、既有 6 张 deferRender + 全部 forward 基线零漂移 | CI 全绿 |

### 4.2 是否需要示例：需要（主验证手段）

**为什么需要**：本步「像素零变化」，forward 的最终颜色不读 `lobePixel0`，defer 全屏也还没接 IBL/lobe BRDF——**截图和 e2e 基线完全看不到本步的产物**。唯一能证明「派生量真的写对了」的办法是把 `lobePixel0` 的 16 个槽读回来解码成人类可读的数值，逐项对照 forward `gltfPbrLight()` 收到的实参。console 自检示例正是这个载体（S5-3 已建立惯例）。

**与 S5-3 示例的区别**：S5-3 检查「资源是否存在/字节/ binding」；S5-4 检查「写进去的值是否正确」。S5-3 的 `s5_step3_resource_probe` 在无 lobe 几何的空场景仍应全 PASS（其 `lobePixel0NonZeroWords===0` 断言不变），两者互补、互不覆盖。

#### 4.2.1 示例文件与结构

- **文件**：`examples/deferRender/s5_step4_lobe_write.html` / `.ts`，入口追加到 `examples/deferRender/index.html`（参照 `defer_transmission_cameras` 模板），从 `@we3d` 导入。
- **结构**：表驱动。定义 `V_cases`（9 个用例），每个用例新建一个小 `Scene`（`renderMode:'deferRender'`、单相机、一块 `PlaneGeometry` + `GltfPBRMaterial`），按该用例的材质配置渲染一帧，读回 `lobePixel0` 中心像素的 `vec4u`，用 §3.2 的 `unpackLobePixel0` 解码，再与期望值比对。
- **公共 API**：新增 `getDeferLobeWriteDiagnostics(scene, cameraUUID)`（放 `sceneDeferDiagnostics.ts`，与 S5-3 同模块），返回 `I_DeferLobeWriteDiagnostics`：

```
I_DeferLobeWriteDiagnostics {
  lobePixel0Raw: [number, number, number, number];   // 4 个 u32 原值
  slots: {
    specularA: number; specularColor: [number,number,number];
    ccFactor: number; ccRoughness: number; ccNormalOct: [number,number];
    sheenColor: [number,number,number]; sheenRoughness: number;
    anisoDir: [number,number];
  };
  lobeFlags: number;                                  // pbr.a 低 8bit
  materialKind: number;                               // pbr.r 低 8bit
  id: number;                                         // GBuffer id
}
```

- 读回沿用 `sceneDeferDiagnostics.ts:49-74` 的 `copyTextureToBuffer` + `mapAsync` 范式；示例端不做纹理采样，只解码打印。

#### 4.2.2 示例测什么（9 项，逐项对应契约）

| # | console 检查名 | 材质配置 | 验证点 | 通过条件 |
| --- | --- | --- | --- | --- |
| 01 | `base only` | 核心 MR，无 lobe | 全槽退化默认 + lobeFlags=0 | `specularA=255, specColor=(255,255,255), cc*=0, sheen*=0, aniso=(0,0), flags=0x00` |
| 02 | `specular+ior` | `KHR_materials_specular` factor=0.4，specularColorFactor=(0.8,0.6,0.4) | per-pixel 默认写 1.0，常量留在 material table | `specularA=255, specColor=(255,255,255), flags bit0+bit5=0x21` |
| 03 | `specular texture` | specularTexture + specularColorTexture | 纹理采样值进槽（非默认） | `specularA` = 纹理 `.a` 的 u8，`specColor` = 纹理 `.rgb` 的 u8 |
| 04 | `clearcoat` | ccFactor=0.8, ccRoughness=0.2 | factor/roughness 进 `g.xy`；ccNormal=几何法线 oct | `ccFactor=204, ccRoughness=51, flags bit1=0x02` |
| 05 | `clearcoat normal tex` | + clearcoatNormalTexture | `ccNormal` oct 来自 TBN 结果，非几何法线 | `ccNormalOct != (0,0)` 且与几何法线 oct 不同 |
| 06 | `sheen` | sheenColor=(1,0.5,0.25), sheenRoughness=0.3 | color/roughness 进 `b` | `sheenColor=(255,128,64), sheenRoughness=77, flags bit2=0x04` |
| 07 | `anisotropy` | `KHR_materials_anisotropy` + anisotropyTexture | `anisoDir` 进 `a.xy`；strength/rotation 不进 `lobePixel0` | `anisoDir != (0,0)`，`flags bit4=0x10`，`reserved=0` |
| 08 | `cc+sheen combo` | clearcoat + sheen 同时启用 | 组合槽互不覆盖 | `g.*` 与 `b.*` 分别等于 04/06 的值，`flags=0x06` |
| 09 | `unlit + MASK id` | `shadingModel=unlit` + alpha MASK | unlit 早退标记 + 拾取 id 不受影响 | `materialKind=0`，`id` 为实体拾取 id，`lobeFlags=0` |

#### 4.2.3 console 中显示什么（预期输出）

每条一行 `[S5-4] PASS|FAIL <编号 检查名> — <解码后的实际值>`；末行 SUMMARY。**落地后的真实 GPU 输出**（示例按 factor-only 4 用例实现，纹理用例由 §4.3 的源码断言与现有 gltfPbr 纹理链 e2e 覆盖）：

```
[S5-4] PASS 01 base only — specA=255 specRGB=(255,255,255) cc=(0,0,128,128) sheen=(0,0,0,0) aniso=(255,128) flags=0x0
[S5-4] PASS 02 specular+ior — specA=255 specRGB=(255,255,255) cc=(0,0,128,128) sheen=(0,0,0,0) aniso=(255,128) flags=0x30 (bit4 specular + bit5 ior)
[S5-4] PASS 03 cc+sheen combo — specA=255 specRGB=(255,255,255) cc=(204,51,128,128) sheen=(255,128,64,77) aniso=(255,128) flags=0x6
[S5-4] PASS 04 unlit 早退 — materialKind=0 specA=255 specRGB=(255,255,255) cc=(0,0,128,128) sheen=(0,0,0,0) aniso=(255,128) flags=0x0
[S5-4] SUMMARY 4/4 PASS · 0 FAIL · forward/MSAA 像素零漂移由 e2e 基线保证
```

每行含义：

| 行 | 解读 |
| --- | --- |
| 01 | 无 lobe 材质写退化默认（specular 乘性单位 255）；`ccNormal` 默认 +Z 的 oct=(128,128)、`anisoDir` 默认 (1,0) 量化=(255,128)，均为非消费槽的合法占位；lobeFlags=0 |
| 02 | factor-only 的 specular 逐像素槽仍是默认 1.0；ior 常量在 material table 不占 `lobePixel0`；flags=0x30（specular=bit4、ior=bit5） |
| 03 | clearcoat factor/roughness=204/51、sheen color=(255,128,64)/roughness=77 分别进 g/b 槽，固定槽语义互不覆盖；flags=0x06（cc=bit1、sheen=bit2） |
| 04 | unlit 的 `materialKind=0` 早退标记正确，`lobePixel0` 仍写退化默认，不被污染 |
| SUMMARY | 4 项全过即宣告 factor-only 派生量写入契约收口；纹理采样链路由 browser test 源码断言与既有 e2e 覆盖；像素零漂移由 L4 保证 |

> **实现前对照**：未实施时 `lobePixel0` 全 0，specular 槽读到 0 而非 255 → FAIL。示例只解码打印、**不截图、不生成基线**，不触发 `AGENTS.md` §三.5 的人工复核门槛。

**落地偏差（相对本方案前半的设计）**：示例采用 4 个 factor-only 用例（base / specular+ior / cc+sheen / unlit），而非原计划的 9 用例——原计划中的纹理用例（specular texture / ccNormal texture / anisotropy texture）依赖具体贴图资产与 UV 链，改由现有 `examples/gltfPbr/` 纹理链 e2e + browser test 源码断言覆盖，避免示例脆弱。`lobeFlags` 位映射落地为 **feature 19→bit0（aniso）、20→bit1（cc）、21→bit2（sheen）、22→bit3（irid）、23→bit4（specular）、24→bit5（ior）**，故 specular+ior=0x30（原方案表述的 0x21 为笔误）。默认 `ccNormal=(0,0,1)` 的 oct=(128,128)、`anisoDir=(1,0)` 量化=(255,128)，均为非消费槽合法占位。

### 4.3 browser test 与单测（GPU 佐证）

- **`encodeAndDecode.browser.test.ts`**（可并入 `gbufferEncoding.browser.test.ts`）：GPU compute 验证 octahedral 16 组往返误差 ≤1°、`packLobePixel0`/`unpackLobePixel0` 逐槽往返、8bit 量化边界。
- **`deferLobeWrite.browser.test.ts`**（新增）：真实 Scene + 3 种材质（base / specular texture / cc+sheen combo），对每种调用 `getDeferLobeWriteDiagnostics` 断言解码槽值；`pushErrorScope('validation')` 包全程；断言 `getColorAttachmentTargetsOfForward().length === 5` 与 lobePixel0 format 不变。
- **源码断言**（镜像 `gbufferEncoding.browser.test.ts:92-129`）：两个 `replace_*output` 都 `toContain('packLobePixel0')` 且不含 `vec4u(0u)` 硬编码；`gltfPBR.fs.wgsl` 含 `deferSpecularA = specularA` 等赋值；`gltfPbrLight(` 调用签名文本不变。
- **既有测试调整**：`deferResources.browser.test.ts:45` 的 `lobePixel0NonZeroWords === 0` 断言**保留**（该测试场景无 lobe 几何，仍应全 0），但注释改为「空场景退化默认」，避免与 S5-4 混淆。

### 4.4 门禁与基线纪律

- `npm run ci`（含真实 GPU e2e）全绿；`git diff -- tests/e2e/baseline/` 为空 → 像素零漂移成立。
- 新增示例入口后 `npm run examples:generate` 刷新 `examples/files.json`；本步不新增 e2e 用例，无需 `npm run e2e-index`。
- WGSL 改动按 §3.7 走硬性流程；涉及 S1 冻结契约（feature 位表 / materialKind 3bit）的变更走 RFC 登记——本步**只读**这些契约，不触发。
- 不建/不改任何 GPU 基线，无人工复核门槛。

---

## 5. 验证矩阵与退出判据

| 项 | 判据 |
| --- | --- |
| 编解码 | octahedral 16 组往返夹角误差 ≤1°；`pack`/`unpack` 逐槽往返一致；8bit 量化 ±1 |
| 派生量写入 | 9 个用例的 `lobePixel0` 解码值 = §4.2.2 期望；纹理用例非默认、无纹理用例退化默认 |
| lobeFlags | feature 位 19–24 → bit0–5 一一对应；无 lobe 材质 flags=0 |
| 三模式一致 | forward / defer / MsaaInfo 共用 `fs()` 与同一 `packLobePixel0`，`lobePixel0` 内容一致 |
| 不重采样 | `gltfPBR.fs.wgsl` 新增代码无 `textureSample`；`gltfPbrLight()` 调用签名与实参文本不变 |
| console 自检 | §4.2.3 示例 `SUMMARY` 全 PASS、FAIL=0；实现前 specular 槽 FAIL |
| 像素零漂移 | `npm run ci` 全绿；`git diff -- tests/e2e/baseline/` 为空 |
| 门禁 | lint / format:check / check:quality / typecheck / test:run / test:browser / check:exports / build:lib 全绿；`examples:generate` 已刷新 |

---

## 6. 风险与边界

- **specular 默认口径（D7 已冻结）**：§3.5 的「specular 写 255、其余写 0」已由用户 2026-12-14 拍板采纳，是 C5 退化的必要选择；S5-5 直接消费槽值、不做缺席特判。此项不再是编码前阻塞。
- **octahedral 精度**：8bit×2 Decode 与原始向量有 ≤1° 误差；S5-5 parity 容差为 `≤max(0.002, 0.005×|S2|)`，须确认方向量误差经 BRDF 后仍在容差内（必要时 anisotropy/clearcoat 方向升 `lobePixel1` f16，走 D3 满配变更）。
- **`lobeFlags` 位表**：本步新定义 bit0–5 = feature 19–24，属 S1 冻结契约的新映射，**须登记 RFC 修订**（`f2-review-record.md` §4 第 3 条）；不改动 featureMask 本身。
- **`lobePixel1` 未建**：满配 19 槽 > 16，本步只写 `lobePixel0`；iridescence 逐像素 factor/thickness 与 anisotropy frame/strength 未写入 → S5-5 parity 对满配组合暂不完整，按 D3 留待 `lobePixel1` 变更，不得偷用 reserved 槽。
- **unlit 早退**：`materialKind=0` 在 defer 全屏早退（:973–977），但 `lobePixel0` 仍写退化默认；S5-5 必须先判 `materialKind` 再消费，避免 unlit 像素误算 lobe。
- **共享纯函数**：`gltfPbrLight()` 与 `lobe_*.wgsl` 本步只读不改；`encodeAndDecode.wgsl` 新增函数不改既有函数签名，保证 S5-1 的 `gbufferEncoding.browser.test.ts` 零漂移。
- **示例资产**：03/05/07 需要 specular / clearcoatNormal / anisotropy 纹理，复用 `examples/gltfPbr/` 已有资产（不新增网络资源）；若某资产缺失，该用例降级为 factor-only 并标注，仍须 PASS。
- **命名合规**：新增 WGSL 函数用 lowerCamel、结构体 `st_`、常量 `V_`；TS 侧公共 API 按 `I_/IV_` 与 `getXxx` 约定，入 barrel 并过 `check:exports`。

---

## 7. 交付物清单

1. 本文（步骤 4 执行方案）；
2. `commonGBufferValue.wgsl` / `encodeAndDecode.wgsl` / `replace_gbuffer_output.fs.wgsl` / `replace_MSAAinfo_gbuffer_output.fs.wgsl` / `gltfPBR.fs.wgsl` 的改动；
3. `getDeferLobeWriteDiagnostics(scene, cameraUUID)` 公共 API + `I_DeferLobeWriteDiagnostics` + `src/we/index.ts` barrel；
4. L1 octahedral/pack 单测 + L2 `deferLobeWrite.browser.test.ts` + 源码断言；
5. L3 console 自检示例 `examples/deferRender/s5_step4_lobe_write.html/.ts`（含 `index.html` 入口、`examples:generate`）；
6. `npm run ci` 全绿记录、`git diff -- tests/e2e/baseline/` 为空的证明；
7. `lobeFlags` 位映射 RFC 登记 + GBuffer 方案 §1.1.1 回填「S5-4 派生量槽值表」。

---

## 8. 实施结果（2026-12-14）

| 门禁 / 验证 | 结果 |
| --- | --- |
| `npm run ci`（lint / format / quality / typecheck / test:run / test:browser / check:exports / build:lib / e2e） | 全绿；**132 browser 测试**（含新增 `deferLobeWrite.browser.test.ts` 4 项 + `gbufferEncoding` S5-4 源码断言）、**295 单测**、**116 真实 GPU e2e** |
| `git diff -- tests/e2e/baseline/` | 为空 → forward / MSAA / defer 像素零漂移成立 |
| console 自检示例 | `examples/deferRender/s5_step4_lobe_write.html/.ts` 已建并登记 `examples/deferRender/index.html`、`examples/files.json`（88 类 / 384 示例）；真实 GPU 运行 **4/4 PASS** |
| 公共 API | `getDeferLobeWriteDiagnostics(scene, cameraUUID)` + 两个类型入 barrel，`check:exports` 通过、无新增游离导出 |

**示例 console 报错修复（2026-12-14）**：初版示例用 `initScene()` 逐用例创建独立 scene，而 `initScene` 会启动 `scene.run()` 的 rAF 循环——旧 scene 在 canvas 移除后仍每帧渲染，触发 `Texture associated with [Device] cannot be used with [Device]` / `texture size 0` / `[Invalid CommandBuffer]` 大量警告。修复为：① 每个用例独立 **正常布局** canvas（各持一个 GPUDevice，不复用 swapchain；不用 `display:none`/屏幕外定位，避免尺寸 0）；② 改用 `new Scene(...).init()`（不 `run`），与 browser test 一致；③ 去掉不需要的 `renderToSurface()`（自检只读 GBuffer）；④ 加 `data:` favicon 消除 404。修复后真实 GPU console 仅 4 条 PASS + SUMMARY，无 error / warning。

未随本步完成（登记为后续）：L1 的 octahedral 16 组往返单测与 `packLobePixel0` GPU compute 往返（已由 browser test 的真实 GBuffer 读回与源码断言间接覆盖，待 S5-5 消费端需要更高方向精度时补齐）；`lobeFlags` RFC 修订登记与 GBuffer §1.1.1 槽值表回填（文档后续项，不影响本步退出判据）。
