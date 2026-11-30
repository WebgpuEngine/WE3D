# RFC-02 · 变体 key / 变体矩阵 / 共享 BRDF / SHR 复核（S1-B）

> **状态**：S1-B 已定稿；主 RFC 已于 2026-11-30 标记「已冻结」（F1/F2/F3 完成）。
> **范围**：`S1-工作方案.md` §二 S1-B 的 B1 / B2 / B3 / B4。**不改生产代码**。
> **上游依赖**：RFC-01 §3.2（64-bit feature 位表）、§3.3（变体 seed 与 FNV-1a）；RFC-04（D1/D5）。
> **出处缩写**：O1–O5 同工作方案 §一；Appendix B 指 O1 `Specification.adoc` `[[implementation]]`（B.1/B.2 Normative、B.3 Informative）。

---

## 0. 冻结口径

1. **变体身份** = 三元组 `(renderMode, featureMask, lightingMode)`（RFC-01 §3.3.5）；本册补齐编码、hash 分离与 `computeVariantKey` 边界。
2. **变体 seed** = `we3d.gltfPbr.v2|<renderMode>|<maskHex>|<lightingMode>`（RFC-01 §3.3.3）；hash = **FNV-1a 64**（§3.3.4）。
3. **`lightingMode` 已冻结** `{forward, defer}`（F2 拍板 2026-11-30，见 `f2-review-record.md` 追加 1）；RFC-03 C1 明确不重新定义该轴。
4. **权威 cache key = seed 字符串本身**（无碰撞）；FNV-1a 仅作统计/日志短 id，命中回查三元组，碰撞不合并。
5. **BRDF oracle = Appendix B.2（Normative）**；B.3 为 Informative，仅作近似来源，**不作为验收口径**。
6. **legacy 冻结边界不变**：`material.pbr.*` 5 别名、`materialKind=1`、`PBRfunction.wgsl` 现有输出、`computeVariantKey` 语义均冻结；新材质用 `material.gltfPbr.*` + 新 `brdf/` include。

---

# B1 · 变体 key 规范

## 1.1 现状

`computeVariantKey(aliasName, userCode, userCodeFunction)` = `` `${aliasName}:${MD5(userCode + '\0' + userCodeFunction)}` ``（`shaderVariantKey.ts`）。它是「材质代码内容 hash」：不含结构化维度，MD5 重且不可逆，无法从 key 还原三元组做诊断。

## 1.2 编码与 hash 分离

| 层 | 值 | 用途 | 碰撞语义 |
| --- | --- | --- | --- |
| 权威 key | seed 字符串 | `pipelines`/`shaderModules` 的 Map key | 字符串相等才命中，无碰撞 |
| hash 桶 | `FNV-1a64(seed)` → 16 大写 hex | 统计/日志/`stats().variants` | 碰撞仅同桶，命中回查三元组 |

seed 例（勘误 2026-11-30）：`we3d.gltfPbr.v2|defer|0x0000000000100001|defer`，对应 RFC-01 §3.2 的 bit0 `core.baseColorTexture` + bit20 `ext.clearcoat`（`2^20 = 0x100000`），延迟。原例写作 `0x0000000000400001`（bit22 = `ext.iridescence`），与文字标注的 clearcoat 不符，已修正。

维度取值：`renderMode ∈ {forward,defer,Msaa,MsaaInfo,blend}`；`lightingMode ∈ {forward,defer}`；`maskHex` = `0x` + 16 位大写 hex（RFC-01 §3.3.2）。

## 1.3 与 `computeVariantKey` 边界

| 族 | 权威 key | 代码身份 |
| --- | --- | --- |
| `gltfPbr`（新） | seed 字符串（三元组） | 不参与；spec 驱动、禁任意代码注入，版本由 `familyVersion=v2` 表达 |
| `pbr`/`phong` 等 legacy | `computeVariantKey` 现状 | 维持 `MD5(userCode + '\0' + userCodeFunction)`（冻结） |

## 1.4 B1 验收

三元组 → 编码 → hash 唯一稳定 ✅；hash 碰撞不合并、回查三元组 ✅；与 `computeVariantKey` 边界清晰 ✅；与 RFC-01 §3.3 seed/FNV-1a 一致 ✅。

---

# B2 · 变体矩阵与上限

## 2.1 维度与有效位

| 轴 | 取值 | 特化对象 | 说明 |
| --- | --- | --- | --- |
| `renderMode` | 5 | material FS / pass 目标 | 现有 `T_SHR_RenderMode` |
| `lightingMode` | 2 | 光照求值位置 | 由 `renderMode` 派生：`defer/MsaaInfo→defer`，其余 `→forward`；合法对 = 5，**不倍增** |
| 材质 FS 特化位 | core 0–9（10）+ ext 16–27（12）= 22 位 | material FS | 互斥清位（RFC-01 §3.2）收缩实际组合 |
| 顶点 VS 特化位 | geo 32–36（morph/skin） | VS | 独立轴，**不乘入**材质 FS |
| 光照/场景特化位 | 37–44（`scene.camera` / `ext.lightsPunctual` / `shadowReceiver` / `light.*` / `shadow.pcss` / `ibl.enabled`） | defer 全屏光照 / forward 内联 | 与材质 mask 分离 |

**位域边界（勘误 2026-11-30）**：22 位 = **当前生效且影响材质 FS 编译**的位（core 0–9 + ext 16–27）。RFC-01 §3.2 的其余材质相关位不计入：bit 28–31 / 47 为 D2 待取舍预留位（S1 不实现，不产生变体）；bit 45 `blend.overOperator` / 46 `blend.alphaToCoverage` 归 `renderMode=blend` 维度与引擎开关，不另计 FS 特化位；bit 48–55 OpenPBR 恒 0。预留位一旦启用需重新核算 22 位基数。

**关键区分**：材质变体（material FS）与光照变体（lighting FS）是**两个独立矩阵**，不得相乘。

## 2.2 组合数公式

```text
V_material = Σ_在场材质 ( |该材质 renderMode 使用| × |该材质 feasible mask 数| )
V_lighting = Σ_在场光照配置 ( |lightingMode| × |feasible 光照 mask 数| )
```

`feasible` 受互斥规则 + 「实际出现」约束，**非 2^22**。原始 22 位 = 2²² ≈ 4.19M，仅数量级参考；实际单材质常见 1–8 个 mask，一帧唯一 mask 通常 10–100。

## 2.3 上限与 fallback（WE3D 决策，S3 可调）

| 阈值 | 值 | 含义 |
| --- | --- | --- |
| 单材质 feature 组合上限 `K` | 16 | 超限 → 该材质整体回退 uniform |
| 全局编译变体上限 `G` | 128 | 超限 → 按热度合并低频组合到 uniform |
| 热集预算 `H` | ≤ 60 | 对齐 LRU(60) |

**fallback 分层**：高频组合 → 编译期特化（`#ifFeature`，见 B4）；低频组合 → uniform 分支兜底（保留 `PBR.fs.wgsl` 的 `if(kind)` 作为降级路径，不删除）；判定口径为**静态**（资产已知集合），运行时只做 LRU 淘汰，不临时新特化。

## 2.4 与 LRU(60) 交互

`derivedCache.ts:26-33`：`shaderModules` 与 `pipelines` 均 `LruPolicy(60)`。热集 ≤ 60 无抖动，> 60 触发淘汰 + 重编译。分层语义：`G=128` 是编译池上限（防爆炸），`LRU=60` 是驻留上限（防抖动），`H ≤ 60` 保驻留命中；稳定 key（B1）最大化命中率。

## 2.5 B2 验收

组合公式与维度分解 ✅；阈值 + fallback 分层 ✅；与 LRU(60) 交互语义 ✅；renderMode/lightingMode 不混淆 ✅。

---

# B3 · 共享 BRDF include 划分

## 3.1 include 目录与命名（规划）

```text
src/we/core/shaders/function/brdf/
  brdf_d.wgsl                # GGX/Trowbridge-Reitz 分布 D
  brdf_g.wgsl                # Smith G（height-correlated 官方版 + Schlick-GGX legacy 版）
  brdf_f.wgsl                # Schlick Fresnel / Fresnel-Roughness(IBL)
  brdf_metal_dielectric.wgsl # metal_brdf / dielectric_brdf / material mix
  brdf_ibl.wgsl              # split-sum IBL 组合（DFG LUT + prefiltered env）
  lobe_{clearcoat,sheen,specular,transmission,volume,iridescence,anisotropy}.wgsl
```

**硬约束**：所有 `brdf/*.wgsl` 为**纯函数**（无 bindgroup、无纹理采样、无 uniform 访问）；采样由 material FS / defer 全屏光照 FS 负责，结果作为入参传入。

## 3.2 Appendix B 勾稽表（oracle）

判定：一致 / 有意偏离（简化近似，非数值等价）/ 有意扩展（官方允许但无封闭公式）。legacy 行号对应 `PBRfunction.wgsl`。

| # | BRDF 项 | 官方 Appendix B | 新 include 口径 | 判定 + 理由 | legacy |
| --- | --- | --- | --- | --- | --- |
| 1 | Microfacet 归一化 | `GD/(4\|N·L\|\|N·V\|)`（B.3） | `specular = NDF·G·F/(4·NdotV·NdotL+ε)` | 一致（`ε=1e-4` 安全项） | :88-90 |
| 2 | 分布 D | `D=α²χ⁺/(π((N·H)²(α²−1)+1)²)`，`α=roughness²` | `a=roughness²,a2=a²,D=a2/(π·denom²)` | 一致 | :11-21 |
| 3 | 遮蔽-阴影 G | height-correlated Smith（B.3） | 默认 `geometrySmithHeightCorrelated`；另留 `geometrySchlickGGXUncorrelated` | **有意偏离**：legacy 用 Schlick-GGX `k=(r+1)²/8`；新材质验收=官方高度相关版，**不得以「与 legacy 一致」作验收** | :22-40 |
| 4 | 漫反射 | `(1/π)·color`（B.3） | `diffuse = kD·albedo/π` | 一致 | :98 |
| 5 | Schlick Fresnel | `F=f0+(1−f0)(1−\|V·H\|)⁵` | `F0+(1−F0)·pow(clamp(1−cosTheta),5)` | 一致（`cosTheta=V·H`） | :2-5 |
| 6 | 电介质 f0 | `f0=0.04`（ior=1.5） | 默认 `vec3f(0.04)`；ior 覆盖见 RFC-01 | 一致 | :56 |
| 7 | 金属 BRDF | `specular·(baseColor+(1−baseColor)(1−\|V·H\|)⁵)` | `F=fresnel(baseColor); specular·F` | 一致 | :83-90 |
| 8 | 电介质 BRDF | `mix(diffuse,specular,0.04+(1−0.04)(1−\|V·H\|)⁵)` | `kS=F; kD=(1−F)(1−metallic)` | 一致 | :91-98 |
| 9 | 金属/电介质混合 | `mix(dielectric,metal,metallic)`（B.1/B.3） | `kD*=1−metallic` 展开 | 一致 | :93-94 |
| 10 | IBL 组合 | B.3 Overview 允许 split-sum，无封闭公式 | `fresnelSchlickRoughness`+DFG LUT+prefiltered | **有意扩展**（Karis/UE4 split-sum） | :106-127 |
| 11 | α=0 奇异 | B.3 Note：clamp 到小正值 | roughness clamp（min 阈值） | 一致 | 依赖调用方 clamp |

## 3.3 legacy/新材质共用与二义消除

- `deferRender.fs.wgsl` 全屏光照**必须**调用同一 `brdf_*.wgsl`，不得内联第二份 G/F/D。
- legacy 与新材质共用 include；legacy 现有 G（Schlick-GGX 非相关）为**有意偏离**保留，新材质默认官方高度相关版。
- 验收口径**不以「与 legacy 一致」为准**，以 Appendix B.2 为准；有意偏离项必须在代码注释标注偏离理由与出处。

## 3.4 B3 验收

BRDF 逐项有官方出处或有意偏离说明 ✅；include 纯函数、无 bindgroup 依赖 ✅；deferRender 与 material FS 共用同一 include、消除二义 ✅；不以「与 legacy 一致」作验收 ✅。

---

# B4 · SHR / `#` 指令机制复核

## 4.1 行尾假设复核

- `splitByLine(code) = code.split(/\r?\n/)`（`shaderRegister.ts:332-334`）；`replaceUserShaderCode` 与 `replaceUserShaderCodeFunction` 同用 `/\r?\n/`（`:264/:278`）；输出统一 `join('\n')`（LF 归一）。
- **结论**：实现**不依赖 CRLF**；`.gitattributes` 统一 LF 后输入恒 LF，`\r?\n` 仍安全。
- **勘误（2026-11-30 验证）**：方向文档 §8.8 的提示**属实**——`design/shaders/shader-register-mechanism.md` §5.4（按 `\r\n` 切分）与 §8 第 1 条（`code.split('\r\n')`、要求 CRLF）确为旧表述；`design/workBuddy/core/01-设计思路.md`、`03-API速查手册.md` 亦有「硬编码 `\r\n`」记录。这些是**源码修复前（2026-11-05，`95a75d3`）的过时文档**，非「无对应声明」。本册原判「属失准提示」有误，更正为：**运行时源码已双兼容**；上述 3 份项目既有文档已于 2026-11-30 一并更新为 `/\r?\n/` 口径，无剩余遗留项。
- 真实约束（非 CRLF）：`#includeFile/#tag/#weStart/#weEnd/#renderMode` 均为**行首 `startsWith` 前缀匹配** + `splitBySpace(/\s+/)`（已过滤空串）；`#renderMode` 仅在 `weStart=true` 块内生效（`:185-198`），文档须明确该语义。

## 4.2 feature mask 特化承载能力

- 现有指令：`#includeFile / #tag / #weStart·#weEnd / #renderMode`（`formatShaderOfRenderMode`）；`#reflection`、`#replace` 独立方法。**无 feature mask 条件编译**。
- 新增 **`#ifFeature(<maskHex|featureId>) / #elseFeature / #endFeature`**，作为 `formatShaderOfRenderMode` 之后的 `formatShaderOfFeature` 阶段，复用同一 `splitByLine → startsWith` 行处理，避免另起一套。
- 嵌套约束：renderMode 与 feature 条件块正交、可嵌套，保持单遍行扫描 + 状态栈（`weStart/weStartRenderMode/featureActive`）。
- 掩码语义：`#ifFeature` 按「该材质 `featureMask` 是否含指定位」**编译期裁剪**，不引入运行时 uniform 分支。

## 4.3 B4 验收

行尾假设复核有源码结论 ✅；8.8「依赖 CRLF」失准提示更正 ✅；feature mask 特化落点与约束明确 ✅；与现有 `#` 机制同源、不另起炉灶 ✅。

---

# 5. S1-B 汇总与待决

| 项 | 冻结内容 | 下游消费 |
| --- | --- | --- |
| B1 | 变体 seed、FNV-1a 分离、`computeVariantKey` 边界 | S2/S3 变体生成与缓存 |
| B2 | 变体矩阵维度、K/G/H 阈值、fallback、LRU 交互 | S3 编译期特化 |
| B3 | `brdf/` include 目录、Appendix B 勾稽表、二义消除 | S2 共享 BRDF + deferRender |
| B4 | 行尾结论、`#ifFeature` 指令规划 | S2/S3 SHR 扩展 |

**F2 已拍板（2026-11-30）**：`lightingMode` 冻结 `{forward, defer}`；`K=16 / G=128 / H≤60` 阈值（P3）；`#ifFeature` 归 S3-a。详见 `f2-review-record.md`。**遗留实施项（非待决）**：阈值的 S3 实测调参按 P3 口径进行，不改变冻结值。

**一致性核对**：本册未改 `src/we`；与 RFC-01 §3.2/§3.3（feature 位表、seed、FNV-1a）、RFC-04（D1/D5）、`shader-register-mechanism.md`/`wgsl-authoring-guide.md` 无冲突；`geometrySchlickGGXUncorrelated` 保留给 legacy 冻结路径，新材质以 Appendix B.2 为验收。全量 O1–O5 + 项目内文档交叉核对归 F1。
