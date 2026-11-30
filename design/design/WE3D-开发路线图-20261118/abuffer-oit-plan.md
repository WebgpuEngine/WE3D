# A-Buffer / OIT 规划（顺序无关透明 → 全引擎透明合成底座）

> **状态**：规划（2026-11-30 新增）；不占 S0–S6 阶段编号，按独立渲染特性立项。
> **上位文档**：`WE3D-下一步开发方向分析与建议-20261118.md` §五 8.11、§六「独立渲染特性序列」、§九第 5 条。
> **目标形态**：先做最小闭环（交叉几何 / 多层半透明），**后期扩展为整个 WE3D 的统一透明合成底座**，覆盖所有需要透明叠加的渲染路径。

---

## 1. 现状与边界

| 项 | 现状 | 出处 |
| --- | --- | --- |
| README 声明 | 「物理透明 / A-Buffer」列为规划亮点、截图位空 | `README.md:147/190/217` |
| 实测落地 | **未实现**；`E_renderPassName.transparent` 是「透明层，按距离绘制」 | 独立评估 §4；`renderPassName.ts:133-135` |
| glTF BLEND 契约 | over operator、直 alpha、depth write off、**按相机距离远→近排序** | RFC-04 D5 `rfc-04-extensions-and-alpha.md:199-208` |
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
- 与 S3（性能主线）反向：per-pixel linked list 需要 storage buffer + atomics，增加带宽/显存。
- 与体积云同性质（独立立项先例），但优先级更低（P3）。
- 纪律：不得与 S2/S3 主线、或面积光/TAA/AO-GI 等其他渲染大特性并行（方向文档 §九第 5 条）。

## 3. 演进路径

| 阶段 | 内容 | 前置 / 退出条件 | 基线 |
| --- | --- | --- | --- |
| **A0 · 最小闭环** | 单一 `transparent` pass 的 OIT 合成：per-pixel linked list / 固定槽位上限；交叉几何 + 多层半透明 e2e | 前置：S2 完成 BLEND + transmission/volume；退出：交叉几何排序正确、带宽/显存有实测 | 新建独立基线 |
| **A1 · 扩展至 world-stage 透明路径** | `E_renderPassName.transparent` 与 sprite 透明（如恢复）统一走 A-Buffer 合成后端；与 D5 排序 over 可切换 | 退出：现有透明 e2e 在新路径下等价或差异已记录 | 独立基线 + 差异归因 |
| **A2 · 与体积云 / 大气合成打通** | 体积云 ray march、大气天空作为背景层参与 A-Buffer 合成顺序 | 前置：S6 体积云最小闭环；退出：云/大气与透明物体叠加顺序正确 | 独立基线 |
| **A3 · 全 WE3D 透明合成底座** | 所有透明叠加路径统一消费 A-Buffer 合成结果；排序 over 保留为 legacy/低配回退；公共 API 入 barrel + `check:exports` | 退出：透明路径无第二套排序逻辑；legacy 基线与 `material.pbr.*` 5 别名零改动 | 局部新基线，legacy 零改动 |

**阶段语义**：A0 是「能验证」；A3 才是「扩展到整个 WE3D」。A1/A2 是中间扩展，避免一次性铺开导致基线无法归因。

## 4. 关键设计约束

1. **不改 D5**：`BLEND` 的 over 混合因子、直 alpha、depth write off、排序回退全部保留；A-Buffer 作为可选合成后端通过显式开关切换。
2. **不改 legacy**：`material.pbr.*` 5 别名、`materialKind=1`、`PBR.fs.wgsl` 既有输出冻结（RFC-05 E4 / P5）。
3. **GBuffer 与 bindgroup**：按 `wgsl-authoring-guide.md` 手动布局契约；新增 storage buffer / 纹理须在 group0/1/2/3 中有明确归属，不与 IBL（group3）冲突。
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

> 本文件为方向级规划，不含实现代码；进入 A0 时按 `AGENTS.md` §三补基线 + 全量门禁。
