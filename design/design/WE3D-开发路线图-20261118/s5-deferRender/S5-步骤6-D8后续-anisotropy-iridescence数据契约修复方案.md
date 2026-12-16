# S5 步骤 6 · D8 后续 anisotropy / iridescence 数据契约修复方案

> **状态**：主体已实施并收口（2026-12-16）——`lobePixel1` 扩为 `rgba32uint`，anisotropy frame/strength 经几何 pass 写入并在 defer 全屏 pass 读回；octahedral 解码折叠符号修正后端面楔形消除，anisotropy 临时 9 探针 **PASS 9/9（maxΔ=0.0006）**。iridescence 见 [专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md)：GBuffer 承载逐像素 factor，同 9 探针 **PASS 9/9（maxΔ=0.0015）**。两项人工复核通过，已建 e2e + 局部 GPU 基线。§2.1 通道表为用户确认的确定方案并已落地（见 anisotropy 端面锯齿诊断记录 §6）。
> **来源**：[D8 parity 偏离记录](./S5-步骤6-D8-parity偏离记录.md) 与根因分析：anisotropy defer 用单位 `tbn` + per-material strength，iridescence defer 用 per-material factor/thickness。
> **目标**：让 defer 全屏 pass 拿到 forward 同款各向异性切线基与逐像素强度；iridescence 的 D13「暂不修」已由后续专项方案替代（仅透传 factor，thickness 仍 per-material）。
> **硬约束**：不改 S2 已冻结的 lobe 公式 / feature 位表 / 层序 / D6 容差；不放宽容差、不改探针；任何 WGSL 改动必须走 [WGSL 硬性流程](../s2/WGSL编码硬性流程.md)。

---

## 1. 根因摘要

### 1.1 anisotropy 是结构性错误

forward 在几何 pass 计算真实切线基：

```text
gltfPbrAnisoFrame(normal, geometricNormal, worldPosition, normalUv,
                  vertexTangent, anisotropyDir, rotation, frontFacing)
  -> tbn = (ta, ba, n)
gltfPbrAnisoAlphas(roughness, anisotropyStrength)
  -> anisoAlphas
```

defer 当前是：

```text
p.tbn = identity
p.anisoAlphas = gltfPbrAnisoAlphas(roughness, mp.anisotropy.x)
p.anisotropyDir = mp.anisotropy            // 共享函数不读
p.vertexTangent = vec4f(0)                 // 共享函数不读
```

共享函数只消费 `p.tbn` / `p.anisoAlphas` / `p.anisotropyStrength`，导致：

- D_GGX_anisotropic 的 `tDotH/bDotH` 用世界 X/Y 轴；
- V_GGX_anisotropic 的 `tDotV/bDotV/tDotL/bDotL` 用世界 X/Y 轴；
- IBL bent normal 用世界 Y 轴；
- 强度未乘 anisotropyTexture.B，逐像素调制丢失。

这不是精度问题，是高光方向基与强度输入都错。

### 1.2 iridescence 是标量近似偏差

forward 逐像素采样 factor/thickness；defer 用 `mp.iridescence.x/.w` 常量。薄膜干涉随 NdotV/thickness 平滑变化，所以目测接近，但高值通道 tol 触及 0.0020 下限时仍超差。**D13 裁决：本批不修，保留偏离记录。**

---

## 2. 用户裁决（2026-12-15）

| # | 裁决项 | 结果 | 执行口径 |
| --- | --- | --- | --- |
| D12 | anisotropy 数据契约 | **不新增 `lobePixel2`；扩展现有 `lobePixel1` 为 `rgba32uint`；anisotropy 复用 RGBA 的 `g` 通道** | `lobePixel1` 承载 `NdotV + anisotropyStrength + ta/ba`；先按 `rgba32uint` 验证，后续优化须重新跑 parity 并把结论回记本文 |
| D13 | iridescence 是否同批修 | **暂不修** | 保留 `S5-步骤6-D8-parity偏离记录.md` 中的 0.0044 偏离；本批不新增 iridescence 通道 |

### 2.1 `lobePixel1` 通道语义（定稿，已落地）

`lobePixel1` 已由 S5-5 的 `r32float`（4B，仅 NdotV）扩为 `rgba32uint`（16B），已落地并冻结：

| 通道 | 类型 | 语义 | 说明 |
| --- | --- | --- | --- |
| `r` | u32 | `NdotV` 的 f32 位模式 | 写侧 `bitcast<u32>(ndotV)`，读侧 `bitcast<f32>(v.r)`；保持 S5-5 全精度语义 |
| `g` | u32 | 低 16bit = `anisotropyStrength` u16 unorm；高 16bit = `iridescenceFactor` u16 unorm | 两者均 clamp [0,1]；strength = `material.strength × anisotropyTexture.b`，factor = `iridescenceFactor × iridescenceTexture.r` |
| `b` | u32 | octahedral `ta`，u16×2 | 低 16bit = x，高 16bit = y；`encodeOctahedralToU16x2` / `decodeU16x2ToOctahedral` |
| `a` | u32 | octahedral `ba`，u16×2 | 低 16bit = x，高 16bit = y；同上 |

> **通道映射**：用户裁决“复用 RGBA 的 `g`”承载 anisotropy strength；iridescence 专项补充裁决后，strength 与 iridescenceFactor 共用 `g` 的两个 u16，`b/a` 各打包一个 octahedral 方向；不新增 `lobePixel2`。该契约已落地为 [encodeAndDecode.wgsl](../../../../../src/we/core/shaders/function/encodeAndDecode.wgsl) 的 `packAnisoLobe1` / `unpackAnisoLobe1`，并以 [专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md) §2.1 为权威通道表。
>
> **历史尝试（已废弃）**：曾把 strength 以 f32 位模式存 `g`、ta 以 u8×2 存 `b` 低 16bit、factor 存 `b` 高 16bit；也曾把 ta 提 u16 独占 `b` 但 factor 无处安放。2026-12-16 定稿为上表（strength/factor 共用 `g` 两个 u16、`b/a` 均 u16 oct），并修正 octahedral 解码折叠符号；9 探针 anisotropy maxΔ=0.0006、iridescence maxΔ=0.0015 全 PASS。
>
> **为什么不是 `rgba16float`**：S5-5 已证明 f16 `NdotV` 会在 DFG LUT 陡峭区放大偏差；`rgba32uint` 可用整数位模式稳定保存 f32 NdotV 与打包方向。后期若优化到更小格式，必须重新跑 parity 和完整门禁，并把结果回记本文。

---

## 3. 数据契约与预算

### 3.1 GBuffer 预算

| 项 | 当前 | 首版目标 | 增量 |
| --- | --- | --- | --- |
| forward/defer attachments | 6 targets / 56B | 6 targets / **68B** | +12B |
| MSAAinfo | 5 targets / 48B | 5 targets / **60B** | +12B |
| `maxColorAttachmentBytesPerSample` | 56 | **68** | adapter 必须实测 ≥68 |
| bindGroup | group1 binding10 = `texture_2d<f32>` / `unfilterable-float` | `texture_2d<u32>` / `uint` | 纹理格式从 `r32float` 改为 `rgba32uint`，binding 号不变但 sampleType 必须改 |

GBuffer 方案曾登记过 A3 满配 68B 档位；本方案正式启用 68B，但不启用 A3 的完整 lobePixel1 派生量方案，只是复用其字节预算结论。

### 3.2 编解码契约

新增到 `encodeAndDecode.wgsl`：

```text
encodeOctahedralToU16x2(n : vec3f) -> vec2u
decodeU16x2ToOctahedral(x : u32, y : u32) -> vec3f
packAnisoLobe1(ndotV : f32, strength : f32, ta : vec3f, ba : vec3f) -> vec4u
unpackAnisoLobe1(v : vec4u) -> st_anisoLobe1Fields
```

- `r/g` 通过 `bitcast<u32>()` / `bitcast<f32>()` 保存 f32 位模式，保持 NdotV 与 strength 精度。
- `b/a` 各用一个 u32 存 octahedral 的 2×u16 unorm；低 16bit = x，高 16bit = y。
- 不得经过滤波采样，只能用 `textureLoad`；u32 纹理无 float 位模式规范化风险。
- octahedral 采用 u16 unorm 精度；若 parity 失败，先检查手性与解码，再决定是否提高方向精度。

---

## 4. 实施步骤

### 步骤 F1 · 前置审计与流程确认（无代码）

1. 实测 adapter `maxColorAttachmentBytesPerSample ≥ 68`。
2. 审计 `lobePixel1` 所有消费者：输出 `f32 → vec4u`、WGSL 纹理 `texture_2d<f32> → texture_2d<u32>`、bindGroup sampleType `unfilterable-float → uint`。
3. 按 [WGSL 硬性流程](../s2/WGSL编码硬性流程.md) 做 GLSL/WGSL 对照：forward 的 `tbn` / strength 计算逐行映射到几何 pass 写入。
4. 用户已确认 `r/g` 位模式、`b/a` octahedral u16 打包方案；编码前只需复核无遗漏。

**退出判据**：adapter 实测、通道语义、bitcast / 打包方案记录完成；无遗漏后进入编码。

### 步骤 F2 · GBuffer 资源/格式改造

- `src/we/core/gbuffers/base.ts`：`lobePixel1` format `r32float` → `rgba32uint`，预算 56→68。
- `st_gbuffer.fs.wgsl` / `st_MSAAinfo_gbuffer.fs.wgsl`：`lobePixel1` 类型 `f32` → `vec4u`。
- `replace_gbuffer_output.fs.wgsl` / `replace_MSAAinfo_gbuffer_output.fs.wgsl`：写 `vec4u(NdotV_bits, strength_bits, packedTa, packedBa)`。
- `scene.ts` 与测试 fixture：`maxColorAttachmentBytesPerSample` 56→68；MSAAinfo 48→60。
- `DeferDrawCommandGenerator.ts`：binding10 的 `sampleType` 从 `unfilterable-float` 改为 `uint`，binding 号不变。

**退出判据**：资源创建无 validation error；browser test 断言 6 targets / 68B、5 targets / 60B 通过；forward 既有 e2e 零漂移。

### 步骤 F3 · 几何 pass 写 anisotropy 数据

- `commonGBufferValue.wgsl`：新增 `deferAnisoTa`、`deferAnisoTb`、`deferAnisoStrength` 默认量。
- `gltfPBR.fs.wgsl`：在已有 anisotropy 采样与 `gltfPbrAnisoFrame` 调用后写入：
  - `deferNdotV`（已有）
  - `deferAnisoStrength = anisotropyStrength`
  - `deferAnisoTa = anisoTbn[0]`
  - `deferAnisoTb = anisoTbn[1]`
- `encodeAndDecode.wgsl`：实现 octahedral u16 打包 / 解包与 `packAnisoLobe1/unpackAnisoLobe1`。
- 非 anisotropy 像素写单位 frame / strength=0；无 feature 路径退化不变。

**退出判据**：forward 像素零漂移；browser test 读回 CompareAnisotropy 的 `lobePixel1.g/b/a`，与 forward 的 strength/frame 一致。

### 步骤 F4 · defer 全屏 pass 消费

- `deferRender.fs.wgsl`：
  - `let packed = textureLoad(u_lobePixel1, uv, 0);`（返回 `vec4u`）
  - `ndotvFull = bitcast<f32>(packed.r);`
  - `anisotropyStrength = bitcast<f32>(packed.g);`
  - `ta/ba = decodeU16x2ToOctahedral(packed.b.x, packed.b.y)` / `...packed.a...`
  - `p.tbn = mat3x3f(ta, ba, normalize(normal.rgb));`
  - `p.anisotropyStrength = anisotropyStrength;`
  - `p.anisoAlphas = gltfPbrAnisoAlphas(roughness, anisotropyStrength);`
- `p.anisotropyDir` / `p.vertexTangent` 继续保持死字段，不再赋假数据。
- 共享函数 `gltfPbrLight.wgsl` **不改公式**。

**退出判据**：无新增 binding；无 validation error；`s5_step6_parity_anisotropy` 600×600 真实 GPU 6/6 PASS，三轮稳定。

### 步骤 F5 · 人工复核与转 e2e

- 用户在双画布、orbit 控制下多角度复核 anisotropy 示例。
- 6/6 PASS 且人工复核通过后，新增 `e2e-cases/deferRender/defer_gltfPbr_anisotropy.html/.ts`，写硬编码 S2 HDR 参考值 + D6 断言。
- GPU 硬件版局部生成新基线；`npm run e2e-index`；既有基线零改动。

**退出判据**：程序 PASS + 人工复核 PASS；新 e2e + 新基线入库；既有基线零改动。

### 步骤 F6 · 收口与优化记录

- `npm run ci` 全绿。
- 更新 `gbuffer-design.md` / `scene-configuration.md` / GBuffer 方案 / D8 偏离记录 / S5-6 覆盖矩阵。
- 若后续做格式优化（例如试图降低到 16-bit 或更紧打包），必须另起验证并把「优化前后数值 + 是否通过」回记本文 §5。

---

## 5. 验证矩阵

| 项 | 判据 |
| --- | --- |
| adapter | `maxColorAttachmentBytesPerSample ≥ 68` |
| GBuffer | forward/defer 6 targets / 68B；MSAAinfo 5 targets / 60B |
| `lobePixel1` | format=`rgba32uint`；binding10 为 `texture_2d<u32>` / `uint`；`textureLoad` 读取 vec4u |
| `r` 通道 | `bitcast<f32>(v.r)` = NdotV，与 S5-5 全精度值一致，DFG parity 不回归 |
| `g` 通道 | `bitcast<f32>(v.g)` = anisotropyStrength = material.strength × texture.b；非 anisotropy=0 |
| `b/a` 通道 | 各为 octahedral u16 打包；往返误差 ≤1°；textureLoad 不滤波 |
| forward 零漂移 | 几何 pass 只新增 GBuffer 写入，不改 forward 光照输入 |
| MSAA 一致 | MSAAinfo 写同一套 `lobePixel1` 数据 |
| parity | anisotropy 600×600 6/6 PASS，三轮稳定；D6 不变 |
| 人工复核 | 双画布 orbit 多视角复核通过 |
| 门禁 | `npm run ci` 全绿；既有基线零改动；新增基线局部 |
| iridescence | 本批不修，D8 偏离记录保留 0.0044 结果 |

---

## 6. 风险与边界

- **rgba32uint 带宽**：lobePixel1 4B→16B，增加 12B/pixel；这是用户裁决的验证优先方案，不在此批做带宽优化。
- **f32 位模式**：NdotV / strength 通过 `bitcast<u32>` 写入整数纹理，读回 `bitcast<f32>`；必须用 browser test 验证位模式与数值往返一致。`b/a` 本身是整数打包，无 float 规范化风险。
- **octahedral u16 精度**：若 parity 仍超差，先确认打包与手性，再考虑提高到 f32 存方向；不得放宽容差。
- **68B 预算**：高于 WebGPU 默认 32，必须实测 adapter；不足则需重新评审格式。
- **NdotV 回归**：`r` 通道必须保持 f32，不能为了压缩整体格式改成 f16；S5-5 已证明 f16 NdotV 会放大 DFG 偏差。
- **iridescence 边界**：本批明确不修，不因 anisotropy PASS 而顺手扩范围。
- **不改 lobe 公式**：所有修复只在参数来源层；S2 冻结契约只读。
- **不做 hack**：不按模型名分支、不按探针位置调参、不改 D6 容差。
- **lobePixel2 候选**：把 `id` / `normal` 合并进 `lobePixel2` 属独立 GBuffer 重构，未纳入本修复；候选契约见 [lobePixel2 id/normal 打包候选方案](../gbuffer/lobePixel2-id-normal打包候选方案.md)。

---

## 7. 交付物清单

1. 本文及 D12 / D13 裁决记录；
2. `lobePixel1` → `rgba32uint` 的 GBuffer 资源 / 输出 / bindGroup 改动；
3. octahedral u16 + f32/u32 bitcast 编解码实现与 browser test；
4. 几何 pass anisotropy frame / strength 写入；
5. defer 全屏 pass 消费链改造；
6. `s5_step6_parity_anisotropy` 6/6 PASS 数值与人工复核结论；
7. 新增 `defer_gltfPbr_anisotropy` e2e + 局部 GPU 基线；
8. `npm run ci` 全绿记录、既有基线零改动证明；
9. GBuffer / scene / D8 偏离记录 / S5-6 覆盖矩阵回填；
10. 后续格式优化记录模板（若执行优化，必须回填数值与门禁结论）。

---

## 8. 执行记录（2026-12-16）

| 项 | 结果 |
| --- | --- |
| GBuffer | `lobePixel1` 已改为 `rgba32uint`；forward/defer 6 targets / 68B，MSAAinfo 5 targets / 60B；`maxColorAttachmentBytesPerSample=68`，adapter 实测通过 |
| 编码 | `packAnisoLobe1/unpackAnisoLobe1` + octahedral u16 打包完成；`r/g` 用 `bitcast<u32/f32>` 保 NdotV/strength 精度 |
| 几何 pass | `gltfPBR.fs.wgsl` 用 forward 同款 `gltfPbrAnisoFrame` 写入 `ta/tb/strength`；非 anisotropy 保持默认 |
| defer pass | `deferRender.fs.wgsl` 读回 `lobePixel1`，恢复 `p.tbn` / `p.anisotropyStrength` / `p.anisoAlphas`；共享函数未改 |
| parity | `s5_step6_parity_anisotropy` 600×600 真实 GPU 三轮 **PASS 6/6**，maxΔ=0.0019 / tol=0.0026；0 validation error |
| iridescence | 复测仍 FAIL maxΔ=0.0044（5/6），与 D13“暂不修”一致 |
| 全门禁 | 源码改动后 `npm run ci` 全绿：295 单测 / 134 browser / 121 GPU e2e；`git diff -- tests/e2e/baseline/` 为空，既有基线零改动 |
| 待办 | 用户人工复核双画布后，新增 `defer_gltfPbr_anisotropy` e2e + 局部 GPU 基线；再跑最终门禁与文档回填 |
