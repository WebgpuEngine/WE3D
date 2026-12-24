# P-08 · KHR_materials_volume 体积衰减修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P0，S2 必须实现**。

## 1. 扩展意义

`KHR_materials_volume` 为透射材质加入体积吸收：光在材质内部按 Beer–Lambert 定律随传播距离衰减，由 `attenuationColor`、`attenuationDistance` 与 `thicknessFactor` 控制。它是实心玻璃、液体、宝石呈现「越厚越浓」颜色的关键，必须与透射背景采样共同工作。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_volume/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareVolume\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareVolume\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-volume.png`

官方截图特征：棋盘格背景前的透明玻璃球，底部因光程更长呈绿色吸收衰减。

## 3. 当前问题（记录在案）

1. 初版：无体积衰减可见，暗球体。
2. 二次复核：颜色（绿色）已出现，但没有透明，透明链不成立。
3. 用户原话：「同第七个」；「颜色有，但没有透明。需要修正」。

## 4. 修正方案

1. 依赖 P-07 的透明/透射链；没有背景采样就无法验证体积衰减。
2. 核对 `attenuationColor`、`attenuationDistance`、`thicknessFactor` 在 shader 中按 Beer–Lambert 公式作用于透射背景采样结果。
3. 确认绿色衰减随厚度/光程变化（球底部更深），而不是均匀染色。
4. 局部重建该用例基线并人工复核。

## 5. 验收标准

- 透明成立，棋盘格可见；球底部绿色吸收衰减可辨，且比顶部更深。
- 与 `screenshot_Large.jpg` 并排目视对照，用户确认衰减形态正确。
- 该用例 e2e 通过且不影响其他基线。

## 6. 依赖 / 风险

- 强依赖 P-07；当前 MVP 的折射 UV 与厚度取值需与官方 GLB 的厚度贴图对齐。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
