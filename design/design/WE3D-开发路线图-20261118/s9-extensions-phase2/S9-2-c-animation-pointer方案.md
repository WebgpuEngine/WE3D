# S9-2-c · KHR_animation_pointer 方案（已定稿，D1=A / D2=A）

> **依据**：`S9-工作方案.md` §4 S9-2（批 C 三项最后一项，独立决策门）；D3=A 三项全做顺序 instancing→variants→pointer；`KHR_interactivity` 同批评估但不承诺实现。
> **代码事实**：glTF-Transform 全包无 `KHR_animation_pointer`（0 命中），需自研 JSON Pointer 解析。引擎动画系统：`E_AnimationTargetType` 仅 position/rotation/scale/quaternion/weights（`core/animation/base.ts:42-68`）；`IV_AnimationValue.parent: NodeObject`（`BaseAnimation.ts:18-22`）；`KeyFrameAnimation.updateAttribute()` 硬编码 switch 只写 NodeObject TRS（`keyFrame.ts:39-64`）。glTF 加载 `gltf.ts:394-404` **显式跳过无 target.node 的 channel**（pointer channel 无 target.node），`:427-441` path 映射只支持 rotation/translation。材质是 `GltfPBRMaterial`，uniform 单向写入（`GltfPBRMaterial.ts:371-454`），无 JSON Pointer → 属性 setter 设施。**判断：动画系统大改**，若严格限定「material factor 标量/向量」子集可收敛为数据契约 + uniform 回写消费点（不改 WGSL）。
> **门禁**：`npm run ci`（含 e2e）；无参考模型按 D4=A 不新建 e2e / 基线。

---

## 1. 决策项（D1–D2，待逐项拍板）

| # | 决策项 | 建议选项 | 备选 | 用户拍板 |
| --- | --- | --- | --- | --- |
| **D1** | 实现范围 | **A**：限定「材质 factor 标量/向量」子集（如 `/materials/i/pbrMetallicRoughness/baseColorFactor/j`），做 JSON Pointer 解析 + material uniform 回写；不改 WGSL / 动画系统核心 | **B**：全量支持（节点 TRS / 材质 / 相机 / morph weights 等所有 pointer 目标），需改动画数据模型（`IV_AnimationValue.parent` 泛型化 + 新 PointerAnimation 子类），工作量大 | **A（同建议）** |
| **D2** | 运行时机与回写策略 | **A**：每帧回写 uniform（在动画 update 阶段把 pointer 目标值写入 GltfPBRMaterial 的 uniform view），与现有动画驱动同频 | **B**：仅在加载期应用初始值（pointer 动画不逐帧更新，语义不完整） | **A（同建议）** |

**固定纪律**：validator 把 KHR_animation_pointer 从 deferred 转 supported（若 D1=A 则限定子集，文档标注不支持的目标）；矩阵同步；不改 WGSL / lobe / bindgroup；无参考模型不新建 e2e / 基线。

---

## 2. 实施要点（拍板后收敛）

1. **validator**：D1=A 时把 KHR_animation_pointer 加入 V_SUPPORTED_EXTENSIONS（限定子集），矩阵同步 + 偏差登记「仅材质 factor 子集」。
2. **JSON Pointer 解析**：新增纯函数 `parsePointer(path)` → `{ target: 'material'|'node'|..., index, property, component }`，支持 `/materials/i/...` 子集。
3. **动画消费点**：`gltf.ts:394-404` 的 skip 分支改为「有 pointer 扩展时构造 PointerAnimation」；D1=A 下仅 material factor 目标，其他目标保持 warn + skip。
4. **uniform 回写**：按 D2 在动画 update 阶段把值写入 `GltfPBRMaterial.uniformArrayBufferViews` 对应分量（`baseColorFactor` / `emissiveFactor` 等）。
5. **单测**（预测优先）：pointer 解析（合法/非法路径）、material factor 目标定位、uniform 分量回写、非支持目标 warn skip、validator required 可加载。

---

## 3. 门禁与退出

- 完整 `npm run ci`（涉及 src/we）；无参考模型 → 不新建 e2e / 基线，既有 e2e 零漂移。
- 退出条件：validator 转 supported（限定子集）、pointer 解析 + 回写单测通过、矩阵同步、完整 CI 全绿、零漂移。
