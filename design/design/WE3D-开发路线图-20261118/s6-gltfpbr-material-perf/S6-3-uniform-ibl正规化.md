# S6-3 · uniform / IBL 借槽清理方案（已执行）

> **状态**：2026-12-16 执行完成，S63-D1–D5 已按拍板结果落地；`npm run ci` 全绿（含 123 GPU e2e），既有基线零漂移。上位依据 [S6-工作方案.md](./S6-工作方案.md) §3 S6-3；前测依据 [perf-baseline-before.md](./perf-baseline-before.md)；实施记录见 [S6-3-实施记录.md](./S6-3-实施记录.md)。
> **定位**：只做「IBL intensity 数据来源正规化 + uniform 数值断言补全」，**不扩 800 B 布局、不改 lobe 语义、不改像素**。S6-1 已证明每帧 material uniform 写入为 0，因此本步不是带宽优化，而是移除遗留借槽与双口径。
> **退出条件**：非 1 值 IBL intensity 在 forward / defer 上数值一致；默认 1× 行为与既有 e2e 零漂移；`npm run ci` 全绿。

---

## 1. 现状盘点

| 链路 | 当前实现 | 证据 |
| --- | --- | --- |
| forward / clustered | `scene.gltfPbrIblIntensity ?? 1` 被写进 `GltfPBRMaterial` 的 `views.transmission[2]`（借槽） | `src/we/core/material/gltfPbr/GltfPBRMaterial.ts:370-371,492-498` |
| WGSL 消费 | `st_gltfPbr_Uniform.transmission.z` 注释写明 `z=IBL 强度`；共享 BRDF `gltfPbrLight.wgsl` 5 处读 `p.transmission.z` | `gltfPBR.fs.wgsl:35-37,57`；`function/brdf/gltfPbrLight.wgsl:16-26,300,317,330,340,355` |
| defer | S5 已在 material storage buffer 建独立 `iblIntensity` f32（slot0 byte 12），但值仍从 `views.transmission[2]` 拷贝；进共享 BRDF 前又打包回 `p.transmission.z` | `deferMaterialParams.wgsl:5-20`；`deferMaterialTable.ts:34-40,182-191`；`entityBundleMaterialDC.ts:29-48`；`deferRender.fs.wgsl:192-205` |
| uniform 布局 | 固定 800 B（768 B 主体 + 32 B volume UV），`transmission` 为批 B 第 7 个 vec4；S6-1 的统计按 800 B/次计数 | `GltfPBRMaterial.ts:85-145,197-199`；`gpuBufferStats.ts:171-178`；`GltfPBRMaterial.browser.test.ts:287-299` |
| 测试缺口 | 有布局/offset/截图基线，但没有对 `transmission.z` 或 `iblIntensity` 数值本身做断言 | `GltfPBRMaterial.browser.test.ts`；`deferMaterialTable.test.ts`；`deferLobeWrite.browser.test.ts` |

### 1.1 800 B 与 calls×800 的口径（后期阅读必读）

- **800 B** 是单个 `GltfPBRMaterial` 的 group(2) uniform 块大小，CPU 端由 `GltfPBRMaterial.uniformGPUBufferSize = 800` 固定。它对应 WGSL `st_gltfPbr_Uniform`：按 16 B 对齐排布的材质参数主体 768 B，加上末尾 volume 厚度纹理 UV 变换的 2×`vec4f`（32 B），共 800 B。WGSL 顶部仍有「共 768 B」的历史注释，实际结构体末尾多了 32 B，**以 CPU 端 800 B 为准**。
- **全量写** 指 `writeUniformBuffer()` 每次都从规范化材质描述重算整个 800 B 块，然后调用 `scene.pointers.updatePointerWriteTime()` 标脏；当前没有字段级脏标记，也没有分片/partial write。
- **calls** 是本帧 `writeUniformBuffer()` 的调用次数；**bytes = calls × 800** 是 S6-1 在 `gpuBufferStats.addGltfPbrUniformWrite(this.uniformGPUBufferSize)` 里记录的**逻辑写入量**：每次调用等价于重写一个完整 800 B 块。它不是 `device.queue.writeBuffer()` 的实测字节数；实际上传由 pointer/BOL 聚合后体现在 `gpuBufferStats.gpu.uploadBytes` / `cpu.writeBytes`。
- 前测里 LittlestTokyo 场景 `totalCalls=15`、`totalBytes=12000`（15×800≈11.7 KiB）都发生在模型初始化；稳定渲染帧 `calls=0`。因此 S63-D5=A 的结论是：**steady-state 没有 material uniform 重传热点，不做脏标记/分片上传**；S6-3 只清理 IBL intensity 的表示层，不改变 800 B 与 `calls×800` 口径。

结论：**数值同源（scene 字段），表示层双口径（forward 借槽 / defer 独立 f32），且共享 BRDF 仍以 `.z` 为接口**。S6-3 要清理的是「表示层」，不是数值公式。

---

## 2. 逐项拍板表（操作方式选择）

> 下表保留选项与依据；最终以「拍板结果表」为准，实施中偏离须重新确认。

### 拍板结果表（2026-12-16，用户逐项选择）

| # | 决策项 | 用户拍板 | 执行含义 |
| --- | --- | --- | --- |
| S63-D1 | 正规化落点 | **A** | 复用 800 B 内 `transmission.y` 承载 `iblIntensity`；`transmission.z` 不再承载 IBL 强度；布局/offset/bytes 口径不变 |
| S63-D2 | 共享 BRDF 接口 | **A** | `gltfPbrLight()` 继续读 `p.transmission.z`；forward 在打包处把新槽搬到 `.z`，defer 仍把独立 f32 打包到 `.z` |
| S63-D3 | defer 数据源 | **A** | `entityBundleMaterialDC.ts` 从新正规槽取数写入 defer material table；defer storage 独立 f32 保持 |
| S63-D4 | 数值验证 | **A** | 补 forward 非 1 值断言 + defer 同源断言；默认 1× 由既有 e2e 守零漂移 |
| S63-D5 | uniform 上传 | **A** | 保持 800 B 全量写与 `calls × 800` 统计，不做脏标记/分片上传 |

### S63-D1 · 正规化落点

| 选项 | 做法 | 影响 |
| --- | --- | --- |
| **A（推荐）** | 复用 800 B 内 `transmission.y`（当前保留位）承载 `iblIntensity`；`transmission.z` 不再写入 IBL 强度 | 布局/字节数/offset 全不变；S6-1 统计口径不变；风险最低 |
| B | 在 `st_gltfPbr_Uniform` 真正追加独立字段，800 B → 816/832 B | 改布局、offset 断言、`uniformGPUBufferSize` 与 S6-1 bytes 口径；高风险 |
| C | 改为 scene 级 group3 IBL 字段 | 语义贴近，但 `st_ibl_one` 双份定义 + runtime SH array，偏移改动易改 IBL 结果；最高风险 |

### S63-D2 · 共享 BRDF 接口

| 选项 | 做法 |
| --- | --- |
| **A（推荐）** | 保持 `gltfPbrLight()` 的 `p.transmission.z` 读取接口，只在 CPU/WGSL 打包处把正规槽写入 `.z`；defer 仍把独立 f32 打包到 `.z` |
| B | 在共享结构新增 `iblIntensity: f32`，5 处读取改为 `p.iblIntensity`，同步改 forward 与 defer 打包 | 语义更干净，但触碰共享 WGSL 与 S5 parity，需完整 WGSL 硬性流程 |

### S63-D3 · defer 数据源

| 选项 | 做法 |
| --- | --- |
| **A（推荐）** | `entityBundleMaterialDC.ts` 从新正规槽读 IBL intensity 写入 defer material table；defer storage 独立 f32 保持 |
| B | defer 继续从旧 `transmission.z` 读取；只改 forward 侧 | 改动最小，但双口径未收口，不符合 S6-3 目标 |

### S63-D4 · 数值验证范围

| 选项 | 做法 |
| --- | --- |
| **A（推荐）** | 补两类数值断言：① scene 设非 1 值（如 0.37）→ forward 新槽值正确、旧 `.z` 不再承载 IBL；② defer material table `iblIntensity` 与 forward 同源一致；默认 1× 仍由既有 e2e 守零漂移 |
| B | 只补 forward 数值断言，defer 靠截图 parity |
| C | 只跑既有 e2e，不新增断言 | 

### S63-D5 · uniform 上传策略

| 选项 | 做法 |
| --- | --- |
| **A（推荐）** | 保持 800 B 全量写与 S6-1 的 `calls × 800` 统计；不做脏标记/分片上传（前测每帧写入为 0） |
| B | 重新引入脏标记/分片上传；需推翻 S6-1 前测并重新拍板 |

---

## 3. 实施步骤

1. **D1=A 落地**：`GltfPBRMaterial.writeUniformBuffer()` 把 IBL intensity 写入 `views.transmission[1]`，`views.transmission[2]` 固定为 0；WGSL 结构注释与 CPU views 注释同步为「y=IBL intensity」。
2. **D2=A 落地**：`gltfPBR.fs.wgsl` 打包时把 `transmission.y` 搬到 `p.transmission.z` 供共享 BRDF 消费；`gltfPbrLight.wgsl` 不改。
3. **D3=A 落地**：`entityBundleMaterialDC.ts` 的 defer 参数桥接改为读新正规槽；defer storage 字段与 `deferRender.fs.wgsl` 打包不变。
4. **D4=A 落地**：补 browser 数值断言：
   - `GltfPBRMaterial.browser.test.ts`：scene 设 `gltfPbrIblIntensity = 0.37`，断言 `views.transmission[1]≈0.37` 且 `views.transmission[2]===0`；scene 未设时新槽为 1、旧槽为 0。
   - defer 参数表测试：断言登记值与 forward 同源。
5. 跑 `npm run test:run` + `npm run test:browser` + `npm run ci`（gltfPbr 收口必须含 e2e，既有基线零漂移）。
6. 写执行结果到本文件并更新 S6/README。

---

## 4. 门禁与风险

1. **不改 800 B / 96 B stride**：`uniformGPUBufferSize`、S6-1 bytes 口径、byte offset 断言、defer material table 寻址均不得变化。
2. **不改共享 BRDF 数值**：IBL 乘数默认 1×；严禁恢复已废弃的 8× 补偿。
3. **group(2) 语义不变**：forward 的 uniform 声明与 defer 的 storage 声明不可合并或换 binding。
4. **WGSL 流程**：若拍板 D2=B，必须先按 `design/shaders/shader-register-mechanism.md`、`design/shaders/wgsl-authoring-guide.md` 与 `s2/WGSL编码硬性流程.md` 完成原理/对照/用户确认；D2=A 仅改打包处注释与赋值，仍需按 `npm run ci` 收口。
5. **基线**：像素漂移即回退，不更新 GPU 基线、不新增 e2e（D7=A）。
6. **公共 API**：`scene.gltfPbrIblIntensity` 已存在，不新增导出；`check:exports` 不得新增游离符号。

---

## 5. 定稿执行摘要

- 拍板结果：**S63-D1=A / D2=A / D3=A / D4=A / D5=A**。
- 结果：借槽从 `transmission.z` 迁到同 800 B 内的保留位 `transmission.y`，共享 BRDF 与 defer 接口只改打包，不改 5 处乘数公式。
- 本步完成后：normalize 数据来源、补数值断言、既有基线零漂移；不做 uniform 分片/扩布局/改 group3。

---

## 6. 执行结果

- CPU：`GltfPBRMaterial.writeUniformBuffer()` 把 `scene.gltfPbrIblIntensity ?? 1` 写入 `views.transmission[1]`，`transmission[2]` 固定为 0；views 注释同步为「x=factor, y=IBL intensity」。
- WGSL：`st_gltfPbr_Uniform.transmission` 注释同步为 y 槽；`gltfPbrLight()` 打包处把 `pbr.transmission.y` 映射到共享 BRDF 的 `p.transmission.z`，5 处 IBL 乘数公式未改。
- defer：`entityBundleMaterialDC.ts` 从 `views.transmission[1]` 读取 intensity 登记材质表；defer 的独立 f32 槽与 `p.transmission.z` 打包保持不变。
- 测试：`GltfPBRMaterial.browser.test.ts` 补默认 1× 与非 1 值（0.37）断言；`deferLobeWrite.browser.test.ts` 补 defer 材质表同源断言；`DeferMaterialTableManager.getMaterialIblIntensity()` 提供只读诊断取值。
- 门禁：`npm run ci` 全绿，123 个 GPU e2e 通过，既有 GPU 基线零漂移；未新增 e2e、未执行 `test:baseline`，800 B 布局与 `calls×800` 统计口径不变。
