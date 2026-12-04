# P-09 · 纹理链（texture-chain）正确性确认方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P1，S2 立项**，先明确预期再定基线。

## 1. 意义

`material-gltfPbr-texture-chain` 覆盖 glTF 2.0 核心 PBR 的完整纹理链：`baseColorTexture`、`metallicRoughnessTexture`、`normalTexture`、`occlusionTexture`、`emissiveTexture`，以及 `KHR_texture_transform` 对 UV 的偏移/旋转/缩放。它是真实 glTF 资产（而非程序化单材质）能正确渲染的基础，任何一环失效都会让官方 Compare* 资产的纹理显示错误。该用例没有官网对照截图，因此必须先定义「正确」再谈验收。

## 2. 官方参考（glTF 官网）

- 核心 PBR 规范：`https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#pbr-metallic-roughness`
- UV 变换扩展：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_texture_transform/README.md`
- 用例源码：`d:\tools\tom\weV02\e2e-cases\material\gltfPbr_texture_chain.ts`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\material-gltfPbr-texture-chain.png`

## 3. 当前问题（记录在案）

1. 用户复核结论：「存疑，稍后统一处理」；后续明确「9 的无法判断正确与否，也需要单独立项」。
2. 当前基线为竖向彩色条带，无法确认 2×2 棋盘格 + UV 变换的预期形态是否正确，也没有 gold image。

## 4. 修正方案

1. **定义预期**：逐槽说明 2×2 棋盘格在 baseColor/MR/normal/occlusion/emissive 上的语义，以及 texture_transform 的 scale/rotation/offset 应如何改变 UV；输出一张「预期图像」或数据 golden。
2. **数据层验证**：以单测检查纹理链解析与各纹理槽 uniform（含 transform）写入是否正确，不只依赖截图。
3. **视觉确认**：用浏览器示例（可在 `examples/gltfPbr/` 下）展示该材质，用户确认视觉与预期一致。
4. 局部重建该用例 GPU 基线，人工确认后才计入完成。

## 5. 验收标准

- 存在明确的预期图像/golden，能判定「正确与否」。
- 单测覆盖 5 个纹理槽与 UV 变换的 uniform 数据。
- 用户人工确认视觉正确，基线才更新；在此之前该用例不标记为通过。

## 6. 依赖 / 风险

- 无外部依赖；风险在于「预期」定义不清，必须先于截图验收完成。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。
