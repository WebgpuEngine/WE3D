# P-03 · KHR_materials_ior 折射率修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户已拍板：**需要玻璃折射，透明链提前到 S2**。

## 1. 扩展意义

`KHR_materials_ior` 允许覆盖 glTF 核心 PBR 固定的 1.5 折射率。IOR 同时决定电介质的 F0（菲涅耳反射）与折射方向，是玻璃、水、宝石等透明材质正确表现的关键。缺少它时，所有电介质共用 1.5，无法匹配官方资产中不同 IOR 的玻璃球。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_ior/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareIor\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareIor\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-ior.png`

官方截图特征：棋盘格充满背景，两颗白色透明球，可见背景经球体的折射位移与边缘强 Fresnel。

## 3. 当前问题（记录在案）

1. 初版：棋盘格只覆盖中间、两球与前面用例几乎同图、不透明、黑球+黄反光。
2. 二次复核：已加满屏棋盘格与两白球，但仍无折射。
3. 用户原话：「官网的背景是棋盘格，这个用例需要匹配官网。完全不对，生成的截图与前面的几个差别很小，不是透明的」；后续拍板「需要玻璃折射（把独立透射 pass 提前到 S2，透明链一并实现）」。

## 4. 修正方案

1. C-02 已完成：程序化 16×16 棋盘格背板铺满视口（`checkerboard_512.png`）。
2. C-03 已落地 MVP：GltfPBRMaterial group(2) binding12/13 透射背景纹理 + `transmission.y` 标志，按折射 UV（`refract(-V, N, 1/ior)`）采样背景。
3. 继续核对：IOR 值是否从 GLB 正确解析进 `pbr.specularIor.y`；折射偏移是否按 IOR 产生与官网一致的位移；边缘 Fresnel 是否随 IOR 变化。
4. 局部重建该用例基线并人工复核。

## 5. 验收标准

- 棋盘格铺满整个视口，不是中间一块。
- 两球为白色透明玻璃，可看到背景棋盘经球体的折射位移；边缘 Fresnel 明显。
- 与 `screenshot_Large.jpg` 并排目视对照，用户确认折射正确。
- 未提供透射背景的既有材质数值路径零变化（既有基线零漂移）。

## 6. 依赖 / 风险

- 依赖 C-03 透明链；当前为「场景提供背景纹理」的 MVP，非完整多物体独立透射 pass，需主线复核确认是否接受该口径。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
