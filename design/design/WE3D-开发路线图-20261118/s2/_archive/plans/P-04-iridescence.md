# P-04 · KHR_materials_iridescence 薄膜干涉修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P0，S2 必须实现**。

## 1. 扩展意义

`KHR_materials_iridescence` 模拟薄膜干涉：在基础 F0 上叠加随视角与膜厚变化的波长相关反射，产生肥皂泡、油膜、甲虫翅、镀膜镜头的紫/青变色。参数 `iridescenceFactor`、`iridescenceIor`、`iridescenceThicknessMinimum/Maximum` 与厚度贴图共同决定色环。缺少它时，这些材质只剩普通菲涅耳，无法呈现官网的彩色边缘。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_iridescence/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareIridescence\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareIridescence\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-iridescence.png`

官方截图特征：两颗深色球（基准 / 薄膜），都有纹理；右球边缘出现明显的紫/青色干涉环，且色环随视角变化。

## 3. 当前问题（记录在案）

1. 初版：单球、无纹理、黑球+黄色反光、彩虹色在黑底上看不清、无对比。
2. 二次复核：已加载官方两球对照，但两球仍近黑，看不到紫/青薄膜环。
3. 用户原话：「官网 2 个球，是不同的，应该是一个正常，一个薄膜，都有纹理。我们的没有纹理，黑色球，黄色+有些彩虹色（黑色基底看不清），只有一个球，无对比」；「无 IBL，全黑，开不出效果，增加 IBL」。

## 4. 修正方案

1. 解 C-01：确认 IBL 镜面反射参与 GltfPBR 渲染，避免黑底吞掉色环。
2. 核对 `iridescenceFactor=1`、`iridescenceIor=1.3`、厚度范围与厚度贴图；确认薄膜项真实叠加到 F0 而非仅改 baseColor。
3. 核对两球对照：基准球与薄膜球必须使用官方 GLB 中的不同材质，不允许程序化复制。
4. 局部重建该用例基线并人工复核。

## 5. 验收标准

- 两球颜色与纹理可辨，右球边缘出现紫/青薄膜干涉环，方向与官方截图一致。
- 基准球不出现该色环，形成明确对照。
- 用户并排对照 `screenshot_Large.jpg` 确认通过。
- 该用例 e2e 通过且不影响其他基线。

## 6. 依赖 / 风险

- 依赖 C-01；黑底/过曝都会掩盖色环，需要在 IBL 强度 8×（扩展用例）下确认色环仍可辨。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
