# P-01 · KHR_materials_anisotropy 各向异性修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P0，S2 必须实现**，否则该 e2e 与各向异性重构无意义。

## 1. 扩展意义

`KHR_materials_anisotropy` 把标准 GGX 的圆形高光沿切线方向拉伸，用来表达拉丝金属、头发、光盘、织物等具有方向性微结构的表面。参数 `anisotropyStrength`（0–1）控制拉伸强度、`anisotropyRotation` 控制方向与切线的夹角、`anisotropyTexture` 允许按表面位置变化。缺少该扩展时，所有各向异性材质都退化为普通 GGX，官网对照资产的两个球将完全一致，无法区分。

WE3D 已在 `RFC-01` 位表中登记该 lobe 并接入 shader，但复核证明视觉上没有真正生效；若不在 S2 修正，E1 的该项 e2e 无法证明扩展可用。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_anisotropy/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareAnisotropy\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareAnisotropy\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-anisotropy.png`

官方截图特征：两颗金色球，左球场为横向细丝（grooved），右球场为螺旋细丝（spiral）；高光被拉成沿纹理方向的亮带，整体有 BRDF 扩散感，不是尖锐小点。

## 3. 当前问题（记录在案）

1. 初版基线只有一个暗红球、无纹理、无对照，且球体位于画面上半部；相机已修正为居中。
2. 二次复核：当前渲染仍为暗红球，没有官网的金色；看不到横向细丝与螺旋细丝；没有 BRDF 整体扩散。
3. 用户原话：「官网是黄金色，我们的是红色；官网的球体上是有横向细丝质感，模板有 brdf 的整体扩散。我们的都没有。」

## 4. 修正方案

1. **纹理链核对**：按官方 GLB 检查 `baseColorTexture` / `normalTexture` 的采样、色彩空间与 `KHR_texture_transform`（scale `[6,2]`）；金色应来自 baseColor 纹理而非 factor。
2. **各向异性 lobe 核对**：确认 `anisotropyStrength=0.5`、`anisotropyRotation=0`、`anisotropyTexture` 真实参与 GGX 的 D 项；核对 TANGENT 属性或几何 TBN 回退。
3. **BRDF 扩散**：在 IBL 生效后复验粗糙度与多重散射能量；避免仅以「环境不同」结案，必须逐字段给出归因。
4. 局部重建该用例 GPU 基线并人工复核。

## 5. 验收标准

- 两球呈现官网金色（非暗红），且两球形态明显不同：grooved 横向细丝、spiral 螺旋细丝。
- 高光被拉成方向性亮带，而不是圆形小点；有整体扩散感。
- 与 `screenshot_Large.jpg` 并排目视对照，用户逐项确认通过。
- `npx playwright test tests/e2e/examples.spec.ts --grep "ext_anisotropy"` 通过，基线只更新该用例。

## 6. 依赖 / 风险

- 依赖 C-01（GltfPBR IBL 生效）与 C-05（材质细节口径）；8× IBL 补偿可能使金色过曝，需在扩展用例保持 8×、基础用例 4× 的配置下分别确认。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
