# P-06 · KHR_materials_specular 高光修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P1，S2 修正**。

## 1. 扩展意义

`KHR_materials_specular` 扩展了核心 PBR 对电介质 F0 的固定假设，允许通过 `specularFactor`、`specularColorFactor` 与对应贴图独立调节高光强度与染色。它用于区分塑料、玻璃、涂层等高光颜色不同的电介质，是真实材质表现的重要补充。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_specular/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareSpecular\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareSpecular\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-specular.png`

官方截图特征：两颗红球，specular 球的高光面积/颜色与基准球明显不同，背景有 IBL 反光。

## 3. 当前问题（记录在案）

1. 初版：单球、无纹理、球体裁切、看不到红色、黑球+金色反光。
2. 二次复核：结构基本正确（两球对照、相机居中），但缺 IBL，光照/反光无法判断正确程度。
3. 用户原话：「基本正确，但缺少 IBL，在光照和反光上无法判断正确程度。需要修正。」

## 4. 修正方案

1. 解 C-01：确认 IBL 镜面反射可见，能与基准球对比反光。
2. 核对 `specularFactor` / `specularColorFactor` 对 F0 的染色是否真实进入 shader，而不是只影响 baseColor。
3. 局部重建该用例基线并人工复核。

## 5. 验收标准

- 两球红色与纹理可辨；IBL 反光可见。
- 两球高光的面积/颜色差异可辨，与官方截图方向一致。
- 用户并排对照 `screenshot_Large.jpg` 确认通过。
- 该用例 e2e 通过且不影响其他基线。

## 6. 依赖 / 风险

- 依赖 C-01；当前 8× IBL 补偿可能掩盖高光染色差异，需在确认着色正确后再定最终强度。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
