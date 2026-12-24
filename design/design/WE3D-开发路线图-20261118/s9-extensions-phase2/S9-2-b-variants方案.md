# S9-2-b · KHR_materials_variants 方案（已定稿，D1=A / D2=A / D3=A）

> **依据**：`S9-工作方案.md` §4 S9-2（批 C 三项顺序，每项独立决策门）；D3=A；S9-2-a 已完成。
> **代码事实**：glTF-Transform 的 `KHRMaterialsVariants` API：`createVariant` / `createMapping` / `listVariants()`，`Mapping.getMaterial()/listVariants()`，`MappingList` 挂 primitive（index.d.ts:2670-2807）；**引擎走裸 JSON**，`primitive.extensions.KHR_materials_variants.mappings=[{variants:[idx],material:idx}]`。材质解析 `gltfMaterialParser.ts:98-114` 按 materialIndex 取 material，`gltfMaterials.ts:39-53/171-176` 逐 material 建 GltfPBRMaterial，`gltf.ts:766-794` 从 `primitive.material` 静态选材质。variantKey bit31 `ext.variants` 占位、不在清位集合、不参与 FS 矩阵（`variantResolver.ts:68-78`）。DC 持有 `valueDC.system.material.owner` 引用（`entityBundleMaterialDC.ts:170-175`）。**判断：纯数据契约 + 消费点，不改 WGSL**（变体材质是常规 GltfPBRMaterial）。

---

## 1. 决策项（D1–D3，待逐项拍板）

| # | 决策项 | 建议选项 | 备选 | 用户拍板 |
| --- | --- | --- | --- | --- |
| **D1** | variant 选择 API 归属 | **A**：`GLTFModel` 级 `listVariants()` / `setVariant(name)` / `getActiveVariant()`，切换需重建受影响实体的材质绑定 | **B**：scene 级全局 variant（一个场景一个 active variant） | **A（同建议）** |
| **D2** | 切换时机 | **A**：加载期选择（`createGLTFModel({ variant })` 参数），切 variant 需重新加载模型——简化、不改 DC 缓存 | **B**：运行时切换（改已实例化实体的材质 + DC owner 引用，范围大） | **A（同建议）** |
| **D3** | 材质预建范围 | **A**：预建所有被 mapping 引用的 materialIndex（含默认），切换只换引用 | **B**：按需懒建（首次切换到该 variant 时才建 GltfPBRMaterial） | **A（同建议）** |

**固定纪律**：validator 把 KHR_materials_variants 从 deferred 转 supported；矩阵同步；不改 WGSL / lobe / bindgroup；bit31 仅作数据标记（不参与 FS 特化，保持零漂移）；无参考模型按 D4=A 不新建 e2e / 基线。

---

## 2. 实施要点（拍板后收敛）

1. **validator**：KHR_materials_variants 加入 V_SUPPORTED_EXTENSIONS。
2. **矩阵**：variants 条目 status=supported、consumer 更新、偏差登记（若 D2=A 则记"加载期选择，运行时切换需重载"）。
3. **数据契约**：解析 primitive.extensions.KHR_materials_variants.mappings → `(primitiveIndex, variantName) → materialIndex` 映射表；`listVariants()` 返回全局 variant 名集合。
4. **消费点**：按 D2 在加载期（createGLTFModel option）或运行时应用 active variant，影响 `gltf.ts:766-794` 的 materialIndex 选择。
5. **单测**（预测优先）：mapping 解析（多 variant / 首个命中）、listVariants、active variant 选择正确、无 variant 回退默认材质、validator required 可加载。

---

## 3. 门禁与退出

- 完整 `npm run ci`（涉及 src/we）；无参考模型 → 不新建 e2e / 基线，既有 e2e 零漂移。
- 退出条件：validator 转 supported、variant 选择数据契约单测通过、矩阵同步、完整 CI 全绿、零漂移。
