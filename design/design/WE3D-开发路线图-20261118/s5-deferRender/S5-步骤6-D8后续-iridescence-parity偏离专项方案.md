# S5 步骤 6 · D8 后续 iridescence parity 偏离专项修复方案

> **状态**：方案 A 已实施并收口（2026-12-16）。GBuffer 承载逐像素 `iridescenceFactor`；600×600 真实 GPU `s5_step6_parity_iridescence` 临时 9 探针 **PASS 9/9（maxΔ=0.0015）**，`s5_step6_parity_anisotropy` 同 9 探针 **PASS 9/9（maxΔ=0.0006）**；`npm run ci` 全绿。人工复核通过，已建 `defer_gltfPbr_iridescence` / `defer_gltfPbr_anisotropy` e2e + 局部 GPU 基线。§2.1 通道表为用户确认的确定方案并已落地（见 anisotropy 端面锯齿诊断记录 §6）。
> **来源**：[D8 数据契约修复方案](./S5-步骤6-D8后续-anisotropy-iridescence数据契约修复方案.md) §1.2 / §2 D13 / §6；[D8 parity 偏离记录](./S5-步骤6-D8-parity偏离记录.md) §3–§5；[S5-6 收口](./S5-步骤6-三模式回归与收口.md) §3 M9。
> **用户补充裁决（2026-12-16）**：`lobePixel1` 已是 `rgba32uint`，`r/g` 已用，**使用 `b`**。据此把 `b` 作为 iridescence 通道；`r/g/a` 的 anisotropy 语义保持，feature 位表 / D6 容差 / 探针 / S2 参考值均不改。
> **口径校正**：早期草案误按 `rg32uint`/8B 设计；实际源码已为 `rgba32uint`/16B、GBuffer 68B（forward）/60B（MSAAinfo），无需改格式、无需新增 binding，只改通道语义与读写。

---

## 1. 偏离事实与根因

### 1.1 数值与固定口径

| 项 | 事实 |
| --- | --- |
| 页面 | `examples/deferRender/s5_step6_parity_iridescence.html` / `.ts`；左 S2 forward、右 S5 defer，600×600、`toneMapping: linear`、黑背景、tone mapping 前 `GBuffer.color` HDR 探针 |
| 场景 | `CompareIridescence.glb` + `pine_attic_2k` IBL，`cameraZ=2.4`，6 点 UV：`left / left-up / center / right-up / right / bottom` |
| 判据 | D6：`tol = max(0.002, 0.005 × abs(S2))`（[s5_step5_parity_common.ts](../../../../examples/deferRender/s5_step5_parity_common.ts)） |
| 修复前 | FAIL `maxΔ=0.0044`，5/6；`right ch0 S2=0.3940 S5=0.3984 Δ=0.0044`，`tol=0.0020`（2026-12-15 初测与 12-16 复测一致） |
| 修复后 | **PASS 6/6，`maxΔ=0.0005`**，三轮稳定；无 validation error |

### 1.2 根因与最小修复面

| 参数 | forward | defer（修复前） | 处理 |
| --- | --- | --- | --- |
| `factor` | `pbr.iridescence.x × iridescenceTexture.r`（逐像素） | `mp.iridescence.x`（材质常量） | **本次修复**：采样结果经 GBuffer `b` 通道传给 defer |
| `thickness` | 无厚度纹理 = `pbr.iridescence.w` | `mp.iridescence.w` | 目标模型一致，保持 per-material；有厚度纹理模型仍是已知边界 |
| `ior` / 薄膜公式 | `pbr.iridescence.y` + `gltfPbrLightShared` | 同左 | 不改 |

关键事实：`CompareIridescence.glb` 的 `KHR_materials_iridescence` **只有 `iridescenceTexture`（factor），没有 `iridescenceThicknessTexture`**，所以只需 1 个标量通道即可消除该 parity 偏离；这也是采用 `b` 单通道而不是 f32 factor/thickness 双通道的依据。共享 BRDF 公式 `gltfPbrLight.wgsl` / `lobe_iridescence.wgsl` 全程未改。

---

## 2. 数据契约（现行，冻结）

### 2.1 `lobePixel1` 通道表

格式 `rgba32uint`（16B），`@group(1) @binding(10)`，`sampleType='uint'`，读侧 `textureLoad` 返回 `vec4u`。

| 通道 | 语义 | 编解码 |
| --- | --- | --- |
| `r` | NdotV 的 f32 位模式 | `bitcast<u32>` / `bitcast<f32>`（S5-5 全精度） |
| `g` 低 16bit | `anisotropyStrength`，u16 unorm（clamp [0,1]） | `encode_unorm16` / `decode_unorm16` |
| `g` 高 16bit | `iridescenceFactor`，u16 unorm（clamp [0,1]） | `encode_unorm16` / `decode_unorm16` |
| `b` | octahedral `ta`，u16×2（低 16=x、高 16=y） | `encodeOctahedralToU16x2` / `decodeU16x2ToOctahedral` |
| `a` | octahedral `ba`，u16×2（低 16=x、高 16=y） | `encodeOctahedralToU16x2` / `decodeU16x2ToOctahedral` |

> 历史尝试（已废弃）：曾把 `ta` 降为 u8×2 塞进 `b` 低 16bit、`ba` 保持 u16×2 存 `a`，并把 factor 放 `b` 高 16bit；也曾尝试 `ta` 移到 `a`、由 `cross(normal, ta)` 重建 `ba`（anisotropy 退化到 4/6 maxΔ=0.0093）。2026-12-16 定稿为上表：`ta` 提回 u16×2 独占 `b`，strength / factor 两个 u16 共用 `g`，`ba` 保持 u16×2 存 `a`；9 探针 anisotropy maxΔ=0.0006、iridescence maxΔ=0.0015 全 PASS。

非 iridescence 像素写 factor=0；共享函数由 feature bit 22 门控，不产生效果。`p.iridescence = mp.iridescence` 保持（共享函数只取 `.y` 的 ior）。

### 2.2 编解码形态（`encodeAndDecode.wgsl`）

```wgsl
struct st_anisoLobe1Fields {
    ndotV : f32,
    strength : f32,
    ta : vec3f,
    tb : vec3f,
    iridescenceFactor : f32,
}

fn packAnisoLobe1(ndotV : f32, strength : f32, ta : vec3f, tb : vec3f,
                  iridescenceFactor : f32) -> vec4u {
    let taOct = encodeOctahedralToU16x2(ta);
    let tbOct = encodeOctahedralToU16x2(tb);
    let strengthBits = encode_unorm16(clamp(strength, 0.0, 1.0));
    let iridBits = encode_unorm16(clamp(iridescenceFactor, 0.0, 1.0));
    return vec4u(bitcast<u32>(ndotV), (iridBits << 16u) | strengthBits,
                 encode_u16x2_to_u32(taOct.x, taOct.y),
                 encode_u16x2_to_u32(tbOct.x, tbOct.y));
}
```

`unpackAnisoLobe1()` 镜像解包：从 `v.r` bitcast 还原 NdotV，`v.g` 低 16bit 还原 strength、高 16bit 还原 factor，`v.b` / `v.a` 各按 u16×2 还原 `ta` / `ba`。forward / defer / MSAAinfo 三个 renderMode 共用同一打包函数。

### 2.3 GLSL → WGSL 对照（已按硬性流程核对）

| 官方 GLSL / 规范语义 | forward WGSL | 本次新增 WGSL | 偏离说明 |
| --- | --- | --- | --- |
| `factor *= texture(iridescenceTex, uv).r`（R 线性） | `gltfPBR.fs.wgsl` iridescence 采样块 | **不重采样**，采样后 `deferIridescenceFactor = iridescenceFactor` | 无数学 / UV / 单位偏离；仅暂存结果 |
| `thickness = mix(min, max, thicknessTex.g)`；无纹理取 max | 同文件厚度采样块 | 不改，defer 继续用 `mp.iridescence.w` | 目标模型无厚度纹理，与 forward 同值 |
| 薄膜 `I` / `iridFactor` 混合 | `lobe_iridescence.wgsl` + `gltfPbrLight.wgsl` | 不改 | 共享公式冻结 |
| defer 取参数 | `p.iridescenceFactor = mp.iridescence.x` | 改为 `p.iridescenceFactor = lobe1.iridescenceFactor` | 唯一工程偏离：用 GBuffer 传递已采样值，避免 defer 重绑材质纹理 |

---

## 3. 已实施改动

1. `src/we/core/shaders/function/encodeAndDecode.wgsl`：`packAnisoLobe1` / `unpackAnisoLobe1` 与 `st_anisoLobe1Fields` 增加 factor 字段；定稿通道为 `g` 低 16=strength(u16)、高 16=factor(u16)，`b`=ta(u16×2)、`a`=ba(u16×2)，并修正 octahedral decode 折叠符号。
2. `src/we/core/shaders/gbuffers/commonGBufferValue.wgsl`：新增 `deferIridescenceFactor : f32 = 0.0`。
3. `src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`：iridescence 采样块后写 `deferIridescenceFactor = iridescenceFactor;`；forward 光照输入不变。
4. `src/we/core/shaders/gbuffers/replace_gbuffer_output.fs.wgsl`、`replace_MSAAinfo_gbuffer_output.fs.wgsl`：同步新签名（三模式一致）。
5. `src/we/core/shaders/defer/deferRender.fs.wgsl`：`p.iridescenceFactor = lobe1.iridescenceFactor;`；`p.tbn` 仍用 GBuffer 中完整 `ta/ba`。
6. `src/we/core/material/gltfPbr/GltfPBRShader.browser.test.ts`：新增 defer 消费 `lobe1.iridescenceFactor` 的断言。
7. 相关格式 / 通道注释同步（`base.ts`、`st_gbuffer.fs.wgsl`、`st_MSAAinfo_gbuffer.fs.wgsl`、`DeferDrawCommandGenerator.ts`、`deferRender.fs.wgsl`）。

未改：GBuffer 格式与预算（已是 68B/60B）、binding 号、feature 位表、D6 容差、探针 UV、S2 参考值、共享 BRDF 公式。

---

## 4. 验证结果（2026-12-16）

| 项 | 结果 |
| --- | --- |
| adapter / 资源 | 68B 预算已由 anisotropy 修复实测；本次无格式变更、无 validation error |
| iridescence parity | 600×600 真实 GPU **三轮 6/6 PASS**，每轮 `maxΔ=0.0005`，`tol=0.0044` |
| anisotropy 回归 | 6/6 PASS，`maxΔ=0.0019`，`tol=0.0026`（与修复前一致） |
| 中间方案对照 | 重建 ba 的方案曾使 anisotropy 退化到 4/6（maxΔ=0.0093），已回退并改为 `b` 内复用 |
| 全门禁 | `npm run ci` 全绿：lint / format:check / check:quality / typecheck / 单测 / browser test / check:exports / build:lib / **121 GPU e2e** |
| 既有基线 | `git diff -- tests/e2e/baseline/` 为空 |
| 人工复核 | **待用户**在双画布 + orbit 下多角度复核 `s5_step6_parity_iridescence` |

---

## 5. 风险与边界

- **thickness 纹理**：本方案只透传逐像素 factor；带 `iridescenceThicknessTexture` 的模型仍有厚度常量近似偏离，需另立通道 / 格式变更，不得在此顺带扩范围。
- **factor / strength 精度**：均为 u16 unorm（步长 ≈1.5e-5）；9 探针 `CompareIridescence` maxΔ=0.0015，远低于 tol；其他模型需重新 parity。
- **ta / ba 精度**：均为 octahedral u16×2；9 探针 anisotropy maxΔ=0.0006。若后续组合 lobe 出现边界，先核对打包精度再决定是否调整。
- **e2e 门槛（已完成）**：用户已明确复核 parity 双画布与 `examples/gltfPbr/extensions/ext_iridescence.html`，按 [AGENTS.md](../../../../AGENTS.md) §三.5 新增 `e2e-cases/deferRender/defer_gltfPbr_iridescence.*` 与局部 GPU 基线（`npm run e2e-index`，既有基线零改动）。
- **不扩大范围**：不改薄膜公式、feature 位表、层序、容差、探针、S2 参考值；不做按模型名 / 探针位置的调参。

---

## 6. 待办

1. 用户人工复核 `s5_step6_parity_iridescence` 双画布，结论回填 D8 偏离记录与 S5-6 覆盖矩阵 M9。
2. 复核通过后新增 iridescence e2e + 局部 GPU 基线，刷新 `e2e-index`。
3. 最终再跑一次 `npm run ci`，确认既有基线零改动。
