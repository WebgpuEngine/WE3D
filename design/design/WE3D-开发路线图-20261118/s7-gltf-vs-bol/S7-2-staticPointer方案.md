# S7-2 · `createGPUBuffer` → static 块内 pointer 方案（已执行 PASS）

> **状态**：2026-12-17 制定并执行完成，结论 **PASS**（见 `S7-2-staticPointer记录.md`）。S7-2 在 S7-1 **PASS** 之后执行，把 glTF accessor 的独立 `GPUBuffer` 切换为 S7-1 预建 `static` BOL 内的 pointer。
> **上位依据**：`S7-工作方案.md` §2 拍板结果（D1=B / D2=A / D3=A / D4=A / D6=A / D7=A / D8=A / D9=A）、§3 S7-2/S7-3；`S7-0-spike记录.md`、`S7-1-BPC注入记录.md`。
> **性质**：数据路径切换 + 统计归属迁移；不改 WGSL / lobe，不新增 e2e 用例或 GPU 基线。
> **执行顺序调整（不修订拍板）**：S7-2 一旦把 pointer 放进 bundle，当前 `isVSGPUBufferBundle` 守卫会在 `drawCommandGenerator.vertex.ts:392/426` 直接抛错，索引也会在 `BaseDrawCommand` 把 pointer 当 GPUBuffer 绑定。为保持「每个提交 CI 全绿」，本方案把 **S7-2 的数据切换与 S7-3 的最小守卫放宽合并为一个原子提交**；逻辑上仍分 §4.1 / §4.2 两步记录，D3 拍板内容不变。

---

## 1. 目标与非目标

### 1.1 目标

1. **pointer 化**：`GltfDataAtTransform.createGPUBuffer()` 在注入 BPC/Pointers 的模型上返回 `I_pointerStruct`，`GPUBuffers` Map 改存 pointer，`getGPUBuffer()` 返回 `GPUBuffer | I_pointerStruct`。
2. **offset 契约落地**：按 S7-1 预灌顺序提前分配全部 pointer，断言 `info.offset === gltfStaticBolEntries[kind]` 的 offset；杜绝懒分配造成的数据错位。
3. **owner 一致**：pointer.owner = 所属 BOL 的 owner = `GLTFModel`（D7 的释放单位）。
4. **统计迁移**：accessor 路径不再 `incGltf`；BOL 总量已在 S7-1 建块时 `incBol` 一次，S7-2 只让 `allocatePointer` 增加 `used`，**不重复 incBol**；`vram.gltf` / `bufferCount.gltf` 保留只读兼容字段，仅剩 `gltfPrimitive` 合成 normal buffer 合法写入。
5. **渲染等价**：配套放宽 bundle/守卫，使 pointer 进入 DC 后逐像素等价；既有 glTF / gltfPbr e2e 零漂移。

### 1.2 非目标

- 不改 VS WGSL / SHR / lobe / 材质语义。
- 不改 `BaseDrawCommand.ts:182-189 / 290-296` 的 pointer 绑定语义（已支持，S7-P C4）。
- 不实现 D7 的完整引用计数释放（S7-4）；S7-2 只做「先释放本模型 pointer 再删块」的无计数桥接，避免 pointer 存在时 `deleteBolByID` 被拒。
- 不接入 S7-1 未覆盖的合成 normal buffer（`gltfPrimitive.ts:113-145`），其 `incGltf` 保留。
- 不新增 e2e 用例 / GPU 基线（D9=A）。

---

## 2. 现状与关键代码事实

| 事实 | 证据 |
| --- | --- |
| S7-1 已预建 static BOL 并记录 id / entries / owner | `gltfTransformLoaders.ts:89-97,185-201`；`gltf.ts:131-132` |
| `GPUBuffers` 当前为 `Map<unknown, GPUBuffer>`，`getGPUBuffer` 返回 `GPUBuffer \| undefined` | `gltfTransformLoaders.ts:84,385-387` |
| `createGPUBuffer` 4 个调用点全在 `generateAccessor` | `gltfTransformLoaders.ts:395-423,443,462,481,497` |
| `Pointers.createPointer` 不能用于 static（BPC guard） | `BPC.ts:215-220`；`pointer.ts:204` |
| `BOL.allocatePointer` 返回 `I_pointerInfoInBOL` 并已挂 used 统计 | `BOL.ts:472-495` |
| `I_pointerStruct` 需要 pointerID/type/viewType/views/BolID/offset/byteLength/buffers/times/owner | `pointer.ts:14-49` |
| 守卫当前拒绝 pointer bundle | `drawCommandGeneratorTypes.ts:86-89`；`drawCommandGenerator.vertex.ts:392,426` |
| `BaseDrawCommand` 已支持 pointer 顶点/索引绑定 | `BaseDrawCommand.ts:182-189,290-296` |
| accessor `incGltf` 只在 loader 一处；normal buffer 另有两处 | `gltfTransformLoaders.ts:421`；`gltfPrimitive.ts:120,145` |
| `incBol` 在 BOL 创建时已计块总量，`updateSizeOfUsed` 只增 used | `BOL.ts:266-275,493`；`gpuBufferStats.ts:125-137` |

---

## 3. 实施设计

### 3.1 static pointer 构造与注册（替代 `createPointer({type: static})`）

在 `Pointers` 新增内部方法：

```ts
createStaticPointerFromBOL(
  info: I_pointerInfoInBOL,
  params: { name: string; viewType: T_pointerDataType; owner?: unknown },
): I_pointerStruct
```

职责：

1. `pointerID = this.createPointerID()`（登记 `pointerID Set`）。
2. 按 `viewType` 从 `info.cpuBuffer + info.offset` 建 `cpuBufferView`（照搬 `createPointer` 的 switch，`pointer.ts:206-269`）；static 路径不把数据写入该视图，它只是结构占位。
3. `gpuBufferView = { buffer: info.gpuBuffer, offset: info.offset, size: info.byteLength }`（对齐 `pointer.ts:270-274`）。
4. 组装 `I_pointerStruct`：`type = E_BOLBufferType.static`、`writeTime = 0`、`rebuildTime = 0`、`owner = params.owner`。
5. `this.pointers.set(pointerID, struct)`（对齐 `pointer.ts:293`），返回 struct。

> 该方法绕过 `allocatePointerBOL → getBOLsByType`，但**不绕过** `BOL.allocatePointer`；块的分配仍由 S7-1 已建 `static` BOL 完成，符合 D1=B 与 C2 偏差修正。

### 3.2 预分配所有 pointer（offset 契约）

在 `GltfDataAtTransform` 中把 S7-1 的 `ensureStaticBols()` 扩展为 `ensureStaticBolsAndPointers()`：

1. 建块逻辑不变（S7-1 已 PASS）。
2. 对每个 pack，按 `pack.jobs` **原顺序**执行：
   - `entry = pack.entries.get(job.key)`（`key = ${accessorID}:${useFor}`，与 `getGPUBufferKey` 不同，见 §3.3）；
   - `info = bol.allocatePointer(pointerID, entry.byteLength)`；
   - 断言 `info.offset === entry.offset`；
   - `viewType = job.useFor === vertex ? 'f32' : 'u32'`；
   - `pointer = pointers.createStaticPointerFromBOL(info, { name: job.key, viewType, owner: bol.inputValues.owner })`；
   - 写入 `gltfStaticPointers.set(job.key, pointer)`。
3. 新增字段 `gltfStaticPointers: Map<string, I_pointerStruct>`；`GPUBuffers` 同时按共享 key 写入同一 pointer。

> 必须** eager **分配而非首次 `createGPUBuffer` 时懒分配：`BOL.lastOffset` 顺序递增，懒分配会打乱 offset 与预灌数据的对应。

### 3.3 两种 key 空间的转换

| key | 形态 | 用途 |
| --- | --- | --- |
| static entry key | `${accessorID}:${useFor}`（`gltfStaticBol.ts:68/84/130`） | S7-1 entries、S7-2 pointer 注册 |
| GPUBuffer key | `accessorID` 或 `${useFor}_${accessorID}`（`gltfTransformLoaders.ts:372-380`） | `GPUBuffers` Map 共享 / `getGPUBuffer` |

`createGPUBuffer` 内部必须先由 `(accessorID, useFor)` 组成 static entry key 查 `gltfStaticPointers`，再按 `getGPUBufferKey` 写 `GPUBuffers`；两者不得混用。

### 3.4 `createGPUBuffer` / `getGPUBuffer` 改写

```ts
GPUBuffers: Map<unknown, GPUBuffer | I_pointerStruct>;
getGPUBuffer(id, useFor?): GPUBuffer | I_pointerStruct | undefined;
createGPUBuffer(id, Buffer?, useFor?): GPUBuffer | I_pointerStruct;
```

- **注入路径**：`gltfStaticPointers` 命中 → 返回 pointer；不创建 GPUBuffer，不调用 `incGltf`。
- **兼容路径**：无 BPC/Pointers（裸 loader 单测）或未命中 entry → 原 `createCommonGPUBuffer` + `incGltf`，行为不变。
- `generateAccessor` 三个入口（普通索引 / LINE_LOOP / TRIANGLE_FAN / 顶点）不再调用 `createCommonGPUBuffer` 的假设；仍用 `Buffer` 参数生成源字节以做等价校验，但注入路径下不上传独立 buffer。

### 3.5 统计归属（D4=A）

- 删除 `gltfTransformLoaders.ts:421` 的 `gpuBufferStats.incGltf(bytes)`（仅 accessor 路径）。
- **不新增** `incBol(static)` 调用：S7-1 建块时 `BOL.init()` 已 `incBol(block.size)`；S7-2 `allocatePointer` 经 `updateSizeOfUsed` 只增加 `bolByType[static].used`。
- `gltfPrimitive.ts:120/145` 的 normal buffer `incGltf` 保留（S7-1 打包未覆盖合成 normal，D6 范围外）。
- owner 标记落在两处：`BOL.inputValues.owner` 与 `I_pointerStruct.owner`，均为 `GLTFModel`；`gpuBufferStats` 不新增 owner 字段，S7-5 报告按 pointer owner 聚合。
- `I_GpuBufferStats.vram.gltf` / `bufferCount.gltf` 字段保留，仅反映 normal buffer 与兼容路径，不删除类型字段。

### 3.6 配套守卫放宽（原 S7-3 最小集，原子提交）

为避免中间态不可渲染，本提交同时做 D3 拍板的最小实现：

- `I_vsGPUBufferBundle.buffer` / `I_indexGPUBufferBundle.buffer` 扩为 `GPUBuffer | I_pointerStruct`（`I_VertexBufferEntry.buffer` 同步扩，或由 BaseDrawCommand 已在字段层接受 union，需以 typecheck 为准）。
- `isVSGPUBufferBundle`（`drawCommandGeneratorTypes.ts:86-89`）改为接受 `GPUBuffer || isI_pointerStruct(buffer)`；`isIndexGPUBufferBundle`（`:103-105`）同样接受 pointer。
- `drawCommandGenerator.vertex.ts` 顶点（`:392-412`）与索引（`:506-518`）构造点把 pointer 直接放入 `vertexBufferEntry` / `DC_indexBuffer`，不拆 `gpuBufferView`（`BaseDrawCommand` 已消费 pointer）。
- **不改** `BaseDrawCommand` 绑定语义。

### 3.7 生命周期桥接（S7-4 前置）

- `GLTFModel.releaseGltfStaticBols()` 升级为：遍历本模型 `gltfStaticPointers`，调 `pointers.releasePointer(id)`，再 `BPC.deleteBolByID(id)`；清 ids / pointers。
- 这一步是**无引用计数的简单释放**；S7-4 才加入多模型共享计数、`detachData()` 接入与误释放防护。
- 若不做该桥接，`BPC.deleteBolByID` 会因 `pointerIdList.size > 0` 拒绝删除（`BPC.ts:269-274`），造成泄漏。

---

## 4. 执行步骤

1. **S7-2-a helper 与类型**：`Pointers.createStaticPointerFromBOL`；`GPUBuffers` / `getGPUBuffer` / `createGPUBuffer` 返回类型扩为 union；`IV_BOL.owner` 已就绪。
2. **S7-2-b 预分配**：`ensureStaticBolsAndPointers()` 按 pack.jobs 顺序分配 pointer，断言 offset，写 `gltfStaticPointers` 与 `GPUBuffers`。
3. **S7-2-c createGPUBuffer 切换**：注入路径返回 pointer、删除 accessor `incGltf`；裸 loader 兼容路径保留。
4. **S7-2-d 原子守卫放宽**：bundle 类型 + 两个守卫 + DCG 两处构造点（§3.6）。
5. **S7-2-e 测试改造与新增**：
   - S7-1 injection test 的 `GPUBuffer` 断言改为「注入 → pointer / 裸 loader → GPUBuffer」分支；
   - `gltfTransformContract.browser.test.ts` 的 `readGPUBuffer` 增加 pointer-aware 包装：从 `pointer.gpuBufferView` 解析 buffer/offset/size；
   - 新增 `gltfStaticPointer.browser.test.ts`：pointer 结构/owner/id/offset、逐字节读回、stats 不重复计数、缓存 key 隔离。
6. **S7-2-f 门禁**：因修改 `src/we/**`，跑完整 `npm run ci`（含 e2e），既有 glTF / gltfPbr 基线零改动。

---

## 5. 验收清单

| 项 | 门槛 |
| --- | --- |
| pointer 来源 | `pointer.BolID === gltfStaticBolIds[kind]`；`pointer.owner === gltf` |
| binding | `pointer.gpuBufferView.buffer === bol.gpuBuffer`；`offset/size === entry` |
| 注册 | `scene.pointers.getPointer(id) === pointer`；`getGPUBufferBindingByPointerID(id) === pointer.gpuBufferView` |
| 数据等价 | pointer-aware 读回与 `getAccessorVertexArray/getAccessorForByte/转换索引` 逐字节一致 |
| offset 契约 | eager 分配 `info.offset === entry.offset`，全部 job 无错位 |
| 缓存 | 同 `(accessorID,useFor)` 同 pointer；`LINE_LOOP/TRIANGLE_FAN` 与普通索引不同 pointer |
| 统计 | accessor 路径 `bufferCount.gltf` 不再增长；`bolByType[static].used = pointer 对齐字节和`；`bolTotal` 不因 pointer 注册再次增长 |
| 渲染 | pointer bundle 经放宽守卫进入 DC，e2e 逐像素零漂移；不改 `BaseDrawCommand` |
| 兼容 | 裸 loader 仍返回 GPUBuffer；合成 normal buffer 仍 `incGltf` |
| 门禁 | `npm run ci` 全绿；`tests/e2e/baseline` git diff 为空 |

---

## 6. 风险与纪律

| 风险 | 对策 |
| --- | --- |
| S7-2 单独提交导致 DCG 抛错 / 索引误绑定 | 与 §3.6 最小守卫放宽**原子提交**；不拆成两个绿不了的提交 |
| 懒分配打乱 offset | eager 全量分配 + `info.offset === entry.offset` 断言 |
| 两套 key 混用 | static entry key 与 GPUBuffer key 显式转换并加单测 |
| `incBol` 重复计数 | S7-1 块总量已计；S7-2 只走 `allocatePointer → incBolUsed` |
| normal buffer 被误纳入 | `gltfPrimitive.ts` 两处 `incGltf` 保留，不改 D6 外范围 |
| pointer 对象当 GPUBuffer 被测试/代码 destroy | 相关测试改 pointer-aware 读回；裸 loader 兼容分支保留 |
| `deleteBolByID` 因 pointer 存在拒绝删除 | S7-2 加无计数释放桥接；S7-4 再升级引用计数 |
| 误更新基线 | 像素漂移按 D8=A 回退归因，禁止 `test:baseline` |

---

## 7. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 方案制定：明确 static pointer 构造/注册、offset 契约、双 key 转换、统计迁移、与 S7-3 最小守卫原子提交、S7-4 释放桥接 |
| 2026-12-17 | 执行完成：`S7-2-staticPointer记录.md` 结论 PASS；pointer/bundle 守卫原子落地，`gltf.ts` 行数通过下沉释放逻辑回到 996；完整 CI 全绿、e2e 124 passed、基线零改动 |
