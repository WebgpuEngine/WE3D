# S8 · geometry 阶段为何占比高：VS/FS 归因与 WGSL 优化评估

> **日期**：2026-12-18
> **性质**：只读源码深度分析（不改任何代码、不改门禁）。回应 `S8-性能收益分析.md` §3.1 的两个读数——forward geometry 5.4967ms（占 stamped **98.5%**）、defer geometry 1.3944ms（64.8%）+ lighting 0.5877ms（27.3%）。
> **问题**：geometry 为何这么高？是 VS 还是 FS 阶段高？WGSL 是否可优化？
> **口径**：GPU phase 由 `perfHarness.ts:59-71` 的 `gpuPhaseOfPass` 归组——`geometry` = `forward`/`clusteredForward`/`MSAA`/`shadowmapOpaque` 四个 pass 的 timestamp 之和；`lighting` = `defer` pass。timestamp 是**整 pass 耗时**，不区分 VS/FS 硬件单元。
> **数据边界**：LittlestTokyo 场景为 **0 灯 IBL-only**（`examples/performance/littleTokyo/littleTokyo.ts:117,119-135`），故 shadow PCSS（每灯约 202 次采样）与多灯 punctual 循环**不触发**；以下分析针对该场景，多灯场景另注。

---

## 1. 结论先行

1. **占主导的是 FS，不是 VS。** 决定性证据是**同场景 forward 与 defer 的 geometry pass 差异实验**：两者使用**同一份 VS**（skinned 顶点着色器）、**同一份片元材质采样链**（`gltfPBR.fs.wgsl:428-701`），唯一实质差异是 forward 在 `:711-717` 调用 `gltfPbrLight()` 跑完整 PBR+IBL，而 defer 在 `:721-725` **明确跳过光照**。结果 forward geometry 5.497ms vs defer geometry 1.394ms，**差值 4.10ms 全部来自 FS 的 PBR+IBL 计算**；VS 工作量两者相同，只在 1.394ms 的公共部分里，不可能是 98.5% 的主因。
2. **forward 的 FS 高，是"高双面色 + 无 depth prepass → overdraw × 全 PBR/IBL 片元"的乘积效应，不是单个 shader 写得差。** 每重叠片元执行完整 BRDF + 2 次 IBL 采样（prefiltered + DFG，`gltfPbrLight.wgsl:303,306`）；14/15 材质 `doubleSided:true` → `cullMode:'none'`（`entityBundleMaterial.ts:163-165`），背面也着色；无 depth prepass，early-Z 无法在昂贵 FS 前剔除。
3. **defer 把同一笔 PBR 成本从"每重叠片元"降到"每像素一次"**：geometry 降到 1.394ms（FS 只写 GBuffer），lighting 0.588ms（全屏一次 PBR）。两者合计 1.982ms，仍略低于 forward 的 5.497ms——**架构上 defer 已解决 overdraw 的 PBR 重复计算**，S8 距离排序想省的正是这部分，但排序在 defer 下几乎无剩可省（见 `S8-性能收益分析.md` §2.2）。
4. **WGSL 有明确可优化空间，但收益排序与风险差异极大**：最确定的是 **alphaTest 早退**（当前在 18 次纹理采样之后才 `discard`）和 **defer geometry 的 GBuffer 无关采样裁剪**；最高收益的 depth prepass / 关 doubleSided 属**渲染架构/资产**改动，不属纯 shader 微调，且此前 S3 已列 depth prepass 为不做。详见 §5。

---

## 2. geometry 阶段到底装了什么

### 2.1 pass 归组（`perfHarness.ts:21-27,59-71`）

| E_GpuPhase | 包含 pass | forward | defer |
| --- | --- | --- | --- |
| `geometry` | `forward` / `clusteredForward` / `MSAA` / `shadowmapOpaque` | ✅ 完整几何 pass | ✅ 几何 pass（只写 GBuffer） |
| `lighting` | `defer` | — | ✅ 全屏 PBR pass |
| `transparent` | `transparent` / `shadowmapTransparent` | ✅ | ✅ |
| `post` | `toneMapping` / `postprocess` | ✅ | ✅ |

本场景 0 灯 -> `shadowmapOpaque` 不产生投影 pass，故 **geometry ≈ 纯 `forward` pass 耗时**；defer 的 geometry ≈ 纯 GBuffer 写入 pass。

### 2.2 关键实验设计：用 forward/defer 差值分离 VS 与 FS

| 维度 | forward geometry | defer geometry | 是否相同 |
| --- | --- | --- | --- |
| VS 着色器 | `skins.vs.wgsl`（skinned 变体） | `skins.vs.wgsl`（同） | ✅ 相同 |
| 顶点数 / drawcall | 74 | 75 | ≈ 相同 |
| 材质采样链 | `gltfPBR.fs.wgsl:428-701` 全执行 | 同（`:428-701` 全执行） | ✅ 相同 |
| PBR/IBL 光照 | `:711-717` `gltfPbrLight()` 执行 | `:721-725` 明确跳过 | ❌ 唯一实质差异 |
| GBuffer 打包输出 | 无 | `replace_gbuffer_output.fs.wgsl:4-28` | defer 多（少量 ALU） |
| 实测耗时 | 5.4967ms | 1.3944ms | 差 **4.10ms** |

**推论**：VS（含 skinning）+ 公共材质采样 + GBuffer 写入的总量被夹在 ≤1.394ms（defer geometry 上限）；forward 多出的 4.10ms 只能归因于 FS 的 `gltfPbrLight()`。因此 **FS 的 PBR+IBL ≈ 4.10ms ≈ forward geometry 的 74.6%**，VS 不是主因。

> 该推论的前提已逐条由源码核对（VS 变体选择、渲染模式编译期分支、pass 归组），不是估算猜测。timestamp 精度足够支撑数量级判断（差值 4.10ms 远大于窗口噪声 ~0.004ms）。

---

## 3. VS 侧分析：为何不是主因

### 3.1 gltfPBR 无独立 VS，按动画类型选 3 变体

`src/we/core/shaders/material/gltfPBR/` 下只有 `.fs.wgsl`，VS 与材质解耦（`SHR/include.ts:304-308,341-344`）：

| 变体 | 入口 | LittlestTokyo 是否使用 |
| --- | --- | --- |
| 普通 mesh | `entity/mesh/main.vs.wgsl:15` | 部分（非 skinned primitive） |
| **skinned** | `entity/skins/skins.vs.wgsl:16` | ✅ 8 个 skinned primitive |
| morphTarget | `entity/morphTarget/morphTarget.vs.wgsl:16` | 计算段 `:23-36` 已注释（DCG 注入），未用 |

### 3.2 每顶点运算量（skinned 变体，`skins.vs.wgsl:16-44`）

- `code_entity_output.vs.wgsl:3-30`：实例矩阵读、worldMatrix×position、VP×world、法线 `transpose(world_matrix)*normal + normalize`、`orientation=sign(dot(cross(worldX,worldY),worldZ))` + 3 次 length、cubeVecUV/entityID/color 透传。
- skinning（`:24-41`）：`animation_kind∈{4,5,6}` 时，按 `joint_weights_count`（默认 4）循环：每骨一次 `joint_matrix[instanceIndex*joints_count+per_joint]` storage 读取 + `weights[i]*mat4x4` 累加（`:35`），最终 `skin_mat*vec4(position,1)` 重算世界/裁剪坐标（`:37-40`）。

**判断**：即便 8 个 skinned primitive 全按 4 骨算，VS 是**每顶点固定 O(4×mat4) 开销**，与 FS 的"每重叠片元 × 完整 PBR+IBL"不在一个量级。LittlestTokyo 71 mesh 的顶点数相对 600×600 的着色片元数很小，且 forward/defer 差值实验已把 VS 成本锁进 ≤1.394ms 的公共部分。VS 优化（joint matrix 打包/量化）需与 CPU 每帧 `skeleton.update()` + storage 上传（`skinsEntity.ts:111-145`）一并衡量，**不是本场景瓶颈**。

---

## 4. FS 侧分析：98.5% 的来源

### 4.1 FS 主循环结构（`gltfPBR.fs.wgsl:418-728`）

片元入口 `:418` → `commonGBufferValue.wgsl` 声明公共量，执行链：

| 段 | 行号 | 采样/运算 | 本场景是否执行 |
| --- | --- | --- | --- |
| baseColor 采样 + UV 变换 | `:428-433` | `textureSample` ×1 + UV 矩阵 | ✅ |
| vertexColor | `:434-436` | 顶点色乘 | 视材质 |
| metallic/roughness | `:442-450` | `textureSample` | 多数材质 |
| occlusion | `:453-459` | 采样 | 视 feature |
| emissive | `:462-467` | 采样 | 视 feature |
| specular / specularColor | `:473-487` | 采样 ×2 | 视 feature |
| transmission / volume | `:495-513` | 采样 ×2 | 7 个 BLEND/MASK 中部分 |
| clearcoat ×3 / sheen×2 / iridescence×2 | `:528-607` | 采样 ×7 | 依 feature 位 |
| anisotropy | `:624-632` | 采样 | 视 feature |
| **normal + TBN** | `:635-648` | `textureSample` + `getTBN_ForNormalMapSafe`（含屏幕导数 `dpdx/dfdy`） | 法线贴图材质 |
| **PBR 光照** | `:711-717` | `gltfPbrLight()` → BRDF + IBL ×2 采样 | ✅ forward 专属 |

**单像素采样上限**：18 次 `textureSample` + 1 次透射 `textureSampleLevel`，但本场景只有 **baseColor + IBL×2** 为主（0 灯、无 MR/occ/emissive/normal 极端堆叠时）。

### 4.2 IBL 成本（`gltfPbrLight.wgsl:279-379`）

- 漫反射 IBL：SH 纯算术、0 次采样（`ibl_fn.wgsl:13-47,87-98`）。
- 镜面 IBL：`textureSampleLevel(u_ibl_prefiltered, ..., mipLevel)`（`:303`）+ `textureSampleLevel(u_ibl_dfg_lut, ...)`（`:306`）→ **每像素 2 次采样**。
- 已有优化：`gltfPbrLight.wgsl:118-129` 合并 sheen LUT 的 `.r/.b` 为一次采样并缓存能量因子；`:299-307` 缓存粗糙度/IBL 强度。本场景无 sheen/clearcoat，这些分支不执行。

### 4.3 overdraw 乘法器（为何 98.5% 而非更小）

- **14/15 材质 `doubleSided:true`** → pipeline `cullMode:'none'`（`entityBundleMaterial.ts:163-165`）→ 背面也进 FS。
- **无 depth prepass** → 深度写入前不能 early-Z 剔除被遮挡片元（`S8-性能对照-threejs差异分析.md:60`）。
- 因此同一屏幕像素的多个重叠 primitive **各自完整跑一遍上述 FS 链**；forward geometry 的 4.10ms 差异正是"重复保险的 PBR+IBL"成本。defer 把它压成"每像素一次 lighting"（0.588ms）+ 简化 geometry（1.394ms）。

### 4.4 编译期早退已存在（说明团队已做基础优化）

- `#renderMode`（`:709-728`）编译期切 forward/defer：`select` 去分支 UV（`:161`）、unlit（`:660`）、alpha（`:675`）；defer 明确不调 PBR（`:721-725`）。
- `gltfPbrLight.wgsl` 内部：`shadow==0` 早退（`:271`）、`materialKind==0` 早退（deferRender.fs:162-163）。
- 但 **alphaTest discard 在 `:671`，位于全部纹理采样（`:428-648`）之后**——MASK 材质被丢弃的片元已付过采样代价，是可优化点（§5）。

---

## 5. WGSL 可优化点评估（按收益/风险分级）

> 用户当前已拍板暂停 S8，以下各项的**阶段规划见 `S8-5-WGSL可优化点实施方案.md`（待拍板）**。标注"纯 WGSL"即只改 shader，不动渲染架构。
> **阶段归属（2026-12-18 用户拍板）**：本节整体规划为 **S8-5**；其中 #4 depth prepass 独立为 **S8-6**（`S8-6-depth-prepass方案.md`），原全量收口顺延 **S8-7**。

| # | 优化点 | 依据与位置 | 预期收益 | 风险 / 前提 | 分类 | 阶段归属 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **alphaTest 早退**：把 MASK discard 从 `:671` 上移到 baseColor 采样（`:433`）之后、后续采样之前 | `gltfPBR.fs.wgsl:428-673`；7 个 BLEND/MASK 材质中 MASK 部分受益 | 中（丢弃片元省 10+ 次采样） | **S8-5 执行前复核否决**：17 处隐式导数 `textureSample` 的 uniformity 风险，前移 discard 会触发 WGSL 编译错误；需先改显式 LOD，属独立大改造 | 纯 WGSL，**需前置改造** | **S8-5 降级不实施** |
| 2 | **defer geometry 裁剪 GBuffer 未消费的采样/派生量**：为 GBuffer 变体去掉只用于最终着色的计算 | `gltfPBR.fs.wgsl:428-701`；GBuffer 只取 `RMAO/lobe0/lobe1`（`replace_gbuffer_output.fs.wgsl:16-28`） | 中（defer geometry 1.394ms 的一部分）；**现有资产下实测 0**（无对应扩展纹理） | 已用 `#weStart/#renderMode` 裁掉 4 处（transmission/volume/clearcoatNormal/iridescenceThickness），契约测试 + e2e 零漂移 | 纯 WGSL + 特化，可控 | **S8-5 已实施** |
| 3 | **deps: 关闭非必要 doubleSided**：14/15 材质 doubleSided 改为按需 | `entityBundleMaterial.ts:163-165`；`S8-性能对照...:59` | **高**（背面片元直接不进 FS） | 属资产/渲染状态改动；需逐材质确认视觉正确（建筑内部/双面薄片），不是纯 shader 微调 | 架构/资产，需拍板 | **S8-5**（单独拍板，需人工复核） |
| 4 | **depth prepass**： forward 前加深度 pass，让昂贵 FS 前 early-Z 生效 | `S8-性能对照...:60`；`S3...:151-158` 原列为不做，S8-4 实测后前提改写 | **最高**（front 的 4.10ms overdraw 部分） | 多一遍几何提交；改动入队/pass 链，影响面大 | 架构，独立实施 | **S8-6**（`S8-6-depth-prepass方案.md`，待拍板） |
| 5 | **VS joint matrix 打包/量化**：4 骨 mat4x4 storage 读改紧凑格式 | `skins.vs.wgsl:31-37`；`skinsEntity.ts:111-145` CPU 上传 | 低（VS 本场景非瓶颈） | 与 CPU 更新成本联动；精度风险 | 纯 WGSL + TS，收益存疑 | **不做**（S8-5 备选） |
| 6 | **多灯场景 PCSS 降采样**：`NUM_SAMPLES=100` → 每灯约 202 次采样 | `fn_pcss.wgsl:2,49,111` | 高（**仅多灯投影场景**） | 本场景 0 灯不触发；降采样有阴影质量代价 | 纯 WGSL，另场景 | **S8-5**（条件纳入：仅出方案与单测） |
| 7 | **IBL 采样 optimization**：prefiltered + DFG 已 2 次采样接近下限 | `gltfPbrLight.wgsl:303,306` | 低 | 继续压缩会有质量损失；现有 LUT 合并已做（`:118-129`） | 不建议 | **不做** |

**优先级建议**：若仅允许纯 shader 微调 → 先做 #1（alphaTest 早退）与 #2（defer 采样裁剪），风险可控且能直接量化；若允许架构/资产改动 → #3（关 doubleSided）收益最高且比 depth prepass 侵入小，但需资产视觉复核；#4 已独立为 **S8-6**（待拍板，见 `S8-6-depth-prepass方案.md`）；#6 仅对多灯场景有意义。整体阶段规划见 `S8-5-WGSL可优化点实施方案.md`。

---

## 6. 验证建议（如何把"推断"升级为"实测"）

1. **分离 VS/FS 的直接测法**：临时给 `gltfPBR.fs.wgsl` 加一个 `#renderMode vsOnly` 变体（FS 只输出常量、不采样不算 PBR），用同一 `PerfHarness` 采 forward geometry —— 其耗时即 VS + 光栅化基线；与当前 5.497ms 的差即为 FS 总成本。该变体仅用于测量、不入生产分支。（本步为建议，当前暂停 S8 不执行。）
2. **alphaTest 早退 A/B**：对 MASK 材质做"早退 off/on"两版 shader，同会话采 littleTokyo forward 的 `transparent` + `geometry` pass，验证 #1 收益。
3. **跨场景佐证**：用 overlap 场景（21 Box、ColorMaterial、无 skinned/IBL）验证"无 FS 重计算时 geometry 占比"——其 GPU forward pass 仅 0.052ms（`perf-baseline-before.md` §3.1），反证 LittlestTokyo 的高 geometry 来自材质着色复杂度而非 pass 框架本身。

---

## 7. 与"33% GPU 占用"结论的关系

- 本报告把 `S8-性能收益分析.md` §3.1 的"geometry 98.5%"进一步归因到 **FS 的 PBR+IBL + overdraw**，并明确 VS 不是主因——这是对 `S8-性能对照-threejs差异分析.md` §4.1/§4.2 定性推测的**源码级确认与修正**：定性方向（overdraw 是主因）成立，但"全屏 pass 高影响"需降级——实测 post 仅 0.032ms（0.6%）。
- 对用户的直接回答：**33% 占用主要花在 forward 几何 pass 的片元着色（PBR+IBL × 双面色 overdraw），不是顶点阶段，也不是 toneMapping 之类全屏 pass**。WGSL 可优化，但最有效的几项超出纯 shader 改动范围。

---

## 8. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-18 | 只读深度分析：确认 geometry phase 归组口径；用 forward/defer 差值实验（同 VS/同采样链、差 4.10ms）判定 FS 主导而非 VS；逐段核对 skinning VS（每顶点 4×mat4）、gltfPBR FS（18 次采样上限、IBL 2 次、alphaTest 晚 discard）与 GBuffer 链；给出 7 项 WGSL/架构优化分级评估与 VS/FS 分离实测建议。未改代码，S8 保持暂停 |
| 2026-12-18 | 用户拍把本节 §5 整体规划为 S8-5（方案 `S8-5-WGSL可优化点实施方案.md`）；#4 depth prepass 独立为 S8-6、全量收口为 S8-7；本节表格加「阶段归属」列 |
