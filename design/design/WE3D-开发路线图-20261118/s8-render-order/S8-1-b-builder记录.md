# S8-1-b · BVH builder 执行记录

> **状态**：2026-12-17 执行完成，**PASS**（完整 CI 全绿、e2e 124 passed、GPU 基线零改动）。
> **依据**：`S8-1-BVH基础设施方案.md` §5 S8-1-b（D1=A / D2=A / D4=A）；§3.1 BVH.js 借鉴（索引化 / 稳定句柄 / margin）。
> **性质**：纯 CPU 数据结构，不改渲染路径、不新增 e2e / 基线。

---

## 1. 改动内容

| 文件 | 改动 | 提交 |
| --- | --- | --- |
| `src/we/core/bvh/bvhTypes.ts`（新增） | `E_FrustumTest`（inside/outside/intersecting，供 S8-1-c）、`E_BvhMargin`（fixed 0.1 / dynamic 0.5）、`I_BvhLeaf`（node/box/margin 稳定句柄）、`I_BvhNode`（索引化 left/right/parent + leafIndex）、`IV_BvhBuild`。命名按 `design/naming/ts-naming-convention.md`。 | 是 |
| `src/we/core/bvh/bvhBuilder.ts`（新增） | `buildBvhNodes()`：最长轴中点划分、一叶一节点（稳定句柄）、空数组显式返回空树；`expandBoxByMargin` / `unionBox` / `containsBox` 纯函数。 | 是 |
| `src/we/core/bvh/BvhTree.ts`（新增） | 索引化动态树类：`rebuild` / `move`（margin 内不 refit、超 margin 向上 refit）/ `remove`（兄弟顶替 + 失效旧槽位避免重复登记）/ `getNodeIndexOfLeaf`。 | 是 |
| `src/we/core/bvh/BvhTree.test.ts`（新增） | 6 个 node 单测：build 叶数/root 覆盖、margin 内不 refit、超 margin refit、remove 后句柄移除且不悬挂、空树、margin/contains 语义。 | 是 |
| `src/we/index.ts` | 导出 `BvhTree` / `buildBvhNodes` / `expandBoxByMargin` / `unionBox` / `containsBox` / `E_FrustumTest` / `E_BvhMargin` / 3 个类型（D6）。 | 是 |

> 预测优先发现的真实缺陷（均已修复）：① 空 leaves 递归爆栈 → builder 加空返回；② remove 后旧叶槽位未失效、兄弟复制造成重复登记 → 删除节点置 `leafIndex=-1`、旧兄弟槽位替换为新空节点（注意对象引用别名）。

---

## 2. 验证

- `npx vitest run src/we/core/bvh/BvhTree.test.ts`：**6 passed**（首轮 4/6 → 修复后 6/6）。
- `npm run ci` 全绿：lint / format:check / check:quality（ratchet 通过）/ typecheck / `test:run`（**37** 测试文件）/ `test:browser`（24）/ `check:exports`（**新增符号已入 barrel**、409 存量游离导出无新增）/ `build:lib` / `test:e2e` **124 passed**。
- `git diff tests/e2e/baseline` 为空（**GPU 基线零改动**）。

---

## 3. 结论与后续

- **PASS**：满足退出条件 3（build/move/remove/refit 语义正确、margin 生效）。
- margin 数值（fixed 0.1 / dynamic 0.5）按 D2 为初始建议，S8-4 用 culling 场景对照可调。
- 后续：S8-1-c（frustum 三态查询，复用 `E_FrustumTest`）→ S8-1-d（收口 + culling 场景离线验证 + 完整 CI）。

---

## 4. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S8-1-b 执行完成：新增 `core/bvh/` 4 文件（类型/builder/tree/test）+ barrel 导出；单测 6/6；`npm run ci` 全绿（37 node + 24 browser + 124 e2e）、基线零改动；PASS |
