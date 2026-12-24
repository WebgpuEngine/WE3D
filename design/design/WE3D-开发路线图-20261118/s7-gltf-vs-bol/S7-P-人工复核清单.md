# S7-P · 人工复核清单（2026-12-24）

> **性质**：配合 2026-12-24 用户拍板「登记为待人工复核、暂不改结论」整理的复核清单。客观技术验证见 `S7-P-BOL复核记录.md` §3；**本清单不代替人工观察结论**（`AGENTS.md` §三.5：程序化结果不得替代人工复核结论）。
> **复核方式**：浏览器打开示例 → 观察画面渲染，并打开 Chrome DevTools / WebGPU Inspector 查看 GPUBuffer 状态；逐项填写「人工确认」列后，由用户给出最终结论。

## 1. 5 个 BOL 示例待人工观察项

| 示例 | 复核要点 | 客观验证（已执行，2026-12-17） | 人工确认（待用户填写） |
| --- | --- | --- | --- |
| `examples/BOL/BOL/create_1.html` | `createBOL(static)` 后 buffer 分配成功、画面正常 | ✅ 0 error；`BOLs.static` 含 1 块（id=4, type=static, size=10MB） | ⬜ 画面渲染 / Inspector buffer 状态 |
| `examples/BOL/BOL/create_2_strideSizeUpdate.html` | dynamic 块按 `updateStrideSize` 聚合上传（**名实不符，见 §2**） | ✅ 0 error；仅建 static BOL，未调用 stride 更新 | ⬜ 补示例后再复核，或确认维持现状 |
| `examples/BOL/BOL/destory_1.html` | `deleteBolByID` 后 buffer 被销毁 | ✅ 0 error；2 秒后 `BOLs.static` 1→0、`BOLs.all` 5→4 | ⬜ Inspector 观察 `gpuBuffer.__destroyed:true` |
| `examples/BOL/BOL/pointer_menual_1.html` | `allocatePointer` 后 offset/size/view 正确 | ✅ 0 error；`pointer1_info` pointerID=1, offset=0, byteLength=1024 | ⬜ 手动读写数据的数值正确性 |
| `examples/BOL/BOL/pointer_resize_1.html` | `resizePointer` 后数据保持与 offset 更新（**名实不符，见 §2**） | ✅ 0 error；仅建 BOL + 分配 pointer，未调用 `resizePointer` | ⬜ 补示例后再复核，或确认维持现状 |

## 2. 2 个名实不符示例的源码核对（2026-12-24 已确认事实）

| 示例 | 文件名暗示 | 源码实际（逐行核对） | 处置选项（待用户拍板） |
| --- | --- | --- | --- |
| `examples/BOL/BOL/create_2_strideSizeUpdate.ts` | dynamic 块按 `updateStrideSize` 聚合上传 | 配置 `BOL_updateStrideSize` 与 `BOL_size`（`:14-27`）、`BPC.createBOL({type: E_BOLBufferType.static})`（`:71-78`）；**无 dynamic BOL、无 `updateStrideSize` 调用、无更新逻辑** | ① 补真正的 stride 更新示例后再复核；② 改名以符实（如 `create_1_staticBolConfig`）；③ 维持现状并记录为已知偏差 |
| `examples/BOL/BOL/pointer_resize_1.ts` | `resizePointer` 后数据保持与 offset 更新 | `BPC.createBOL({type: static})`（`:56-62`）+ `bol1.allocatePointer(1, 1024)`（`:65`）；**无 `resizePointer` 调用**；resize 行为可另据 `S7-P-BOL复核记录.md` §2 C6 源码复核 | ① 补 `resizePointer` 调用后再复核；② 改名以符实（如 `pointer_allocate_1`）；③ 维持现状并记录为已知偏差 |

> 说明：这 2 个示例属 S7 之前的存量 BOL 示例（`examples/BOL/BOL/`），非 S7 glTF static BOL 接入产物；S7 的 glTF 接入已通过 S7-5 全量收口（e2e 124 passed、逐像素零漂移）。名实不符为示例命名/内容问题，不影响 S7 引擎能力。

## 3. 结论填写区（待用户）

- 5 个示例人工观察结论：⬜ 待填写
- 2 个名实不符示例处置（补示例 / 改名 / 维持现状）：⬜ 待拍板
- S7-P 最终判定：⬜ 待用户确认后回填 `S7-P-BOL复核记录.md` 与 `../WE3D-下一步开发方向分析与建议-20261118.md` §十二 12.2-10
