# S9-2-b · KHR_materials_variants 执行记录（2026-12-22）

> **方案**：`S9-2-b-variants方案.md`（拍板 D1=A GLTFModel 级 / D2=A 加载期选择 / D3=A 预建全部）。
> **结论**：**PASS**——variants 从 deferred 转 supported，数据契约与加载期选择落地，完整 CI 全绿（e2e 125 passed、GPU 基线零改动）。gltf.ts 外提后保持 999 行（质量门禁通过）。

## 1. 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/we/model/gltf/variantResolver.ts`（新增） | `listMaterialVariants` / `buildVariantMapping`（首个命中规则）/ `resolveVariantMaterialIndex`；纯函数 |
| `src/we/model/gltf/variantResolver.test.ts`（新增） | 5 条：变体名（含缺省回退）、mapping、解析、首个命中、无扩展 |
| `src/we/model/gltf/primitiveMaterialResolver.ts`（新增） | 从 gltf.ts 外提 primitive 材质选择（variant 重映射 + cullMode + 材质引用），泛型保留材质类型，保持 gltf.ts <1000 行 |
| `src/we/model/gltf/gltf.ts` | 增加 activeVariant / variantMapping 字段；initData 建 mapping；材质选择调用外提函数；listVariants / getActiveVariant API |
| `src/we/core/model/BaseModel.ts` | I_Model 增加 `variant?: string` 选项 |
| `src/we/model/gltf/extensionValidator.ts` | variants 加入 supported（deferred 移除） |
| `src/we/model/gltf/extensionSupportMatrix.ts` | variants 条目 status=supported、consumer/偏差更新 |
| `src/we/model/gltf/extensionValidator.test.ts` | 预测性基线更新：required-deferred 样例改用 retroreflection；固化 variants supported |
| `src/we/index.ts` | 显式导出 variants / primitiveMaterialResolver API |

## 2. 实施口径（按拍板）

- **D1=A**：GLTFModel 级 `listVariants()` / `getActiveVariant()`（箭头函数字段）。
- **D2=A**：加载期通过 `createGLTFModel({ variant })` 选择；切换 variant 需重新加载模型，不改 DC 缓存。
- **D3=A**：initMaterials 已预建所有 materialIndex 材质，切换只换引用（`resolveVariantMaterialIndex`）。
- 不改 WGSL / lobe / bindgroup；bit31 仅数据标记，不参与 FS 特化，零像素漂移。

## 3. 门禁

- 预测优先修正两类失败：① checker 报 `gltf.ts` >1000 行（外提 primitiveMaterialResolver + 压缩注释至 999 行，未放宽基线）；② `resolvePrimitiveMaterial` 返回 `unknown` 类型错误（改泛型）；③ 新增导出未入 barrel（补入 index.ts）。
- 完整 `npm run ci`：lint / format / quality（ratchet 通过）/ typecheck / test:run / test:browser / check:exports / build:lib / e2e **125 passed**，全绿；GPU 基线零改动。

## 4. 边界与限制（如实记录）

- **无视觉复核**：本地无 MaterialsVariantsShoe 参考模型，按 D4=A 未新建 e2e / 基线；正确性由 mapping 数据契约单测 + 既有 e2e 零漂移佐证。
- **运行时切换不支持**：按 D2=A，切 variant 需重新加载模型；`setVariant` 运行时 API 未提供（避免 DC owner 引用刷新的大改）。
- **首个命中规则**：官方规范「取第一个命中 active variant 的 mapping」已实现并单测固化。
