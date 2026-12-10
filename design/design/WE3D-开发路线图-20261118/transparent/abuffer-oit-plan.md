# A-Buffer / OIT 规划（顺序无关透明 → 全引擎透明合成底座）

> **状态**：规划（2026-11-30 新增）；不占 S0–S8 阶段编号，按独立渲染特性立项。S4 透明独立补齐期间仅作长期备选，不并入主线。
> **上位文档**：`../WE3D-下一步开发方向分析与建议-20261118.md` §五 8.11、§六「独立渲染特性序列」、§九第 5 条。
> **目标形态**：先做最小闭环（交叉几何 / 多层半透明），**后期扩展为整个 WE3D 的统一透明合成底座**，覆盖所有需要透明叠加的渲染路径。默认排序 over 路径上的 gltfPbr 透明 / 透射扩展以 `./README.md` 为唯一入口；本规划不与之冲突。

---

## 1. 现状与边界

| 项 | 现状 | 出处 |
| --- | --- | --- |
| README 声明 | 「物理透明 / A-Buffer」列为规划亮点、截图位空 | 项目根 `README.md:147/190/217` |
| 实测落地 | **未实现**；`E_renderPassName.transparent` 是「透明层，按距离绘制」，实际为逐实例**原点距离**排序 over（详见 §7） | 独立评估 §4；`renderPassName.ts:133-135`；`renderManager.ts:519-520` |
| glTF BLEND 契约 | over operator、直 alpha、depth write off、**按相机距离远→近排序** | RFC-04 D5 `../s1/rfc-04-extensions-and-alpha.md:199-208` |
| 光学透明 | `transmission` / `volume` 是独立 pass，**不复用 BLEND** | RFC-04 D5 :114/:209 |

**边界（关键）**：A-Buffer 是**排序无关的替代合成后端**，不改 D5 冻结的「WE3D 当前选择排序 over」这一实现决策。排序 over 保留为默认/回退路径与低配档；A-Buffer 不隐式替换它，须由显式开关 / feature 位切换。

### 1.1 用 A-Buffer 实现 glTF alpha 是否更好（2026-11-30 结论）

**规范依据（O1 §3.9.4「Implementation Note for Real-Time Rasterizers」，adoc:2931-2939）**：

- `BLEND`：「Support for this mode varies. There is no perfect and fast solution that works for all cases... **Whether depth value is written or whether to sort is up to the implementation.**」→ **A-Buffer / OIT 是合规的 BLEND 实现**，不是偏离规范；排序 over 只是其中一种实现选择。
- `OPAQUE` / `MASK`：「mesh sorting is not required for correct output」→ 二者**不需要** A-Buffer。
- `KHR_materials_transmission` / `volume` 是光学透射（BTDF），**不是 alpha 混合**，A-Buffer 不解决折射/吸收，仍走独立 pass（RFC-04 D5）。

**结论：合规，但不作为默认替换，采用分层策略。**

| 维度 | 判断 |
| --- | --- |
| 适用范围 | 仅 `BLEND`；`OPAQUE`/`MASK` 无关，`transmission` 属另一问题域 |
| 官方样本 | `AlphaBlendModeTest` / gauze / fur 多为少量不交叉透明物体，排序 over 已能给出正确结果，是 S2 视觉回归的判据 |
| 成本 | per-pixel linked list（storage buffer + atomics）+ 全屏 resolve，带宽/显存/帧时间明确上升；对多数资产是过度设计 |
| 规范态度 | 明文承认「no perfect and fast solution」，即允许按场景权衡，并未要求 OIT |
| 不可替代场景 | 单 mesh 自相交、`doubleSided` + `BLEND` 正反面互叠、多层 cloth 交叉、透明物体与体积云/大气叠加——按物体排序必然出错 |

**分层策略**：S2 按 D5 用排序 over 跑通官方样本 → A0 起把 A-Buffer 做成**显式可切换的 BLEND 合成后端**（feature 位 / scene 开关）→ 仅在复杂透明场景启用。既不牺牲常规资产性能，又让 glTF BLEND 在排序失效场景有正确解。

> 措辞勘误：本文件初稿曾写「不改 D5 的 glTF BLEND 契约」，易被误读为「A-Buffer 不符合规范」。准确表述是「规范允许 A-Buffer；D5 冻结的是 WE3D 当前选择，A-Buffer 作为可选后端不隐式改写它」。

## 2. 为什么独立立项

- 改渲染管线（新增 pass + GBuffer/composite 输出 + shader 变体 + bindgroup 扩展），**必须独立 e2e + 独立 GPU 基线 + 帧预算**。
- 与 S2（glTF 正确性）不阻塞：排序 over 已满足 D5 大多数场景。
- 与 S3（Clustered Forward 性能主线）反向：per-pixel linked list 需要 storage buffer + atomics，增加带宽/显存。
- 与体积云同性质（独立立项先例），但优先级更低（P3）。
- 纪律：不得与 S2/S3/S4/S5 主线、或面积光/TAA/AO-GI 等其他渲染大特性并行（方向文档 §九第 5 条）。

## 3. 演进路径

| 阶段 | 内容 | 前置 / 退出条件 | 基线 |
| --- | --- | --- | --- |
| **A0 · 最小闭环** | 单一 `transparent` pass 的 OIT 合成：per-pixel linked list / 固定槽位上限；交叉几何 + 多层半透明 e2e | 前置：S2 完成 BLEND + transmission/volume；退出：交叉几何排序正确、带宽/显存有实测 | 新建独立基线 |
| **A1 · 扩展至 world-stage 透明路径** | `E_renderPassName.transparent` 与 sprite 透明（如恢复）统一走 A-Buffer 合成后端；与 D5 排序 over 可切换 | 退出：现有透明 e2e 在新路径下等价或差异已记录 | 独立基线 + 差异归因 |
| **A2 · 与体积云 / 大气合成打通** | 体积云 ray march、大气天空作为背景层参与 A-Buffer 合成顺序 | 前置：独立项目草案「上层与生态」体积云最小闭环（原 S8，2026-12-10 移出主路线）；退出：云/大气与透明物体叠加顺序正确 | 独立基线 |
| **A3 · 全 WE3D 透明合成底座** | 所有透明叠加路径统一消费 A-Buffer 合成结果；排序 over 保留为 legacy/低配回退；公共 API 入 barrel + `check:exports` | 退出：透明路径无第二套排序逻辑；legacy 基线与 `material.pbr.*` 5 别名零改动 | 局部新基线，legacy 零改动 |

**阶段语义**：A0 是「能验证」；A3 才是「扩展到整个 WE3D」。A1/A2 是中间扩展，避免一次性铺开导致基线无法归因。

## 4. 关键设计约束

1. **不改 D5**：`BLEND` 的 over 混合因子、直 alpha、depth write off、排序回退全部保留；A-Buffer 作为可选合成后端通过显式开关切换。
2. **不改 legacy**：`material.pbr.*` 5 别名、`materialKind=1`、`PBR.fs.wgsl` 既有输出冻结（RFC-05 E4 / P5）。
3. **GBuffer 与 bindgroup**：按 `../../../shaders/wgsl-authoring-guide.md` 手动布局契约；新增 storage buffer / 纹理须在 group0/1/2/3 中有明确归属，不与 IBL（group3）冲突。
4. **度量**：复用 S0 perf harness（`gpuBufferStats` / `GpuProfiler`），A0 起就记录带宽/显存，作为是否推进 A1–A3 的判据。
5. **回退**：排序 over 始终可用；A-Buffer 不可用时（低端设备 / 超出槽位上限）自动或显式回退，不得静默错渲染。

## 5. 验收口径

| 层 | 判据 |
| --- | --- |
| A0 | 交叉几何 + ≥3 层半透明 e2e 排序正确；带宽/显存实测报告；独立 GPU 基线 |
| A1 | 现有透明 e2e 全绿或差异已归因；显式开关可切回排序 over |
| A2 | 云/大气与透明物体叠加顺序单测 + e2e；独立基线 |
| A3 | 全引擎透明路径无第二套排序实现；legacy 90 张基线零改动；`check:exports` 通过 |
| 门禁 | 每阶段 `npm run ci`（含 e2e）；`e2e-index` 刷新；基线局部更新 |

## 6. 与既有决策的关系

- **D3**（性能口径推迟）：A-Buffer 的「是否默认启用」不在 S1 拍板，待 A0 实测后决定。
- **P4 / C4**（`materialKind` 复用 1）：A-Buffer 不新增 kind，走 renderMode / 合成后端开关。
- **§九第 5 条**：A-Buffer 与面积光/TAA/AO-GI 同组，独立立项、独立基线，不与主线并行。

## 7. 与现有 RenderManager 透明通道的关系（2026-11-30 代码核实）

### 7.1 现状：按距离排序 over 的真实实现

| 环节 | 实现 | 出处 |
| --- | --- | --- |
| 队列容器 | `I_transparentDrawCommand { command, pipeline, drawData, distance }`；`I_renderDrawOfDistancesLine = { [cameraUUID]: I_transparentDrawCommand[] }` | `renderManagerTypes.ts:37-61` |
| 入队 | `transparent` / `shadowmapTransparent` 走**数组 + distance** 分支，不合批、不按 pipeline 分组（与 forward 的 `Map<pipeline, Map<DC, drawData>>` 结构完全不同） | `renderManager.ts:234-247` |
| 排序 | 每帧在 pass 内**原地排序**：`list.sort((a, b) => b.distance - a.distance)`（远→近） | `renderManager.ts:519-520` |
| 绘制 | 逐条 `setPipeline` + `doDraw`，**每个实例一次 draw，无 instance draw** | `renderManager.ts:521-549` |
| 距离来源 | `getDrawModeArrayOfPerInstance()`：按实例做 BVH 可见性剔除后取 `vec3.distance(node.worldPosition, camera.worldPosition)` | `entityBundleMaterial.ts:598-647` |
| 距离定义缺陷 | **物体原点（节点世界坐标）到相机位置**的直线距离，非视图空间 z、非最近点距离 → 大尺寸物体 / 贴近相机的斜面必然排序错误 | 同上 :620 |
| 目标附件 | `forward.blendRPD`：仅 color（`loadOp:'load'`，即叠加到 forward 颜色）+ depth 附件 | `cameraManager.ts:358-359`、`GBuffers.ts:218-232` |
| 深度状态 | pipeline 用 `depthStencilTT`（`depthWriteEnabled:false`，reverseZ 比较）→ 测试不写 | `scene.ts:244-248`、`:413-417` |

**已预留的 A-Buffer 钩子（重要）**：`renderTransParentDC` 内已有分支判断「透明组」数组形态，并直接打出 `console.warn('透明组渲染TTP关闭，A-Buffer待实现')`（`renderManager.ts:526-530`）。说明原作者已把「像素级合成」预留在该位置，A-Buffer 不是外挂新通道，而是**接替该被留空的分支**。

**历史死路径（不应作为参考）**：
- `spriteTransparent` 通道已取消（`renderPassName.ts:143-150`，renderManager 内全部注释）。
- `shadowmapTransparent` 的渲染调用被注释（`renderManager.ts:330-331`），仅保留队列清理。
- TT 的纹理接口仍是空壳（`cameraManager.getTTUniformTexture / getTTRenderTexture` 直接抛「未实现」，`cameraManager.ts:394-400`）。

### 7.2 可参考 / 可复用（A0 的接入点）

1. **pass 时序**：`render()` 的顺序已定死为 forward → MSAA → defer → afterDeferRender → **transparent** → toneMapping → postprocess（`renderManager.ts:303-373`）。A-Buffer 的 **gather pass 就占 transparent 的位置**，**resolve pass 插在 transparent 之后 / toneMapping 之前**，时序无需重新设计。
2. **按相机分桶的容器结构**：per-camera `UUID → 队列` 的 key 结构可直接沿用（A-Buffer 同样需要 per-camera 的 list head buffer + 片元计数），`I_renderDrawOfDistancesLine` 外层形态可保留，仅内层元素从「带 distance 的单条命令」变为「gather 命令」。
3. **「逐实例、不合批」的入队分支**：`renderManager.ts:234-247` 已经是「不做 pipeline 聚合、每实例一条」——这正好是 A-Buffer gather 需要的形态（顺序无关 ⇒ 无需按 pipeline 重排）。可原地改造，不必新建通道。
4. **深度复用**：forward 已写好 reverseZ 深度且与透明 color 同属一份 GBuffer，resolve 阶段可直接采样 depth 做「不透明遮挡半透明」的判断，**A0 不需要额外 depth prepass**（`getDepthTextureByUUID`，`cameraManager.ts:390-393`）。
5. **perf 挂点**：`perfHarness.stampRenderPass` 已在透明 pass 上挂好（`renderManager.ts:517`），A0 的带宽/显存度量沿用 S0 通道。
6. **单测形状**：`renderManager.test.ts:155-165` 已有「transparent 入队并携带 distance」的断言，A0 改造时该用例应保持全绿（作为队列层不回归的守门）。

### 7.3 必须替换 / 不能照抄的部分

1. **`list.sort(...)` 整段是 A-Buffer 的替换目标**，但**不是 A0 就删**：它是 A3 之前的回退路径，须保留为 `legacy`，由 feature 位切换（§4.5）。
2. **distance 的定义不可照抄**：物体原点距离对「大网格 / 近平面斜面 / 交叉面片」系统性失效。这既是 A-Buffer 的立项理由，也应直接写进 A0 的 e2e 用例设计（大尺寸交叉面片 + 多层半透明），作为「排序 over 做不到」的判据。
3. **「每实例一次 draw」不是缺陷**：A-Buffer 下顺序无关 ⇒ **反而可以恢复 instance draw**。这是 A1/A3 可回收的性能收益，不应把现状当作限制。
4. **不要把 `distance` 字段设为 A-Buffer 的必需入参**：gather 不需要 distance；保留字段仅为兼容现有 push 调用，`undefined` 时现有排序会退化（`option.distance!` 非空断言，`renderManager.ts:245`），A0 顺带加防御。

### 7.4 排序的 CPU 属性（A0 度量口径，2026-11-30 补充核实）

排序与距离**都不是 GPU 侧行为，而是每帧在 JS 主线程重做**，完整链路：

| 步 | 动作 | 位置 | 频率 |
| --- | --- | --- | --- |
| 1 | `renderManager.clean()` 把 `RC[transparent][UUID]` **重新赋新空数组** | `scene.ts:764`、`renderManager.ts:175` | 每帧 |
| 2 | `entityManager.update()` 遍历 entity × camera，透明 entity 每实例算 `vec3.distance(node.worldPosition, camera.worldPosition)` 并 `push` | `scene.ts:801` → `entityManager.ts:115-146` → `entityBundleMaterial.ts:618-620` | 每帧 × 每实体 × 每相机 × 每实例 |
| 3 | `renderManager.render()` → `renderTransParentDC` 内 `list.sort(...)` **原地排序** | `scene.ts:882` → `renderManager.ts:519-520` | 每帧 × 每相机（O(n log n)） |

**因此 A-Buffer 的收益口径必须双向计量**：

- **省掉的**：CPU 侧每帧 O(n) 距离计算 + O(n log n) 排序 + 每帧新数组分配（第 1 步的 `= []`，非 `length=0`）。
- **新增的**：GPU 侧每片元 linked-list 写入（storage buffer + atomics）+ 全屏 resolve pass 的带宽。
- 结论：A0 若只报「排序正确了」而不报 CPU/GPU 两侧数字，等于把**正确性收益**当成**整体收益**。两侧都必须用 S0 度量（`GpuProfiler` + JS 侧计时）留档，作为推进 A1–A3 的判据（§4.4）。

**顺带修正项**：当前排序发生在 `beginRenderPass` **之后**（`renderManager.ts:518` 开 pass，`:520` 才排序），CPU 排序卡在 pass 打开与首次 draw 之间。A0 改造时把排序/gather 准备移到 `beginRenderPass` 之前，属零风险顺带修正。

### 7.5 结论（对「是否可参考」的回答）

**可以高度参考，但参考的是「骨架」而非「算法」。**

- 参考骨架：pass 时序、per-camera 分桶、逐实例不合批的入队分支、深度/颜色附件复用、perf 挂点、已有单测形状 —— 这些在 A-Buffer 下全部继续成立。
- 丢弃算法：`sort(distance)` 与「原点距离」定义 —— A-Buffer 的存在意义就是让它们变成可选项。
- **分叉点应放在 `render()`（`renderManager.ts:348-352`）而不是 `renderTransParentDC` 内部**：抽成 `renderTransparentSortedOver()`（现实现原样搬移）与 `renderTransparentABuffer()`（gather + resolve）两个后端，由 scene 级 feature 位选择。这样 A0 只改一个调用点，回退路径逐字保留，`renderManager.test.ts` 不受影响。
- A3 的「无第二套排序逻辑」在本仓库的落点因此非常具体：删除 `renderManagerTypes.ts` 的 `distance` 语义 + `renderManager.ts:519-520` 的排序 + `entityBundleMaterial.ts:618-620` 的距离计算，三者同批移除即为达成。

> 本文件为方向级规划，不含实现代码；进入 A0 时按 `../../../../AGENTS.md` §三补基线 + 全量门禁。
