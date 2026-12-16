# lobePixel2 · id / normal 合并打包候选方案

> **状态**：候选方案（2026-12-16），**未实施、待用户裁决**。本文只记录可行性与契约草案，不改变当前 GBuffer 现行口径。
> **现行口径**：`lobePixel0 = rgba32uint`（16B，已满）、`lobePixel1 = rgba32uint`（16B，S5-6 D8 承载 NdotV/anisotropy）、`id = r32uint`（4B）、`normal = rgba16float`（8B）；forward/defer 共 6 attachments / 68B，MSAAinfo 5 / 60B。
> **相关裁决**：S5-6 D12 已裁决“不新增 `lobePixel2`，扩展 `lobePixel1` 为 `rgba32uint`”。本文属于后续候选变更；若采纳，必须先修订 D12 / GBuffer 契约。

---

## 1. 目标

评估把 `id` 与 `normal` 两个附件合并为一个 `lobePixel2` 的可行性，以减少 attachment 数量，并在合适格式下降低字节带宽。

**注意**：该方案**不能给 `lobePixel0` 腾空间**。`lobePixel0` 的 16 个 8bit 槽已满，若要新增 lobe 派生量仍需另立数据契约。

---

## 2. 当前成本

| 附件 | 格式 | 字节 |
| --- | --- | --- |
| `id` | `r32uint` | 4B |
| `normal` | `rgba16float` | 8B |
| 合计 | 2 attachments | **12B/pixel** |

GBuffer 当前预算：

- forward/defer：color 8 + id 4 + normal 8 + pbr 16 + lobePixel0 16 + lobePixel1 16 = **68B / 6 attachments**
- MSAAinfo：id 4 + normal 8 + pbr 16 + lobePixel0 16 + lobePixel1 16 = **60B / 5 attachments**

---

## 3. 候选格式

### 3.1 方案 A：`rgba32uint`（稳妥但带宽更高）

| 通道 | 语义 |
| --- | --- |
| `r` | `entityID`，u32 原样写入，拾取 / identity 位语义不变 |
| `g` | octahedral normal，2×u16 打进一个 u32 |
| `b/a` | reserved |

成本：

- 16B / 1 attachment
- 相比当前 12B / 2 attachments：**+4B/pixel，少 1 个 attachment**
- GBuffer：68→**72B**
- MSAAinfo：60→**64B**
- `maxColorAttachmentBytesPerSample`：68→72，adapter 必须重新实测

优点：`id` 逐位保持，拾取 / defer 材质查表 / e2e identity 风险最低。

### 3.2 方案 B：`rgba16uint`（省带宽，需先验证支持）

| 通道 | 语义 |
| --- | --- |
| `r/g` | `entityID` 拆成低 16bit / 高 16bit |
| `b/a` | octahedral normal，2×u16 |

成本：

- 8B / 1 attachment
- 相比当前 12B / 2 attachments：**省 4B/pixel，少 1 个 attachment**
- GBuffer：68→**64B**
- MSAAinfo：60→**56B**

前置验证：

- WebGPU `rgba16uint` 是否可作为 render attachment；
- `getFormatBytesOf()` / `sceneDeferDiagnostics` 是否识别该格式；
- browser test / e2e fixture 是否支持 16bit uint texture。

---

## 4. normal 编码风险

当前 `normal` 是 `rgba16float`，直接存世界空间 \([-1,1]\) 有符号向量，设计文档已记录低精度压缩曾因 banding 被撤销。octahedral u16 理论上优于 `rgb10a2unorm`，但仍需重新验证：

- 球面法线 banding；
- normal map 扰动后的高光连续性；
- defer / MSAA / clusteredForward 三模式 parity；
- 既有 GPU 基线零漂移。

编码 / 解码可直接复用现有：

- `encodeOctahedralToU16x2()`
- `decodeU16x2ToOctahedral()`

但写入必须确认是**世界空间法线**，与当前 `replace_gbuffer_output.fs.wgsl` 的 `output.normal = vec4f(normal, 1)` 语义一致。

---

## 5. 必须改动的关键路径

1. **格式定义**
   - `src/we/core/gbuffers/base.ts`：移除 / 别名化 `id`、`normal`，新增 `lobePixel2`。
   - `scene.ts`：`maxColorAttachmentBytesPerSample` 按方案改 72 或 64。

2. **输出结构**
   - `st_gbuffer.fs.wgsl`、`st_MSAAinfo_gbuffer.fs.wgsl`：location 重排。
   - `replace_gbuffer_output.fs.wgsl`、`replace_MSAAinfo_gbuffer_output.fs.wgsl`：写 packed id/normal。

3. **defer 全屏 pass**
   - `DeferDrawCommandGenerator.ts`：binding1(normal) + binding2(id) 合并为一个 uint binding；`sampleType` 改为 `uint`。
   - `deferRender.fs.wgsl`：读 packed 纹理，解出 id / normal；材质查表继续使用 `(id & 0x3fffffff) >> 14`。

4. **MSAA**
   - `material/base.ts`、`bindgroup_Msaa.wgsl`、`msaa.wgsl`：uint + float 两个 binding 合并为 uint binding；normal 读回后解码；保留 `id_of_pixel != entityID` 的 discard 语义。

5. **拾取 / 诊断 / 测试**
   - `pickup.ts`、`pickup.test.ts`：从 packed 纹理读 id。
   - `sceneDeferLobeDiagnostics.ts`、`deferResources.browser.test.ts`：target 数、字节数、binding 断言。
   - `e2e-cases/deferRender/defer_gltfPbr_common.ts`、`examples/deferRender/s5_step5_parity_common.ts`：identity 读回。
   - `clusteredForwardAttachments.test.ts`：clusteredForward 有独立 r32uint picking id，必须保持或显式适配。

6. **文档**
   - `gbuffer-design.md`、`normal-buffer-format.md`、路线图 `gbuffer/README.md`、D8 数据契约方案。

---

## 6. 验证矩阵

| 项 | 判据 |
| --- | --- |
| id 语义 | 拾取、defer 材质查表、shadow/ID identity 的位模式逐位不变 |
| normal 精度 | octahedral u16 往返误差 ≤1°；球面无可见 banding |
| GBuffer | 方案 A 72B/6 targets，MSAAinfo 64B/5 targets；方案 B 64B/6，MSAAinfo 56B/5 |
| adapter | `maxColorAttachmentBytesPerSample` 实测通过 |
| 三模式 | forward / defer / MSAA 全绿，无 validation error |
| parity | S5-5 的 6 项 + S5-6 anisotropy 6 项全 PASS |
| 基线 | 既有 GPU 基线零改动；若画质变化需用户复核后局部更新 |
| 门禁 | `npm run ci` 全绿 |

---

## 7. 待裁决

| # | 项 | 推荐 |
| --- | --- | --- |
| L1 | 是否启动 lobePixel2 重构 | 当前不建议启动；先完成 S5-6 人工复核与 anisotropy e2e |
| L2 | 若启动，选哪种格式 | 优先评估 B（`rgba16uint`）省带宽；若工具链或精度不过，退回 A（`rgba32uint`） |
| L3 | `lobePixel2` 命名 | 该附件不再是 lobe 数据，建议命名 `geoPack0`；若用户坚持 lobePixel2 则保留 |
| L4 | 是否保留旧 `id` / `normal` 别名 | 对 clusteredForward 与拾取兼容性更稳，建议保留只读别名或独立 id 通道 |

> 未裁决前不得改 GBuffer 现行契约；本文只作为候选记录。
