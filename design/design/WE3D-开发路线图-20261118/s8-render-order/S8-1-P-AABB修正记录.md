# S8-1-P · WE3D AABB 修正执行记录

> **状态**：2026-12-17 执行完成，**PASS**（完整 CI 全绿、e2e 124 passed、GPU 基线零改动）。
> **依据**：`S8-1-BVH基础设施方案.md` §2（AABB 复核结论）、§5 S8-1-P；用户 2026-12-17 要求「先修正 WE3D 的问题做 S8-1 的前置步骤，并进行 CI」。
> **性质**：拍板前的前置步骤（准入关，同 S7-P / S8-P 纪律）。修正 scene 聚合 AABB 的引用污染，不改渲染路径、不新增 e2e / 基线。

---

## 1. 修正内容

### 1.1 缺陷（复核确认）
- `src/we/core/math/Box.ts:86-104 generateBox3ByArrayBox3s()`：循环内 `if (i==0) box = Box3s[i]` 是**引用赋值**，聚合的 `box.max[0]=…` 等写操作直接修改输入数组首元素 `Box3s[0]`，返回值也与 `Box3s[0]` 共享引用。
- 影响链：`sceneSurface.ts:76-78 generateBox()` → `scene.boundingBox` 与 `scene.Box3s[0]` 共享引用、首元素被放大到全场景；`DirectionalLight.updateMVP()`（`DirectionalLight.ts:31-36`）用 `scene.getBoundingSphere()` 定阴影正交范围，语义上读到被污染的数据。

### 1.2 改动
| 文件 | 改动 | 提交 |
| --- | --- | --- |
| `src/we/core/math/Box.ts` | `generateBox3ByArrayBox3s()` 改为**拷贝初始化**（`min:[...Box3s[0].min], max:[...Box3s[0].max]`），循环从 `i=1` 开始；空数组显式返回退化盒 `{min:[0,0,0],max:[0,0,0]}` | 是 |
| `src/we/core/math/Box.test.ts`（新增） | 3 个 node 单测：① 聚合值正确且 `Box3s[0]` 未被修改、`result !== first/second` 且 min/max 引用不同；② 空数组退化盒；③ 单盒时值相等但引用不同 | 是 |

未改：`NodeObject.updateSelfAttribute()`（entity 级 AABB 更新，按用户判断不动）、`Box3s` 语义、`getVisibleInBVH` 等渲染路径。

---

## 2. 验证

### 2.1 单测（预测优先）
- `npx vitest run src/we/core/math/Box.test.ts`：**3 passed**。
- 断言按「正常语义应不污染输入」书写，非按旧实现输出迁就。

### 2.2 完整 CI（AGENTS §三.1：`src/we/**` 改动必须含 e2e）
`npm run ci` 全绿：
- lint / format:check / check:quality（ratchet 通过，2 项下降）/ typecheck
- `test:run`：36 个测试文件全过（含新增 Box.test.ts）
- `test:browser`：24 个测试文件全过
- `check:exports`：409 个存量游离导出均在基线内、无新增
- `build:lib`：成功
- `test:e2e`：**124 passed**
- `git diff tests/e2e/baseline` 为空（**GPU 基线零改动**）—— 说明修正后的正确 boundingBox 未改变阴影等渲染像素，无回退必要。

---

## 3. 结论与对 S8-1 的影响

- **PASS**：AABB 引用污染已修复，完整 CI 全绿、基线零改动，满足准入。
- D5（scene 聚合 AABB bugfix）已按用户要求前置完成；D1–D7 已于同日全部按建议拍板（见 `S8-1-BVH基础设施方案.md` §4）。
- entity 级旋转 AABB 不紧仍是已知缺陷（`nodeObject.ts:706-707` 只变换 min/max 两角点），按用户判断本阶段不改，由 BVH margin 外扩（D2）兜底；若 S8-2 出现旋转物体 popping 再单列子项。
- 后续进入 S8-1-a（owner 映射）→ S8-1-b（BVH builder）→ S8-1-c（frustum 查询）→ S8-1-d（收口）（§5 步骤序号已按 P→a/b/c/d 连续更新）。

---

## 4. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | S8-1-P 执行完成：修复 `generateBox3ByArrayBox3s` 引用污染 + 3 单测；`npm run ci` 全绿（36 node + 24 browser + 124 e2e）、基线零改动；准入 PASS |
