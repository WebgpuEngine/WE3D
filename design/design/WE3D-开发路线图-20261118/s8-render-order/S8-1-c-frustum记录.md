# S8-1-c · frustum 三态查询执行记录

> **状态**：2026-12-17 执行完成，**PASS**（完整 CI 全绿、e2e 124 passed、GPU 基线零改动）。
> **依据**：`S8-1-BVH基础设施方案.md` §5 S8-1-c（D2=A / D3=A）；§3.1 BVH.js 三态 mask 与 §3.2 toji 6 平面测试借鉴。
> **性质**：纯 CPU 查询，不改渲染路径、不新增 e2e / 基线。

---

## 1. 改动内容

| 文件 | 改动 | 提交 |
| --- | --- | --- |
| `src/we/core/bvh/frustum.ts`（新增） | ① `computeFrustumPlanes(camera, out?)`：由相机 `worldPosition` / `BackOfViewMatrix` / `RightOfViewMatrix` / `UpOfViewMatrix` / `fov` / `aspect` / `Near/Far` 生成 6 平面（每平面 `[nx,ny,nz,d]`，点在内当 `dot(n,p)+d>=0`），支持复用 Float32Array(24) 缓冲零分配；② `testBoxFrustum(box, planes)`：AABB 中心+半长三态判定（inside/outside/intersecting）；③ `queryFrustum(tree, planes, out?)`：BVH 三态遍历（inside 整支 `collectAll` 免逐叶、outside 剪枝、intersecting 下钻），结果写入可复用数组。 | 是 |
| `src/we/core/bvh/frustum.test.ts`（新增） | 4 个 node 单测：inside/outside/intersecting 三态、旋转相机后视锥改变、BVH 查询可见叶 + 复用 out 不累积、复用 planes 缓冲原地覆盖。 | 是 |
| `src/we/index.ts` | 导出 `computeFrustumPlanes` / `testBoxFrustum` / `queryFrustum` / `I_FrustumPlanes`（D6）。 | 是 |

> 预测优先发现并修复：初版遗留未用 `sub` helper 触发 lint error，已移除。

---

## 2. 验证

- `npx vitest run src/we/core/bvh/frustum.test.ts`：**4 passed**。
- `npm run ci` 全绿：lint / format:check / check:quality（ratchet 通过）/ typecheck / `test:run`（**38** 测试文件）/ `test:browser`（24）/ `check:exports`（368 barrel 符号、新增已入 barrel、409 存量游离导出无新增）/ `build:lib` / `test:e2e` **124 passed**。
- `git diff tests/e2e/baseline` 为空（**GPU 基线零改动**）。

---

## 3. 结论与后续

- **PASS**：满足退出条件 4（frustum 三态单测通过；旋转相机平面正确；复用数组不分配）。
- `queryFrustum` 结果可供 S8-2 直接填 `getVisibleInBVH`（D3=A 三态接口），`E_FrustumTest` 已在 S8-1-b 定义并导出。
- 后续：S8-1-d（收口：culling 场景离线验证 BVH 查询与 S8-0 基线 ~236 视锥外量级一致 + 退出条件核验 + 完整 CI）。

---

## 4. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S8-1-c 执行完成：新增 `core/bvh/frustum.ts` + test + barrel 导出；4 单测通过；`npm run ci` 全绿（38 node + 24 browser + 124 e2e）、基线零改动；PASS |
