# S8-5 · WGSL 可优化点实施方案（执行 PASS，2026-12-18）

> **日期**：2026-12-18
> **性质**：用户 2026-12-18 拍板把 `S8-geometry阶段VS-FS深度分析与WGSL优化评估.md` §5「WGSL 可优化点评估」整体规划为 **S8-5** 并要求制定方案+执行+出报告；原 S8-5（depth prepass）顺延为 **S8-6**，原 S8-6（全量收口）顺延为 **S8-7**。本方案不重开 S8-4 已收口的决策门与上位 D1–D9。
> **依据**：`S8-geometry阶段VS-FS深度分析与WGSL优化评估.md` §5 的 7 项优化点分级评估（FS 主导、forward geometry 4.10ms PBR+IBL overdraw）。**第 4 项 depth prepass 已独立为 S8-6**，本阶段只引用不重复实施。
> **执行前源码复核修正（2026-12-18）**：原建议 #1「alphaTest 早退」经复核**降级为不实施**——gltfPBR 的 17 处采样均为隐式导数 `textureSample`（`:432`~`:642`），把 MASK discard（`:671`）前移到采样链之前会把这些采样置于非一致控制流，触发 WGSL `derivative_uniformity` 编译错误（`PBR.fs.wgsl:100/107` 之后再采样的写法是 legacy 材质，不适用于 gltfPbr）；要走显式 LOD（`textureSampleLevel`）改造是独立大改动，超出本阶段。#1 保留为待前置项。
> **实际执行范围**：**#2 defer geometry 采样裁剪**（四处 GBuffer 未消费的采样）为唯一实施项；#3 doubleSided 单独拍板（本轮不实施）；#5/#7 不做；#6 只出方案与单测。
> **约束**：每步零漂移、GPU 基线零改动；gltfPbr 改动收口必须 `npm run ci`（含 e2e）。

---

## 1. 阶段范围（对应 geometry 分析 §5 的 7 项）

| §5 项 | 优化点 | 本阶段处置 | 理由 |
| --- | --- | --- | --- |
| #1 | alphaTest 早退（discard 从 `:671` 上移到 baseColor 采样后） | **降级：不实施**（执行前复核修正） | 17 处隐式导数 `textureSample` 会把非一致控制流引入 WGSL `derivative_uniformity` 错误；需先改显式 LOD，属独立大改动，见状态区 |
| #2 | defer geometry 裁剪 GBuffer 未消费的采样/派生量 | **纳入 S8-5**（纯 WGSL + 特化） | 收益中（defer geometry 1.394ms 的一部分）；需保证 lighting pass 信息等价 |
| #3 | 关闭非必要 doubleSided（14/15 材质按需） | **纳入 S8-5，但单独拍板**（资产/渲染状态） | 收益高（背面片元直接不进 FS）；需逐材质人工视觉复核，风险最高 |
| #4 | depth prepass | **不属本阶段 → S8-6**（`S8-6-depth-prepass方案.md`） | 用户已独立立项；本阶段不重复 |
| #5 | VS joint matrix 打包/量化 | **列为备选，默认不做** | 收益低（VS 非瓶颈）、精度风险、与 CPU 上传联动 |
| #6 | 多灯场景 PCSS 降采样（`NUM_SAMPLES=100`） | **条件纳入**（仅多灯投影场景，另立 A/B） | 收益高但 littleTokyo 0 灯不触发；需另找多灯场景验证 |
| #7 | IBL 采样优化 | **不做** | 已 2 次采样接近下限、LUT 合并已完成（`:118-129`），继续压缩损质量 |

**固定边界**：只动 shader / 材质特化 / 资产 doubleSided 属性；不改渲染 pass 链（S8-6）、不改 BVH/排序冻结链路（S8-1~S8-4）、不改透明排序（S4）/ lobe / bindgroup 契约；不新增 e2e / GPU 基线。

---

## 2. 源码事实与落点（2026-12-18）

| 项 | 事实 | 含义 |
| --- | --- | --- |
| alphaTest 晚 discard | `gltfPBR.fs.wgsl:428-673`：`materialColor` 在 `:432` baseColor 采样后即确定，但 MASK discard 在 `:671`，位于全部 18 次采样之后 | 可把 discard 提前到 `:433` 后；须确认 alpha 不依赖后续采样（baseColorFactor × baseColor 纹理 × vertexColor） |
| GBuffer 消费字段 | `replace_gbuffer_output.fs.wgsl:4-28`：只取 depth/color/id/normal/RMAO/lobePixel0/lobePixel1 | defer 几何 pass 的采样链（`:428-701`）中，部分派生量最终未进 GBuffer，可按编译期 feature 裁剪 |
| 特化设施 | `design/.../s6-gltfpbr-material-perf/S6-5-编译期特化方案.md`；`src/we/core/SHR/include.ts:462-475` `#renderMode` 多别名机制 | #2 可复用 S6 特化工具与 renderMode 别名，避免新 shader 文件 |
| doubleSided 开关 | `entityBundleMaterial.ts:163-165`：透明或 DoubleSided → `cullMode:'none'`；材质侧 feature bit8（`variantKey.ts:21`、`GltfPBRMaterial.ts:93/265/305/448`） | #3 改资产 doubleSided 会影响 cullMode 与背面法线（`gltfPBR.fs.wgsl:558-560,650-652`），必须人工视觉复核 |
| PCSS 热点 | `fn_pcss.wgsl:2,49,111`：`NUM_SAMPLES=100` → findBlocker ~101 次 `textureLoad` + ~101 次 `textureSampleCompareLevel`，每灯约 202 次采样；`shadow==0` 早退在 `gltfPbrLight.wgsl:271` | #6 仅多灯投影场景触发；本场景 0 灯不触发，需另立场景 A/B |
| 门禁余量 | `scene.ts` 999 行、`entityBundleMaterial.ts` 999 行（`check-code-quality.mjs` >1000 失败）；`renderManager.ts` 906 行 | shader 改动不占 TS 行数；#3 若动 `entityBundleMaterial.ts` 须 1:1 行替换、净增 0 行 |

---

## 3. 实施级决策记录（S8-5 内部 D1–D6，建议口径，待逐项拍板）

> 本节编号与上位 D1–D9、S8-4 内部 D1–D8、S8-6 内部 D1–D6 均不同体系。

| # | 决策项 | 建议选项 | 理由 / 执行含义 |
| --- | --- | --- | --- |
| D1 | 本阶段范围 | **执行期口径**：#1 经源码复核降级不实施（uniformity 风险）；#2 实施；#3 单独拍板本轮不做；#5/#7 不做；#6 只出方案与单测 | 按风险递增分步；#1 需显式 LOD 前置改造，不属本阶段 |
| D2 | alphaTest 早退位置 | **不实施（D1 定稿）**：原建议 A（discard 上移）因 17 处隐式导数 `textureSample` 的 uniformity 约束被否决；保留 `:671` 原位 | 避免 WGSL `derivative_uniformity` 编译错误；见状态区 |
| D3 | defer 采样裁剪方式 | **A**：按 GBuffer 消费字段做编译期 feature 变体（复用 S6 特化 + `#renderMode defer`）。**备选 B**：不裁剪，仅记录缺口 | A 有实测依据；B 放弃收益 |
| D4 | doubleSided 处置 | **A**：逐材质人工复核后仅关闭确认无需双面的材质，记录清单；**默认不放宽**。**备选 B**：整体关闭（风险高，不采纳） | 收益高但需视觉正确；按 AGENTS 人工复核门槛，不靠截图程序判定 |
| D5 | PCSS 降采样 | **A**：本阶段只做方案与单测，收益 A/B 留到有多灯投影场景时执行。**备选 B**：本阶段就改 `NUM_SAMPLES` | 本场景 0 灯不触发，改了无法验证收益；避免无据改动 |
| D6 | 门禁与默认态 | **A**：每子步 `npm run ci` 全绿、像素零漂移；shader 改动按 `s2/WGSL编码硬性流程.md`；本阶段改动随拍板决定是否保留，不默认开启新开关（若引入） | 与 S8 全程纪律一致；零漂移优先于 perf 数字 |

**固定纪律（无需拍板）**：像素零漂移、GPU 基线零改动；`npm run ci` 全绿；不改 lobe / bindgroup / 透明排序；不新增 e2e / 基线；`scene.ts` / `entityBundleMaterial.ts` 净增 0 行。

---

## 4. 分步实施

### S8-5-a · alphaTest 早退（D2）
- `gltfPBR.fs.wgsl`：把 MASK discard（`:671`）上移到 baseColor（`:432`）+ vertexColor（`:434-436`）之后、MR/occ/emissive/normal 等采样之前；保留 volume 背面 discard（`:666-668`）语义不变。
- 单测 / browser test：MASK 材质 discard 前后像素等价（含 alphaCutoff 边界、vertexColor 参与 alpha 的情形）；确认 alpha 不依赖被跳过的采样。
- **门禁**：`npm run ci` 全绿、GPU 基线零改动。

### S8-5-b · defer geometry 采样裁剪（D3）
- 按 `replace_gbuffer_output.fs.wgsl:4-28` 的消费字段，为 `#renderMode defer` 变体裁剪未进 GBuffer 的采样/派生量（如仅用于最终着色的 lobe 派生），复用 `S6-5` 特化工具与 `#renderMode` 别名（SHR `include.ts:462-475`）。
- 单测 / browser test：defer 几何 pass 输出 GBuffer 与裁剪前逐字段一致；lighting pass 结果零漂移。
- **门禁**：`npm run ci` 全绿、GPU 基线零改动。

### S8-5-c · doubleSided 逐材质复核（D4，单独拍板）
- 列出 14/15 `doubleSided` 材质清单，逐材质人工复核（建筑内部 / 双面薄片等）；仅对确认无需双面的材质改 `doubleSided:false` 并更新 cullMode（净增 0 行）。
- **人工复核结论必须由用户明确给出**（AGENTS §三.5），不以程序截图替代；未通过复核的材质保持双开。
- **门禁**：复核通过后 `npm run ci` 全绿、像素零漂移。

### S8-5-d · PCSS 降采样与备选评估（D1 / D5）
- PCSS：出降采样方案与单测（不实际改 `NUM_SAMPLES`，除非有多灯投影场景可做 A/B）；`fn_pcss.wgsl:2` 的热点与 `gltfPbrLight.wgsl:271` 早退路径记录。
- #5 VS joint matrix / #7 IBL：记录"不做"结论与理由（VS 非瓶颈 / IBL 已近下限），不实施。
- A/B 数据若引入新指标，按 `S8-4` 采样口径（同机 / adapter / 600×600 / warmup 60 + 6×60 / 5 轮交替）复跑，写入 `S8-5-WGSL优化对照.md`。

### S8-5-e · 决策门与收口
- 逐项核验 §6 退出条件；按 D6 决定各项改动是否保留；在最终状态跑完整 `npm run ci`。
- 更新主方案 §4/§9、geometry 分析 §5 归属标注与本方案状态；进入 S8-6（depth prepass）时确认 WGSL 链路已冻结。

---

## 5. 门禁、退出条件与风险

**门禁**：完整 CI（含 e2e）全绿、GPU 基线零改动；像素零漂移；shader 改动走 `s2/WGSL编码硬性流程.md`（含 `shader-register-mechanism.md` / `wgsl-authoring-guide.md`）；不新增 e2e / 基线；`scene.ts`/`entityBundleMaterial.ts` 净增 0 行。

**退出条件（硬性）**：
1. #1 alphaTest 早退后 MASK 像素零漂移（含 alphaCutoff 边界与 vertexColor alpha 路径）。
2. #2 defer 几何 pass 裁剪后 GBuffer 逐字段一致、lighting pass 零漂移，有数据证明收益。
3. #3 若实施，doubleSided 变更清单经用户逐材质人工复核通过；否则明确保持不变。
4. A/B 数据与结论齐全（含 #5/#7 不做的理由）；D1–D6 已拍板，偏离已记录。
5. 最终状态 `npm run ci` 全绿、`check:exports`/`check:quality` 通过、GPU 基线零改动。

**风险与回退**：

| 风险 | 表现 | 回退 / 处置 |
| --- | --- | --- |
| alpha 依赖被跳过的采样 | 早退后 MASK 边缘像素变化 | 回退 discard 位置到 `:671`；browser test 锁 alpha 等价 |
| GBuffer 裁剪丢信息 | defer lighting 像素漂移 | 恢复被裁采样；按 S6-5 特化变体逐一核对消费字段 |
| doubleSided 视觉错误 | 背面/薄片消失或变黑 | 未在人工复核通过前不改变；发现问题立即恢复 true |
| PCSS 无据改动 | 多灯场景阴影质量下降、收益无法验证 | 本阶段只出方案与单测，不改 `NUM_SAMPLES` |
| shader 编译 / validation 错 | `npm run test:e2e` 失败 | 按 `WGSL编码硬性流程.md` 归因；回退到上一个通过版本 |

---

## 6. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-18 | 用户拍板把 geometry 分析 §5 的 WGSL 可优化点整体规划为 S8-5，原 depth prepass 顺延 S8-6、全量收口顺延 S8-7；制定方案稿：#1/#2 纳入、#3 单独拍板、#4 引用 S8-6、#5/#7 不做、#6 条件纳入 |
| 2026-12-18 | **S8-5 执行 PASS**：源码复核否决 #1（17 处隐式导数 `textureSample` 的 uniformity 风险，降级不实施）；实施 #2（defer 四处 GBuffer 未消费采样裁剪，`#weStart/#renderMode` 编译期分支）；新增契约测试 + 完整 CI（browser 148 / e2e 124）全绿、GPU 基线零改动；出 `S8-5-分析报告.md`，如实记录现有资产（LittlestTokyo/ford 无对应扩展纹理）下实测收益为 0 |
