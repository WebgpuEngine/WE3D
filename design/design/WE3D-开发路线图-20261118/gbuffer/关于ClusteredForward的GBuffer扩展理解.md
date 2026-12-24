# 关于 Clustered Forward 的 GBuffer 扩展理解

> **定位**：本文件是 `./README.md` §4–§5 与 `./关于lobePixel的扩展理解.md` 的路线扩展说明，讨论“如果采用 Clustered Forward / Forward+，GBuffer 会变成什么”。
> **性质**：方向理解文档，不是实施契约；若与 `./README.md` 冲突，以主方案为准。
> **阶段口径**：按 2026-12-07 二次重排，S2 先在 forward 路径冻结全 lobe 语义；S3 为 Clustered Forward 主线；S4 为透明独立补齐；S5 才是 deferRender 兼容补齐。本文件主要服务 S3，`./README.md` 主要服务 S5。

---

## 0. 结论摘要

1. **Clustered Forward 能根本规避多 lobe 的 GBuffer 透传问题**：fragment shader 直接拥有材质、纹理、UV、TBN、tangent 和 lobe 参数。
2. **最不透明路径只需要 `color + depth`**：不需要 `normal` / `pbr` / `lobePixel` 等 GBuffer。
3. **透明 / 物理透射需要的缓冲仍然存在**：`color + depth + ping-pong snapshot × 2`。
4. **Cluster 数据不是 GBuffer**：它是光源分簇用的 storage buffer，不随屏幕像素级材质数据膨胀。
5. **同帧同时跑 defer 和 Clustered Forward 会增加架构成本**：因为 defer 的 GBuffer 不能删，还要处理合成、深度共享和材质路由。
6. **推荐路线**：代码中共存、按 mode 切换；中长期让 Clustered Forward 接管 gltfPbr 复杂 lobe，defer 退为兼容路径。

---

## 1. 三类缓冲区必须区分

讨论 Clustered Forward 时，不能把下面三类东西混为一谈：

| 类别 | 例子 | 是否随像素数量膨胀 | 作用 |
| --- | --- | --- | --- |
| **GBuffer / render target** | `color`、`normal`、`pbr`、`lobePixel` | 是 | 保存每像素几何 / 材质结果 |
| **Cluster storage buffer** | cluster AABB、light index list、light count/offset | 否 | 保存光源分簇结果 |
| **透明 snapshot** | `snapshot[0/1]` | 是，按相机分辨率 | 保存物理透明的真实背景 |

Clustered Forward 主要削减的是第一类，不是第二、第三类。

---

## 2. Clustered Forward 的最小渲染附件

### 2.1 Opaque Forward+

| 附件 | 是否必须 | 说明 |
| --- | --- | --- |
| `color` HDR | **必须** | fragment shader 直接输出最终光照结果，通常 `rgba16float` |
| `depth` | **必须** | 深度测试 / 深度写入，通常 `depth32float` |
| `id` | 可选 | 拾取 / 编辑器选择才需要 |
| `normal` | 不需要 | forward shader 里由顶点法线 + normal map 直接得到 |
| `pbr` | 不需要 | albedo / roughness / metallic / ao 直接在材质 shader 中消费 |
| `lobe0/lobe1/lobePixel` | 不需要 | 所有 lobe 参数都在 fragment 里可用 |

最小集合：

```text
1 个 HDR color attachment
1 个 depth attachment
```

如果只算 color attachment 字节：

```text
color rgba16float = 8B
```

对比：

| 路径 | color attachment 字节 | attachments |
| --- | ---: | ---: |
| 当前 defer | 36B（color + id + normal + pbr） | 4 |
| B+ 常见 lobePixel | 52B（36B + 16B） | 5 |
| B+ 满配 lobePixel | 68B（36B + 32B） | 6 |
| Clustered Forward 最小 | 8B（仅 color） | 2（含 depth） |

`depth32float` 不计入 `maxColorAttachmentBytesPerSample`。

---

## 3. 透明渲染仍然需要什么

Clustered Forward 不解决物理透射背景问题。

### 3.1 Alpha BLEND

只需要：

```text
color + depth
```

depth write off，复用不透明阶段深度。

### 3.2 物理透射 / volume

按当前透明方案，仍需要：

```text
color + depth
snapshot[0] + snapshot[1]
```

原因：

- 每个物理透明物体渲染前要 copy 当前不透明结果；
- 同一 pass 内 color 不能既作 attachment 又被采样；
- 需要 ping-pong 两张 snapshot 交替写入 / 采样。

这部分成本与 opaque 路径是 deferred 还是 clustered forward 无关。

---

## 4. Cluster storage buffer 不是 GBuffer

Clustered Forward 需要一组光源分簇数据：

| buffer | 用途 |
| --- | --- |
| cluster AABB / grid metadata | 描述每个 screen tile / 3D cluster 的范围 |
| per-cluster light index list | 每个 cluster 内包含哪些灯 |
| per-cluster light count / offset | 查询和遍历光源列表 |
| light data buffer | 光源参数，可能复用现有光源 buffer |

它们是全局共享数据，不随每个像素保存一份材质信息。  
因此它们解决的是“每个 fragment 只遍历相关光源”，不是“把 GBuffer 搬到 storage buffer”。

---

## 5. 为什么 Clustered Forward 更适合多 lobe

### 5.1 Deferred 的困难

Deferred 全屏 pass 没有原始材质上下文：

```text
UV / tangent / bitangent / normal map / clearcoat normal map / specular texture
```

所以必须把这些信息通过 GBuffer 或 materialID 表送到全屏 pass：

- per-material 常量 → storage buffer + `materialID`；
- per-pixel 派生量 → `lobePixel`；
- 多 lobe 共存 → slot 容量、8bit/f16 量化、分档布局。

### 5.2 Clustered Forward 的优势

Clustered Forward 在 fragment shader 内直接计算光照：

```text
fragment:
  材质 uniform / texture 采样
  normal map / TBN / tangent
  cluster light list
  IBL / sheen LUT
  → 完整 gltfPbr lobe 聚合
```

因此：

| lobe 问题 | Deferred | Clustered Forward |
| --- | --- | --- |
| `ccNormal` | 必须进 `lobePixel` | fragment 直接采样 + TBN |
| anisotropy frame | 必须传 tangent / bitangent / geometricNormal | fragment 里本来就有 |
| specular / sheen 采样结果 | 必须进 `lobePixel` | fragment 直接采样 |
| featureMask | 必须传给 defer | shader variant / 材质 uniform 可读 |
| 多 lobe slot 容量 | 需要预算与门禁 | 不存在 |
| IBL / sheen LUT | defer 需接 group3 | forward shader 已有 group3 |

结论：**从 lobe 表达正确性看，Clustered Forward 更自然。**

---

## 6. 性能不是绝对更优

Clustered Forward 避免了 GBuffer 带宽和 lobe packing，但引入新的成本：

| 成本 | 说明 |
| --- | --- |
| 光源分簇构建 | 每帧 / 每次相机变化更新 cluster 数据 |
| cluster light list 访问 | shader 需要查表并遍历局部光源 |
| 被遮挡 fragment 着色 | 没有 deferred 的“只着色可见像素”天然优势 |
| MSAA 成本 | 若按 sample shading，计算量更高 |
| shader 复杂度 | 多 lobe + 多光源在同一次 fragment 中执行，寄存器压力更高 |
| light overflow | 单 cluster 光源过多时需要上限与溢出策略 |

所以它更适合：

- 光源数量多；
- 材质 lobe 复杂；
- GBuffer 带宽 / MRT 预算成为瓶颈；
- MSAA 成本可接受；
- 透明与不透明都希望共享 forward 材质逻辑的场景。

---

## 7. 同时存在 deferRender 与 Clustered Forward 的成本

### 7.1 代码库中共存，但每帧只启用一种

```text
renderMode = deferRender
renderMode = clusteredForward
```

这种可接受，但需要维护：

- 两套 pipeline / bindGroupLayout；
- 两套 render target 派生；
- 两套 shader 变体；
- 两套 e2e / baseline；
- 共用 lobe 纯函数，避免公式漂移。

### 7.2 同帧混合渲染

一部分物体走 defer，一部分走 Clustered Forward，成本明显更高：

| 成本项 | 原因 |
| --- | --- |
| GBuffer 仍必须存在 | defer 物体还需要 color/id/normal/pbr，甚至 lobe 通道 |
| 合成顺序复杂 | 两条路径的结果要合并到同一张 color |
| 深度共享复杂 | 必须保证遮挡关系一致 |
| 材质路由复杂 | 需要规则决定哪些物体走哪条路径 |
| 避免重复着色 | 同一像素不能被两条路径都画 |
| 测试矩阵膨胀 | forward+ / defer / MSAA / 透明 / lobe 组合都要覆盖 |

最关键的问题：

> 同帧保留 defer 物体，就无法删除 GBuffer；  
> Clustered Forward 带来的“少 GBuffer”收益会被抵消一部分。

---

## 8. 推荐路线（2026-12-07 二次重排）

### 8.1 S2：forward 完整性先做语义基准

- gltfPbr 全 lobe 公式 / 默认值 / 层序 / 互斥 / feature 位表在 forward 路径落地；
- 官方 Compare 人工复核与 GPU 基线入库；
- S2 冻结的是语义，不冻结 GBuffer 物理布局。

### 8.2 S3：Clustered Forward 成为 gltfPbr 主路径

先做模式切换，不做同帧混合：

```text
S2 forward         → 语义基准 / 兼容路径
S3 clusteredForward → gltfPbr 复杂 lobe 主路径
```

Clustered Forward 中：

- lobe 参数直接在 fragment 内取得；
- 材质常量可用 material table，但不是为了 GBuffer 透传，而是为了减少 bind / uniform 切换；
- 不写 `lobePixel`；
- 不改 defer 全屏 pass；
- lobe 数学与 S2 forward 共用同一组 WGSL 纯函数。

### 8.3 S4：透明独立补齐

- 三路径 / copy / ping-pong snapshot；
- transmission / ior / volume；
- 与 S2/S3 的 opaque path 解耦。

### 8.4 S5：最后补 defer 兼容

按 `./README.md` 做：

- group3 IBL；
- B+ 参数方案；
- `lobePixel` 兼容路径；
- forward / forward+ / defer parity。

### 8.5 长期目标

```text
gltfPbr 复杂 lobe → 默认 S3 Clustered Forward
legacy / 简单材质 → 可保留 S5 defer 兼容路径
透明 / 透射       → 独立 S4 透明链，不随 opaque path 变化
```

---

## 9. 与主方案的关系

- 主方案：`./README.md`（主要是 S5 defer 兼容投影）。
- lobePixel 展开：`./关于lobePixel的扩展理解.md`（S5 专用）。
- 本文件：解释 S3 Clustered Forward 对 GBuffer 的影响、最小附件、透明保留项、共存成本与迁移建议。
- S3 工作方案以 `../s3-clustered-forward/README.md` 为入口；本文件不替 S3 定实施细节。
