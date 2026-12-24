# S6-7 · WGSL 代码优化分析与编码方案（已执行）

> **状态**：2026-12-16 用户逐项拍板 S67-D1–D4 全 A，并确认 §5.1 官方 GLSL 逐行对照；四组全部编码完成。`npm run ci` 全绿（含 123 GPU e2e），既有基线零漂移；未新增 e2e、未更新 GPU 基线。
> **全程纪律**：四组各自独立编码、各跑一次 `npm run ci`，任一步漂移即回退；组 4 首次 `test:browser` 因 `vec2f` 用了 `.b` 非法 swizzle 报 WGSL 编译错（非像素漂移），改 `.x/.y` 后重跑全绿。
> **上位依据**：[S6-工作方案.md](./S6-工作方案.md) §3 S6-7（已放开「只分析不编码」）、§4 门禁；S6-4 清单 [S6-4-纹理链采样清单.md](./S6-4-纹理链采样清单.md) §1.6；S6-6 [S6-6-defer-materialKind清理.md](./S6-6-defer-materialKind清理.md)（已删 3 项，本步不重复）。
> **目的**：按用户定义覆盖三类优化——**① 图形学与数学问题**（重复计算、可化简公式、冗余采样、逐灯不变量）；**② WGSL 编码问题**（死字段、if/select、include 重复、struct 精度）；**③ 编程逻辑问题**（死代码、重复读取、重复条件判断）。对达标项直接编码收口，既有基线零漂移。
> **退出条件**：分析报告完成且每项有证据/收益/风险/像素影响/门禁分级；「本阶段可执行」项编码完成、`npm run ci` 全绿、既有基线零漂移；不新增 e2e 用例或 GPU 基线。

---

## 1. 分析范围与对齐

| 维度 | 本次范围 | 依据 |
| --- | --- | --- |
| 主 FS | `gltfPBR.fs.wgsl`、`gltfPbrLight.wgsl`、`function/brdf/*.wgsl`、`ibl_fn.wgsl` | gltfPbr 材质主路径与共享 BRDF |
| defer 全屏 | `deferRender.fs.wgsl`、`gbuffers/*.wgsl` | S6-6 收口后的形态 |
| SHR | `shaderRegister.ts` 的 `#includeFile`/`#replace`/`#reflection` 展开 | 编译期机制；`formatShaderOfFeature` 属 S6-5，不在本步 |
| 前测对齐 | S6-1：额外纹理槽全 0、静态采样 0、变体稳定（5/10/10/8） | 说明当前无纹理/变体热点，本步聚焦代码级开销 |
| 采样清单对齐 | S6-4：18 材质采样 + 7 IBL 采样；原 §1.6 判「IBL 无显著收敛空间」 | **已闭环**：S6-4 于 2026-12-16 复核修订（新增 §1.3.1、改 §1.6），确认 sheen LUT 同 UV 重复 + `select` 无条件采样，归本方案 G1/G2 处置 |
| 不重复劳动 | S6-6 已删 `lobeFlags` 解码、Phong 3 未用变量、2 段注释 | 本步候选已排除这 3 项 |

> 工作区内无本地 `.glsl`；硬性流程要求的官方参考在外部 `../gltf/glTF-Sample-Renderer`（1.1.0）。G 组编码前须取该参考做逐行对照。

---

## 2. 候选清单 · 第一类：图形学与数学问题

> 标注：像素影响「否（预期）」= 数学等价、需 e2e 证明；「会/可能」= 存在 fp 舍入或语义变化风险。

### G1 · sheen LUT 同 UV 重复采样（高收益，需确认）
- 证据：`gltfPbrLight.wgsl:118-120`（`.r`）与 `:334-336`（`.b`）——纹理/采样器/UV/LOD **完全相同**（均 `clamp(vec2f(NdotV, p.sheenRoughness),0,1)`，lod=0），仅取通道不同。
- 建议：合并为一次 `textureSampleLevel(...).rb`，`:118` 取 `.r`、`:334` 复用同一局部量取 `.b`。但她俩位于函数不同作用域（`:118` 在入口、`:334` 在 `if(hasSheen)` IBL 段），合并需把 `.rb` 提升到 `hasSheen` 分支内共享。
- 收益：sheen 像素 sheen LUT 采样 **2→1**；非 sheen 像素配合 G2 可 **1→0**。S6-4 §1.6 的「无收敛空间」已于 2026-12-16 复核修订（S6-4 §1.3.1 确认此机会，归本项 G1/G2 处置）。
- 像素：否（预期逐位一致）；**需 GLSL 对照 + 用户确认**（采样点数量变更属硬性流程 §1）。
- 门禁：`test:browser` + `npm run ci`（含 e2e）零漂移。

### G2 · `select` 不短路导致无条件采样（高收益，需确认）
- 证据：`gltfPbrLight.wgsl:118-120`：`sheenE_V = select(0.0, textureSampleLevel(...), hasSheen)`——WGSL `select` 两操作数均求值，`hasSheen=false` 时仍采 1 次。同类：`:302-303`（`fullIorFresnel` 时仍算完整 Fresnel）、`:340`（`iblEnabled=false` 时 `:334-339` 两次采样与乘法白做）。
- 建议：昂贵分支改 `if (hasSheen) { ... }` 早退；廉价 `select`（`:115,123,150,280,307,347`）保留。`textureSampleLevel` 显式 LOD，改分支不引入 uniformity 问题。
- 收益：非 sheen / 非 IBL 像素省采样与乘加。像素：否；**需 GLSL 对照 + 用户确认**。

### G3 · 逐灯循环内不变量未外提（中收益，纯外提）
- 证据：`gltfPbrLight.wgsl:182-183`：`dot(p.tbn[1], wo)` / `dot(p.tbn[0], wo)` 在逐灯循环（`:157-257`）内每次重算，但 `wo`(`:99`) 与 `p.tbn` 均为逐像素不变量。
- 建议：提到循环外算一次。其余不变量（F0/f0Base/f0/f90、iorF0、ccWeight、sheenE_V、iorScale、volumeTransmission、irid 三项、envBRDF）S6-4 已确认**正确外提**，勿重复。
- 像素：否（纯外提）；不需 GLSL 对照；`npm run ci` 收口。

### G4 · 公共子表达式（中收益，纯 CSE）
| 项 | 证据 | 建议 |
| --- | --- | --- |
| G4a | `gltfPbrLight.wgsl:168` `radiance=light.color*attenuation*NdotL` 与 `:251` `intensityCC=light.color*attenuation` | 提 `let intensity=light.color*attenuation`，保持乘法顺序 `(c*a)*N` |
| G4b | `gltfPbrLight.wgsl:240` 与 `:341` `1.0 - sheenMax*sheenE_V` | 逐像素常量算 1 次复用 |
| G4c | `gltfPbrLight.wgsl:300,317,330,340,355` 5 次 `p.transmission.z` | 入口缓存 `let iblIntensity=p.transmission.z` |
| G4d | `gltfPBR.fs.wgsl:474-475` `pbr.mrAlpha.y` 2 次；`:524,534` `pbr.transmission.x` 2 次；`:619,635` `pbr.iridescence.w` 2 次 | 局部缓存；保持后续 `roughness*mr.g` 链原样 |
| G4e | `deferRender.fs.wgsl:182,190,210` 3 次 `normalize(normal.rgb)` | 算 1 次 `let n=normalize(normal.rgb)` 复用；⚠️ `:181 p.normal=normal.rgb` **不可**顺手改成归一化值 |
- 像素：否（预期）；不需 GLSL 对照；`npm run ci` 收口。

### G5 · 图形学/数学「看似可优化但会改像素」——禁改登记
| 项 | 证据 | 不可动理由 |
| --- | --- | --- |
| G5a | `gltfPBR.fs.wgsl:587,674` 双层 `normalize(tbn*normalize(...))` | TBN 由导数构造非严格正交，去内层会改像素 |
| G5b | `lobe_specular.wgsl:28-30` 两次 Schlick（G1 对照） | S2 冻结形态，fp reorder 风险 |
| G5c | `brdf_ibl.wgsl:17-31` 两次 IBL Fresnel | O3 `getIBLGGXFresnel` 冻结 |
| G5d | `gltfPbrLight.wgsl:104` `select(max(dot(p.normal,wo),0), p.ndotvOverride,...)` | forward 哨兵 -1 / defer 全精度覆盖，S5 parity 已锁 |
| G5e | `brdf_f.wgsl:10-13` `pow(1-cos,5)` 未 clamp；`brdf_g.wgsl` 两版 G 并存；`deferRender.fs.wgsl:307-309` diffuse 被 radiance 乘两次；`lobe_clearcoat.wgsl:24-26` 阈值短路 | legacy / defer 有意偏离 + NaN 保护，改即漂移 |
| G5f | `gltfPBR.fs.wgsl:475,483` 两次 `max(...,1e-4)`；`:547-551` 透射二次 clamp | S2 冻结，base<1e-4 时行为不同 |
| G5g | `gltfPBR.fs.wgsl:721` aniso frame 的 `dpdx/dpdy` 与 `:586` clearcoat TBN 重复导数 | S5-D8：两次导数在不同上下文分叉，合并会楔形缺失 |

---

## 3. 候选清单 · 第二类：WGSL 编码问题

### W1 · 共享参数结构体 3 个从未被消费的字段（中收益，中风险）
- 证据：`gltfPbrLight.wgsl:35,36,39` 的 `geometricNormal:vec3f`、`normalUv:vec2f`、`vertexTangent:vec4f`——共享函数全文零引用；但两端仍逐像素赋值：`gltfPBR.fs.wgsl:417,418,421`、`deferRender.fs.wgsl:182,183,185`（已逐条 `search_content` 确认仅这 6 处赋值、0 处读取）。
- 建议：从 `st_gltfPbrLightParams` 删 3 字段及两端赋值；配合 G4e 的 `normalize` 复用。
- 风险：中（跨 2 宿主的 struct 契约改动，需 browser 测试覆盖 struct 布局与编译）。像素：否。
- 门禁：`test:browser` + `npm run ci`。

### W2 · `if → select` 与 `select → if`（低-中收益）
- W2a：`gltfPBR.fs.wgsl:159-162` `gltfPbrSelectUv` 的 `if(texCoord>=0.5){return uv1;}return uv0;` → `return select(uv0,uv1,texCoord>=0.5);`（调用约 12 次）。像素：否，极低风险。
- W2b：G2 的昂贵 `select → if`（已在第一类列，不重复计数）。

### W3 · struct / 精度 / padding（登记，本阶段不动）
- `gltfPBR.fs.wgsl:30-34` 注释写「共 768 B」实为 800 B——**仅改注释**可纳入（不改布局，D3=A 冻结）。
- `:47-48,101-102,110-111` 的 `_corePad*/_sheenPad*/_iridescencePad*` 为 16 B 对齐必需，**不可压**。
- `deferMaterialParams.wgsl:12` `iorF0:f32` WGSL 无读取，删需改 96 B 表布局 → 中风险，**登记不实施**。
- 全 `shaders/` 无 `enable f16`/`vec*h`，仅手工位打包；GBuffer f16 量化已用全精度 NdotV 补偿 → **不建议 f16**。

### W4 · include 依赖与重复定义（登记，本阶段不动）
- 核查结论：当前**无**重复定义——`include.ts:135-142` 把 `brdf_f/d/g/metal_dielectric/ibl` 拼进 `PBRfunction.wgsl`；`deferRender.fs.wgsl:42` include PBRfunction（含这 5 个纯函数）+ `:48-54` 只 include lobe 文件；`gltfPBR.fs.wgsl:17-21` 直接 include brdf_* 且不 include PBRfunction。
- 潜在风险：`st_gltfPbrLightRange` + 3 个 hook 在 `gltfPBR.fs.wgsl:200-218,320-357` 与 `deferRender.fs.wgsl:57-101` 各写一份；SHR 单遍展开不去重，若同时 include PBRfunction 与 brdf_* 会重复定义。→ 建议加门禁注释/测试，**不改现状**。

---

## 4. 候选清单 · 第三类：编程逻辑问题

### L1 · 重复 uniform / storage 读取（中收益，纯缓存）
- `deferRender.fs.wgsl`（S6-6 后行号）：`mp.featureMask.x` 2 次、`mp.clearcoat.x/.y` 各 2 次、`mp.sheenColor/.sheenRoughness` 各 2 次、`mp.iridescence` 整体+`.w`——storage buffer 读取比 uniform 更贵，进入 `isGltfPbr` 分支后一次 `let featureLow=mp.featureMask.x; let cc=mp.clearcoat; ...` 复用。
- `gltfPBR.fs.wgsl` 的重复字段读已并入 G4d。
- 像素：否（预期）；不需 GLSL 对照；`npm run ci` 收口。

### L2 · legacy 分支重复索引 storage 数组（低收益，仅 legacy）
- `deferRender.fs.wgsl`（legacy `calcLightAndShadow` 内）：先 `let onelight=u_lights.lights[i]`，后又 4 次 `u_lights.lights[i].color/.position/.intensity/.kind` → 统一用 `onelight.*`。
- 像素：否（同一次读取副本）；但属 legacy 90 张基线路径，需 `npm run ci` 全绿。

### L3 · 死代码 / 注释（低收益，先核对 diff 不重复 S6-6）
- L3a：`gltfPBR.fs.wgsl:164-198` 旧 TBN + 旧签名大段注释（约 35 行）。
- L3b：`lobe_anisotropy.wgsl:6-88` 旧实现注释（约 80 行），当前生效实现在 `:97-206`。
- L3c：`phongFunction.wgsl:5 phongColorDS`、`:26 dotNormal` 全仓无调用，却被 `deferRender.fs.wgsl:43` include 白编译 → 中风险（legacy 契约），需回归。
- L3d：`deferRender.fs.wgsl` 残留注释（`:6,18,22-26,45` 等）——**须先 `git diff` 核对与 S6-6 已删 3 项不重叠**。
- L3e：`commonGBufferValue.wgsl:50` `defer_4xU8InF16` 仅剩注释引用，但同区 `depthmap/alphamap/envmap_enable` 被 legacy PBR 使用 → 不能直接删共享 include，**登记不实施**。
- 像素：否；`npm run ci` 收口。

### L4 · 重复条件判断（低收益）
- `gltfPBR.fs.wgsl:649` 与 `:720` 对 `V_BIT_ANISOTROPY` 同一 condition 判 2 次 → 缓存 1 次布尔。
- `lobeFlags` 的 6 次 `gltfPbrHasFeature`+6 次 `select`（`:730-736`）→ 位表连续（19–24 对应 bit0–5），可 `(pbr.featureMaskLow >> 19u) & 0x3fu` 一次移位等价替代（**运行时等价改写，非 S6-5 编译期特化**）。
- 像素：否（需断言位表连续不变）；`npm run ci` 收口。

---

## 5. 分组拍板表（S67-D1–D4）

> 2026-12-16 用户逐项拍板：**S67-D1=A / D2=A / D3=A / D4=A**，附禁改清单全部不动。G 组（D2）编码前另需 GLSL 逐行对照确认（硬性流程步骤 2–3）。

| # | 决策项（对应用户分类） | 推荐 | 执行含义 |
| --- | --- | --- | --- |
| S67-D1 | 第一类·图形学/数学：纯 CSE/外提（G3/G4） | **先做** | 不需 GLSL 对照，`npm run ci` 零漂移收口 |
| S67-D2 | 第一类·采样点变更（G1/G2） | **需对照后做** | 先取官方 GLSL 逐行对照 + 你确认，再编码 |
| S67-D3 | 第二类·WGSL 编码（W1/W2 + G4e） | **做 W1/W2，登记 W3/W4** | struct 删字段需 browser 覆盖；padding/f16/include 重构不动 |
| S67-D4 | 第三类·编程逻辑（L1–L4） | **做 L1/L2/L4，L3 先核对 diff** | 纯缓存/等价改写；死代码先排除与 S6-6 重叠 |
| 附 | 禁改清单 G5 + 登记项 W3/W4/L3e | **全部登记不动** | 冻结公式/有意偏离/需更高门槛，写进本文防误改 |

### S67-D1 · 数学纯等价项（G3/G4）

| 选项 | 做法 |
| --- | --- |
| **A（推荐）** | 编码 G3（tbn·wo 外提）+ G4a–G4e（CSE/缓存）；每项独立可回退，`npm run ci` 零漂移 |
| B | 只登记不编码 |
| C | 暂缓，等前测证明热点 |

### S67-D2 · 采样点变更项（G1/G2）

| 选项 | 做法 | 影响 |
| --- | --- | --- |
| **A（推荐）** | 取外部 `glTF-Sample-Renderer` 的 IBL/sheen GLSL 做逐行对照 → 你确认 → 编码 G1+G2，e2e 零漂移 | 唯一明确「减少纹理取数」的机会；流程最严 |
| B | 只做 G1（同 UV 合并），G2 暂缓 | 收益减半，风险更低 |
| C | 本阶段不做，留 S6-5 一起 | 与 S6-5 未进入状态绑定，不推荐 |

### S67-D3 / S67-D4 · 编码与逻辑项

- D3 推荐 A：W1 删 3 个未消费 struct 字段 + 两端赋值（配合 G4e），W2a `if→select`；W3/W4 仅登记。
- D4 推荐 A：L1 storage 读缓存、L2 legacy 数组索引复用、L4 重复条件判断 + lobeFlags 移位等价；L3 先核对与 S6-6 已删项不重叠再做。

### 5.1 G1/G2 官方 GLSL → WGSL 逐行对照（硬性流程步骤 2，2026-12-16 用户已确认）

> 官方参考：`d:/tools/tom/gltf/glTF-Sample-Renderer/glTF-Sample-Renderer-1.1.0/source/Renderer/shaders/`（`ibl.glsl`、`pbr.frag`、`material_info.glsl`）。WE3D 当前 WGSL：`src/we/core/shaders/function/brdf/gltfPbrLight.wgsl`（下行号为组 1–3 编码后的当前值）。

| # | 官方 GLSL | WE3D WGSL（当前） | 通道 / UV 对应 | 判定 |
| --- | --- | --- | --- | --- |
| A | `pbr.frag:216` `albedoSheenScalingLUT(NdotV,r)`（E 能量削减，`.r`） | `:118-122` `sheenE_V = select(0.0, textureSampleLevel(u_ibl_sheen_lut, ..., clamp(vec2f(NdotV, r),0,1),0).r, hasSheen)`；`sheenEnergyScale=1-sheenMax*sheenE_V` | `.r`，UV=(NdotV,r) ✅ | G4b 已复用为逐像素常量 |
| B | `pbr.frag:330` 同 A（punctual 第一项） | 复用 A（`:253 min(sheenEnergyScale, ...)`） | 同 A ✅ | 官方逐灯重算，WE3D 常量复用 |
| C | `pbr.frag:331` `albedoSheenScalingLUT(NdotL,r)` | `:254-256` `1-sheenMax*textureSampleLevel(u_ibl_sheen_lut, ..., clamp(vec2f(NdotL,r),0,1),0).r` | `.r`，UV=(NdotL,r) ✅ | **UV 不同，不可并入 G1** |
| D | `ibl.glsl:154-155` `texture(u_CharlieLUT, clamp(vec2(NdotV,r),0,1)).b`（IBL brdf） | `:346-348` `textureSampleLevel(u_ibl_sheen_lut, ..., clamp(vec2f(NdotV,r),0,1),0).b` | `.b`，UV=(NdotV,r) ✅ | 与 A 同纹理/同 UV/同 LOD → **G1 合并依据** |
| E | `pbr.frag:220` `color = f_sheen + color*albedoSheenScaling` | `:352` `sheenIbl = select(vec3f(0), sheenEnv*p.sheenColor*sheenBrdf*iblIntensity, iblEnabled)`；`:353-355` 削减乘链 | — | `:352 select→if` 即 G2 |

**关键判定**
1. **通道语义**：官方 `.r` 来自 `u_SheenELUT`（`material_info.glsl:429-432`）、`.b` 来自 `u_CharlieLUT`（`ibl.glsl:155`），是两张独立纹理但 UV 相同；WE3D 由 P-03 预合成为 `charlie_lut.hdr` 的 R/B 两通道（`P-03-sheen.md:127,133,356`；声明 `bindgroup.wgsl:8-10`）。G1 合并为一次 `.rb` 与官方通道/UV 语义**同构**，同一 texel 取数、无中间算术 → 逐位等价，无 fp 差异。
2. **select→if（G2）**：WGSL `select(a,b,c)` 与 GLSL `mix(a,b,t)` 同为函数调用、两操作数均求值；官方 sheen 用 `#ifdef MATERIAL_SHEEN` 编译期门控（`pbr.frag:214,328`），关闭时零采样。故 `:118` 与 `:352` 改 `if` 早退是**向官方靠拢**，值逐位不变。
3. **uniformity**：`textureSampleLevel`（显式 LOD）不要求 uniform control flow，改分支不引入 uniformity 错误。
4. **门控口径保持**：`hasSheen` 按 feature bit21（扩展存在性），对应官方按扩展存在性 `#ifdef`；扩展存在但色值为 0 时官方仍进分支采样、WE3D 同样进 `if` 并用 `sheenMax=0` 自然退化，不会误关。
5. **不可并入项**：C（NdotL，`:254`）UV 不同，属 sheen 能量守恒必需，保持独立。

> 编码方案（用户确认后已执行）：函数入口以 `var sheenLutRb : vec2f` 承载一次 `.rb` 采样（受 `if(hasSheen)` 门控），入口用 `.x`（=r）、IBL 段用 `.y`（=b）；`:118` 与 `:352` 的 `select` 改 `if` 早退；C（NdotL）保持原样。收口 `npm run ci` 零漂移。
> 编码注记：`vec2f` 的 swizzle 只有 `x/y` 与 `r/g`，不能用 `.b`（首次编码误用 `.b` 触发 WGSL 编译错，已改 `.x/.y`）。

---

## 6. 实施步骤（逐组拍板后按序）

1. **逐组拍板**：S67-D1–D4；G 组（D2）另需 GLSL 逐行对照 + 用户确认（硬性流程步骤 2–3）。
2. **禁改清单归档**：将 G5、W3/W4、L3e 写入本文 §7，作为后续防误改契约。
3. **编码顺序**（可独立回退、逐组提交）：
   - 组 1（S67-D1=A）：G3 + G4 → `test:browser` + `npm run ci`；
   - 组 2（S67-D4=A）：L1 + L2 + L4 + L3（先核对 diff）→ `npm run ci`；
   - 组 3（S67-D3=A）：W1 + W2a → browser struct 布局/编译覆盖 + `npm run ci`；
   - 组 4（S67-D2=A）：G1 + G2 → GLSL 对照确认 → `npm run ci`。
4. **门禁**：任何 gltfPbr 改动收口必须 `npm run ci`（含 123 GPU e2e）；既有基线零漂移；像素差异按 D7=A 立即回退、不更新基线。
5. **收尾**：填 §8 执行结果；更新 README 与 S6-工作方案 S6-7 状态。

---

## 7. 禁改清单（后续防误改契约）

- **G5 全部**：双层 normalize、两次 Schlick、两次 IBL Fresnel、NdotV 哨兵、pow 未 clamp、两版 G、diffuse 二次乘 radiance、clearcoat NaN 短路、双 max clamp、透射二次 clamp、aniso 重复导数——均为冻结/有意偏离/S5 parity 锁定。
- **W3/W4**：16 B padding 不可压、f16 不建议、`iorF0` 删字段需改表布局、include 重复定义风险与 hook 宿主契约抽取——登记不动。
- **L3e**：`commonGBufferValue.wgsl` 共享 include 的 `depthmap/alphamap/envmap_enable` 被 legacy 使用，不能直接删。
- **S6-5 关联**：feature 编译期特化未进入（E1–E4 未满足），本步只做运行时等价改写（L4 的 lobeFlags 移位），不实现 `#ifFeature`。

---

## 8. 定稿摘要

- S6-7 目的（用户定义）：① 图形学/数学优化 ② WGSL 编码优化 ③ 编程逻辑优化；三类候选均列于 §2/§3/§4。
- 推荐拍板：S67-D1=A（数学 CSE/外提先做）/ D2=A（采样点变更需 GLSL 对照确认后做）/ D3=A（struct 删字段 + select）/ D4=A（逻辑缓存 + 移位等价 + 死代码核对）。
- 本步完成后：分析报告 + 分组编码结果 + 全绿零漂移证据；不改 lobe 语义、不新增 e2e/GPU 基线、不实现 `#ifFeature`。

---

## 9. 执行结果（已完成）

- **拍板**：S67-D1=A / D2=A / D3=A / D4=A，附禁改清单全部不动（2026-12-16 用户逐项确认）。
- **组 1（D1=G3+G4）已编码**：`gltfPbrLight.wgsl` 增 `iblIntensity`/`sheenEnergyScale` 局部、aniso dot 在 `hasAnisotropy` 门控下提前算一次、`intensity=light.color*attenuation` 供 radiance 与 clearcoat 共用；`gltfPBR.fs.wgsl` 缓存 rawRoughness/transmissionFactor/iridescenceMax；`deferRender.fs.wgsl` 复用 `normalizedN`。`npm run ci` 全绿（123 GPU e2e，零漂移）。
- **组 2（D4=L1/L2/L4+L3）已编码**：`deferRender.fs.wgsl` 缓存 `featureLow/ccParams/sheenCol/sheenRough/iridParams`、legacy PBR 用 `onelight.*` 替 4 次数组索引；`gltfPBR.fs.wgsl` 缓存 `hasAnisotropyFeature`、lobeFlags 改 `(featureMaskLow>>19u)&0x3fu` 一次移位；删 L3a（旧 TBN/旧签名注释）与 L3b（lobe_anisotropy 旧实现注释）。`npm run ci` 全绿（123 GPU e2e，零漂移）。
- **组 3（D3=W1/W2）已编码**：`st_gltfPbrLightParams` 删 `geometricNormal/normalUv/vertexTangent` 三字段及两宿主赋值；`gltfPbrSelectUv` 的 `if→select`。`npm run ci` 全绿（123 GPU e2e，零漂移）。
- **组 4（D2=G1/G2）已编码**：用户确认 §5.1 官方 GLSL 逐行对照后编码——sheen LUT 同 UV/LOD 的 `.r`（E(x)）与 `.b`（IBL brdf）合并为函数入口一次 `.rb` 采样（`if(hasSheen)` 门控），IBL 段复用 `sheenLutRb.y`，逐灯 `.r`（UV=NdotL）保持独立；入口 `select→if`、IBL 段 `select→if` 两处早退。sheen LUT 采样：非 sheen 像素 1→0、sheen 像素 2→1。
  - 一次复盘：首次编码对 `vec2f` 用了非法 swizzle `.b`，`test:browser` 报 WGSL 编译错（非像素漂移），改 `.x/.y` 后重跑全绿。
- **门禁纪律**：四组各跑一次 `npm run ci`，均 123 GPU e2e 通过、既有基线零漂移；以最终 e2e 结果为准。未新增 e2e、未执行 `test:baseline` / `e2e-index`；每组独立可回退。
- **结论**：S6-7 完成（四类候选全部处置）；禁改清单 G5/W3/W4/L3e 保持不动；未实现 `#ifFeature`（S6-5 未进入）。可进入 S6-8 后测与收口。
