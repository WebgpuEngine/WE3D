# S9-1-c · meshopt Worker 化执行记录（2026-12-22）

> **方案**：`S9-1-c-meshopt-worker方案.md`（D3=B：实施 Worker 化，先 spike ESM 加载；失败回退主线程并回报用户）。
> **结论**：**部分完成 + 回退**——spike 成功（esbuild 可内联 meshoptimizer 为 classic IIFE）、Worker 全链路已实现并单测通过；但 worker 路径实测有**数据缺陷**（glTF-Transform meshopt 的 writeJSON 往返使 accessor count 失配），按 D3=B 回退纪律**默认关闭 worker**（`meshoptWorkerEnabled=false`），主线程解码为默认。完整 `npm run ci` 全绿（e2e 125 passed、GPU 基线零改动）。

## 1. spike 结论（ESM 加载路径）

- 临时 spike（`scripts/_spike_meshopt_worker.mjs`，已删）：esbuild 把 `meshoptimizer` 内联打包为 classic IIFE，产物 184KB、含 `decodeGltfBuffer` → **可行，无需 module worker**。
- 最终 worker 产物 `public/meshopt/meshopt-predecode-worker.js`（307.2KB，含 `@gltf-transform/*` + `meshoptimizer` 全内联），由 `npm run build:meshopt-worker` 生成并接入 `build:lib`；与 Draco worker 产物（`public/draco/draco-predecode-worker.js` 已跟踪）一致，产物随构建更新并提交。

## 2. 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/we/model/gltf/meshoptPredecode.worker.ts`（新增） | classic IIFE worker：内联 MeshoptDecoder → registerDependencies → readJSON → dispose meshopt 扩展 → writeJSON 回传 |
| `src/we/model/gltf/meshoptPredecode.ts`（新增） | 主线程入口 `predecodeMeshoptViaWorker()`：ok/error 协议 + resources transfer + terminate |
| `src/we/model/gltf/meshoptPredecode.test.ts`（新增） | 3 条：ok/error/worker-error 路径、transfer 取 TypedArray.buffer、terminate |
| `src/we/core/config/runtimeAssets.ts` | 新增 `meshoptWorkerUrl` / `meshoptWorkerEnabled`（**默认 false**） |
| `src/we/model/gltf/gltfTransformLoaders.ts` | `shouldUseMeshoptWorker()` + init 的 worker 分支与主线程回退（失败时重读并 resolveExtensionDependencies） |
| `scripts/build-meshopt-worker.mjs`（新增） | esbuild 构建 worker IIFE，内联 gltf-transform + meshoptimizer |
| `package.json` | build:lib 接入 meshopt worker 构建；新增 build:meshopt-worker |
| `src/we/index.ts` | 显式导出 `predecodeMeshoptViaWorker` |

## 3. 缺陷与回退（预测优先）

- **首次完整 CI 失败**：`meshopt accessor[4] 与 count/type 一致: expected 36 to be 72`。
  - **分析**：原始资产 accessor[4] 为 `count=24, VEC3 → 72`。worker 路径下 `gltfTransformContract.browser.test.ts` 读到 36，即 document 的 accessor 数据被改变（count 减半）。根因是 worker 内 `readJSON → dispose EXTMeshoptCompression → writeJSON` 往返中，glTF-Transform 的 meshopt 扩展 dispose/write 契约改变了 bufferView/accessor 数据，导致回传 JSON 再 `readJSON` 后数据契约失配。
  - **验证**：关掉 worker（`meshoptWorkerEnabled=false`）后 `gltfTransformContract.browser.test.ts` 66/66 通过 → 确认缺陷在 worker 路径、主线程路径正确。
  - **处置**：按 D3=B 回退纪律——worker 代码与 spike 保留，但**默认关闭**；主线程解码为默认，行为与 S9-1-c 前一致。不掩盖缺陷、不更新基线。

## 4. 门禁

- 快速检查：typecheck + meshopt 单测 3 例 + exports + worker 构建全绿。
- 完整 `npm run ci`（回退后）：lint / format / quality（ratchet 与基线一致）/ typecheck / test:run / test:browser / check:exports / build:lib（含 meshopt worker 307.2KB）/ e2e 125 passed，全绿；GPU 基线零改动。

## 5. 边界与待办

- worker 路径保留为**实验开关**：宿主显式 `configureRuntimeAssets({ meshoptWorkerEnabled: true })` 可启用，但会触发上述数据缺陷，不建议生产使用。
- 待 glTF-Transform 的 `EXTMeshoptCompression` dispose/write 契约修复（或改用「不经 writeJSON 往返、直接回传解码后 accessor 数组」的方案）后，重新评估开启；须重新拍板。
- 未改解码语义、未改像素；默认态与 S9-1-c 前等价。
