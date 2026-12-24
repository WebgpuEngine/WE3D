# S3 扩展理解 · Clustered Forward 原理、深度与提交调度

> **性质**：讨论整理与概念澄清，不是实施契约。若与 [S3 基础方案](S3-基础方案.md) 或步骤执行方案冲突，以基础方案 / 步骤方案为准。  
> **对应阶段**：S3 · Clustered Forward。  
> **前置资料**：[S3 主线](README.md) · [S3 基础方案](S3-基础方案.md) · [S3 步骤 1](S3-步骤1-独立模式与最小附件.md) · [S3 步骤 2](S3-步骤2-分簇坐标与CPU参考.md) · [GBuffer 扩展理解](../gbuffer/关于ClusteredForward的GBuffer扩展理解.md)。

---

## 0. 结论摘要

1. **Clustered Forward 改的是 FS 的光源遍历方式**：从 `allLights` 变成 `clusterLightList[pixelCluster]`，VS 仍然是每个顶点一次。
2. **Cluster 是规则三维网格**：屏幕 XY 切 tile，观察深度 Z 切层；不是 BVH / kd-tree / octree。
3. **每个 cluster 是视锥台网格单元，不是世界空间立方体**：X/Y 来自像素 tile，Z 来自线性视深切片。
4. **Depth buffer 是逐像素的，不是逐 cluster 的**：Early-Z / depth prepass 能省 FS，但这不是 cluster Z 切片本身的能力。
5. **FS 自己算 Z 切片**：用 `@builtin(position).xy` 和插值得到的 `worldPosition`，经 `viewMatrix` 得到 \(d=-viewPos.z\)，再用同一组 f32 `zEdge[]` 二分得到 \(t_z\)。
6. **不透明 draw command 的提交顺序会影响性能，不影响正确性**：近→远有利于 Early-Z；远→近会浪费 FS。透明物体必须远→近，是为了混合正确性。
7. **CPU 端 BVH + 距离排序的收益必须实测**：BVH 看剔除率，距离排序看 overdraw，两者都可能被 CPU 开销和 pipeline 切换抵消。

---

## 1. Clustered Forward 的本质

传统 Forward：

\[
\forall pixel,\ \forall light \in allLights \Rightarrow shade()
\]

Clustered Forward：

\[
\forall pixel,\ \forall light \in clusterLightList[cluster(pixel)] \Rightarrow shade()
\]

它继承 S2 forward 的同一组 gltfPbr lobe 纯函数，只把 FS 里的光源集合从“全量灯表”换成“当前 cluster 的局部列表 + 全局列表”。材质 uniform、featureMask、纹理标志、IBL 和 sheen LUT 都继续在 fragment shader 中直接可用。

因此：

- 不写 `lobePixel`，不依赖 defer 的 GBuffer 透传；
- 最小不透明附件只有 HDR `color + depth`，拾取时追加 `r32uint id`；
- 透明首版仍沿用全灯遍历，因为入口点与出射点可能落在不同 cluster。

当前 S3 的附件分配见 [GBuffers.ts#L353](../../../../src/we/core/gbuffers/GBuffers.ts#L353)，模式入口见 [base.ts#L38](../../../../src/we/core/scene/base.ts#L38)。

---

## 2. XYZ 三维网格：规则切分，不是 BVH

### 2.1 切分方式

Cluster 网格由屏幕 XY tile 与观察空间 Z 层组成：

\[
N_x = \lceil w / tileWidth \rceil
\]

\[
N_y = \lceil h / tileHeight \rceil
\]

\[
zEdge[k] = f32\left(near + \frac{(far-near)k}{N_z}\right)
\]

\[
clusterIndex = t_x + N_x(t_y + N_y t_z)
\]

默认起点为 `32 × 32` 像素 tile、`16` 层 Z。XY 使用实际 viewport 的物理像素坐标，Z 使用正的观察空间深度 \(d=-viewPos.z\)。边缘 tile 裁到 viewport 边界；内部 Z 边界归较远切片，末边界归最后一层，越界返回无簇。完整契约见 [S3 步骤 2](S3-步骤2-分簇坐标与CPU参考.md) §2。

CPU 参考实现：

- [clusterGrid.ts](../../../../src/we/core/clusteredForward/clusterGrid.ts)：网格参数、索引、视锥平面。
- [clusterLightLists.ts](../../../../src/we/core/clusteredForward/clusterLightLists.ts)：全局灯 / 局部灯索引与保守球剔除。
- 已通过 [index.ts#L72](../../../../src/we/index.ts#L72) 导出，但尚未接入每帧渲染链路。

### 2.2 是“方块”，但是视锥台

可以把它理解成三维网格，但不是世界空间均匀立方体：

- X/Y 是屏幕像素 tile；
- Z 是观察深度的线性层；
- tile 反投影后是四棱锥台，再被前后 Z 面夹住；
- 近处单元小，远处单元大。

每个 cluster 由 4 条屏幕边反投影得到的侧面，加上 2 个 Z 面，共 6 个内向平面。光源分配时，用保守包围球与这 6 个平面做有符号距离测试。

### 2.3 为什么不用 BVH / kd-tree / octree

项目方案选择规则网格，而不是层次加速结构，原因是：

- 片元需要 O(1) 从像素 + 深度算出 `clusterIndex`；
- GPU storage buffer 适合固定布局的稠密数组；
- CPU 参考与 GPU 读回可以逐簇按同一组边界比对；
- BVH 适合几何 / 射线查询，不适合这里“按索引直接取 light list”的访问模式。

BVH 在本项目中属于**场景节点可见性剔除**范畴，与 cluster 光源分簇是两套独立机制。

---

## 3. Depth buffer、Early-Z 与 depth prepass

### 3.1 depth buffer 不是 cluster 数据

三类缓冲必须区分：

| 类别 | 粒度 | 作用 |
| --- | --- | --- |
| GBuffer / render target | 每像素 | `color`、`depth`、`id` 等 |
| Cluster storage buffer | 每 cluster | AABB / metadata / light index list / count / offset |
| 透明 snapshot | 每相机分辨率 | 物理透射背景 |

Depth buffer 每像素一个值，不知道 cluster 边界，也不会按 cluster 排序。Cluster Z 切片只负责光源列表，不负责遮挡剔除。

### 3.2 省算力的是 early-Z / depth prepass

近→远提交不透明物体时：

```text
近处片元：depth test 通过 → 写 depth → 执行完整 FS
远处片元：depth test 失败 → Early-Z 丢弃 → 跳过 FS
```

这能省掉 clustered light list 遍历和 gltfPbr 多 lobe 着色。若想更稳定地拿到收益，可加一遍 depth-only prepass，再在正式 pass 中只着色可见片元。

注意：

- MASK / discard / alpha test 会削弱或破坏 early-Z；
- Reversed-Z 只改深度表示和比较方向，不改这个原理；
- 深度测试对所有片元都做，不是“远处才测试”。

---

## 4. Draw call 与 VS 次数

### 4.1 一次 mesh draw call 仍然只有一次 VS

Clustered Forward 不改变几何提交模型：

```text
CPU: setPipeline → setBindGroup → draw()
GPU: VS(每顶点一次) → 光栅化 → Early-Z → FS(每像素一次)
```

FS 里多做的只是：

```text
pixel → clusterIndex → local light list → shade()
```

不会因为 `Nx × Ny × Nz` 个 cluster 就把场景画 N 次，也不会因为 Z 切片而重复 VS。

当前实现中，[entityBundleMaterial.ts#L742](../../../../src/we/core/entity/entityBundleMaterial.ts#L742) 只是把 `clusteredForward` 路由到独立 draw command 队列，并换用 `material.gltfPbr.clusteredForward` / `...clusteredForwardPicking` 的 FS 别名；渲染时仍按 camera → pipeline → drawCommand 逐个 `doDraw()`，见 [renderManager.ts#L477](../../../../src/we/core/scene/renderManager.ts#L477)。

### 4.2 额外工作在哪里

| 工作 | 是否经过 VS | 说明 |
| --- | --- | --- |
| CPU cluster 建表 | 否 | 当前仓库的 `ClusterGrid` / `buildClusterLightLists` |
| GPU compute 建表 | 否 | 设计步骤 3，使用 `dispatchWorkgroups` |
| depth prepass | 是 | 可选优化，会让几何 VS 跑两遍 |
| shadow pass | 是 | 既有阴影链路，与分簇无关 |
| 多相机渲染 | 是 | 每个相机各画一次 |

当前 `renderManager.ts` 中没有 `beginComputePass` / `dispatchWorkgroups` 形式的 cluster 建表提交。

---

## 5. FS 如何判断并应用 Z 切片

VS 不需要输出 cluster id。FS 自己按片元算：

### 5.1 取视深

FS 已有：

- `@builtin(position).xy`：当前像素坐标，见 WGSL 内建输入；
- VS 插值输出的 `worldPosition`，见 [st_vertex_output.wgsl#L9](../../../../src/we/core/shaders/entity/st_vertex_output.wgsl#L9)；
- `viewMatrix`，来自 `u_mvp.view`，见 [system.wgsl#L46](../../../../src/we/core/shaders/system/system.wgsl#L46)。

于是：

\[
viewPos = viewMatrix \cdot vec4(worldPosition, 1)
\]

\[
d = -viewPos.z
\]

**不能直接用 `@builtin(position).z`**：那是深度缓冲值，可能非线性，且受 Reversed-Z 与 viewport `minDepth/maxDepth` 影响。项目分簇契约明确读取 \(d=-viewPos.z\)。

### 5.2 算 tile 与 Z 层

\[
localX = pixelX - viewport.x
\]

\[
localY = pixelY - viewport.y
\]

\[
t_x = \lfloor localX/tileWidth \rfloor
\]

\[
t_y = \lfloor localY/tileHeight \rfloor
\]

用 CPU 同一份 f32 `zEdge[]` 二分查找 \(t_z\)，使：

\[
zEdge[t_z] \le d < zEdge[t_z+1]
\]

边界归较远切片，末边界归最后一层，越界无簇。GPU 必须使用与 CPU 相同的 f32 边界与比较规则，否则步骤 3 的 GPU 读回对照会出现边界漂移。

### 5.3 应用

得到 `clusterIndex` 后：

1. 从 cluster metadata storage buffer 读该簇的 `offset / count`；
2. 遍历 local light index list；
3. 叠加 global light list；
4. 调用与 S2 forward 相同的 `gltfPbrPunctualLightAt()` 和 lobe 函数。

当前 FS 仍走全灯循环，见 [gltfPBR.fs.wgsl#L837](../../../../src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl#L837)；FS 查表光照属于后续步骤。

---

## 6. Mesh 提交顺序与性能

### 6.1 不透明：顺序影响性能，不影响正确性

Depth test 保证不透明画面的最终正确性，与提交顺序无关；但 Early-Z 让顺序影响性能。

| 提交顺序 | 结果 |
| --- | --- |
| 近 → 远 | 近处先写 depth，远处被遮挡片元提前丢弃，FS 工作量下降 |
| 远 → 近 | 远处先完整着色，近处再覆盖，Early-Z 收益基本丢失 |

Clustered Forward 的 FS 更重，因此每省一个被遮挡片元，收益比普通 Forward 更大。

### 6.2 当前代码没有不透明距离排序

[entityManager.ts#L50](../../../../src/we/core/entity/entityManager.ts#L50) 中 `clusteredForward` 命令按实体遍历顺序 push，没有 `distance` 字段，也没有排序。[renderManager.ts#L477](../../../../src/we/core/scene/renderManager.ts#L477) 再按 pipeline 分组遍历，进一步打乱了距离顺序。

这是为了减少 `setPipeline` 次数，但与 near-to-far 的 Early-Z 目标冲突，需要按场景实测取舍。

### 6.3 透明必须远 → 近

透明 pass 在当前代码中明确按距离降序排序：

```text
list.sort((a, b) => b.distance - a.distance)
```

见 [renderManager.ts#L574](../../../../src/we/core/scene/renderManager.ts#L574)。这是为了 alpha blending 正确性，不是为了省算力；透明物体通常 depth write 关闭。

---

## 7. CPU BVH + 距离排序的收益估算

### 7.1 两类收益不同

**BVH 视锥剔除**主要省 CPU / draw call / VS：

\[
v = \frac{可见物体数}{总物体数}
\]

理想情况下，draw command 数、实例化 VS 工作量和 CPU 编码成本约降到原来的 \(v\)。剔除率 90% 时，这部分理论上接近 10 倍；若 90% 物体都可见，则收益很小。

**距离排序**主要省 FS：

\[
O = \frac{实际片元着色次数}{最终可见像素数}
\]

理想 near-to-far 可把着色从 \(O\) 倍降到接近 1 倍，理论 FS 工作量下降：

\[
1 - \frac{1}{O}
\]

| overdraw | 理论 FS 减少 |
| ---: | ---: |
| 2x | 50% |
| 3x | 67% |
| 5x | 80% |

这是 FS 工作量，不是整帧时间。整帧还包括 VS、光栅化、shadow、cluster 建表、tone mapping 和 CPU 提交。

### 7.2 可能负收益

- 物体少、剔除率低时，BVH 遍历与 `O(N log N)` 排序成本可能超过 GPU 收益；
- 严格距离排序会增加 pipeline 切换；
- 动态物体频繁移动会增加 BVH 重建成本；
- MASK / discard 材质较多时 Early-Z 失效；
- 硬件 hierarchical-Z 可能已经吃掉一部分 overdraw，边际收益变小。

### 7.3 本项目当前状态

项目有 BVH 接口和空间类型定义，但实际剔除逻辑目前是空实现：

- [scene.ts#L846](../../../../src/we/core/scene/scene.ts#L846)：`generateBundleOfCameraAndBVH() {}`；
- [baseCamera.ts#L788](../../../../src/we/core/camera/baseCamera.ts#L788)：`getVisibleInBVH()` 默认 `return true`；
- [baseLight.ts#L476](../../../../src/we/core/light/baseLight.ts#L476)：同样默认 `return true`。

因此，BVH + 距离排序是一个尚未落地的优化方向，不应把理论收益当作当前性能结论。

### 7.4 建议实测矩阵

按 [S3 基础方案](S3-基础方案.md) §3 步骤 6 的性能口径，固定场景、硬件、相机路径、分辨率、预热帧和采样窗口，至少跑：

```text
A: 当前基线
B: 只做 BVH 视锥剔除
C: 只做不透明 near-to-far 排序
D: BVH + near-to-far 排序
E: depth prepass + near-to-far 排序
```

记录：

- 总帧时间与 GPU pass 时间；
- CPU command 编码时间；
- draw call / visible instance 数；
- pipeline 切换次数；
- overdraw 或 shading fragment 数；
- BVH 构建 / 遍历耗时；
- 光源上传与 cluster 建表耗时。

---

## 8. 与 S3 步骤的对应关系

| 本文主题 | 对应步骤 | 当前状态 |
| --- | --- | --- |
| 模式入口、HDR color + depth [+ id]、shader 别名 | 步骤 1 | 已实现 |
| Cluster 网格、Z 边界、保守光源归属 | 步骤 2 | CPU 参考已实现并导出，未接入帧循环 |
| GPU storage buffer、compute 建表、FS 查表 | 步骤 3 | 设计中，未实现 |
| gltfPbr lobe、IBL、阴影 parity | 步骤 4 | 设计中 |
| 透明与附件消费者 | 步骤 5 | 设计中；首版透明沿用全灯遍历 |
| BVH / 排序 / depth prepass 性能对照 | 步骤 6 | 建议按 §7.4 纳入测量 |

**一句话收口**：Clustered Forward 的价值在“FS 只遍历相关光源”；Early-Z、depth prepass、BVH 剔除和距离排序是围绕这条主路径的可选优化，不能与 cluster 分簇本身混为一谈。
