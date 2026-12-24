# S5 步骤 5 · defer 全屏 pass 接 IBL + lobe BRDF（执行方案）

> **状态**：已实施主体代码（2026-12-14）；**parity 6/6 PASS（回补全精度 NdotV 后，e2e 尺寸 600×600 三轮稳定全绿）；forward 零漂移、legacy/unlit/identity PASS。已按 §4.4 转 5 个 e2e 用例 + 5 张局部 GPU 基线，程序断言全绿；S5-6 已收口：`npm run ci` 全门禁全绿（295 单测 / 134 browser / 123 GPU e2e，基线零改动），人工复核通过**。本文是 [S5 工作方案](./S5-工作方案.md) §3 数字步骤 5 的可执行细化。
> **定位**：承上（S5-3 已建 material storage buffer + group3 layout 接线、S5-4 已把逐像素派生量写进 `lobePixel0` + `lobeFlags`）启下（步骤 6 三模式回归与收口）。本步让 defer 全屏 pass **消费**这些资源，按 `featureMask` 求 IBL + punctual，与 S2 forward 逐项 parity（D6）。
> **依据**：[S5 工作方案](./S5-工作方案.md) §2（D1/D3/D6）、§3 步骤 5；[GBuffer 方案](../gbuffer/README.md) §1.1.1 / §2.4 / §6；[P-03 sheen §12.1/§12.2/§13](../s2/plans/P-03-sheen.md)；[S3-步骤5 透明与附件消费者](../s3-clustered-forward/S3-步骤5-透明与附件消费者.md) §5（D6 parity 口径来源）；[S2 WGSL 硬性流程](../s2/WGSL编码硬性流程.md)。
> **前置阅读**：`design/shaders/shader-register-mechanism.md`、`design/shaders/wgsl-authoring-guide.md`（本步大改 WGSL，编码前必读）；S2 已冻结的 lobe 公式、feature 位表、层序**只读不改**。
> **验证特色**：本步**有像素语义变化**（defer 从 legacy PBR/Phong 升级为 gltfPbr 全 lobe），但既有 6 张 deferRender 基线是 legacy 路径用例（无 lobe 材质），应零漂移；新增 parity 用 **S3-5 同款 HDR 探针逐通道 `≤ max(0.002, 0.005×|S2|)`**（D6），以 console 自检示例输出对照值，经用户人工复核通过后已建 5 个 e2e / 局部基线（`AGENTS.md` §三.5）。

## 实施记录（2026-12-14）

- **编码前裁决（用户确认）**：§3.5 选「推荐近似覆盖」——defer 用扰动法线近似几何法线、单位基近似 anisotropy frame、`pbr.r` 近似 `rawRoughness`、per-material iridescence 常量；不改 GBuffer 预算 / lobe 公式。§3.1 选「按方案共享化」——抽取 `gltfPbrLightShared`，forward 改薄包装，先验证零漂移再接 defer。
- **已落地**：新共享 include `src/we/core/shaders/function/brdf/gltfPbrLight.wgsl`（含 hook 注入 clustered 灯表与透射背景，避免 defer 侧引用 group2 透射 binding）；forward 薄包装；defer 全屏 pass 消费 `lobePixel0` + `st_materialParams`，按 `textureFlags` 高位标记分派；group3 改常驻 4 groups；`DeferMaterialTableManager` entity 查表扩容；gltfPbr 材质在 defer DC 生成时登记 per-material 常量。
- **零漂移证据**：`npm run ci:no-e2e` 全绿（134 browser tests）；`npx playwright test --workers=4` 既有 **116/116** 用例全绿，所有既有基线零改动；`check:exports` / `check:quality` / `build:lib` 通过。
- **parity 自检**：原聚合示例已按用户要求拆为 6 个独立 `.html/.ts` 页面（`s5_step5_parity_specular/clearcoat/sheen/unlit/legacy/identity`），公共工具收敛到 `examples/deferRender/s5_step5_parity_common.ts`；已刷新 `examples/files.json` 与 `examples/deferRender/index.html`。自检完成后保留两个带可见文字标签的 canvas（左：`S2 · forwardRender（基准）`；右：`S5 · deferRender（候选）`）供人工复核，仅停止 rAF；`initScene` 改为 `runImmediately:true` 延迟到相机加入后再 `scene.run()`，消除相机就绪前 surface 的「没有默认相机」警告；初版 **2/6 PASS** 的根因是探针读错纹理：defer 侧误读 tone mapping 后的 `finalRender.color`（sRGB），forward 侧读线性 `GBuffer.color`；两者比值正好符合 gamma 编码（如线性 0.243→sRGB 0.531）。改为两侧都读 `GBuffer.color`（tone mapping 前线性 HDR）后，真实 GPU console 为 **4/6 PASS**：`01 CompareSpecular` maxΔ=0.0020（tol=0.0028）、`04 unlit` maxΔ=0.0000、`05 legacy` maxΔ=0.0000、`06 shadow/ID identity` exact。
- **16-bit 编码实施（用户 2026-12-15 裁决）**：不新增纹理，在现有 `rgba32uint` 通道内改 16-bit unorm：`pbr.r`=roughness+metallic、`pbr.g`=albedo.r+g、`pbr.b`=albedo.b+AO；`pbr.a` 低字节打包 `lobeFlags(6bit)+materialKind(2bit)`，emissiveRGB 保留 3×u8，emissiveIntensity/shadow/acceptLight 移到材质表 `extraFlags` 高 16 位（intensity 5-bit）；`lobePixel0.g/b/a` 改 16-bit 存 ccFactor/ccRoughness/sheenColor/sheenRoughness，ccNormal 取 16float GBuffer.normal，anisoDir 用 per-material 近似。Specular 由 maxΔ=0.0020 降到 **0.0000**；Clearcoat / Sheen 仍为 0.0060 / 0.0094，剩余偏差来自 forward 用未扰动顶点法线 `geometricNormal` 而 defer 只有扰动后的 GBuffer.normal，深度导数重建法线实验无改善已撤销。
- **lobePixel1 实施（用户 2026-12-15 裁决）**：新增 `E_GBufferNames.lobePixel1`（`rg16float`，octahedral 2×f16），forward/defer/MSAAinfo 三模式几何 pass 写入未扰动 `geometricNormal`；WebGPU 附件字节上限由 52 提到 56；defer group1 binding10 读取并还原为 `p.geometricNormal` / `p.ccNormal`。复测六项 parity 数值与未加 lobePixel1 时一致（Clearcoat 0.0060 / Sheen 0.0094），说明剩余偏差不是几何法线通道缺失；已登记的 featureMask / clearcoat / sheen 参数与 forward 一致。该通道仍保留为正确契约，剩余偏差需换方向定位（探针 UV 落点、IBL group3 绑定时机或场景 setup 差异），不得放宽容差。
- **中间量定位与修复（2026-12-15）**：在命中探针处临时输出共享函数中间量，发现 `ambientIbl` 完全一致，差异精确落在 `specularIbl`：Clearcoat S2 0.0472 / S5 0.0415（Δ=0.0057，等于最终 Δ），Sheen S2 0.0259 / S5 0.0180（Δ=0.0079，等于最终 Δ）。继续对比 `wo.z` 发现 defer 比 forward 少 0.0005，根因是 `uv_and_depth_to_world_pos()` 用了整数像素坐标，而 forward 的 `fsInput.position` 是像素中心；改为 `(uv + 0.5)/resolution` 后 `wo.z` 与 worldPosition 一致（4 位小数），**CompareClearcoat 转为 PASS，maxΔ=0.0011**。Sheen 仍 FAIL：其 `specularIbl` 仍差 0.0079，而 `ambientIbl`、`sheenE_V=0`、`sheenMax=0`、roughness/metallic/albedo、worldPosition、IBL 强度一致；继续排除：临时关闭 defer 的 sheen feature bit 后 Sheen 数值不变，说明差异不在 sheen 分支开关；临时把 defer roughness 固定为 0.75 后也不变，说明不是 16-bit roughness 量化；IBL group3 在 forward 材质路径与 defer 全屏路径都取同一个 `scene.IBL.bindGroup()`。通过 alpha 通道非覆盖式诊断确认：`prefiltered.r` 两场景完全一致（0.430908），但 DFG LUT 的 `envBRDF.x` 不同（S2 0.978027 / S5 0.997559）；固定 DFG 的 NdotV 坐标后 left 探针修好但 right-up 仍差。进一步发现 parity 探针读回的**字节偏移写错**（根因：`copyTextureToBuffer` 每个探针以 `offset: index * 256` 写入 buffer，1×1 拷贝的默认 `bytesPerRow` 会对齐到 256 字节，故每个探针占 256 字节；但读回时的 TypedArray 偏移 `readHDR` 错用 `index*128`、`readU32` 错用 `index*64`，导致除 `index=0` 外的探针都读到错位/填充字节而非真实像素，其余探针因此「虚假通过」）。已修正为统一 `index*256`；修正后之前“5/6 PASS”失真，真实结果是 3/6 PASS：Specular maxΔ=0.0894（right-up）、Clearcoat maxΔ=0.0059（right）、Sheen maxΔ=0.0179（right-up），unlit / legacy / identity 仍 PASS。为验证 NdotV 精度临时引入的 `ndotvOverride` + `rgba32float lobePixel1` 在修正偏移后无改善，已回退；像素中心修复与探针偏移修正保留。随后通过 alpha 非覆盖诊断确认多数探针 `NdotV` 有约 0.0005 差（GBuffer 法线 f16 量化导致 DFG 采样偏移）。重新正确实施 `ndotvOverride`：几何 pass 以 `rgba32float lobePixel1.b` 保存 forward 同款全精度 NdotV，forward/defer 包装均写入 `p.ndotvOverride`，共享函数用它做 DFG/全光照的 NdotV。复测后 Sheen 探针从 3/6 提升到 4/6（left 已修好，right-up 仍差），但 Specular(right-up) 与 Clearcoat(right) 仍 FAIL，整体仍 3/6。说明 NdotV 是其中一个真实偏差源，但不是全部；剩余探针需继续对照 worldPosition / 反射向量 / 采样 LOD。不得放宽容差或改探针口径。
- **仍超差 2 项**：`02 CompareClearcoat` maxΔ=0.0046（left ch0 S2=0.0477/S5=0.0433，tol=0.0020），`03 CompareSheen` maxΔ=0.0112（left ch0 S2=0.2976/S5=0.2908，tol=0.0020），均 5/6 探针达标但 Left 探针超差，且 defer 偏暗。GBuffer.normal 本身是 `rgba16float`，已把无 normal 纹理时的 `ccNormal` 改为直接取该 16float 法线（替代 `lobePixel0` 的 8-bit octahedral），并把无 clearcoat/sheen 纹理时的 factor/roughness/color 改为材质表 f32 常量；两项数值未变，说明 lobe 纹理位与法线近似不是根因。剩余偏差来自 `pbr_r/pbr_g` 中 albedo / roughness / metallic / AO 的 8-bit 量化：forward 用采样后的 f32 值，defer 只能从 8-bit GBuffer 解码，量化误差经 BRDF/IBL 放大后超过 D6 下限 0.002。按 §3.5 属「已裁决近似导致超差」，须登记偏离或引入 `lobePixel1` 保存全精度基础 BRDF 输入，**不得**放宽容差；未达 6/6 且未经人工复核，不得按 §4.4 创建 e2e / GPU 基线。
- **lobePixel1 方案取消（用户 2026-12-15 裁决）**：本轮 lobePixel1 方案两轮形态——第一轮 `rg16float` 存未扰动 `geometricNormal`、第二轮 `rgba32float` 存 `ndotvOverride`（全精度 NdotV）——实测**均未解决** deferred parity 偏差：`geometricNormal` 通道复测数值与未加时一致（Clearcoat 0.0060 / Sheen 0.0094），`ndotvOverride` 仅修好 Sheen left 探针、Specular(right-up)/Clearcoat(right)/Sheen(right-up) 仍超差，整体始终 **3/6 PASS**。已按裁决**整体回退** lobePixel1 相关改动：删除 `E_GBufferNames.lobePixel1` 枚举与 GBuffer 描述、三模式几何 pass 的 `lobePixel1` 输出/输入与 group1 `binding10`、`st_gltfPbrLightParams.ndotvOverride` 及 forward/defer 包装写入、`encodeOctahedralToF32x2/decodeF32x2ToOctahedral`、`deferGeometricNormal/deferNdotV` 公共变量，`maxColorAttachmentBytesPerSample` 由 68 回 52，相关 browser test 断言同步回退。**保留两项正确修复**：像素中心 `uvCenter = (vec2f(uv)+vec2f(0.5))/resolution`（`worldPosition`/`normalUv` 用像素中心而非整数像素）与探针读回字节偏移统一 `index*256`。**lobePixel1 未解决的问题**：① 未扰动 `geometricNormal` 通道没能消除 forward（未扰动顶点法线）与 defer（扰动后 GBuffer.normal）之间的 clearcoat/sheen 法线基准差；② 全精度 `ndotvOverride` 没能消除 DFG `envBRDF` 采样坐标（NdotV）带来的 specular/clearcoat/sheen 残留差。GBuffer 预算维持 52B（仅 `lobePixel0`）。剩余方向待续：`worldPosition` 重建精度、反射向量 R、prefiltered LOD 选择、DFG 采样坐标逐探针对照；不得放宽容差或改探针口径。
- **defer 材质登记根因修复（2026-12-15）**：定位到 defer 全屏 pass 材质查表漏配的根因——GBuffer id 解出的 `nodeID` 是外部实例 `NodeObject.ID`（`(entityID & 0x3fffffff) >> 14`），而 gltfPbr 材质在 `generateInputValueOfDC` 登记时按 mesh 实体自身 `scope.ID` 写入 `u_entityMaterialId`，两者不等 → 光照阶段查不到、落到哨兵 `materialId=0`（featureMask=0，specular/ior 全丢，f0 固定 0.04）。修复两处：① `src/we/core/entity/entityBundleMaterialDC.ts` 改为按 `scope.outSideInstance[*].ID` 登记（无外部实例时兜底 `scope.ID`）；② `src/we/core/organization/nodeObject.ts` 的 `attachEntity` 改为先 `entityManager.add()`（填充 `outSideInstance`）再 `entity.init()`，使 init→createDrawCommands 阶段能读到 nodeID。**共享函数 `gltfPbrLight.wgsl` 不变**。修复后 CompareSpecular、CompareClearcoat 均 6/6 PASS。
- **采用 e2e 尺寸 600×600 重测 + NdotV 根因定位（2026-12-15）**：按用户裁决把 parity 自检画布由 256×192 改为 e2e 约定的 **600×600**（`s5_step5_parity_common.ts` 的 `V_WIDTH/V_HEIGHT`，与 `playwright.config.ts` viewport 一致；双 canvas 截图见 `test-results/parity-600-*.png`，被 git 忽略）。真实 GPU 3 轮一致：失败项从 Sheen 转移到 Clearcoat——600×600 下 Sheen 转 **PASS 6/6**、Clearcoat **FAIL 5/6**（center ch0 S2=0.0349/S5=0.0326 Δ=0.0023 > tol=0.0020，maxΔ=0.0027）；256×192 下则相反（Sheen FAIL / Clearcoat PASS）。为定位先在 256×192 下临时输出共享函数中间量（跑完已回退）：命中探针处 `ambientIbl` 两侧一致、`sheenIbl` 两侧为 0，残差精确落在 `specularIbl`（S2=0.0259 / S5=0.0180，Δ=0.0079 = 最终 Δ）；再输出采样坐标，`prefiltered` 一致而 DFG `envBRDF.x` 不同（S2=0.9780 / S5=0.9976），`NdotV` S2=0.9961 / S5=0.9956（差 **0.0005**）、`roughness` 0.7500 / 0.7495。**根因链**：defer 法线来自 `rgba16float` GBuffer + 深度重建 worldPosition，量化后 `NdotV` 比 forward 少约 0.0005，在 DFG LUT `NdotV≈0.996` 的陡峭区被放大成 `envBRDF.x` 约 0.02 的偏差 → `specularIbl` 少 0.0079 → 该探针超差。尺寸变化改变探针落点与相机 aspect，故失败项在 Sheen/Clearcoat 间转移；并非 lobe 公式错误。
- **全精度 NdotV 修复（2026-12-15，用户裁决实施）**：新增 GBuffer 通道 `E_GBufferNames.lobePixel1`（`r32float`，4B），forward/defer/MSAAinfo 三模式几何 pass 在法线扰动后写 `deferNdotV = max(dot(normal, normalize(defaultCameraPosition - worldPosition)), 0.0)`（forward 入口同款公式）；`maxColorAttachmentBytesPerSample` 52 → 56（MSAAinfo 44 → 48）。defer 全屏 pass 新增 group1 binding10 `u_lobePixel1`，读回 `ndotvFull` 写入 `st_gltfPbrLightParams.ndotvOverride`；共享函数 `NdotV` 改为 `select(现算, override, override>=0.0)`——**forward 薄包装传 -1 哨兵走原公式，逐像素零漂移**；defer 用全精度值做 DFG/sheen LUT 采样。代价仅 +4B/像素 GBuffer 与 1 个 fragment binding，不改 lobe 公式 / feature 位表 / 层序。复测 600×600 真实 GPU **三轮稳定 6/6 PASS**：Clearcoat maxΔ 0.0027 → **0.0000**，Specular 0.0001、Sheen 0.0005、unlit/legacy/identity PASS。相关 browser test 断言同步更新（56B / 6 targets / 5 MSAAinfo targets / binding10 / ndotvOverride 链路）；forward 既有 e2e 基线零漂移。此前两轮 lobePixel1 形态（geometricNormal 通道、rgba32float 存 NdotV）因当时探针偏移/nodeID/像素中心三处根因未修而误判无效，本次在基线修正后单独回补全精度 NdotV 通道即达标。

### 具体示例清单与最新实测（2026-12-15，e2e 尺寸 600×600，真实 GPU 渲染输出）

6 个 parity 示例已拆为独立 `.html/.ts` 页面，统一入口 `examples/deferRender/s5_step5_parity_common.ts`；各页在 `examples/deferRender/` 下，双 canvas 保留供人工复核。**画布长期采用 e2e 约定 600×600**（`V_WIDTH/V_HEIGHT`，与 `playwright.config.ts` viewport 一致）。复现命令：`npx playwright test tests/e2e/debug-parity.spec.ts --project=chromium-gpu --workers=1`（采集脚本为临时文件，跑完即删；正式复核直接开页面看 Console）。探针 6 点固定 UV：left/left-up/center/right-up/right/bottom（见 §4.2）。容差 `≤ max(0.002, 0.005×|S2|)`。

| # | 页面（`examples/deferRender/`） | 入口函数（`s5_step5_parity_common.ts`） | 场景 / 相机 | 最新实测 600×600（真实渲染） |
| --- | --- | --- | --- | --- |
| 01 | `s5_step5_parity_specular.html/.ts` | `runCompareSpecularCase` | CompareSpecular.glb + IBL sky，cameraZ=2.4 | **PASS 6/6**，maxΔ=0.0001 tol=0.0024 |
| 02 | `s5_step5_parity_clearcoat.html/.ts` | `runCompareClearcoatCase` | CompareClearcoat.glb + IBL sky，cameraZ=3.8 | **PASS 6/6**，maxΔ=0.0000 tol=0.0020 |
| 03 | `s5_step5_parity_sheen.html/.ts` | `runCompareSheenCase` | CompareSheen.glb + IBL sky，cameraZ=2.4 | **PASS 6/6**，maxΔ=0.0005 tol=0.0048 |
| 04 | `s5_step5_parity_unlit.html/.ts` | `runUnlitCase` | `shadingModel=unlit` 平面 + IBL sky | **PASS 6/6**，maxΔ=0.0000 |
| 05 | `s5_step5_parity_legacy.html/.ts` | `runLegacyCase` | 非 gltfPbr 的 PBR 球 + 定向灯，cameraZ=3 | **PASS 6/6**，maxΔ=0.0000 |
| 06 | `s5_step5_parity_identity.html/.ts` | `runShadowIdIdentityCase` | CompareSpecular.glb + IBL sky，读 `id` / `pbr.shadow` GBuffer | **PASS**，shadow=exact、id=exact（按非零掩码 + instanceID 对齐，不比全局 nodeID） |

> 汇总（600×600，全精度 NdotV 修复后）：6 项全 PASS，整体 **6/6**（真实 GPU 三轮稳定）；forward 零漂移、legacy/unlit/identity PASS。对照修复前 600×600 时 02 Clearcoat FAIL 5/6、256×192 时 03 Sheen FAIL 5/6，失败项随尺寸/探针落点转移，根因为 `NdotV` 精度导致 DFG LUT 采样坐标偏差（详见实施记录末条），已由 `lobePixel1` 全精度通道修复。**不得**放宽容差或改探针口径。示例恢复真实渲染输出（临时诊断输出已回退）；`s5_step5_parity_common.ts` 的 `readHDR/readU32` 保持 `index*256` 字节偏移修复。下一步：用户逐项人工复核 6 个 parity 示例后，按 §4.4 转 e2e / 建局部 GPU 基线。

---

## 1. 目标与范围

让 defer 全屏 pass 对 gltfPbr 不透明像素产生与 S2 forward 一致的光照结果：

1. 把 `gltfPbrLight()` 的**数学主体**提取为共享 WGSL include，参数来源解耦（forward 从 `u_gltfPbr_uniform`、defer 从 `st_materialParams` + `lobePixel0` + GBuffer）；
2. `deferRender.fs.wgsl` 解包 `lobePixel0`、查 material table、按 `featureMask`/`lobeFlags` 门控，消费 group3 IBL（SH / prefiltered / DFG / Charlie sheen LUT）；
3. `materialKind=0` unlit 早退保留；legacy `materialKind=1/2`（PBR/Phong）路径不动，保证既有 6 张基线零漂移；
4. 层序沿用 S2：sheen 能量削减 → clearcoat `mix` → emissive 尾加（GBuffer 方案 §6.1）。

**本步不做**（硬边界）：

- **不改**任何 lobe 公式 / feature 位表 / 默认值 / 层序（S2 冻结契约）。
- **不改** S2 forward 的 `gltfPbrLight()` 调用语义与实参；共享化重构后 forward 必须逐像素零漂移。
- **不聚合** transmission / volume 到 defer（继续走 S4 透明链，D2）；defer 不透明路径 `hasTransmission=false`、`volumeThickness=0`。
- **不建** `lobePixel1`（满配 19 槽 > 16 的 iridescence 逐像素量 / anisotropy frame 留 S5-6 或后续变更，见 §3.5）。
- **不先建** e2e / GPU 基线（先 parity 示例验证正确 + 用户人工复核，通过后在本步转换建 e2e；见 §4.4）。

---

## 2. 现状与缺口（源码证据，2026-12-14 复核）

| 事实 | 证据 | 本步动作 |
| --- | --- | --- |
| `deferRender.fs.wgsl` include 了 `bindgroup3.wgsl` + `ibl_fn.wgsl` + `deferMaterialParams.wgsl`，但**无 `u_ibl_*` 引用**（静态消除）；`fs()` 已取 `_materialId=u_entityMaterialId[_entityID]`、`lobeFlags=pbr_a.a` 但都未消费 | `deferRender.fs.wgsl:3-8,31-41,55-61,99` | 在 `:60-61` 后解包 lobe + 查表，在 `:135` 分派 gltfPbr 路径，接 IBL |
| defer 仍是 legacy `calcLightAndShadow(...)`（Schlick-GGX / Phong + ambient），无 IBL / lobe | `deferRender.fs.wgsl:110-149,175-288`；`PBRfunction.wgsl:5-8` | 保留 legacy 分支给 materialKind=1/2；新增 materialKind=1（gltfPbr）分支走共享函数 |
| `gltfPbrLight()` 29 形参、返回 `vec4f`，完整实现 IBL + punctual + 全 lobe | `gltfPBR.fs.wgsl:341-369`（签名）、`:371-445`（预计算）、`:446-565`（punctual）、`:567-685`（IBL）、`:687-706`（合成） | 提取为共享 include；forward 保留同名包装，defer 用同函数不同参数源 |
| **关键障碍**：`:371 let pbr = u_gltfPbr_uniform;` 直接读 forward group2 binding1，defer 无此 uniform；`gltfPbrHasFeature()` 也读它 | `gltfPBR.fs.wgsl:145-150,371,375-387,399-425,567-680,689-697` | 把 uniform 读取改为参数注入（见 §3.1），不复制公式 |
| `gltfPbrPrepareLights()` 有 renderMode 双版本（全灯 / clustered 查表），defer 全屏无 clustered 宏上下文 | `gltfPBR.fs.wgsl:242-250`（全灯）、`:251-338`（clustered） | 共享 include 固定取全灯版；defer 无 cluster，与 S2 forward 同语义 |
| group3 IBL 7 个 binding 已就绪：0 storage SH、1/2 prefiltered+sampler、3/4 DFG、5/6 Charlie sheen LUT；`scene.IBL` 在 `Scene.init()` 必定创建（含 1×1 零占位） | `bindgroup3/bindgroup.wgsl:2-10`；`ibl_fn.wgsl:2-9`（`st_ibl_one`）；`ibl.ts:119-150,254-368`；`scene.ts:555` | defer 直接消费，`scene.IBL` 始终可用，无需空 bindGroup 分支；门控按 feature bit 不按贴图存在性（P-03 §12.1 风险 4） |
| `DeferDrawCommandGenerator` 已按 `scene.IBL` 挂 group3（当前 `useIBL` 条件），layout `[g0,g1,g2,(g3)]`，bindGroups 按序 push | `DeferDrawCommandGenerator.ts:268-284,311-313`；诊断 `iblGroup` `:285-291` | WGSL 开始引用 `u_ibl_*` 后 group3 不再静态消除；保持 4 groups 常驻，`iblGroup` 诊断值固定为 3 |
| `lobePixel0` 固定槽已写入派生量，`unpackLobePixel0()` 已在 `encodeAndDecode.wgsl` 实现（S5-4），`lobeFlags`= feature 19–24 → bit0–5 | `encodeAndDecode.wgsl:packLobePixel0/unpackLobePixel0`（S5-4）；`gltfPBR.fs.wgsl:969-976` | defer 端直接调 `unpackLobePixel0()`，按 `lobeFlags` 短路未启用 lobe |
| S3-5 parity 口径（D6）：读 tone mapping 前 rgba16float，探针逐通道 `≤ max(0.002, 0.005×abs(S2))`，ID/pass/资源身份精确断言；实现为浏览器示例双模式渲染 + DOM/console 输出 | `S3-步骤5…md:66`；`clustered_forward_materials.ts:58-114`；`directLights.ts:97-104` | S5-5 parity 示例复用同款探针与 `readHDR` 范式，改 console 输出 |
| 现有 gltfPbr 测试只有 6 模式编译 smoke + 传输纯函数 compute，**没有 forward vs defer / clustered 像素 parity** | `GltfPBRShader.browser.test.ts:55-77,79-181` | 新增 defer parity browser test + 源码断言 |

**结论**：S5-5 的核心不是「接 IBL」（资源已接线），而是 **把 `gltfPbrLight()` 从 forward uniform 解耦为共享纯函数**，并在 defer 端用同一函数 + 不同参数源求光照。这是本步最大改动与最大风险（forward 零漂移 + defer parity 双重约束）。

---

## 3. 实施契约（方案）

### 3.1 共享 `gltfPbrLight` 提取与参数解耦（核心）

**目标**：一份公式、两种参数源，forward 零漂移、defer parity。落点 `src/we/core/shaders/function/brdf/gltfPbrLight.wgsl`（新文件），按 `include.ts` 的 `V_PBRFunctionWithBrdf` 模式注册（`include.ts:128-140,165,168-180`）：

```
// 新 include：gltfPbrLight.wgsl（纯函数，不含任何 @group 声明）
struct st_gltfPbrLightParams {
    // 原 u_gltfPbr_uniform 中被 gltfPbrLight 读取的字段（逐字段搬运，不改语义）
    featureMaskLow : u32, featureMaskHigh : u32,
    specularIor : vec4f, specularColor : vec4f,   // specularFactor / iorF0 / compat / flags
    clearcoat : vec4f, sheen : vec4f, sheenFlags : f32,
    iridescence : vec4f, iridescenceFlags : f32,
    anisotropy : vec4f, transmission : vec4f,
    emissiveFactor : vec4f, mrAlpha : vec4f, alphaMode : u32,
    // 逐像素派生量（原 29 形参中的 lobe 相关项）
    normal : vec3f, geometricNormal : vec3f, normalUv : vec2f, vertexTangent : vec4f,
    anisotropyDir : vec2f, anisotropyStrength : f32,
    albedo : vec3f, metallic : f32, roughness : f32, rawRoughness : f32, ao : f32,
    color : vec4f, emissiveColor : vec3f, emissiveIntensity : vec3f,
    specularA : f32, specularColorTex : vec3f,
    ccFactor : f32, ccRoughness : f32, ccNormal : vec3f,
    sheenColor : vec3f, sheenRoughness : f32,
    iridescenceFactor : f32, iridescenceThickness : f32,
    hasTransmission : bool, frontFacing : bool,
}
fn gltfPbrLightShared(worldPosition : vec3f, defaultCameraPosition : vec3f, p : st_gltfPbrLightParams) -> vec4f { /* 原 :371-706 数学，pbr.* → p.*，gltfPbrHasFeature → hasFeatureBit(p.featureMask*, bit) */ }
fn hasFeatureBit(low : u32, high : u32, bit : u32) -> bool { /* 与 gltfPbrHasFeature 同逻辑（bit<32 查 low，否则 high） */ }
```

- 原 `gltfPBR.fs.wgsl:341-369` 的 `gltfPbrLight()` 改为**薄包装**：填 `st_gltfPbrLightParams.pbr.* = u_gltfPbr_uniform.*`、逐像素项用原形参，然后 `return gltfPbrLightShared(fsInput.worldPosition, defaultCameraPosition, params);`。
- 原 `:371-706` 数学体**整段移入**共享 include（不复制）；`u_gltfPbr_uniform` / `gltfPbrHasFeature` / `u_transmissionViewport` 三类直接读取全部改为 `p.*` 注入。
- `gltfPbrPrepareLights()` 全灯版（`:242-250`）随共享函数一起提取；clustered 版（`:251-338`）**留在原文件**给 S3，不动。
- **零漂移保障**：forward 包装构造的 `params` 字段与旧 `pbr.*` 一一相等（逐字段对照表见 §3.4），`gltfPbrLightShared` 体内公式与旧代码**逐行同构**（仅替换变量前缀）；先跑 forward parity 单测/基线零漂移再接 defer。

### 3.2 共享 include 的依赖收敛

`gltfPbrLightShared` 依赖的纯函数（全在 `WGSL_Include`，`include.ts:79-94,168-180`）：`brdf_f/d/g/metal_dielectric/ibl`、`lobe_specular/clearcoat/sheen/iridescence/anisotropy/transmission/volume`、`ibl_fn`（含 `st_ibl_one`）。共享 include **只放函数与结构体**，不重复声明任何 `@group` binding。

- `u_ibl_*`（group3）由 `bindgroup3.wgsl` 提供——forward 与 defer 都 include 它（`gltfPBR.fs.wgsl:5`；`deferRender.fs.wgsl:4`），共享函数只需引用变量名。
- Charlie sheen LUT 采样 `u_ibl_sheen_lut`（group3 binding5/6）在共享函数内，门控按 `hasSheen`（feature bit 21），**不按贴图存在性**（P-03 §12.1 风险 4：CompareSheen「有 feature 无贴图」也必须能编译/采样占位 LUT）。
- `u_transmissionViewport`（forward group2 binding38，`:615-622`）：defer 无 transmission，共享函数内该分支需参数化——把透射 IBL 相关量作为 `p.hasTransmission` 门控，defer 传 false 时该分支不执行；但 WGSL 静态引用仍要求 binding 存在，故**把 `u_transmissionViewport` 的读取移出共享函数**，改为由调用方传入 viewport（forward 从 binding38 取，defer 传固定值）。

### 3.3 defer 全屏 pass 消费链（`deferRender.fs.wgsl`）

插入点（现状行号见 §2）：

1. `:60-61` 之后：
   - `let lobe = unpackLobePixel0(textureLoad(u_lobePixel0, uv, 0));` — 需在 group1 binding9 增加 `u_lobePixel0: texture_2d<u32>` 声明（S5-3 已绑 view，WGSL 声明待补）。
   - `let mp = u_materialParams[_materialId];` — 取 per-material 常量。
   - 按 `lobeFlags` 短路：`specular = (lobeFlags & 0x10)!=0 ? lobe.specularA : 1.0`（D7：`specularA` 默认 1.0 已在 S5-4 写入，可直接用 lobe 值，flags 仅作快速早退）。
2. `:62-100` 的 GBuffer 解码保持不变（`pbr` / `normal` / `depth` / `emissive` / AO / 阴影位置不动）。
3. 把 `:135` 的 `calcLightAndShadow(...)` 改为分派：
   - `materialKind==0` unlit：保留 `:151-153` 早退（直接输出 `color`）。
   - `materialKind==1` 且 gltfPbr feature 位有效：构造 `st_gltfPbrLightParams`（来自 `mp` + `lobe` + GBuffer + 重建的 worldPosition / wo），调用 `gltfPbrLightShared(...)`。
   - `materialKind==1` 但无 gltfPbr feature（legacy PBR）或 `materialKind==2` Phong：保留 legacy `calcLightAndShadow(...)` 调用。
   - **门控铁律**：feature bit 未置路径必须走 legacy 退化分支，数值与旧 defer 完全一致（批次 2/3 退化契约 C5）；不是「feature 关了但仍走 gltfPbr 全 0 参数」。
4. 层序由共享函数保证（sheen 削减 → clearcoat `mix` → emissive 尾加），defer 端不重排。
5. `u_ibl_*` 由 group3 提供，按 `lobeFlags`/`featureMask` 决定哪些 LUT 参与；`scene.IBL` 始终有 1×1 零占位，feature 开但无贴图也能采样（P-03 §12.1 风险 4）。

### 3.4 参数来源映射表（forward → defer）

| `gltfPbrLightShared` 参数 | forward 来源 | defer 来源 | 一致性保障 |
| --- | --- | --- | --- |
| `featureMaskLow/High` | `u_gltfPbr_uniform.featureMask*` | `st_materialParams.featureMask` | 同一份 S2 冻结位表；S5-3 写入 |
| `ior / iorF0 / compat` | `pbr.specularIor.y/z` | `mp.ior / mp.iorF0 / mp.compat` | S5-3 storage buffer 已存 |
| `specularFactor / specularColorFactor` | `pbr.specularIor.x / pbr.specularColor.rgb` | `mp.specularWeight / mp.specularColorFactor` | 同上 |
| `specularA / specularColorTex` | 局部采样变量 | `lobe.specularA / lobe.specularColor`（S5-4 写 `vec4u` 槽） | 采样结果直接透传 |
| `ccFactor / ccRoughness / ccNormal` | 局部采样变量 | `lobe.ccFactor / lobe.ccRoughness / decodeOctahedral(lobe.ccNormalOct)` | 同上 |
| `sheenColor / sheenRoughness` | 局部采样变量 | `lobe.sheenColor / lobe.sheenRoughness` | 同上 |
| `iridescenceFactor / Thickness` | 局部采样变量 | **per-material** `mp.iridescence.*`（S5-3 存 factor/ior/nm；逐像素纹理量未进 `lobePixel0`） | 见 §3.5 缺口 |
| `anisotropyDir / Strength / rotation` | 局部采样 + `pbr.anisotropy.y` | `lobe.anisoDir` + `mp.anisotropy.*` | frame 需 tangent，见 §3.5 |
| `albedo / metallic / roughness / ao / emissive*` | 局部采样变量 | GBuffer `pbr` 解码（S5-3/4 既有） | 已验证同值 |
| `worldPosition / wo` | `fsInput.worldPosition` / `defaultCameraPosition` | `uv_and_depth_to_world_pos()`（`:44-53`）+ `u_camera_VP_position.position` | 深度重建误差需 parity 实测 |
| `light / shadow` | `gltfPbrPrepareLights()` 全灯版 | 同函数（共享 include） | 同灯集、同阴影采样 |

### 3.5 数据缺口与处置（**须用户拍板，编码前确认**）

defer 的 GBuffer 无法完整恢复 forward 的全部逐像素量，以下缺口必须在编码前裁决（WGSL 硬性流程第 3 步）：

| 缺口 | forward 有 / defer 缺 | 影响 lobe | 候选处置 |
| --- | --- | --- | --- |
| `geometricNormal`（未扰动几何法线） | forward `fsInput.normal`；defer GBuffer `normal` 存**扰动后**法线 | clearcoat F0、anisotropy frame、sheen frame 的 NdotV 基准 | A：用扰动法线近似（简单，parity 可能有差）；B：把几何法线写进 `lobePixel1`（需扩 GBuffer，回 D3） |
| `vertexTangent`（TBN 切线） | forward `fsInput.tangent`；defer 无 | anisotropy 各向异性 D/G | A：用 `anisoDir` +  reconstructed frame 近似；B：写 `lobePixel1`；C：本步 parity 排除 anisotropy，S5-6 补 |
| `rawRoughness`（clamp 前粗糙度） | forward 局部；defer `pbr.r` 存 clamp 后 | 仅 aniso alphas 派生 | 近似用 `pbr.r`（差异常 < 0.005） |
| `iridescence` 逐像素 factor/thickness 纹理结果 | forward 采样局部；defer 只有 per-material `mp.iridescence.*`（S5-3） | iridescence 薄膜 | A：per-material 常量近似（无逐像素纹理）；B：`lobePixel1`（D3） |
| `transmission / volume` | forward 有；defer 不聚合 | — | D2 已裁决：走 S4 透明链，defer 传 `hasTransmission=false` |

**推荐裁决（待用户拍板）**：先做 **base + specular/ior + clearcoat + sheen + emissive + IBL + unlit** 的 parity（D6 口径），anisotropy / iridescence 逐像素纹理链在 defer 的 parity 暂以「per-material 近似」覆盖，若实测超差则登记偏离并留 S5-6 / `lobePixel1` 变更——**不偷偷改 GBuffer 预算或 lobe 公式**。

### 3.6 `DeferDrawCommandGenerator` 收口

- `scene.IBL` 恒存在（`scene.ts:555`），`useIBL` 分支可简化为**常驻 group3**：`bindGroupLayouts=[g0,g1,g2,g3]`、`uniforms.push(g0,g1,g2,g3)`；诊断 `iblGroup` 固定为 3（不再 -1）。
- `createShaderModule()`（`:352-366`）当前无缓存键；共享 include 改动后 shader 代码由 `shaderRegister` 生成的 alias `defer` 提供，增改 include 会自动反映，无需额外 version 键。
- 换代/销毁：group2 bindGroup 随 material table 换代重建（S5-3 已实现），本步不动。

### 3.7 WGSL 硬性流程定位

按 [WGSL 编码硬性流程](../s2/WGSL编码硬性流程.md)：先原理（本文 §3）→ GLSL/WGSL 对照（`gltfPbrLightShared` 每行与旧 `gltfPbrLight` 逐字段对照）→ **用户确认 §3.5 的缺口处置与 §3.1 的共享化方案** → 再编码。**未拍板前不得编码**。

---

## 4. 验证方案

### 4.1 分层与分工

| 层 | 手段 | 覆盖 | 产物 |
| --- | --- | --- | --- |
| L1 forward 零漂移 | `npm run ci` 既有 116 e2e + 源码断言 | 共享化重构后 forward 像素不变 | CI 全绿、基线零改动 |
| L2 browser test | GPU 编译 smoke + 源码断言 | 6 renderMode 仍可编译；共享函数体逐行同构 | `GltfPBRShader.browser.test.ts` 扩展 |
| L3 **parity 自检示例** | console 输出 HDR 探针 S2 vs S5 逐通道差值 | D6 口径 `≤ max(0.002, 0.005×abs(S2))` | `examples/deferRender/s5_step5_parity_*.html/.ts`（6 个独立页）+ `s5_step5_parity_common.ts` |
| L4 e2e 转换与门禁 | 用户复核 parity 示例 → 转 e2e（§4.4）+ `npm run ci` | 像素回归零；parity 达标；新增 e2e 全过 | 5 个 `e2e-cases/deferRender/defer_gltfPbr_*` 用例 + 5 张局部基线 |

### 4.2 parity 自检示例（D6 验证载体）

**文件**：按 6 项拆为 `examples/deferRender/s5_step5_parity_specular/clearcoat/sheen/unlit/legacy/identity.html` 与同名 `.ts`，公共逻辑在 `examples/deferRender/s5_step5_parity_common.ts`，入口追加 `examples/deferRender/index.html`，从 `@we3d` 导入。**直接 copy S2 官方 Compare 示例的 IBL lobe 三个**（`examples/gltfPbr/extensions/ext_specular.ts` / `ext_clearcoat.ts` / `ext_sheen.ts`，场景均经 `ext_helper.ts:54-121` 的 `setupExtScene()` 建立：官方 Compare GLB + IBL + 固定相机），不另造程序化球/棋盘。parity 做法参照 `clustered_forward_materials.ts:58-114`：同一 Compare 场景分别以 `forwardRender`（S2 基准）与 `deferRender`（S5 候选）各建独立 canvas / Scene，用 `initScene` + `runImmediately:true` 延迟启动 rAF，相机在 IBL/实体之后添加以避免 defer bindGroup 绑定到被重建的缓冲，`setup` 完成后再显式 `scene.run()`（避免相机就绪前 surface 报「没有默认相机」；defer 全屏 pass 需连续帧消费 GBuffer），读 tone mapping 前 rgba16float 探针像素，逐通道比较并 console 输出。

**复用 S2 的现成资产与参数（不重做）**：

| 官方 Compare 示例 | GLB 资产 | IBL（来自 `ext_helper.ts`） | 相机 / 特殊设置 |
| --- | --- | --- | --- |
| `CompareSpecular`（P-06） | `/models/gltf/base/extensions/CompareSpecular/CompareSpecular.glb` | `sky` | 两球对照；IBL 高光染色 |
| `CompareClearcoat`（P-02） | `…/CompareClearcoat/CompareClearcoat.glb` | `sky` | 三球横向 ±1.1 → `cameraZ=3.8`（`ext_helper.ts:74`） |
| `CompareSheen`（P-05） | `…/CompareSheen/CompareSheen.glb` | `sky` | 基准球 + sheen 球；Charlie LUT R/B 通道，门控按 feature bit（无贴图也采样） |

- 探针取自球面上的固定像素点（沿用 S3-5「固定面内探针」，每模型 4–6 点），在 forward/defer 两模式用**同一 UV 坐标**读 HDR。
- `readHDR` 复用 `directLights.ts:97-104`（`copyTextureToBuffer` + f16 解码），forward 读 `buffers.forward.GBuffer.color`，defer 读 tone mapping 前最终色纹理（`finalRender.color`）。
- `scene.gltfPbrIblIntensity = 1`（`ext_helper.ts:69`）与 S2 一致；不新增灯光/环境，保证 S2 与 S5 仅渲染模式不同。

#### 4.2.1 示例测什么（逐项，基于三个官方 Compare 示例）

| # | console 检查名 | 复用的 S2 官方示例 | 验证点 |
| --- | --- | --- | --- |
| 01 | `CompareSpecular parity` | `ext_specular.ts`（P-06） | specularFactor / specularColorFactor 染色 F0；`specularA`/`specColorTex` 从 lobePixel0 透传一致；IBL 高光可见 |
| 02 | `CompareClearcoat parity` | `ext_clearcoat.ts`（P-02） | clearcoat factor/roughness/normal 第二层高光；cc `mix` 层序；三球均 ≤ D6 容差 |
| 03 | `CompareSheen parity` | `ext_sheen.ts`（P-05） | Charlie sheen LUT（group3 binding5/6）按 feature bit 21 采样；sheen 能量削减与层序 |
| 04 | `unlit early-out` | 同场加一个 `shadingModel=unlit` 材质 | `materialKind=0` defer 早退输出 = forward unlit |
| 05 | `legacy defer unchanged` | 非 gltfPbr 的 PBR/Phong 球 | legacy `calcLightAndShadow` 路径未受影响（零漂移佐证） |
| 06 | `shadow/ID identity` | 官方 Compare 场景开阴影 + enablePicking（若 GLB 无灯则补一盏定向灯） | 阴影采样与拾取 ID 精确一致 |

> 覆盖映射：01–03 = S5-5 核心（defer 接 IBL + specular/clearcoat/sheen lobe BRDF，D6 parity）；04–05 = 退化路径不回退；06 = 资源身份。**不覆盖**：transmission / volume（D2 已裁决走 S4 透明链，本步 defer 不聚合）；iridescence / anisotropy（§3.5 缺口，待拍板后方可纳入 parity）。三个官方 Compare 示例均不含透射材质，故不存在「透明部分无法 parity」的问题。

#### 4.2.2 console 输出什么（预期格式）

每个独立页面只在 Console 输出自己这一项与 SUMMARY：

```
[S5-5] PASS 01 CompareSpecular parity — maxΔ=0.0011 tol=0.0025 probes=6/6
[S5-5] SUMMARY CompareSpecular 1/1 PASS · D6 tolerance ≤ max(0.002, 0.005×|S2|)
```

六项汇总页面的输出依次为 `01 CompareSpecular` / `02 CompareClearcoat` / `03 CompareSheen` / `04 unlit early-out` / `05 legacy defer unchanged` / `06 shadow/ID identity`，各自 1/1 PASS 才算整体达标。

- 每行 `maxΔ` = 该 Compare 场景所有探针逐通道最大绝对差，`tol` = 对应通道 `max(0.002, 0.005×abs(S2))` 的最大值，`probes=n/m` = 达标探针数；任一探针超差该行 FAIL 并列出 `label 通道 S2=x S5=y Δ=... tol=...`。
- 任一 FAIL 即不达标，不得据此建 e2e / 基线。
- **人工复核门槛**：parity 示例由用户逐项复核通过后，才在本步（§4.4）新增 gltfPbr defer e2e 与局部 GPU 基线（`AGENTS.md` §三.5；不得以程序化截图/SwiftShader 替代）。

### 4.3 browser test 与源码断言

- `GltfPBRShader.browser.test.ts` 扩展：6 模式编译 smoke 继续全绿；新增源码断言——共享 include 存在、`gltfPBR.fs.wgsl` 的 `gltfPbrLight` 改为薄包装（含 `gltfPbrLightShared(`）、`deferRender.fs.wgsl` 含 `gltfPbrLightShared(` 与 `u_lobePixel0`。
- 新增 `deferParity.browser.test.ts`（可选 L2 佐证）：加载 **CompareSpecular** 官方 GLB（与示例同源），用 S3-5 同款 `readHDR` 断言 forward vs defer 探针逐通道 ≤ D6；`pushErrorScope('validation')` 包全程。
- 既有 `deferResources.browser.test.ts` / `deferLobeWrite.browser.test.ts` 继续通过（S5-3/4 契约不回退）。

### 4.4 示例验证正确后转 e2e + 门禁与基线纪律

> 用户 2026-12-14 追加要求：本步**必须建 e2e**，但必须在 parity 示例验证正确并经用户人工复核后，才把示例的固定预设转为 e2e 用例与局部基线（与 S5-2 §3.2.2 的双相机示例转 e2e 流程一致）。不是「留到步骤 6 才建」。

**门槛**：只有 §4.2 示例 6/6 PASS 且用户逐项人工复核通过（`AGENTS.md` §三.5）后，才创建 e2e 用例与基线；未通过不得建。

**转换：parity 示例 → e2e 用例**

- **目录**：`e2e-cases/deferRender/`（沿用既有拼写），与现有 6 个单相机 defer 用例同目录；每个用例「一状态一 `.html`/`.ts` 对 + 单画布全屏黑底」模板（参照 `box.html/.ts` 与 `e2e-cases-convention.md` §三最小模板：canvas `#000000` 背景 + `backgroudColor:[0,0,0,1]` + `@we3d` 导入）。
- **固定预设**：从 parity 示例迁移三个官方 Compare 场景为固定状态（固定 GLB / IBL sky / `gltfPbrIblIntensity=1` / `cameraZ` 按 `ext_helper.ts:74` / 固定探针 UV / `toneMapping:linear`），关闭随机与时间动画，保证截图可复现。
- **已新增用例**（2026-12-15 用户明确要求转化；parity 6/6 PASS 后落地；与 §4.2.1 的 6 项对应；固定状态每例一截图）：

| 用例文件（`.html/.ts`） | 固定状态 | 人工复核后验证点 |
| --- | --- | --- |
| `defer_gltfPbr_specular.html/.ts` | `CompareSpecular.glb` + IBL sky，deferRender | specular lobe 染色 F0；与 S2 forward 同场 parity |
| `defer_gltfPbr_clearcoat.html/.ts` | `CompareClearcoat.glb` + IBL sky，三球 | clearcoat 第二层高光与层序 |
| `defer_gltfPbr_sheen.html/.ts` | `CompareSheen.glb` + IBL sky，基准球 + sheen 球 | Charlie LUT 按 feature bit 采样与能量削减 |
| `defer_gltfPbr_unlit.html/.ts` | unlit 材质 + deferRender | `materialKind=0` 早退输出正确 |
| `defer_gltfPbr_legacy.html/.ts` | 非 gltfPbr 的 PBR/Phong + deferRender | legacy 路径零漂移 |

> `shadow/ID identity`（§4.2.1 第 06 项）作为程序断言并入上述用例（读回 ID / 阴影像素），不单独建截图用例。transmission/volume 不建（D2）。

- **程序断言守护**：每个用例 TS 内读回固定探针 HDR 并与硬编码的 S2 参考值逐通道断言 D6 容差（`≤ max(0.002, 0.005×abs(S2))`），让 e2e 不仅截图、还数值验证 parity。
- **基线**：用户复核通过后，用 GPU 硬件版对**新增用例**局部生成基线（`npm run test:baseline` 按用例过滤，避免全量）；**既有 6 张 deferRender 基线与其他全部基线零改动**。
- **收尾**：`npm run e2e-index` 刷新索引、`npm run examples:generate` 刷新示例索引；`npm run ci` 全绿；用例数与基线数登记到实施记录。
- WGSL 改动按 §3.7 硬性流程；涉及 S1/S2 冻结契约（feature 位表 / 层序 / lobe 公式）的变更一律走 RFC 修订——本步**只读**这些契约。

**落地记录（2026-12-15）**：公共工具 `e2e-cases/deferRender/defer_gltfPbr_common.ts`（内联官方 sky IBL 配置，硬编码 6 场景的 6×3 S2 参考值与 identity 的 mask/instance/shadow 参考；`runCase` 单画布 deferRender + `runImmediately:true` 延迟启动，读回 `GBuffer.color` 6 探针逐通道断言 D6，失败用 `console.error` 触发 `examples.spec.ts` 硬失败；identity 断言并入 specular 用例）。5 个 `.html/.ts` 用例按上表落地；`npm run e2e-index`（120 cases）/ `npm run examples:generate`（390 examples）已刷新；GPU 硬件版局部生成 5 张基线 `deferRender-defer-gltfPbr-{specular,clearcoat,sheen,unlit,legacy}.png`，`git diff tests/e2e/baseline/` 仅含这 5 张新增、既有 116 张零改动。5 个用例的程序断言真实 GPU 全 PASS（specular 0.0001 / clearcoat 0.0000 / sheen 0.0005 / unlit 0.0000 / legacy 0.0000；identity exact）。

---

## 5. 验证矩阵与退出判据

| 项 | 判据 |
| --- | --- |
| forward 零漂移 | 共享化重构后，全部 forward e2e 与基线零改动（`gltfPbrLightShared` 与旧数学逐行同构） |
| legacy defer 零漂移 | 非 gltfPbr 材质仍走 `calcLightAndShadow`，既有 6 张 deferRender 基线零改动 |
| gltfPbr parity | §4.2 示例（复用 S2 三个官方 Compare：Specular / Clearcoat / Sheen）6 项全 PASS，逐通道 `≤ max(0.002, 0.005×abs(S2))`；未达标不得转 e2e |
| 门控按 feature bit | feature 未置路径与批次 2/3 退化一致；sheen LUT 在「有 feature 无贴图」时仍可采样 1×1 占位（P-03 §12.1 风险 4） |
| unlit 早退 | `materialKind=0` defer 输出 = forward unlit，不进入 lobe 计算 |
| group3 / IBL | `scene.IBL` 常驻，pipeline layout 4 groups，`iblGroup=3`，无 validation error |
| 缺口处置 | §3.5 拍板项已按裁决实现并在示例标注（近似 / 排除 / lobePixel1），不得静默改 GBuffer 预算 |
| e2e（复核后必建） | §4.4 的 5 个 `e2e-cases/deferRender/` 用例（含程序断言 D6 容差）+ 5 张局部 GPU 基线；既有 6 张 deferRender 基线与其他全部基线零改动；`npm run e2e-index` 已刷新 |
| 门禁 | `npm run ci` 全绿（含真实 GPU e2e）；`git diff -- tests/e2e/baseline/` 仅含新增用例基线；parity 示例与 e2e 固定预设经用户人工复核 |

---

## 6. 风险与边界

- **最大风险：共享化重构影响 forward**：`gltfPbrLight` 数学体 370 行、依赖 20+ 纯函数与 group uniform，提取中任何字段漏搬 / 顺序错都会改 forward 像素。**必须先做「只重构不改行为」提交并跑 full CI 零漂移，再接 defer**；两步分开可定位。
- **parity 受数据缺口限制**：geometricNormal / vertexTangent / iridescence 逐像素量缺失（§3.5），若裁决用近似而实测超 D6 容差，须登记偏离并留后续，不得偷改 lobe 公式或 GBuffer 预算。
- **深度重建误差**：defer 的 worldPosition 由 depth + invVP 重建（`:44-53`），与 forward 的 `fsInput.worldPosition` 有浮点差；parity 探针需覆盖近/远平面。
- **legacy 与 gltfPbr 分派**：`materialKind` 编码中 gltfPbr（PBR 模型）也是 1，与 legacy PBR 相同——**必须靠 featureMask/lobeFlags 区分**（gltfPbr 走 S2 feature 位，legacy 无这些位），不能只判 materialKind。
- **sheen LUT 门控**：按 feature bit 21 而非贴图存在性（P-03 §12.1 风险 4），否则 CompareSheen（有 feature 无贴图）会触发 validation error 或数值分叉。
- **unlit 与 lobePixel0**：unlit 像素 S5-4 也写了退化默认 `lobePixel0`，S5-5 必须先 `materialKind==0` 早退再解包，避免误算。
- **transmission / volume**：D2 已裁决走 S4 透明链；defer 不透明路径 `hasTransmission=false`、`volumeThickness=0`，共享函数该分支不应被门控打开。
- **命名合规**：新增 WGSL include 用 `gltfPbrLight.wgsl`（lowerCamel 函数名、结构体 `st_`）；TS 侧示例/测试按 `I_`/`getXxx`，入 barrel 过 `check:exports`。

---

## 7. 交付物清单

1. 本文（步骤 5 执行方案）；
2. 新共享 WGSL `src/we/core/shaders/function/brdf/gltfPbrLight.wgsl` + `include.ts` 注册 + `gltfPBR.fs.wgsl` 薄包装改造（**独立提交、forward 零漂移**）；
3. `deferRender.fs.wgsl` 消费链改造 + `DeferDrawCommandGenerator` group3 常驻；
4. L2 browser test 扩展/新增 + 源码断言；
5. L3 parity 自检示例 `examples/deferRender/s5_step5_parity_*.html/.ts` 六个独立页 + `s5_step5_parity_common.ts`（含 `index.html`、`examples:generate`）；
6. §3.5 缺口处置的用户拍板记录；
7. **e2e**：§4.4 的 5 个 `e2e-cases/deferRender/defer_gltfPbr_*.html/.ts` 用例 + 5 张局部 GPU 基线（示例人工复核通过后建），`npm run e2e-index` 刷新；
8. `npm run ci` 全绿记录、`git diff -- tests/e2e/baseline/` 仅含新增用例基线的证明（既有基线零改动）；
9. parity 示例与 e2e 固定预设的人工复核通过记录。
