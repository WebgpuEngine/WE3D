# P-07 · KHR_materials_transmission 透射修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P0，S2 必须实现**。

## 1. 扩展意义

`KHR_materials_transmission` 描述光穿过材质本体（玻璃、透明塑料）的折射透射，与 `alphaMode: BLEND` 的表面混合是不同物理过程：透射会折射并位移背后的场景，Alpha Blend 只是颜色混合。缺少它时，玻璃球只能退化为半透明贴纸，无法呈现官网的「Alpha Blend vs Transmission」对照。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_transmission/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareTransmission\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareTransmission\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-transmission.png`

官方截图特征：棋盘格铺满背景；两球中 Alpha Blend 球只是半透，Transmission 球透出明显折射位移的棋盘。

## 3. 当前问题（记录在案）

1. 初版：不透明暗球，与前面用例几乎同图；用户要求棋盘格背景与透明。
2. 二次复核：棋盘格仍非全屏，透明完全不对，两球全白。
3. 用户原话：「官网是透明的对比，2 个，我们的同前面，完全不对，图像基本没有改变」；「棋盘格不是全屏的，透明完全不对，全部是白色的」。

## 4. 修正方案

1. C-02 已完成：满屏棋盘格背板与背景纹理。
2. C-03 已落地 MVP：`transmission.y` 门控 + group(2) binding12/13 背景采样 + `refract()` UV 偏移；当前右球已透出棋盘格。
3. 继续核对：`transmissionFactor` 与 Fresnel 的关系、Alpha Blend 球与 Transmission 球的差异是否来自正确的物理路径；明确 MVP 与完整多物体透射 pass 的差距。
4. 清理画面中部模型自带的小块棋盘背板叠层。
5. 局部重建该用例基线并人工复核。

## 5. 验收标准

- 棋盘格铺满整个视口，无中间叠层。
- 两球呈现官方「Alpha Blend vs Transmission」的可辨差异；透射球可见棋盘背景与折射位移。
- 与 `screenshot_Large.jpg` 并排目视对照，用户确认透明正确。
- 未提供透射背景的既有材质零变化。

## 6. 依赖 / 风险

- 依赖 C-02 / C-03；当前为场景背景纹理 MVP，不是完整独立透射 pass，需主线复核确认口径。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
