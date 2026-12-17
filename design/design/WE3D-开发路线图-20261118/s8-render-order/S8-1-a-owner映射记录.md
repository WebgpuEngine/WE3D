# S8-1-a · AABB owner 映射执行记录

> **状态**：2026-12-17 执行完成，**PASS**（完整 CI 全绿、e2e 124 passed、GPU 基线零改动）。
> **依据**：`S8-1-BVH基础设施方案.md` §5 S8-1-a（D7=A）；§4 决策记录 D7=A「BVH 自持 Map，不改 Box3s 语义」。
> **性质**：CPU 侧数据结构，默认未启用时零副作用；不改渲染路径、不新增 e2e / 基线。

---

## 1. 改动内容

| 文件 | 改动 | 提交 |
| --- | --- | --- |
| `src/we/core/organization/bvhOwnerBounds.ts`（新增） | `WeakMap<Scene, Map<NodeObject, Box3>>` + `enableBvhOwnerBounds(scene)` / `getBvhOwnerBounds(scene)` / `removeBvhOwnerBounds(scene,node)`。用 WeakMap 按 Scene 持有，避免给 `scene.ts` 加字段（scene.ts 已 999 行，加字段触发 >1000 行 ratchet 门禁）。默认未启用时所有操作 no-op。 | 是 |
| `src/we/core/organization/nodeObject.ts` | `updateSelfAttribute()` 在 push `Box3s` 后，若已启用则写 `getBvhOwnerBounds(scene)?.set(this, worldBox)`；`destroy()` 调 `removeBvhOwnerBounds(this.scene, this)`。 | 是 |
| `src/we/core/organization/nodeObject.test.ts` | 新增 3 单测：默认零副作用、启用后写入且随 matrixWorld 更新、destroy 后移除。 | 是 |
| `src/we/index.ts` | 导出 3 个 owner 映射 API（D6=A 入 barrel）。 | 是 |

> **设计说明**：初版把 Map 字段加在 `Scene` 上，触发 `check:quality` 的 giantFiles 门禁（scene.ts 999→1005 行）；改为独立 WeakMap 模块后门禁恢复通过。这是为满足门禁而非渲染语义调整——外部启用 API 仍等价「Scene 持有 owner 映射」。

---

## 2. 验证

- `npm run typecheck`：通过。
- `npx vitest run src/we/core/organization/nodeObject.test.ts`：**6 passed**（原 3 + 新 3）。
- `npm run ci` 全绿：lint / format:check / check:quality（ratchet 通过）/ typecheck / `test:run`（36 测试文件）/ `test:browser`（24 测试文件）/ `check:exports`（409 存量游离导出无新增）/ `build:lib` / `test:e2e` **124 passed**。
- `git diff tests/e2e/baseline` 为空（**GPU 基线零改动**）。

---

## 3. 结论与后续

- **PASS**：owner 映射可用且默认零副作用，满足退出条件 2（节点移动/销毁后 Map 与 AABB 同步，无泄漏）。
- 后续：S8-1-b（BVH builder：索引化二叉 AABB 树 + margin + bulk build）→ S8-1-c（frustum 三态查询）→ S8-1-d（收口，culling 场景离线验证 + 完整 CI）。

---

## 4. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S8-1-a 执行完成：新增 `bvhOwnerBounds.ts` WeakMap 模块 + NodeObject 写入/清理 + 3 单测 + barrel 导出；`npm run ci` 全绿（36 node + 24 browser + 124 e2e）、基线零改动；PASS |
