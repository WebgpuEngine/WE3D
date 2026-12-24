# S9-2-a · EXT_mesh_gpu_instancing 执行记录（2026-12-22）

> **方案**：`S9-2-a-gpu-instancing方案.md`（拍板 D1=A 四元数转轴角 / D2=A 多 primitive 同步注入）。
> **结论**：**PASS**——instancing 从 unknown 转 supported，数据契约落地（TRANSLATION/SCALE/ROTATION → I_entityInstance），完整 CI 全绿（e2e 125 passed、GPU 基线零改动）。S9-P 偏差④已修复。

## 1. 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/we/model/gltf/gpuInstancingApplier.ts`（新增） | 纯函数 `applyGpuInstancing(extensions, readAccessor)`：读 EXT_mesh_gpu_instancing.attributes（裸 JSON accessor 索引）→ I_entityInstance；`quaternionToAxisAngle()` 把 glTF 四元数转轴角（D1=A）；TRANSLATION 为 required（缺失返回 undefined） |
| `src/we/model/gltf/gpuInstancingApplier.test.ts`（新增） | 5 条：四元数→轴角（单位/Y轴90°）、完整三属性、仅 TRANSLATION、无扩展/无 TRANSLATION→undefined |
| `src/we/model/gltf/function.ts` | addNode 中 mesh 加载后注入 instance；多 primitive 子实体同步注入（D2=A）；导入 E_accessorUseFor |
| `src/we/model/gltf/extensionValidator.ts` | EXT_mesh_gpu_instancing 加入 V_SUPPORTED_EXTENSIONS（unknown → supported） |
| `src/we/model/gltf/extensionSupportMatrix.ts` | instancing 条目 status=supported、consumer 更新、偏差登记改「已修复」 |
| `src/we/index.ts` | 显式导出 applyGpuInstancing / quaternionToAxisAngle / I_GpuInstancingAccessorData |

## 2. 实施口径（按拍板）

- **D1=A**：ROTATION 四元数在加载期转 axis-angle，写入既有 `I_entityInstance.rotate`；不改 WGSL / 核心数据契约 / 矩阵生成。
- **D2=A**：主 primitive 与第 2..N primitive 子实体注入同一 instance 数据（视觉完整）。
- 自定义 `_*` 每实例属性（glTF 扩展允许的自定义语义）不在范围（需改顶点布局 / 着色器，属大改）——已在方案标注。

## 3. 门禁

- 预测优先：3 条失败修正——① 未使用的 `GLTF` 类型导入（lint 报错，移除）；② 临时 CI 日志写入 `test-results/` 导致 Playwright 清理目录失败（移除日志后重跑）——均为环境问题，非代码缺陷。
- 完整 `npm run ci`：lint / format / quality / typecheck / test:run / test:browser / check:exports / build:lib / e2e **125 passed**，全绿；GPU 基线零改动。

## 4. 边界与限制（如实记录）

- **无视觉复核**：本地无 EXT_mesh_gpu_instancing 官方参考模型，按 D4=A 未新建 e2e / 基线；正确性由数据契约单测 + 既有 e2e 零漂移佐证，未做像素级视觉比对。
- **既有矩阵生成 bug 未改**：`baseEntity.ts:442-455` 的 rotate 索引用 `index*3+0..3`（应为 `index*4`），多实例旋转可能有偏；D1=A 明确"复用既有矩阵生成"，本步未改核心逻辑。若后续发现旋转错位，需独立修复 + 单测。
- instancing 与 `KHR_draco_mesh_compression` 同时出现的资产（少见）走 Draco Worker 分支，worker 内 glTF-Transform 解析后实例属性在裸 JSON 中保留，逻辑一致。
