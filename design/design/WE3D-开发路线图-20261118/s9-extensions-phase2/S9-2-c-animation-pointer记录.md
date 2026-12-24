# S9-2-c · KHR_animation_pointer 执行记录（2026-12-22）

> **方案**：`S9-2-c-animation-pointer方案.md`（拍板 D1=A 限定材质 factor 子集 / D2=A 每帧回写 uniform）。
> **结论**：**PASS**——animation_pointer 从 deferred 转 supported（限定 `/materials/i/...` factor 子集），JSON Pointer 解析 + MaterialPointerAnimation 落地，完整 CI 全绿（e2e 125 passed、GPU 基线零改动）。gltf.ts 保持 999 行（质量门禁通过）。

## 1. 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/we/model/gltf/animationPointerResolver.ts`（新增） | `parseMaterialFactorPointer`：JSON Pointer → materialIndex + factor + uniformSlot/slotOffset/component；支持 baseColorFactor/emissiveFactor/metallicFactor/roughnessFactor/transmissionFactor/diffuseTransmissionFactor/dispersion；非支持目标 undefined |
| `src/we/model/gltf/animationPointerResolver.test.ts`（新增） | 4 条：向量分量、标量 factor、dispersion/transmission、非支持目标 |
| `src/we/core/animation/materialPointerAnimation.ts`（新增） | `MaterialPointerAnimation extends BaseAnimation`：复用 Interpolator + AnimationManager 驱动，updateAttribute 写材质 uniform（注入 writer），不改节点 TRS |
| `src/we/model/gltf/animationPointerChannelLoader.ts`（新增） | `bindMaterialFactorWriter`（写 uniform view）、`loadPointerChannelAnimation`（解析 channel + sampler）、`handlePointerChannel`/`createPointerScope`（外提以保持 gltf.ts <1000 行） |
| `src/we/model/gltf/animationPointerChannelLoader.test.ts`（新增） | 2 条：写入槽位/分量、无 view/越界静默忽略 |
| `src/we/core/animation/base.ts` | `E_AnimationTargetType` 加 `materialFactor` 成员 |
| `src/we/model/gltf/gltf.ts` | skip 分支接入 `handlePointerChannel`（pointer channel 构造材质动画，非支持目标 warn skip）；perGroupList 改 BaseAnimation[]（保持 999 行） |
| `src/we/model/gltf/extensionValidator.ts` | animation_pointer 加入 supported（deferred 移除） |
| `src/we/model/gltf/extensionSupportMatrix.ts` | animation_pointer 条目 status=supported、consumer/偏差更新 |
| `src/we/index.ts` | 显式导出 pointer 相关 API |

## 2. 实施口径（按拍板）

- **D1=A**：仅支持 `/materials/i/...` 的 factor 标量/向量目标（7 个 factor）；节点 TRS / 相机 / morph weights 等其他目标 warn + skip；不改动画系统核心（未改 `IV_AnimationValue.parent` 类型、未改 Interpolator）。
- **D2=A**：`MaterialPointerAnimation` 复用 AnimationManager 驱动，每帧在 `updateAttribute()` 写 `GltfPBRMaterial.uniformArrayBufferViews`（cpuBuffer 由 BOL 管理，下一帧渲染自然上传），与现有动画同频。
- 不改 WGSL / lobe / bindgroup；零像素漂移。

## 3. 门禁

- 预测优先修正四类失败：① `getAccessor` scope 类型不匹配（放宽为 `Promise<unknown>` + `Map<unknown,unknown>`）；② Float32Array 精度（toBeCloseTo）；③ lint 未使用导入 + any（删 AnimationGroup 导入、Map<unknown,unknown>）；④ 既有 P4-1「target.node 缺失」测试因 harness 无 modelRes.material 崩溃（createPointerScope 容错空 map）。
- 完整 `npm run ci`：lint / format / quality（ratchet 通过，gltf.ts 999 行）/ typecheck / test:run / test:browser（148）/ check:exports / build:lib / e2e **125 passed**，全绿；GPU 基线零改动。

## 4. 边界与限制（如实记录）

- **无视觉复核**：本地无 PotOfCoalsAnimationPointer 参考模型，按 D4=A 未新建 e2e / 基线；正确性由 pointer 解析 + uniform 写入单测 + 既有 e2e 零漂移佐证。
- **子集支持**：非材质 factor 目标（节点 TRS / 相机 / weights / texture transform）不支持，加载时 warn + skip；全量支持需改动画数据模型，属后续决策。
- **驱动载体**：pointer 动画绑定场景 root NodeObject 作驱动载体（提供 scene/manager），不参与 TRS；这是 D1=A「不改动画核心」的取舍。
