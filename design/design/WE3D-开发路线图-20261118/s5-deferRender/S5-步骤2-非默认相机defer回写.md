# S5 步骤 2 · 非默认相机 defer 回写（执行方案）

> **状态**：2026-12-14 已实施并收口（代码 + browser test + 双相机示例 + 3 个 e2e 用例与局部基线）；完整 CI 全绿（116 GPU e2e），既有基线零漂移。属 S4 遗留 H7，收口于 S5。
> **定位**：S5 六步数字步骤中的步骤 2，与步骤 1 可并行、先于步骤 5 的透明复核。只补「defer 合成结果写回本相机 `gbuffers.color`」，不改变任何 lobe 语义。
> **依据**：[S5 工作方案](./S5-工作方案.md) §3 步骤 2、[S4 收口](../s4-transparent/README.md) §3 遗留项、[透明方案](../transparent/README.md) §4 H7、[T1/T2 落地](../transparent/T1-T2-transmission-backdrop.md)。

---

## 1. 目标与范围

让**每一台启用 defer 的相机**都在 defer 全屏 pass 之后，把本相机的 `finalRender.color` 回写到本相机的 `gbuffers.color`；从而满足 S4 透明链的前置条件「transparent 开始时 `gbuffers.color` 已是正确不透明结果」（H7），使非默认 defer 相机的物理透射快照可用。

- **默认相机行为完全不变**：沿用现有 `finalRender.color → gbuffers.color` 回写，尺寸取目标 GBuffer 实际宽高（`DeferDrawCommandGenerator.ts:255-262`）。
- **非默认相机**：补同样的回写，尺寸同样取本相机目标 GBuffer 实际宽高（不能沿用 scene surface 尺寸，避免独立尺寸 / resize 后相机错位）。
- **不改**：defer 全屏 shader、GBuffer 编码、透明 pass 结构、tone mapping 之后的最终画面回写（`toneMappingCommand.ts:179-194` 仍只覆盖默认相机，属呈现链，不在本步范围）。

## 2. 现状与缺口（源码证据）

| 事实 | 证据 |
| --- | --- |
| defer DC 为**每台相机**创建并 push | `cameraManager.ts:162-180`：`for (const camera of this.list)` 下对每个 UUID push `deferDCG.dcArray[UUID]` |
| 回写命令只在默认相机分支生成 | `DeferDrawCommandGenerator.ts:254` `if (UUID === this.parent.defaultCamera.UUID)`，其内部 `:257-261` 用 `GBuffer[UUID].finalRender.color → color` 建 `CopyCommandT2T` |
| 每台相机各有独立 `finalRender.color` 与 `gbuffers.color` | `GBuffers.ts:226-251`（每相机 finalRender 与 GBuffer 记录）；`cameraManager.getGBufferTextureByUUID()` 按 UUID 取色 |
| 快照采集依赖回写已发生 | `renderManager.ts` 在 `afterDeferRender` 之后、`renderTransParentDC` 内按相机扫描；源取 `forward.GBuffer.color`；缺回写的相机快照查询返回 `undefined` |
| 现有测试把「无回写相机」作为拒绝分支 | `transmissionBackdrop.browser.test.ts:438-489`：`secondary` 相机无合成回写 → `getTransmissionBackdrop('secondary')` 为 `undefined`；该测试需按本方案更新 |

**结论**：非默认 defer 相机虽然跑全屏光照，但结果停在 `finalRender.color`，未进入 `gbuffers.color`；S4 快照链因此对其返回 `undefined`，物理透射走无背景回退。

## 3. 实施契约

### 3.1 回写命令生成（`DeferDrawCommandGenerator.add(UUID)`）

把 `DeferDrawCommandGenerator.ts:254-263` 的默认相机条件去掉，改为对所有相机生成回写：

```text
this.dcArray[UUID].push(new BaseDrawCommand(...));        // defer 全屏 pass（现状不变）
const color = getGBufferTextureByUUID(UUID, E_GBufferNames.color);
const copyToColorTexture = new CopyCommandT2T({
    A: this.parent.GBufferManager.GBuffer[UUID].finalRender.color,
    B: color,
    size: { width: color.width, height: color.height },   // 目标 GBuffer 实际尺寸
    device: this.device,
});
this.dcArray[UUID].push(copyToColorTexture);
```

- `CopyCommandT2T` 与 `BaseDrawCommand` 都按 `dcArray[UUID]` 顺序执行；回写紧随全屏 pass，位于 `afterDeferRender` 之后、transparent 之前（现有调度顺序不变）。
- `finalRender.color` 若因相机配置未创建，需在 `GBuffers` 创建路径保证存在（现状每台相机都有；实施时复核 `FixedSize` / resize 换代路径）。
- 空 opaque 队列相机：`renderManager.ts:637` 附近的 defer 前清屏逻辑现状保留；回写只覆盖已合成的颜色，不清空其他附件。

### 3.2 验证：browser test + 双相机示例 + 人工复核后补 e2e（用户 2026-12-14 拍板，2026-12-14 追加）

**关键缺口**：现有 `transmissionBackdrop.browser.test.ts:438-489` 用 `Object.create(CameraManager.prototype)` 的轻量 fixture，手工构造 `compose` + `CopyCommandT2T` **模拟**回写，**不走 `DeferDrawCommandGenerator.add()`**——而该 add() 正是 S5-2 要改的命令生成路径。现有测试只能验证「快照链在有/无回写时的行为」，验证不了「非默认相机是否真的获得回写命令」。

**验证策略（三段，按顺序收口）**：

1. **browser test（必做）**：新增或扩展 `src/we/core/camera/DeferDrawCommandGenerator.browser.test.ts`（或复用现有 fixture 并接入真实 `deferDCG`），让测试走到 `cameraManager.ts:112-114 / :222-224` 或 `sceneRenderPassDescriptor.ts:33` 的真实 `deferDCG.add(UUID)`：
   - 对默认相机与非默认相机分别调用 `add(UUID)`，断言非默认相机的 `dcArray[UUID]` 中 `CopyCommandT2T` 存在（改造前不存在），且源为该相机 `finalRender.color`、目标为该相机 `gbuffers.color`、size 取目标实际宽高。
   - 渲染后断言非默认相机 `getTransmissionBackdrop(uuid)` 返回当帧 view，读回颜色等于该相机 defer 合成值；与默认相机不同色验证隔离。
   - 保留无回写回退子用例（不 push 回写命令时查询仍为 `undefined`）。
   - 覆盖 resize / FixedSize：换代后重新回写生效，`FixedSize` 相机回写范围按自身尺寸。
2. **双相机 defer + 透射示例（人工复核 H7）**：见 §3.2.1，供用户逐项复核 A/B 背景隔离、跟随自身场景、尺寸/视口独立、深度遮挡、A 零漂移。**此步是新增 e2e 的前置门槛**。
3. **人工复核通过后，新增 e2e 用例并建局部基线**：见 §3.2.2。在**新建的** `e2e-cases/deferRender/` 同目录下按固定预设迁移示例状态（见 §3.2.2），先 `npm run e2e-index` 刷新索引，再用真实 GPU 局部重建基线，`npm run ci` 全绿收口。遵循 `AGENTS.md` §三.5：**未获用户明确复核前不得创建用例或基线**。

#### 3.2.1 双相机 defer + 透射示例设计（`examples/deferRender/defer_transmission_cameras.html/.ts`，入口 `examples/deferRender/index.html`）

复用 `examples/clusteredForward` 的场景搭建范式（`plate()` / `addBackdrop()` / `addSecondCamera()` 风格，`GltfPBRMaterial` + `PlaneGeometry`），`renderMode` 固定为 `deferRender`，`toneMapping: linear`，环境光关闭 + 一盏方向光，保证背景色纯由不透明几何贡献、便于观察透射折射。

**场景绘制内容**（两台相机共享同一场景，靠空间分离与视口差异形成不同画面）：

| 元素 | 位置 / 尺寸 | 材质 | 作用 |
| --- | --- | --- | --- |
| 背板 A | 相机 A 视线后方（如 `z=-1.4`），大面积 | unlit 不透明，**暖色**（橙/红棋盘或色块） | A 的透射背景源；必须与 B 明显不同色 |
| 背板 B | 相机 B 视线后方，空间上与 A 错开（如 X 偏移），或靠 B 的 viewport 只框住它 | unlit 不透明，**冷色**（蓝/绿棋盘或色块） | B 的透射背景源；验证 B 采自己的快照 |
| 玻璃板 | 各自相机前方（`z≈0`，薄面） | `transmissionFactor=1`、`ior=1.5`、无 volume（薄面） | 透射 draw；折射各自背板，验证背景跟随本相机 |
| 遮挡块（可切换） | 玻璃板前方局部 | unlit 不透明，中性色 | 验证 defer 深度遮挡：挡住的部分透射采不到、露出背板原色 |
| 可选 BLEND 片 | 玻璃板前方局部 | `alphaMode=BLEND` | 验证 alpha 与透射共队列混排、纯 BLEND 不触发快照 |

**两台相机分别看到什么**：

- **相机 A（默认相机，主画布全屏）**：暖色背板 + 玻璃板，玻璃内呈现暖色背板的折射（薄面近似对齐 + 粗糙度模糊可选）；开启遮挡块时，其覆盖区域显示遮挡块颜色而非透射。A 的画面应与现有 `CompareTransmission` 单相机行为一致（默认相机回写路径本就存在，作为基准）。
- **相机 B（非默认相机，离屏 + 偏移 viewport 预览）**：**冷色**背板 + 玻璃板，玻璃内呈现**冷色**背板折射；B 的清屏色、viewport 偏移、尺寸均与 A 不同。**关键预期**：B 的透射背景来自 B 自己的 defer 合成（冷色），不是 A 的暖色、也不是静态棋盘或 `finalRender` 的未回写内容。

**要展示的差异（人工复核点）**：

1. **背景隔离**：A 玻璃内暖色、B 玻璃内冷色；若 S5-2 未实现，B 走无背景回退（透明/清屏色）或串成 A 的暖色，一眼可辨。
2. **跟随自身场景**：移动/隐藏 B 的冷色背板（或切换遮挡块），B 的玻璃折射当帧跟随变化；A 不受影响。
3. **尺寸/视口独立**：调整 B 的 viewport 偏移与尺寸（含 resize / `FixedSize`），B 的快照按自身尺寸换代，玻璃折射不错位、不采样 A 的区域。
4. **深度与混排**：遮挡块与 BLEND 片在 B 侧同样生效，且与 A 表现一致（defer 深度来自各自相机）。
5. **A 零漂移**：切换 B 的任一状态时，A 的画面不变——证明非默认相机回写不污染默认相机路径。

页面提供切换按钮/下拉（参考 `clustered_forward_transmission_cameras.html`）：B 背板显隐、遮挡块开关、BLEND 开关、B viewport/尺寸调整、`FixedSize` 切换；状态栏显示 B 快照的 `version / 尺寸 / mip 数 / 是否可用`（`getTransmissionBackdrop(uuid)` 元数据），便于复核时确认快照确实来自 B 当帧。

#### 3.2.2 人工复核通过后的 e2e 用例（新建 `e2e-cases/deferRender/` 双相机组）

> 门槛：只有 §3.2.1 示例由用户**逐项人工复核通过**（`AGENTS.md` §三.5）后才创建下列用例与基线；未通过不得新建用例或基线。

- **目录**：`e2e-cases/deferRender/`（与现有 6 个单相机 defer 用例同目录，文件名以双相机语义区分；目录沿用项目既有 `deferRender` 拼写），用例按「一状态一 HTML/TS 对 + 单画布全屏黑底」约定组织（参照 `e2e-cases/deferRender/box.html/.ts` 的 `canvas#render` + 黑底模板）。
- **固定预设**：从示例迁移状态为固定初值（固定 A/B 相机位置与 viewport、固定背板色 A 暖 / B 冷、固定玻璃薄面 `ior=1.5`、固定灯光与曝光、关闭随机与时间动画），保证基线可复现。
- **拟新增用例**（每个对应一个可独立截图的状态）：

| 用例文件（`.html/.ts`） | 固定状态 | 人工复核后验证点 |
| --- | --- | --- |
| `defer_transmission_cameras.html/.ts` | A 主画布 + B 离屏偏移 viewport，两者各一透射 draw，A 暖 / B 冷背板 | A 玻璃内暖色、B 玻璃内冷色，背景隔离且 B 非回退 / 非串色 |
| `defer_transmission_camera_resize.html/.ts` | B 改用不同尺寸 + `FixedSize`，含一次 resize 换代 | B 快照按自身尺寸换代、折射不错位；A 不受影响 |
| `defer_transmission_camera_depth.html/.ts` | B 侧遮挡块 + BLEND 片固定位置 | defer 深度遮挡在 B 生效，BLEND 与透射共队列混排 |

- **基线**：用 GPU 硬件版对**受影响新用例**局部生成（`npm run test:baseline` 按用例过滤，避免全量）；既有 6 张 deferRender 基线与其他基线零改动。
- **收尾**：`npm run e2e-index` 刷新索引；`npm run ci` 全绿；用例数与基线数登记到 S5 实施记录。

**实施记录（2026-12-14）**：3 个用例与 3 张局部 GPU 基线已落地（用户复核示例后创建），`npm run ci` 全绿 **116 项 GPU e2e**（原 113 + 3），`git status -- tests/e2e/baseline/` 仅显示 3 张新增、既有基线零改动。用例公用 `deferTransmissionCase.ts`（A 暖 / B 冷背板 + 薄面玻璃固定预设）并以程序断言守护：A/B 快照均存在、B 快照尺寸等于 B 自身相机尺寸（非 A / 非 surface）、两 view 不同、B 的 `gbuffers.color` 中心为冷色（回写生效且背景隔离）；`showCamera` 把 B 的最终色读回画到副画布供截图比对。

### 3.3 不做什么

- 不改 `deferRender.fs.wgsl`（步骤 5 才接 lobe / IBL）。
- 不改 `toneMappingCommand.ts:179-194` 的最终目标回写（呈现链，默认相机语义保留）。
- 不改 `clusteredForward` 路径（独立 GBuffer，不走本回写）。

## 4. 验证矩阵与退出判据

| 项 | 判据 |
| --- | --- |
| 默认相机 | 像素零变化；既有 6 张 deferRender 基线与其他 GPU 基线零改动 |
| 非默认相机 | defer 合成色回写到本相机 `gbuffers.color`；透射 draw 快照读回为该色；与默认相机不同色验证隔离 |
| 无回写回退 | 不 push 回写命令的相机仍返回 `undefined`，不采到上帧 / 其他相机画面 |
| resize / FixedSize | 动态相机换代后回写按新尺寸；FixedSize 相机回写范围按自身尺寸 |
| 回写命令生成 | browser test 走真实 `deferDCG.add()`，断言非默认相机 `dcArray[UUID]` 含 `CopyCommandT2T`（改造前无） |
| 人工复核 | 双相机 defer + 透射示例由用户**逐项复核通过**——这是新建 e2e 用例 / 基线的硬门槛 |
| e2e（复核后） | `e2e-cases/deferRender/` 新增 3 个双相机用例（见 §3.2.2），固定预设、局部 GPU 基线、既有 6 张 deferRender 基线零改动 |
| 门禁 | `npm run ci` 全绿（含真实 GPU e2e）；`git diff -- tests/e2e/baseline/` 仅含新增用例基线；`npm run e2e-index` 与 `npm run examples:generate` 已刷新索引 |

## 5. 风险与边界

- **风险**：默认相机外的 defer 相机此前可能依赖「无回写」行为（画面停在 `finalRender`）。新增回写会改变这些相机 `gbuffers.color` 的内容，若其被透明 pass 或呈现链读取，可能造成像素漂移。实施时先跑全量 e2e 复核；若出现非默认相机用例漂移，须定位是否为预期修正（H7）并按 `AGENTS.md` §三.3 局部更新受影响基线，不得全量重出。
- **H7 Assertion**：步骤 5（defer 接 IBL + lobe BRDF）与步骤 6（三模式回归）完成前，非默认 defer 相机的完整 parity 仍未验收；本步只保证「背景已回写、快照可用」。
- 涉及 `src/we` 改动提交前 `npm run ci`（含 e2e）。双相机示例转 e2e 与基线生成**必须先经用户逐项人工复核通过**（`AGENTS.md` §三.5），不得以程序化截图或 SwiftShader 替代；未通过前不得创建用例 / 基线。
- 新增 e2e 只做 `e2e-cases/deferRender/` 局部基线，既有基线零改动；目录名沿用项目既有 `deferRender` 拼写（用户表述的「DefferRender」为同一目录）。
