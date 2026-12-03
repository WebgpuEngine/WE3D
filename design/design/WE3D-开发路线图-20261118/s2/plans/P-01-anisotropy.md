# P-01 · KHR_materials_anisotropy 各向异性修正方案

> 来源：`S2-E1-E3-视觉复核修正方案.md` 逐项复核；用户判定 **P0，S2 必须实现**，否则该 e2e 与各向异性重构无意义。

## 1. 扩展意义

`KHR_materials_anisotropy` 把标准 GGX 的圆形高光沿切线方向拉伸，用来表达拉丝金属、头发、光盘、织物等具有方向性微结构的表面。参数 `anisotropyStrength`（0–1）控制拉伸强度、`anisotropyRotation` 控制方向与切线的夹角、`anisotropyTexture` 允许按表面位置变化。缺少该扩展时，所有各向异性材质都退化为普通 GGX，官网对照资产的两个球将完全一致，无法区分。

WE3D 已在 `RFC-01` 位表中登记该 lobe 并接入 shader，但复核证明视觉上没有真正生效；若不在 S2 修正，E1 的该项 e2e 无法证明扩展可用。

## 2. 官方参考（glTF 官网）

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_anisotropy/README.md`
- 模型说明：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareAnisotropy\README.md`
- 官方截图：`d:\tools\tom\weV02\public\models\gltf\base\extensions\CompareAnisotropy\screenshot\screenshot_Large.jpg`
- 本地基线：`d:\tools\tom\weV02\tests\e2e\baseline\examples.spec.ts-snapshots\gltfPbr-ext-anisotropy.png`

官方截图特征：两颗金色球，左球场为横向细丝（grooved），右球场为螺旋细丝（spiral）；高光被拉成沿纹理方向的亮带，整体有 BRDF 扩散感，不是尖锐小点。

## 3. 当前问题（记录在案）

1. 初版基线只有一个暗红球、无纹理、无对照，且球体位于画面上半部；相机已修正为居中。
2. 二次复核：当前渲染仍为暗红球，没有官网的金色；看不到横向细丝与螺旋细丝；没有 BRDF 整体扩散。
3. 用户原话：「官网是黄金色，我们的是红色；官网的球体上是有横向细丝质感，模板有 brdf 的整体扩散。我们的都没有。」（颜色口径后于 2026-12-03 修正：官方截图本身即铜金，不修改颜色。）
4. 用户补充（2026-12-03）：有横向条纹，但只在局部小部分出现，并非整体都有；两个球体的左侧半球均存在不明显的竖向「跳舞」条纹，且集中在左侧；两个球对比完全一样，没有区别。

## 4. 拆分后的子问题（用户 2026-12-03 决策）

### A · 竖条 / 横条（高光圈已移除，横纹已改为满布）

- 用户复核结论：竖条与横条「和之前完全一样，没有改变」；二次反馈球面横向条纹未满布，怀疑 UV 方向。
- 已单独制定补充方案：`P-01A-anisotropy-stripes.md`；本文件只保留状态追踪，不再展开细节。
- 已保留：安全 TBN、VS 无 TANGENT 的 NaN 修复、TBN 手性修正、高光圈移除。
- 已回退：球面纬度 UV、`objectPosition` 等实验方案；单纯转置 / 翻转 UV 只能得到竖纹或无条纹。
- 当前：条纹方向已纠正为横向，且细致度已解决——渲染完全由 glTF 数据驱动，每个材质按自身 `KHR_texture_transform` 采样（球面 grooved 材质 `scale=[6,2]`，端面 spiral 材质无 transform），sampler wrap 按规范缺省 REPEAT。**所有 `normalUvMode` 测试开关已删除**。极点圆斑已消除，端面放射纹保留。详见 `P-01B-anisotropy-texture-density.md` 与 `../备忘录-glTF规则化与调试纪律.md`。

### B · BRDF（未验收）

- 已尝试：SH 主方向补一个各向异性高光瓣、IBL 粗糙度随方向变化。
- 用户最新反馈：截面能看到各向异性，但光亮感过于突出，像「螺纹」；希望接近 Babylon 那种「一个面」的各向异性，而不是截面上的窄亮带。
- 结论：SH 主方向高光瓣与 `anisoIblFactor` 已移除，可见分界线已消除；当前仅保留平滑的 `iblRoughness` 方向调制。
- 待办：按规范核对 `gltfPbrAnisotropicD`、`anisotropyStrength/Texture` 与 split-sum 的角色，明确「直接光」与「IBL」各自应负责哪部分方向性。
- **2026-12-03 新增用户反馈（规则化改造后人工复核）**：「球面的各向异性不明显，不连续」。这是本子问题的当前待办，**不属 P-01B 的 sampler/UV 修正**；按 `../备忘录-glTF规则化与调试纪律.md`，须先对照官方 `KHR_materials_anisotropy` README 与 `glTF-Sample-Renderer` 的 bentNormal / PMREM 采样策略定位，禁止调参拼凑。

### C · 颜色（按用户决定关闭：不改动）

- 用户复核结论：仍为红铜色，没有变化。
- 已确认并非纹理链丢失：`grooved-anisotropy` 有 `baseColorTexture`，`spiral-anisotropy` 没有；后者的 `baseColorFactor = [0.5795, 0.2716, 0.1835]`，本身就是铜色。
- 官方截图 `screenshot_Large.jpg` 实际就是偏铜金；用户 2026-12-03 明确回复「是官方截图的问题，不改变」。
- 结论：颜色子问题不再修改代码、不改示例/e2e 色值，也不调 IBL 强度；保留 glTF 资产原色。

## 5. 验收标准

- A：左半球竖向「跳舞」条纹与局部横条消失或可给出确定性归因。
- B：两球形态明显不同，高光为方向性亮带且有整体扩散感；用户逐项确认通过。
- C：不改变颜色，以官方截图为参考，不再作为待修项。
- 与 `screenshot_Large.jpg` 并排目视对照后，由用户逐项确认。
- `npx playwright test tests/e2e/examples.spec.ts --grep "ext_anisotropy"` 通过，且只更新该用例基线。

## 6. 依赖 / 风险

- 依赖 C-01（GltfPBR IBL 生效）与 C-05（材质细节口径）；8× IBL 补偿可能使颜色过曝，需在扩展用例保持 8×、基础用例 4× 的配置下分别确认。
- 临时 SH 高光瓣已移除；当前 BRDF 只剩平滑 `iblRoughness` 方向调制，后续仍需在 B 子问题中重新设计。

## 修正工作流（示例先行 → e2e → 基线）

本项修正必须先在 `examples/gltfPbr/` 对应示例页面用浏览器确认视觉正确，再同步修正 `e2e-cases/gltfPbr/` 对应用例，最后局部重建该用例 GPU 基线并人工复核。完整流程见 `../S2-E1-E3-视觉复核修正方案.md` §七。

## 目录与示例整理（2026-12-03）

- 新建 `e2e-cases/gltfPbr/`，把 `ext_anisotropy`、`gltfPbr_basic_mr`、`gltfPbr_batch_b`、`gltfPbr_core_mr` 从原目录迁入；刷新 `e2e-cases/index.html`。
- 新基线名改为 `gltfPbr-ext-anisotropy.png`、`gltfPbr-gltfPbr-basic-mr.png`、`gltfPbr-gltfPbr-batch-b.png`、`gltfPbr-gltfPbr-core-mr.png`。
- `tests/e2e/gltfPbr.spec.ts` 的页面路径同步到新目录。
- 删除重复的 `examples/gltfPbr/extensions/ext_anisotropy_e2e.html/.ts`，只保留 `ext_anisotropy.html` 作为人工验证入口；`examples/gltfPbr/index.html` 与 `examples/files.json` 已同步。

## 实施记录（2026-12-03）

### 已定位事实

1. `anisotropyTexture` 原先未被材质与 shader 消费，方向恒为 `(1,0)`，这是「两球一致」的直接原因。
2. `spiral-anisotropy` 的铜色来自 glTF `baseColorFactor`，不是纹理采样丢失；用户已决定以官方截图为准，颜色不再改动。
3. 顶点 TANGENT 曾未随世界矩阵旋转；各向异性 TBN 曾用被法线贴图扰动的法线与 `abs(normal.y)>0.9` 的 up 硬切换，属于条纹的可疑来源，但用户复核后尚未确认已消除。

### 已落地改动（待 A/B/C 分项复核）

- `gltfMaterialParser`：把 anisotropy 扩展里的原始 textureInfo 统一走 `parseTextureRef`。
- `gltfMaterials`：加载 `anisotropyTexture`（线性 `rgba8unorm`）并传入 `GltfPBRMaterial`。
- `GltfPBRMaterial`：新增纹理槽与 group(2) binding14/15；uniform 扩到 416 B，新增 `uvAnisotropy` / `uvAnisotropyExtra`，`anisotropy.z` 作为纹理启用标志。
- `gltfPBR.fs.wgsl`：采样纹理 RG 并解码为切线空间方向；用几何法线 + UV 导数构造稳定 TBN；IBL 粗糙度随方向变化并叠加 SH 主方向高光瓣（临时）。
- `code_entity_output.vs.wgsl`：TANGENT 随模型矩阵变换。

### 当前状态

- 2026-12-03：确认高光圈已消失；按用户要求从「满布竖向条纹」状态重新开始条纹工作。
- 当前生产代码重新启用 `normalUvSwizzle`：法线采样与 TBN 的 UV 同时转置，两个球体非截面区域满布竖向条纹。
- 已恢复 anisotropy 纹理链路（解析 / 加载 / binding14/15 / uniform 416 B / shader RG 方向采样 / 平滑 IBL 粗糙度调制）；切线基固定到几何法线切平面，并用切线两侧反射采样恢复端面放射纹，未引入高光圈。
- 横向条纹仍未解决；纬度 UV + 世界 Y TBN/直接 Y 扰动只能产生局部横纹，已回退。
- B 尚未重新开始；C 按用户决定不改颜色。
- 目录迁移与重复示例合并保留，基线将在条纹方案稳定后重建。
