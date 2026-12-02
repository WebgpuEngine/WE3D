# P-05 · KHR_materials_sheen 绒感修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P0，S2 必须实现**。

## 1. 扩展意义

`KHR_materials_sheen` 为织物、绒面、天鹅绒等材质增加一层掠射角反射（sheen lobe），并用 `sheenColorFactor`、`sheenRoughnessFactor` 与 sheen 贴图控制边缘绒毛的颜色与扩散。与金属/电介质 GGX 不同，绒感在球体边缘最亮、中心偏暗。缺少它时，绒布会表现得像普通粗糙塑料。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_sheen/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareSheen\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareSheen\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-sheen.png`

官方截图特征：两颗球（基准 / 绒感），都有纹理；绒感球边缘呈柔和绒毛亮边、中心暗化，与基准球差异明显。

## 3. 当前问题（记录在案）

1. 初版：单球、无纹理、黑色+黄色反光，无绒感。
2. 二次复核：已加载官方两球对照，但基准球红色、sheen 球黑色，绒感不可见。
3. 用户原话：「官网有 2 个，我们的只有 1 个（建议全部按照官网的进行 2 个对比）。没有绒感，还是黑色+黄色反光。完全不对」；「基准组是红色了，sheen 是黑色，这个是否也有 IBL，还是光照不对，有纹理了，无法判断是否正确，基本是不正确。」

## 4. 修正方案

1. 解 C-01：确认 IBL 与光照不导致 sheen 球贴黑。
2. 核对 `KHR_materials_sheen` 的 sheenColor/sheenRoughness、法线贴图采样，确认 Charlie sheen lobe 在边缘真实贡献。
3. 以官方 GLB 两球为对照，不允许程序化单球替代。
4. 局部重建该用例基线并人工复核。

## 5. 验收标准

- 两球颜色与纹理可辨，不再一红一黑（除非 GLB 本身如此）。
- sheen 球边缘可辨绒毛亮边与中心暗化，与基准球形成明确对照。
- 用户并排对照 `screenshot_Large.jpg` 确认通过。
- 该用例 e2e 通过且不影响其他基线。

## 6. 依赖 / 风险

- 依赖 C-01；需区分「sheen 球本征深色」与「IBL 缺失导致贴黑」，以官方 GLB 材质字段为准。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
