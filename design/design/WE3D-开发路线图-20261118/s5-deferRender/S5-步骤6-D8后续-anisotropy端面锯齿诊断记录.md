# S5 步骤 6 · D8 后续 anisotropy 端面锯齿诊断记录

> **状态**：**已修复并收口（2026-12-16）**。根因为 octahedral 解码折叠符号写反（`encodeAndDecode.wgsl` 两个 decode 函数），已按用户确认实施修正（§4.3 / §10）。真实 GPU parity：anisotropy 临时 9 探针（含 3 端面）`PASS 9/9 maxΔ=0.0006`，iridescence 同 9 探针 `PASS 9/9 maxΔ=0.0015`；`npm run ci` 全绿（295 单测 / 134 browser / 123 GPU e2e），既有基线零改动。临时探针与诊断脚本已删除；两处早期实验改动（ta 提 u16 + forward 复用 fs frame）已并入确定方案。**人工复核已通过**，已新增 `defer_gltfPbr_anisotropy` / `defer_gltfPbr_iridescence` e2e + 局部 GPU 基线。`lobePixel1` 通道契约已由用户确认为确定方案并落地（§6），无遗留裁决项。
> **归属**：[S5 步骤 6 三模式回归与收口](./S5-步骤6-三模式回归与收口.md) §6 D8；覆盖矩阵 M8。
> **依据**：[D8 parity 偏离记录](./S5-步骤6-D8-parity偏离记录.md) §3–§5；[iridescence 专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md) §2.1（数据契约）；[S5-5 parity 工具](../../../../examples/deferRender/s5_step5_parity_common.ts)；[AGENTS.md](../../../../AGENTS.md) §三.3 / §三.5。

---

## 1. 问题现象

用户反馈：`examples/deferRender/s5_step6_parity_anisotropy.html` 的右球（各向异性球）**端面（圆盘面）与 forward 视觉效果不同**：

- forward：端面是均匀的放射状拉丝高光；
- defer：端面出现**大楔形暗区、单方向高光缺失**，呈扇形分块；
- 球面本体两侧视觉一致，差异集中在端面。

6 点官方探针（left / left-up / center / right-up / right / bottom）此前实测 **PASS 6/6（maxΔ=0.0019）**，并未覆盖端面，因此该视觉缺陷逃过了数值判据。

---

## 2. 复现口径

在 `s5_step5_parity_common.ts` 的 `V_PROBES` 中临时追加 3 个端面探针（诊断结束后已移除）：

| 探针 | UV | 位置 |
| --- | --- | --- |
| `endcap-a` | (0.545, 0.42) | 右球端面 |
| `endcap-b` | (0.55, 0.55) | 右球端面 |
| `endcap-c` | (0.575, 0.48) | 右球端面 |

沿用既有固定口径：600×600、`toneMapping: linear`、黑背景、读 tone mapping 前 `GBuffer.color` HDR，判据 `≤ max(0.002, 0.005 × abs(S2))`（D6）。采集脚本为临时文件，跑完即删。

**实测（真实 GPU）**：整体 `maxΔ=0.0975`，`probes=7/9`；`endcap-a` ch0 `S2=0.1403 / S5=0.0451`，`Δ=0.0952`（tol=0.002，超约 47 倍）。原 6 个球面探针仍全部 PASS。

> 截图对照：`test-results/aniso-forward-final.png` / `aniso-defer-final.png`（被 git 忽略）；右球端面楔形差异清晰可见。

---

## 3. 逐层诊断（中间量 dump，全部已回退）

把共享函数 `gltfPbrLightShared()` 的返回值临时替换为各中间量，在同一批探针上对照 forward(S2) 与 defer(S5)：

| 量 | 对照结果 | 结论 |
| --- | --- | --- |
| `p.normal` | 逐探针完全一致（例 `endcap-a` 两侧 `-0.9170, 0.0892, 0.3875`） | 非 f16 法线量化问题 |
| `p.roughness` / `p.anisoAlphas` | 逐探针完全一致（端面两侧 `0.1000, 0.2573, 0.0100`） | 非粗糙度 / alphaT 问题 |
| GBuffer `lobePixel1` raw（r/g/b/a u32） | **逐字节完全一致**（例 `endcap-a r=1054271602 g=32768 b=3787140292 a=392839150`） | 几何 pass 写入两场景相同 |
| `p.tbn[0]` / `p.tbn[1]` | **显著分叉**：`endcap-a` ta S2=`(-0.3999, 0.5913)` / S5=`(-0.6488, 0.7179)`；`right-up` S2=`(-0.1570, 0.9492)` / S5=`(-0.4192, 0.8931)` | **差异定位到各向异性切线基** |

补充验证：

- octahedral u16 编解码往返在 GPU compute 上误差约 `1e-5`（对观测向量精确），排除编解码精度本身；
- 手动按 WGSL 解码逻辑还原 GBuffer `endcap-a` 的 `b=3787140292` → `ta=(-0.6488, 0.7179, -0.2523)`，**正是 defer 的 tbn**，而非 forward 的 tbn；
- 常数标记测试（共享函数对 aniso 像素固定返回 `(0.123,0.456,0.789)`）在两侧探针都出现，证明两模式的 lighting pass 都经过共享函数，dump 路径可信。

---

## 4. 根因线索与关键矛盾（矛盾已于 §4.2 解释）

**线索**：GBuffer 中存的切线基 = defer 读到的切线基；forward 光照用的是**另一套**切线基。二者的 `p.normal`、`roughness`、`anisoAlphas` 都相同，唯一分叉就是 `p.tbn`。端面法线近乎恒定、切线绕圈旋转，切线基的细微方向差会被各向异性 D/G 放大成扇形楔块与单方向高光缺失。

**矛盾（曾未解释，现确认差异在 GBuffer 解码端）**：raw GBuffer 逐字节一致，forward 薄包装 `gltfPBR.fs.wgsl` 又把 fs 几何 pass 算出的 `anisoTbn` 作为参数传给 `gltfPbrLight()`，但 forward 光照阶段的 `p.tbn` 仍不等于 GBuffer 解码值。当时的推测（均已排除，见 §4.2）：

1. forward 材质 pass 的 lighting 与几何 pass 写 GBuffer 虽在同一 shader，但 `gltfPbrAnisoFrame` 依赖 `dpdx/dpdy`，不同 draw / quad 上下文产生不同 frame；
2. forward 与 defer 的两个 Scene 各自跑一份几何 pass，raw 对齐但 forward lighting 侧仍有独立导数计算路径；
3. octahedral 编码 / 解码在极端向量（`n.z` 折叠边界）上与 scalar 直算存在非对称误差，尽管常规往返测试精确。

---

## 4.1 参数（输入）一致性审计（2026-12-16 续）

先按优先级核对「共享 WGSL 是否同一份」「输入参数是否一致」，再谈原因。

### 4.1.1 WGSL 代码：一致

- `gltfPBR.fs.wgsl:359` 与 `deferRender.fs.wgsl:103` 都 `#includeFile "function/brdf/gltfPbrLight.wgsl"`，`gltfPbrLightShared(p)` 是同一份数学体；`lobe_anisotropy.wgsl` 的 `gltfPbrAnisoD/V/Alphas/Frame/IblBentNormal` 也是同一份 include。
- 两侧 hook 不同（forward 走 clustered 查表 + 透射背景，defer 走全灯范围 + 退避值），但本例无 clustered / 无透射，均退化为 `gltfPbrFullLightRange()`，不产生差异。
- 候选修复 #2 后，forward 的 `p.tbn = anisoTbn`（`gltfPBR.fs.wgsl:424`）来自 fs 几何 pass，defer 的 `p.tbn = mat3x3f(lobe1.ta, lobe1.tb, normalize(normal.rgb))`（`deferRender.fs.wgsl:221`）来自 GBuffer 解码。写入侧 `deferAnisoTa/Tb = anisoTbn[0]/[1]`（`gltfPBR.fs.wgsl:724-725`）与 forward 用的是同一 f32 值，raw GBuffer 逐字节一致也印证了这一点。**差异只发生在 defer 的「解码端」。**

### 4.1.2 输入参数：多项不一致，但只有一项能造成 0.0975 量级差异

| 参数 | forward | defer | 是否致因 |
| --- | --- | --- | --- |
| `p.tbn[0]/[1]` | f32 原始 `ta/tb` | octahedral 解码值 | **是（根因，见 §4.2）** |
| `p.tbn[2]` | f32 着色法线 `n` | GBuffer rgba16float 法线 | 否（第三列不参与 D/V；量化 ~1e-3） |
| `p.anisoAlphas` | `gltfPbrAnisoAlphas(roughness_f32, strength_f32)` | 同函数，输入为 u16 量化值 | 否（~1e-5，且 dump 一致） |
| `p.anisotropyStrength` | f32 采样值 | u16 unorm | 否（~1e-5） |
| `p.normal` | f32 插值法线 | GBuffer 量化法线 | 否（dump 一致） |
| `p.worldPosition` | `fsInput.worldPosition` | 深度反投影 | 否（NDC z 逆 VP 对透视精确；否则 6 球面探针不会 PASS） |
| `p.ndotvOverride` | -1（现算） | GBuffer f32 位模式 | 否（数值等价） |
| `p.vertexTangent` / `p.anisotropyDir` | 有值 | 死字段 / per-material 假值 | 否（共享函数已不消费） |
| `p.frontFacing` | `materialFrontFacing` | 恒 1 | 否（翻转已在几何 pass 的 frame 里） |
| `p.ccNormal` / `p.rawRoughness` / `p.modelScaleAndOrientation` | forward 原值 | 量化 / 近似值 | 否（本例无 clearcoat / 透射） |

模型侧补充：`CompareAnisotropy.glb` 的 primitive 只有 `POSITION/NORMAL/TEXCOORD_0`，**无 `TANGENT`**，因此 `gltfPbrAnisoFrame()` 走 UV 导数分支（`lobe_anisotropy.wgsl:173-178`）。端面 UV 导数退化，切线在切平面内绕圈旋转，`ta/tb` 的 z 分量会大范围取负值——这正是触发解码折叠分支的几何条件。

---

## 4.2 根因确认：octahedral decode 的折叠符号写反

`src/we/core/shaders/function/encodeAndDecode.wgsl` 的 `decodeU8x2ToOctahedral()`（:332-339）与 `decodeU16x2ToOctahedral()`（:352-359）当前实现：

```wgsl
let t = max(-n.z, 0.0);
n.x = n.x + select(-t, t, n.x >= 0.0);   // = n.x + sign(n.x)*t
n.y = n.y + select(-t, t, n.y >= 0.0);   // = n.y + sign(n.y)*t
```

配套 encode（:321-330 / :341-350）是标准 Cigol octahedral：

```wgsl
if (n.z < 0.0) { p = vec2f(1.0 - abs(p.y), 1.0 - abs(p.x)) * sign(p); }
```

其逆运算应为 **减去** `sign*t`：

```wgsl
n.x = n.x + select(t, -t, n.x >= 0.0);   // = n.x - sign(n.x)*t
n.y = n.y + select(t, -t, n.y >= 0.0);   // = n.y - sign(n.y)*t
```

当前实现把符号写反，等价于对已折叠的 p 再做一次同向折叠：凡是 `n.z < 0`（即 `|p.x|+|p.y| > 1`）的方向都被解成错误向量；`n.z >= 0` 时 `t=0`，符号错误不触发。这解释了「常规往返测试精确」——此前测试向量多为法线/观测向量（`z > 0`），恰好避开错误分支；端面切线绕圈，`z < 0` 区域大，形成扇形楔块。

### 4.2.1 数值闭环（用记录 §3 的 GBuffer raw 复算）

`endcap-a` 的 `b=3787140292 (0xE1BB2CC4)` → `p=(-0.6503, 0.7635)`，`|p.x|+|p.y|=1.4138 > 1`，命中错误分支：

| 解码方式 | `ta` | 与记录对照 |
| --- | --- | --- |
| 当前（+sign·t） | `(-0.6488, 0.7179, -0.2523)` | **正是 defer 的 tbn**（§3） |
| 修正（−sign·t） | `(-0.4000, 0.5916, -0.7000)` | **正是 forward 的 tbn xy `(-0.3999, 0.5913)`**（§3） |

同样解 `a=392839150 (0x176A3FEE)`：当前 `tb=(-0.5703, -0.7910, -0.2214)`，与当前 `ta` 点积 `-0.142`（不正交，违反 `tb=cross(ng,ta)` 的构造）；修正后 `tb=(-0.2953, -0.8062, -0.5127)`，与修正 `ta` 点积 `≈0`（正交）。两条独立证据同时闭环。

### 4.2.2 为什么两处候选修复都无效

- 修复 #1（ta u8→u16）：错误是符号反转而非位宽不足，`maxΔ` 完全不变（0.0975）正是预期结果。
- 修复 #2（forward 复用 fs frame）：forward 的 tbn 本来就是正确的 f32 值，defer 的错误在 GBuffer **解码端**，与「两次 dpdx 计算」无关；不修 decode 必然仍分叉。

---

## 4.3 修复方案（用户确认后已实施，2026-12-16）

1. 修正 `decodeU8x2ToOctahedral()` / `decodeU16x2ToOctahedral()` 的折叠符号（`+sign·t` → `−sign·t`）；只改这两个纯函数，不改 GBuffer 契约、不改 lobe 公式、不改容差与探针。
2. 保留当前工作区契约（`g` 低 16=strength、高 16=iridescenceFactor；`b/a`=ta/tb u16 oct），不回退实验改动 #1/#2；契约分叉另见 §6。
3. 用户已按 [WGSL 硬性流程](../../s2/WGSL编码硬性流程.md) 步骤 3 明确确认；实施与验证结果见 §10。

---

## 5. 两处候选修复与结果（均未消除）

| # | 改动 | 文件 | 结果 |
| --- | --- | --- | --- |
| 1 | `ta` 从 u8×2 提升到 u16×2：`strength` / `iridescenceFactor` 压成两个 u16 unorm 腾出 16bit，`b` 全给 ta | `src/we/core/shaders/function/encodeAndDecode.wgsl` 的 `packAnisoLobe1` / `unpackAnisoLobe1` | 端面 `maxΔ` 仍 `0.0975`，楔形依旧 |
| 2 | 单一真源：`gltfPbrLight()` 不再二次调用含 `dpdx/dpdy` 的 `gltfPbrAnisoFrame`，改为由 fs 几何 pass 计算一次、写 GBuffer 并把同一矩阵经参数 `anisoTbn` / `anisoAlphas` 传入光照 | `src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`（函数签名 + 调用点） | 编译后 shader 已确认生效（`p.tbn = anisoTbn`），tbn dump 仍分叉，楔形依旧 |

两次复测均为 `FAIL maxΔ=0.0975 probes=7/9`。`npm run ci` 全绿（121 GPU e2e，既有基线零改动），说明改动未破坏既有 e2e，但 **parity 端面示例不纳入 CI**，不能作为修复成功的证据。

---

## 6. 源码状态与最终数据契约（已落地冻结）

本次 octahedral 修正**未改任何通道契约**；早期两处实验改动（ta 提 u16、forward 复用 fs frame）已随修复提交并入。`lobePixel1` 契约已由用户确认为确定方案并落地，**唯一冻结通道表**如下：

| 通道 | 类型 | 语义 |
| --- | --- | --- |
| `r` | u32 | NdotV 的 f32 位模式 |
| `g` | u32 | 低 16bit = anisotropyStrength u16 unorm；高 16bit = iridescenceFactor u16 unorm |
| `b` | u32 | octahedral `ta`，u16×2（低 16=x、高 16=y） |
| `a` | u32 | octahedral `ba`，u16×2（低 16=x、高 16=y） |

该契约以 [iridescence 专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md) §2.1 与 [数据契约方案](./S5-步骤6-D8后续-anisotropy-iridescence数据契约修复方案.md) §2.1 为权威文档，源码以 [encodeAndDecode.wgsl](../../../../../src/we/core/shaders/function/encodeAndDecode.wgsl) 的 `packAnisoLobe1` / `unpackAnisoLobe1` 为准。历史上的 u8-ta + f32-strength 草案已废弃，不再作为可选方案。

现状：anisotropy 9/9（含 3 端面）与 iridescence 9/9 均 PASS（§10），人工复核通过，两项 e2e + 局部 GPU 基线已建，既有基线零改动；本契约无遗留裁决项。

---

## 7. 收口结论（全部完成）

1. **已完成**：octahedral decode 符号修正（§4.3 / §10）；anisotropy 与 iridescence parity 临时 9 探针全绿，`npm run ci` 全绿、既有基线零改动。
2. **已完成**：用户人工复核通过，已新增 `e2e-cases/deferRender/defer_gltfPbr_anisotropy.*` / `defer_gltfPbr_iridescence.*` 与局部 GPU 基线（`npm run e2e-index`），既有基线零改动。
3. **已完成**：`lobePixel1` 通道契约已确认为确定方案并落地（§6），两份方案文档 §2.1 同步为唯一冻结通道表。
4. 任何情况下都**不得**放宽容差、改探针 UV 或改 S2 参考值来制造通过。

---

## 8. 复核入口

1. `npm run dev`
2. 打开 `http://localhost:5173/examples/deferRender/s5_step6_parity_anisotropy.html`
3. 观察右球端面：forward / defer 均为均匀放射状，无楔形缺口
4. 复现数值：临时在 `V_PROBES` 加回 §2 的 3 个端面探针，Console 应为 `[S5-5] PASS ... probes=9/9`（修正前为 FAIL `7/9 maxΔ=0.0975`）
5. 诊断结论与后续裁决回填本文 §5–§7 及 [D8 parity 偏离记录](./S5-步骤6-D8-parity偏离记录.md) §5

---

## 9. 相关文档

- [S5 步骤 6 三模式回归与收口](./S5-步骤6-三模式回归与收口.md)（§3 覆盖矩阵 M8 / §6 D8）
- [D8 parity 偏离记录](./S5-步骤6-D8-parity偏离记录.md)（anisotropy / iridescence 数值达标记录）
- [D8 数据契约修复方案](./S5-步骤6-D8后续-anisotropy-iridescence数据契约修复方案.md)（lobePixel1 格式与 binding）
- [iridescence parity 专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md)（现行通道契约，本文 §6 冲突来源）
- [S5 工作方案](./S5-工作方案.md)（§2 D6 判据 / §3 步骤 6）

---

## 10. 修正实施与验证记录（2026-12-16）

| 项 | 结果 |
| --- | --- |
| 源码改动 | 仅 `src/we/core/shaders/function/encodeAndDecode.wgsl`：`decodeU8x2ToOctahedral()` / `decodeU16x2ToOctahedral()` 的逆折叠由 `+sign·t` 改为 `−sign·t`（`select(t, -t, cond)`）；契约 / 公式 / 容差 / 探针均未改 |
| WGSL 编译 | `npm run test:browser`：17 文件 / 134 用例全绿 |
| anisotropy parity | 临时加回 §2 的 3 端面探针后，600×600 真实 GPU `PASS 9/9 maxΔ=0.0006 tol=0.0026`（修正前 `FAIL 7/9 maxΔ=0.0975`）；原 6 探针与 3 端面探针全部 PASS |
| iridescence parity | 同一组 9 探针 `PASS 9/9 maxΔ=0.0015 tol=0.0044`（此前 6/6 maxΔ=0.0005；新增 3 端面噪声在容差内） |
| 完整门禁 | `npm run ci` 全绿：295 单测 / 134 browser / 121 GPU e2e；`git diff -- tests/e2e/baseline/` 为空，既有基线零改动 |
| 临时产物 | 3 端面探针已从 `V_PROBES` 移除；临时 Playwright 诊断脚本已删除 |
| 待办 | 用户人工复核双画布 → 新增 `e2e-cases/deferRender/defer_gltfPbr_anisotropy.*` + 局部 GPU 基线；§6 契约归档裁决 |
