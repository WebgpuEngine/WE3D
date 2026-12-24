# S8-6 · depth prepass 深度预通道方案（已执行 PASS 2026-12-18，负收益不默认开启）

> **日期**：2026-12-18
> **性质**：**用户已逐项拍板 D1–D6 全部 A**（2026-12-18），并选择"制定并执行 S8-6，出分析报告"；进入实施。阶段沿革：2026-12-18 首次拍板新增为 S8-5；同日用户把 geometry 分析 §5 的 WGSL 可优化点整体规划为新 S8-5，本阶段顺延为 **S8-6**，全量收口顺延为 **S8-7**。上位 `S8-工作方案.md` §2 原把 depth prepass 列为"明确不做"（S3 §7.4 E 项）。本方案不重开 S8-4 已收口的决策门与 D1–D9。
> **触发依据**：`S8-性能收益分析.md` §3.1 与 `S8-geometry阶段VS-FS深度分析与WGSL优化评估.md` —— littleTokyo forward geometry 5.497ms 中约 **4.10ms 是 FS 的 PBR+IBL 重复计算**（14/15 双面色 + 无 depth prepass → overdraw 乘法，FS 主导而非 VS）；defer 用"几何只写 GBuffer + 全屏一次 PBR"把同类成本降到 1.982ms，证明"避免重复着色"有真实收益。S3 当时因"收益不确定"列为不做，现前提已被实测改写。
> **目标**：在 forward / clusteredForward / MSAA 的几何 pass 之前，为相机增加一遍 **depth-only prepass**（只写深度、不算光照），让正式 geometry pass 的 Early-Z 在昂贵 FS 前丢弃被遮挡片元，降低 overdraw。
> **纪律**：像素零漂移、既有 GPU 基线零改动；失败一律回退并归因，不用 `test:baseline` 掩盖；不改 lobe / bindgroup 契约、不改透明排序（S4）。

---

## 0. 通道关系澄清（2026-12-18 用户追问后补充）

> 用户追问：depth prepass 是否会取代 / 跳过 `renderManager` 的 defer 通道？clusteredForward 是否也不执行 defer 通道？本节用源码事实一次性澄清，避免实施时误判 prepass 是否要碰 defer。

### 0.1 三种 renderMode 的 defer 通道行为（源码事实）

| `renderMode` | 实体几何命令进的队列 | 提交循环 `renderManager.ts:415-437` | defer 通道（`:437`）实质行为 |
| --- | --- | --- | --- |
| `forwardRender`（默认） | `RC[forward]`（`entityBundleMaterial.ts:736-737` `createForwardDC()` 非 CF 分支） | 几何走 `:422-426` forward 分支 | 调用 `renderComplexQuad(RC[defer],...)`，但 `RC[defer]` 无几何命令 → **空转** |
| `clusteredForward` | `RC[clusteredForward]`（`:732-735` `createClusteredForwardDrawCommands()` 后 `return`，不建 forward 命令） | 几何走 `:415-420` CF 分支 | 同样调用，队列空 → **空转** |
| `deferRender` | `RC[defer]`（延迟渲染专用 DC 生成器填充） | 几何走 forward/CF 分支后 | 同样调用，队列有全屏 lighting quad → **执行 defer 全屏 PBR pass** |

**关键代码锚点**：
- `entityManager.ts:51-74`（clustered 命令入队）与 `:77-99`（forward/sprite/MSAA 入队）——**没有任何路径把实体几何命令放进 `RC[defer]`**；defer 队列只在 deferRender 模式由专用 DC 生成。
- `renderManager.ts:415-427` 的 if/else 只是**几何 pass 的两种形态**（CF 或 forward），不是"是否执行 defer"的分支。
- `renderManager.ts:437` 的 defer 通道在 if/else **之外**，三模式都调用；是否产生实质绘制取决于 `RC[defer]` 是否为空（即在 DC 生成阶段由 `renderMode` 决定）。
- `renderManager.ts:346` case defer 的 push 分流与 `:158-181` 的 defer 队列管理佐证 defer 是独立通道。

### 0.2 depth prepass 与 defer 通道正交

- **depth prepass 不是 renderMode 的替代**：它是几何 pass 之前的**额外前置 pass**，只写深度；`renderMode` 仍决定几何 pass 形态与 defer 队列内容。
- **D5 不作用 defer 是正确的**：deferRender 模式下 `RC[defer]` 的几何 pass 本就只写 GBuffer、不算 PBR（`gltfPBR.fs.wgsl:721-725`），Early-Z 省不到昂贵 FS；给 defer 加 prepass 只会多一遍 VS（`skins.vs.wgsl:31-37` 每顶点 4 骨 mat4x4），**净负收益**。
- **depth prepass + forward/clusteredForward 才是目标**：它让这两条路径在 overdraw 收益上追平 defer 的"每可见像素一次 PBR"，正是 `S3-LittlestTokyo-分簇与延迟渲染对照复核.md:136-137` 的预言——"若未来要让 clusteredForward 在无灯场景也优于 forward，需引入深度预 pass 以复用 deferred 的 overdraw 收益；这超出 S3 当前范围，应单独立项评估"。本阶段即该预言的落地。
- **结论**：开启 depth prepass 后，defer 通道不会被跳过也不需要跳过——forward/clusteredForward 下它本就空转，deferRender 下它必须保留且 prepass 不作用。

### 0.3 两条优化轴的关系（为什么 prepass 不取代 defer）

`S3-LittlestTokyo-分簇与延迟渲染对照复核.md:23-36` 已确立两条独立优化轴：

- **defer**（几何覆盖与着色解耦）：GBuffer 阶段不光照，PBR 收敛到一次全屏 lighting → 抑制 overdraw 重复着色，与灯数无关。
- **clusteredForward**（灯剔除）：按簇灯表减少每片元遍历灯数，对 overdraw 无能为力。

depth prepass 把 forward/clusteredForward 也带入"抑制 overdraw"阵营，但实现路径不同：defer 靠 GBuffer 解耦着色，prepass 靠提前深度 + Early-Z。二者成本结构不同（defer VS 一遍 + GBuffer MRT 带宽；prepass VS 两遍 + 无 GBuffer），是**互补而非互斥**。

---

## 1. 源码事实与落点（2026-12-18）

| 项 | 事实 | 对本阶段的含义 |
| --- | --- | --- |
| 深度 pass 历史 | `renderPassName.ts:24-30` 有已淘汰的 `depth` 成员（注释："延迟渲染的深度渲染通道……淘汰"）；全仓无 `depthPrepass`/`preZ` | 需重新启用或新建 pass 名；不能直接复活旧注释语义（它是 defer 用，不是 forward overdraw 用） |
| 深度状态 | `scene.ts:239-256` 已有 `depthStencil`/`depthStencilTT`/`depthStencilMSAA*`；reversedZ 下 `depthCompare:'greater'`、几何 `depthWriteEnabled:true`（`:405-430`） | prepass 与正式 pass 必须共用同一 reversedZ 口径，否则深度比较方向不一致直接漂移 |
| RPD 装载控制 | `renderManager.ts:742-779`（`depthLoadOp` clear/load 派生）、`:884-893`（按 camera 切换 clear/load） | prepass 先 clear 写深度、正式 pass 改 load 复用；已有 clear/load 切换范式可沿用 |
| 队列 / 提交链 | `renderManager.ts:265-294` push 分流（S8-3 已改）、`:425-505` `renderForwaredDC()` 提交（S8-3 已冻结） | prepass 须另建独立队列或复用 depth-only 别名，不能破坏已冻结的 `sortable`/聚合队列与 `pipelineSwitches` 计数 |
| VS 变体 | gltfPBR 无独立 VS；skinned 用 `entity/skins/skins.vs.wgsl:16`（4 骨 mat4x4 累加 `:31-37`）；普通 mesh `entity/mesh/main.vs.wgsl:15` | prepass 会让几何 VS 跑两遍（`S3-扩展理解...md:161`），skinned 模型的 VS 成本必须计入权衡 |
| FS 别名机制 | `src/we/core/SHR/include.ts:462-475` 已用 `#renderMode` 注册同 code 多别名；`gltfPBR.fs.wgsl:709-728` 编译期分支，`MsaaInfo` 模式已"无颜色输出"（`:726-727`） | 可新增 `depthPrepass` 编译期变体：复用 VS、FS 只写深度不采样；避免新建独立 shader 文件 |
| alphaTest / discard | `gltfPBR.fs.wgsl:666-673` MASK/volume 的 discard（S8-5 #1 早退已降级不实施，discard 仍在 `:671` 原位）；`S3...md:128` 明确 discard 削弱或破坏 Early-Z | prepass 阶段必须排除 MASK（否则过早写深度会把应被 discard 的像素挡住，造成像素漂移）；无 S8-5 早退叠加问题 |
| 双面色 | 14/15 材质 `doubleSided:true` → `entityBundleMaterial.ts:163-165` `cullMode:'none'` | prepass 的 cullMode 必须与正式 pass 一致（含背面），否则深度与颜色不一致；若 S8-5 #3 改了 doubleSided，按改后状态执行 |
| 门禁余量 | `renderManager.ts` 906 行（余 94）、`scene.ts` 999 行（余 1）、`entityBundleMaterial.ts` 999 行（余 1） | 新增逻辑优先外置模块；`scene.ts`/`entityBundleMaterial.ts` 只能 1:1 行替换，净增 0 行 |

---

## 2. 目标与边界

### 2.1 目标
1. 在不透明几何 pass 前为相机增加 depth-only prepass，prepass 只写深度、不输出颜色、不采样材质纹理。
2. 正式 geometry pass 复用 prepass 深度（`depthLoadOp='load'`），靠 Early-Z 跳过被遮挡片元的完整 FS。
3. 以 A/B 对照（prepass 开/关）量化收益与代价（VS 两遍 + 额外 pass 编码），出报告与决策门；不达阈值不默认开启。

### 2.2 非目标
- 不改 S8-1~S8-5 已冻结的 BVH 可见性、距离排序、`sortable`、`pipelineSwitches`、计数、harness 字段与 WGSL 优化点（S8-5）。
- 不改透明链路（S4）、defer 链路（S5）、lobe / bindgroup / WGSL 除新增 `depthPrepass` 编译期变体之外的一切语义。
- 不做 TAA / OIT / 体积云 / 深度 prepass 用于透射 backdrop（透明已有 backdrop prepass，见 `transparent/README.md:42`）。
- 不新增 e2e / GPU 基线；prepass 若改变像素即回退。

---

## 3. 设计要点（S8-6 内部 D1–D6，**用户已逐项拍板全部 A**）

> 本节编号为 S8-6 内部实施编号，与上位 D1–D9、S8-4 内部 D1–D8、S8-5 内部 D1–D6 均不同体系。**2026-12-18 用户逐项拍板 D1=A / D2=A / D3=A / D4=A / D5=A / D6=A**，下面所有"建议选项 A"即执行口径。

| # | 决策项 | 建议选项 | 理由 / 执行含义 |
| --- | --- | --- | --- |
| D1 | pass 形态 | **A**：新增 `E_renderPassName.depthPrepass`（不复活旧 `depth`），走独立 RPD + depth-only pipeline。**备选 B**：复用 `shadowmapOpaque` 的 depth-only 别名但改挂相机 RPD | A 语义清晰、不污染 shadow 通道；旧 `depth` 是 defer 用途已淘汰 |
| D2 | 纳入对象 | **A**：仅 `sortable=true` 的 OPAQUE（复用 S8-3 判定，`getTransparentMode()===0`）；MASK / BLEND / sprite / UI 不进 prepass，仍在正式 pass 绘制 | discard 破坏 Early-Z（S3:128），必须排除；与 S8-3 sortable 同源避免二次判定 |
| D3 | shader 变体 | **A**：复用 VS，FS 用 `#renderMode depthPrepass` 编译期变体（只写深度、无颜色/纹理采样），经 SHR 别名注册。**备选 B**：新建 `depthOnly.fs.wgsl` | A 与既有 `MsaaInfo` 无颜色输出范式一致（`:726-727`），改动最小 |
| D4 | 深度装载 | **A**：prepass RPD 的 color attachment 为 null（或 load 不写），depth clear；正式 pass 深度 `depthLoadOp='load'`。**备选 B**：prepass 用独立深度纹理再 blit/copy | A 沿用 `renderManager.ts:884-893` 的 clear/load 切换；B 多一次全屏 copy 且 reversedZ 精度风险高 |
| D5 | 作用通道 | **A**：forward / clusteredForward / MSAA；defer / shadow / transparent 不动 | 与 S8-3 D4 同口径；defer 已无 overdraw 重复着色，prepass 无收益；**三模式 defer 通道行为与正交关系见 §0** |
| D6 | 开关与默认 | **A**：scene 级 `renderOrderOptimization.depthPrepass`，实施期**默认关闭**，A/B 显式开关；perf 达标后另拍默认开启。**备选 B**：无开关直接默认开 | A 与 S8-3 实施期做法一致（先关态验零漂移），风险可控；**不重开 D8=B**（那是可见性/排序的默认态） |

**固定纪律（无需拍板）**：像素零漂移、GPU 基线零改动；`npm run ci` 全绿；不改 WGSL 除 depthPrepass 变体、不改 lobe/bindgroup；不新增 e2e / 基线；`scene.ts` 与 `entityBundleMaterial.ts` 净增 0 行。

---

## 4. 分步实施

### S8-6-a · 类型 / 变体 / 计数（D1 / D2 / D3 / D6）
- `renderPassName.ts` 增 `depthPrepass` 成员（保留旧 `depth` 注释不动）；`I_RenderOrderOptimization` 增 `depthPrepass?: boolean` 子开关，默认按 D6=A 关闭。
- SHR 注册 `gltfPBR.fs.wgsl` 的 `depthPrepass` 编译期别名：复用 VS，`#renderMode depthPrepass` 分支只输出深度（无颜色 target、不采样纹理），对齐 `MsaaInfo` 无颜色输出写法（`:726-727`）。
- FrameStats / harness 若需新计数（如 `prepassCulled` 或 prepass 单独 pass 耗时），按 `gpuPhaseOfPass` 增映射（`depthPrepass` 归 `geometry` 还是独立 `prepass`？建议独立，便于 A/B 对照），单测覆盖。
- **门禁**：`npm run ci` 全绿；无渲染路径启用（开关默认关闭），e2e 零漂移。

### S8-6-b · 入队与提交（D1 / D2 / D4 / D5）
- `entityManager` / `renderManager.push()` 为 `depthPrepass` 增入队：仅 `sortable=true` 的 OPAQUE 进入（D2），沿用 BVH 可见 bundle（S8-2），不重复调用 `getVisibleInBvh`。
- `renderForwaredDC()` 前新增 depth-only 提交循环（D5 通道限定），prepass RPD depth `clear`、正式 pass depth `load`（D4=A）；复用 `renderManager.ts:884-893` 的 loadOp 切换范式。
- cullMode 与正式 pass 一致（含 doubleSided / S8-5 改后状态）；reversedZ `depthCompare:'greater'`、`depthWriteEnabled:true` 与 `scene.ts:405-430` 对齐。
- **门禁**：关态全量 CI；开态先跑 node/browser 测试，再小场景人工复核零漂移；有漂移立即定位并回退，不更新基线。

### S8-6-c · 示例接线与 A/B 对照（D6）
- littleTokyo 示例四档扩为 `visibility × sort × depthPrepass` 的**逐项开关**（8 档过多则固定 visibility=1、sort=1，只做 prepass 开/关两档），HUD 显 `gpu.phaseAvg[prepass]/[geometry]` 与 `cpuFrameMS`。
- render-order 的 culling / overlap 场景同样做 prepass A/B 采样（复用 `scripts/s8-perf-sample.mjs`，增 `--modes` 维度）。
- 固定同机 / adapter `amd/rdna-2` / 600×600 / warmup 60 + 6×60 窗口 / 5 轮蛇形交替，出 prepass 前后对比数据（写入 `S8-6-prepass-对照.md`）。
- **门禁**：示例改动 `ci:no-e2e` 全绿；不新增 e2e / 基线。

### S8-6-d · 决策门与收口（D6）
- 用户据 A/B 数据决定是否默认开启 prepass（不设硬阈值，D9=A 口径）；若开启须在默认开启态跑完整 `npm run ci`；若关闭保留开关与数据、链路冻结后进入 S8-7。
- 负收益情形（VS 两遍成本 > FS 节省、MASK 占比高削弱 Early-Z、小场景无 overdraw）如实记录。
- 更新主方案 §4/§9 与本节状态，确认进入 S8-7（全量收口）时所有开关状态已拍板。

---

## 5. 门禁、退出条件与风险

**门禁**：完整 CI（含 e2e）全绿、GPU 基线零改动；像素零漂移；WGSL 改动须走 `s2/WGSL编码硬性流程.md`；`scene.ts`/`entityBundleMaterial.ts` 净增 0 行；不新增 e2e / 基线。

**退出条件（硬性）**：
1. `depthPrepass` pass 可用且只写深度、不改颜色像素；MASK / BLEND 排除有单测或 browser 测试佐证。
2. 正式 pass 深度 `loadOp='load'` 复用 prepass 深度，reversedZ 口径一致；多相机场景逐相机正确。
3. A/B 采样报告齐全、可复现；CPU（VS 两遍）/ GPU（prepass pass + 正式 pass）代价与收益均有数据。
4. 默认态（开或关由决策门拍板）`npm run ci` 全绿、基线零改动，`check:exports`/`check:quality` 通过。
5. S8-6 内部 D1–D6 已拍板；偏离（回退 B 方案 / 关闭 prepass）已记录数据与理由。

**风险与回退**：

| 风险 | 表现 | 回退 / 处置 |
| --- | --- | --- |
| VS 两遍成本超过 FS 收益 | CPU / GPU frame 上升，skinned 模型尤甚 | 关 `depthPrepass` 开关回退；记录数据，不因"新增阶段"强行保留 |
| MASK/discard 削弱 Early-Z | 收益低于预期或像素漂移 | D2 已排除 MASK；若仍漂移，关 prepass，归因到 discard 与深度提前写 |
| 双面色 cullMode 不一致 | 背面缺失 / 深度与颜色不匹配 | prepass 与正式 pass 共用同一 cullMode 派生，逐材质复核 |
| reversedZ 比较方向错 | 全屏深度错乱 / 黑屏 | 严格复用 `scene.ts:405-430` 状态；e2e 零漂移门禁兜底 |
| 多相机 loadOp 串扰 | 第二相机深度被第一相机污染 | 沿用 `renderManager.ts:884-893` 逐相机 clear/load；browser 测试覆盖 |
| `scene.ts` / `entityBundleMaterial.ts` 越 1000 行 | quality 门禁失败 | 1:1 行替换 + 外置模块；不放宽基线 |
| 与 S8-5 改动叠加 | S8-5 实际实施的 defer 采样裁剪（#2）与 prepass 叠加（#1 alphaTest 早退、#3 doubleSided 均未实施，不产生叠加） | 进入本阶段前确认 S8-5 链路冻结；D2 的 MASK 排除仍按 `gltfPBR.fs.wgsl:671` 原位 discard 复核（S8-5 #1 已降级不实施） |

---

## 6. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-18 | 用户拍板新增 depth prepass（当时编号 S8-5），原全量收口顺延 S8-6；制定方案稿：核对 renderPassName 旧 depth 淘汰、depthLoadOp clear/load 范式、VS 两遍与 MASK/discard/Early-Z 风险、两处 999 行门禁；给出内部 D1–D6 与 a/b/c/d 实施，待逐项拍板 |
| 2026-12-18 | 用户把 geometry 分析 §5 WGSL 优化点整体规划为新 S8-5，本阶段顺延为 **S8-6**、全量收口顺延 **S8-7**；本方案整体改编号（含 a/b/c/d 子步、对照文档名、风险表），新增与 S8-5 叠加风险条目 |
| 2026-12-18 | **补充 §0 通道关系澄清**（用户追问 depth prepass 是否取代/跳过 defer、clusteredForward 是否不执行 defer）：核实三模式 defer 队列行为（`entityBundleMaterial.ts:732-737` / `entityManager.ts:51-99` / `renderManager.ts:415-437`），明确 prepass 与 defer 正交、D5 不作用 defer 正确、S3 §6.4 预言落地；同步修正 S8-5 叠加风险条目（#1 早退未实施） |
| 2026-12-18 | **决策门逐项拍板**：D1=A 新增 depthPrepass pass / D2=A 仅 sortable OPAQUE / D3=A 编译期变体复用 VS / D4=A 同 RPD clear→load / D5=A 仅 forward/CF/MSAA（defer 不动）/ D6=A 开关默认关；用户选择"制定并执行 S8-6，出分析报告" |
| 2026-12-18 | **S8-6 执行 PASS**：实施 prepass 全链路（pass 名/开关/depth-only pipeline 派生/提交循环/loadOp 复用/prepass phase/示例 A/B 开关）；完整 CI 全绿（browser 148 / e2e 124）、基线零改动；A/B 采样 5 轮 × 6 窗口，实测 forward **负收益**（GPU +2.5% / CPU +8.9% / drawcall 近翻倍，Early-Z 仅省 0.04ms）、defer 不作用；决策门建议**不默认开启**（保持 D6=A 默认关），出 `S8-6-分析报告.md` |
| 2026-12-18 | 用户要求换 glTF 场景验证：新增 `examples/performance/sponza/`（高深度遮挡中庭），三视角复测**一致负收益**（GPU +0.6~1.2% / CPU +12~17% / drawcall 106→197）；归因已有近→远排序 + 硬件 early-Z 使 prepass 冗余；报告 §3.2 补充，数据落 `s8-6-prepass-data/`，刷新示例索引 |
| 2026-12-18 | 用户要求 littleTokyo 取消天空盒测性能：实测约 0.17ms（GPU 3%）固定全屏成本；用户判定天空盒不是主要问题，示例恢复始终开启、不列优化方向；报告 §3.4 作为排除项记录 |
