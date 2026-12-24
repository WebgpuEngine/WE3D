# S5 步骤 1 · GBuffer `shadow` 合并（后补方案）

> **状态**：实施已完成（2026-12-14），本文为**后补方案**——按实际落地结果回填原理、数据契约、逐文件改动与验证记录，不引入新改动。
> **定位**：S5 六步数字步骤中的步骤 1，像素零变化，可独立提交；为后续步骤 3（B+ 资源）腾出 `pbr.a` 低字节作 `lobeFlags`。
> **依据**：[S5 工作方案](./S5-工作方案.md) §3 步骤 1、[GBuffer 方案](../gbuffer/README.md) §3 / §7、[D-05 / D-14](../gbuffer/README.md#8-缺陷登记gbuffer--defer-相关)。
> **前置阅读**：`design/shaders/shader-register-mechanism.md`、`design/shaders/wgsl-authoring-guide.md`（WGSL 改动前必读，已读）。

---

## 1. 目标与范围

把 GBuffer `pbr` 中零消费的 `acceptShadow`（1bit）与 `shadowKind`（3bit）从各自独占的 8bit 字节，合并进**一个字节** `shadow`，空出的 `pbr.a` 低字节改作 `lobeFlags`（供 S5 后续 lobe 快速开关）。

- **像素零变化**：`acceptShadow` / `shadowKind` 在 defer 全屏 pass 中只解码、不参与 `calcLightAndShadow()`（该函数签名无这两个参数，见 `deferRender.fs.wgsl:165-177`），因此编码方式变更不改变任何渲染像素。
- **格式零变化**：`pbr` 仍是 `rgba32uint`（16B / 16 个 8bit 字段），attachment 仍是 4 个、36B，**CPU 端 GBuffer 定义与 bind group 不变**。
- **范围**：纯 WGSL 改动 + 1 个 browser 契约测试；不涉及 TS 源码行为、不改公共 API、不新增 GPU 基线。

## 2. 数据契约（改造前 → 后）

`pbr` 四分量各通过 `encode_vec3f_and_u8_to_u32(rgb, u8)` = `(r<<24)|(g<<16)|(b<<8)|a` 打包，低 8 位为 `a`。

| 分量 | 改造前低字节 | 改造后低字节 | 其他 24bit |
| --- | --- | --- | --- |
| `pbr.r` | `materialKind`（不动） | `materialKind` | roughness / metallic / ao |
| `pbr.g` | `acceptlight`（不动） | `acceptlight` | albedo.rgb |
| `pbr.b` | `acceptShadow`（0/1） | **`shadow`（合并字节）** | emissiveRGB.rgb |
| `pbr.a` | `shadowKind`（0-7） | **`lobeFlags`（新，默认 0）** | emissiveIntensity.rgb |

`shadow` 位布局（与 GBuffer 方案 §3.1 一致）：

```text
bit7      = acceptShadow
bit6..4   = shadowKind
bit3..0   = 保留（默认 0）
打包: shadow = ((acceptShadow & 1) << 7) | ((shadowKind & 7) << 4)
解包: acceptShadow = (p >> 7) & 1;  shadowKind = (p >> 4) & 7
默认: acceptShadow=1, shadowKind=0 → shadow = 0x80 = 128
```

> 与旧 `encodeLightAndShadowFromU8x4ToU8bit(a,s,l,m)` 的区别：旧式把 `acceptlight`(bit3) 与 `materialKind`(bit0-2) 也打进同一字节，与 `pbr.r`/`pbr.g` 的实际落位二义；新函数**只打 a+s**，不复用旧函数（GBuffer 方案 §3.1 明确要求）。旧函数保留，供 `minimalClusteredPBR.fs.wgsl` 等 clustered 路径继续使用（其 GBuffer output 只写 color/depth，不消费 pbr）。

## 3. 逐文件改动

| 文件 | 改动 |
| --- | --- |
| `src/we/core/shaders/function/encodeAndDecode.wgsl:224-240` | 新增 `st_ShadowBits`、`encodeShadowToU8bit()`、`decodeShadowFromU8bit()`；clamp 输入到 1bit/3bit 后打包，解码用掩码移位 |
| `src/we/core/shaders/gbuffers/commonGBufferValue.wgsl:26-28` | 新增 `shadow:u32 = 128u`、`lobeFlags:u32 = 0u`；保留 `acceptShadow`/`shadowKind` 供材质 fs 继续赋语义值 |
| `src/we/core/shaders/gbuffers/replace_gbuffer_output.fs.wgsl:17-19` | `pbr.b` 低字节写 `shadow`、`pbr.a` 低字节写 `lobeFlags`（forward/defer） |
| `src/we/core/shaders/gbuffers/replace_MSAAinfo_gbuffer_output.fs.wgsl:12-14` | 同上（MsaaInfo） |
| `src/we/core/shaders/material/PBR/PBR.fs.wgsl:243` | `defer_4xU8InF16=encodeLightAndShadow...` → `shadow=encodeShadowToU8bit(acceptShadow,shadowKind)` |
| `src/we/core/shaders/material/phong/phongcolor.fs.wgsl:97` | 同上 |
| `src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl:944` | 同上 |
| `src/we/core/shaders/defer/deferRender.fs.wgsl:82-92` | `pbr_b.a` 经 `decodeShadowFromU8bit` 解出 `acceptShadow`/`shadowKind`；`pbr_a.a` 改名 `lobeFlags` |
| `src/we/core/gbuffers/gbufferEncoding.browser.test.ts`（新增） | D-14 契约单测：真实 GPU 往返 / 默认值 / 饱和 / 三材质 fs 一致性 / 输出与解包对齐 |

## 4. CPU 端是否需要改：不需要

核查结论（用户提问后补记）：

| 触点 | 结论 |
| --- | --- |
| `gbuffers/base.ts:122-130` `pbr = rgba32uint` + usage | 格式/usage/字节数/attachment 数量全不变，无需改 |
| `DeferDrawCommandGenerator.ts:108-112` binding 7 绑 `pbr` view | 只绑纹理 view，不做字节解码；解码在 WGSL，无需改 |
| `GBuffers.ts:203-216` pbr 清屏值 `[0,0,0,0]` | 解出 `acceptShadow=0, shadowKind=0`，与旧布局一致，无需改 |
| `material/base.ts:108` `acceptShadow?: boolean` | todo 字段，未进入 GBuffer 编码链路，无需改 |
| CPU 端 `Uint32Array`/`getMappedRange` 读回路径 | 无任何代码读取或解释 `pbr` 字节内容 |

CPU 端在**步骤 2**（非默认相机回写）与**步骤 3**（B+ 资源：`id→materialInstanceId` 映射、material storage buffer、`lobePixel0` attachment、36→52B）才会改动。

## 5. 验证记录

| 项 | 结果 |
| --- | --- |
| 契约单测 `gbufferEncoding.browser.test.ts` | 3 项通过：16 组 encode/decode 往返、默认 `0x80`、越界饱和 `(2,9)→240`、三材质 fs 与输出/解包源码一致性 |
| `npm run ci`（含真实 GPU e2e） | 全绿，**113 项 GPU e2e 通过**，其中 deferRender 6 项（box / pbr_1 / PBR_dirlight_1 / PBR_point_oneEntity_1 / pbr_rust / pbr_spot_1）全部通过 |
| GPU 基线 | `git diff -- tests/e2e/baseline/` 为空，既有基线零改动 → **像素零漂移成立** |
| 文档回填后 `npm run ci:no-e2e` | 全绿 |

## 6. 退出条件核对

- [x] 像素零变化：113 e2e + 6 张 deferRender 基线零漂移
- [x] 可独立提交：仅 WGSL + 1 测试，无跨步骤依赖
- [x] D-05 / D-14 缺陷状态已回填（`gbuffer/README.md` §8）
- [x] WGSL 硬性流程：原理与位契约见本文 §2，用户已在方向裁决中确认 B+ 主线；后补方案与实际落地一致

## 7. 边界与遗留

- 不改 S1 冻结的 `materialKind` 3bit 语义、`feature` 位表与互斥规则。
- `defer_4xU8InF16` 变量声明仍保留在 `commonGBufferValue.wgsl`（`minimalClusteredPBR` 路径仍赋值），新材质路径已不再使用它；彻底清理归 clustered 路径单独处理。
- `lobeFlags` 本步骤只占位（写 0），真正消费在步骤 4/5（几何 pass 写 lobe / defer 全屏 pass）。
