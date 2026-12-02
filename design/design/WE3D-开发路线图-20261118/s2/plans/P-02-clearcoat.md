# P-02 · KHR_materials_clearcoat 清漆层修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P0，S2 必须实现**。

## 1. 扩展意义

`KHR_materials_clearcoat` 在基础 PBR 层之上叠加第二层各向同性 GGX 清漆，用于车漆、塑料涂层、上漆木材等「底漆 + 透明罩光」结构。它拥有独立的 `clearcoatFactor`、`clearcoatRoughnessFactor`、法线与厚度贴图，不改写基础层的粗糙度。没有它，涂漆表面只能表现单层反射，官网三球中的 glossy / rough / clearcoat 将无法区分。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_clearcoat/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareClearcoat\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareClearcoat\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltf-ext-clearcoat.png`

官方截图特征：三颗绿色球（glossy / rough / clearcoat），第三颗有明显额外的清漆高光层；有 IBL 环境反射，白色背景，纹理可见。

## 3. 当前问题（记录在案）

1. 初版：单球、无纹理、颜色不对、黑色背景，用户要求全部改白背景。
2. 二次复核：三球模型已加载且完整入镜，但球体贴黑，IBL 缺失/未生效，无法判断 clearcoat 是否有效。
3. 用户原话：「IBL 缺少，球体黑色居大多数，物品判断 clearcoat 是否有效，增加 IBL。」

## 4. 修正方案

1. 确保 GltfPBR 路径的 IBL 镜面反射参与渲染（C-01）；当前通过 8× 补偿已让三球呈绿色金属并见高光，但需逐字段确认不是「泛绿」而是 GLB 材质本身。
2. 核对 `clearcoatFactor=1` 的独立 GGX 层、`clearcoatRoughnessFactor` 与基础层是否分离；核对 `KHR_materials_ior=1.6` 对基础 F0 的影响。
3. 三球必须来自官方 GLB，不使用程序化替代；相机按 ±1.1 跨度设置，避免裁切。
4. 局部重建该用例基线并人工复核。

## 5. 验收标准

- 三球完整入镜，白色背景，绿色可辨，与官方截图的构图与色彩方向一致。
- 第三球相对 glossy/rough 有可辨的第二层清漆高光；不是三颗同像。
- 用户并排对照 `screenshot_Large.jpg` 确认通过。
- 该用例 e2e 通过且不影响其他基线。

## 6. 依赖 / 风险

- 依赖 C-01；8× 补偿若过曝会掩盖清漆层差异，需在 shader 层区分「IBL 强度」与「lobe 对比度」。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
