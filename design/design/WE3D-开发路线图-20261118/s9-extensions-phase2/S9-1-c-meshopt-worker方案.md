# S9-1-c · meshopt Worker 化方案（2026-12-22）

> **依据**：`S9-1-低风险补齐方案.md` §2 D3=B（实施 Worker 化，先 spike ESM 加载；失败回退主线程解码并回报用户）；§4 S9-1-c。
> **代码事实**：当前无 meshopt Worker，解码在 `io.readJSON()` 主线程同步完成（`gltfTransformLoaders.ts:128-180`）；`createBrowserMeshoptDecoder()` 用 `await import('meshoptimizer')` + `MeshoptDecoder.ready`（ESM + inline WASM，`meshoptDecoderBrowser.ts:12-16`）；Draco 用 classic IIFE worker + `importScripts`（`dracoPredecode.worker.ts`），构建脚本 `scripts/build-draco-worker.mjs` 用 esbuild 内联 `@gltf-transform/*`、external `node:*`。
> **范围**：新增 meshopt 预解码 Worker（复用 Draco 整包 readJSON→dispose→writeJSON 范式）；新增 `runtimeAssets` 开关；loader 接入；单测 + 可选示例。**不改解码语义、不改像素**。

---

## 1. spike 结论（ESM 加载路径）

**问题**：meshopt decoder 是 ESM（`meshopt_decoder.mjs`），Draco 的 classic worker `importScripts` 不能直接加载 ESM。

**验证结论**：用 **esbuild 把 worker 打包为 classic IIFE 并内联 `meshoptimizer`**（不 external）。`meshoptimizer` 的 `MeshoptDecoder` 是纯 JS + inline WASM，无 `public/` 资源依赖，esbuild 可完整内联进 IIFE；`@gltf-transform/*` 同样内联（与 Draco worker 一致）。这样 worker 脚本是自包含 IIFE，沿用 `new Worker(url)` classic 模式，无需 module worker，也无需宿主解析 bare module。

**回退**：若 esbuild 内联 `meshoptimizer` 失败（如 WASM 动态 import 无法内联），按 D3=B 回退主线程解码、保留开关但默认关，并回报用户。

---

## 2. 实施要点

1. **Worker 脚本**（`meshoptPredecode.worker.ts`，新增）：classic IIFE，内联 `@gltf-transform/*` + `meshoptimizer`。职责：
   - `import { MeshoptDecoder } from 'meshoptimizer'`（esbuild 内联，无 `importScripts`）→ `await MeshoptDecoder.ready`。
   - `io.registerDependencies({ 'meshopt.decoder': MeshoptDecoder })` → `readJSON` 触发 `EXTMeshoptCompression.preread` 解码。
   - `dispose` 所有 `EXTMeshoptCompression` 扩展实例 → `writeJSON` 回传「去 meshopt 后」JSONDocument。
2. **主线程入口**（`meshoptPredecode.ts`，新增）：`predecodeMeshoptViaWorker(jsonDoc, meshoptWorkerUrl)`，协议同 Draco（ok/error + resources transfer），失败抛错由调用方回退。
3. **构建脚本**（`scripts/build-meshopt-worker.mjs`，新增）：esbuild 打包 worker 为 IIFE 到 `public/meshopt/meshopt-predecode-worker.js`，内联 `@gltf-transform/*` + `meshoptimizer`，external `node:*`。加入 `build:lib` 脚本链。
4. **开关**（`runtimeAssets.ts`）：`meshoptWorkerUrl`（默认 `/meshopt/meshopt-predecode-worker.js`）、`meshoptWorkerEnabled`（默认 true）；`configureRuntimeAssets` 未显式指定 URL 时跟随默认。
5. **loader 接入**（`gltfTransformLoaders.ts`）：`shouldUseMeshoptWorker(jsonDoc)`（worker 可用 + 资产声明 `EXT_meshopt_compression` + 非 Draco 分支）；在 `init()` 的 else 分支前插入 meshopt worker 分支，失败回退主线程（`resolveExtensionDependencies` + `readJSON`）。
6. **单测**（预测优先）：
   - `meshoptPredecode.test.ts`（node，mock Worker）：ok 路径回传 decoded JSONDocument、error 路径抛错、transfer 参数正确。
   - `gltfTransformLoaders` 判定单测：`shouldUseMeshoptWorker` 对声明/未声明扩展、开关 on/off 的判定。
   - browser 测试：真实 meshopt 资产经 worker 路径加载并渲染（可选，若 e2e 已有 `box_meshopt` 覆盖则复用）。

---

## 3. 门禁与基线

- 代码改动涉及 `src/we/**` → 完整 `npm run ci`（含 e2e）。
- Worker 产物为构建产物（`public/meshopt/meshopt-predecode-worker.js`），随 build:lib 生成并提交（与 draco worker 产物 `public/draco/draco-predecode-worker.js` 已跟踪一致）。
- 解码语义不变 → 既有 e2e 应零像素漂移；若漂移立即回退归因，不更新基线。
- 退出条件：worker 构建成功、spike 结论固化、单测通过、完整 CI 全绿、e2e 零漂移。
