# S9-2-a · EXT_mesh_gpu_instancing 方案（已定稿，D1=A / D2=A）

> **依据**：`S9-工作方案.md` §4 S9-2（批 C 三项按顺序，每项独立方案 + 独立决策门）；D3=A 三项全做顺序 instancing → variants → animation_pointer；D2=A 双字段矩阵；S9-P 偏差④（instancing I/O 已注册但 validator 落 unknown 矛盾态）。
> **代码事实**：glTF-Transform 的 `InstancedMesh` 暴露 accessor 级 API（`getAttribute(semantic)`，标准语义 `TRANSLATION`/`ROTATION`/`SCALE`，`index.d.ts:662-694`），引擎 `ALL_EXTENSIONS` 已注册（`gltfTransformLoaders.ts:21`）；引擎结构 getter 返回裸 JSON（`:355-360`），`addNode()` 的 `node.extensions` 分支全注释（`function.ts:124-132`）。引擎已有 inside instance 数据契约 `I_entityInstance`（`base.ts:168-183`，`position`/`scale`/`rotate` 轴角 vec4）+ 生成矩阵（`baseEntity.ts:405-469`）+ drawMode bundle（`entityBundleMaterial.ts:359-405`）。**启发**：手写实例示例 `examples/system/entity/instance_inside.ts:50-60` 可复用。
> **门禁**：`npm run ci`（含 e2e，涉及 src/we）；无参考模型时按 D4=A 不新建 e2e / 基线，以既有 e2e 零漂移 + 数据契约单测收口。

---

## 1. 数据契约映射

| glTF 扩展属性 | 引擎字段 | 转换 |
| --- | --- | --- |
| `attributes.TRANSLATION`（accessor，VEC3） | `I_entityInstance.position`（vec3×N） | `getAccessorArray(index, E_accessorUseFor.array)` 直取 |
| `attributes.SCALE`（accessor，VEC3） | `I_entityInstance.scale`（vec3×N） | 同上 |
| `attributes.ROTATION`（accessor，VEC4 四元数） | `I_entityInstance.rotate`（轴角 vec4×N） | 四元数 → 轴角转换，或新增 quaternion 字段（待拍板 D1） |

- `numInstances` = TRANSLATION accessor 的 count（required 语义）。
- 多 primitive：`function.ts:67-79` 第 2..N primitive 建子 NodeObject，instance 数据需同步应用到子实体（待拍板 D2）。

---

## 2. 决策项（D1–D2，待逐项拍板）

| # | 决策项 | 建议选项 | 备选 | 用户拍板 |
| --- | --- | --- | --- | --- |
| **D1** | ROTATION 四元数处理 | **A**：加载期把 glTF 四元数转轴角，写入现有 `I_entityInstance.rotate`（复用 `baseEntity.ts:405-469` 既有矩阵生成，不改 WGSL） | **B**：`I_entityInstance` 新增 `quaternion` 字段并改矩阵生成（语义更直接但改核心数据契约） | **A（同建议）** |
| **D2** | 多 primitive 子实体 instance 同步 | **A**：instance 数据只挂主 node 的 entity（第 2..N primitive 子实体按需继承——在 `function.ts` 建子 node 时同步注入 instance） | **B**：仅主 primitive 应用 instance，子 primitive 不应用（简化但视觉不完整） | **A（同建议）** |

**固定纪律**：validator 把 `EXT_mesh_gpu_instancing` 从 unknown 转 supported（消除 S9-P 偏差④）；支持矩阵同步 status=supported、偏差登记保留（记载修复）；不改 WGSL / 顶点布局（自定义 `_*` 每实例属性不在范围）；无参考模型不新建 e2e / 基线。

---

## 3. 实施要点

1. **validator**：`EXT_mesh_gpu_instancing` 加入 `V_SUPPORTED_EXTENSIONS`（从 unknown 转 supported）。
2. **矩阵**：`extensionSupportMatrix.ts` 的 instancing 条目 status 改 supported、consumer 改实际路径、偏差登记更新为「已修复分类缺陷」。
3. **加载路径**：`function.ts` 的 `addNode()` 中读 `node.extensions.EXT_mesh_gpu_instancing.attributes`，经 `getAccessorArray` 取 TRANSLATION/SCALE/ROTATION，按 D1 转换后写入 `inputEntity.instance`。
4. **多 primitive**：按 D2 在子 NodeObject 的 entity 同步注入。
5. **单测**（预测优先）：
   - node 单测：给定 mock accessor（TRANSLATION/SCALE/ROTATION）→ instance 数据正确（数量、四元数→轴角）；缺 TRANSLATION → 明确报错；无扩展 → instance 保持默认。
   - validator 单测：instancing required 可加载、used 不告警。
   - 矩阵单测：instancing status=supported、偏差登记更新。

---

## 4. 门禁与退出

- 完整 `npm run ci`（涉及 src/we）；无参考模型 → 不新建 e2e / 基线，既有 e2e 零漂移。
- 退出条件：validator 分类修正、instance 数据契约单测通过、矩阵同步、完整 CI 全绿、零漂移。
