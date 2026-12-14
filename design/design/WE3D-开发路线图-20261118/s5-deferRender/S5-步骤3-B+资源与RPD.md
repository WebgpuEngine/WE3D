# S5 步骤 3 · B+ 资源与 RPD（执行方案）

> **状态**：方案定稿（2026-12-14），待实施。本文是 [S5 工作方案](./S5-工作方案.md) §3 数字步骤 3 的可执行细化。
> **定位**：承上（步骤 1 已腾出 `pbr.a` 低字节作 `lobeFlags`、步骤 2 已补齐非默认相机回写）启下（步骤 4 几何 pass 写 lobe 派生量、步骤 5 defer 全屏消费 IBL + lobe BRDF）。本步只建资源、映射、binding / layout 与预算门禁，**不产生像素变化、不新建 GPU 基线**。
> **依据**：[S5 工作方案](./S5-工作方案.md) §2（D1/D3/D4/D5）、§3 步骤 3；[GBuffer 方案](../gbuffer/README.md) §4.3 / §5.2 / §5.3 / §7；[lobePixel 扩展](../gbuffer/关于lobePixel的扩展理解.md) §4–§6；[TS 命名约定](../../../naming/ts-naming-convention.md)；[WGSL 编写契约](../../../shaders/wgsl-authoring-guide.md)。
> **前置阅读**：`design/shaders/shader-register-mechanism.md`、`design/shaders/wgsl-authoring-guide.md`（本步涉及 `src/we/core/shaders/**` 的结构体与绑定声明，编码前必读）。
> **验证特色**：本步无像素变化，截图/e2e 基线无法区分「资源没建」与「建对了」，故以 **console 自检示例** 为主验证手段（§4.2），browser test 为 GPU 佐证（§4.3），`npm run ci` 守既有基线零漂移（§4.4）。

---

## 1. 目标与范围

把 B+ 形态（`storage buffer + materialID` 管 per-material 常量 + 最小 `lobePixel` 管 per-pixel 派生量，D1）所需的三类资源与 RPD 派生一次性建好：

1. **material storage buffer**（per-material 常量，f32 优先）＋ `entityID(= GBuffer id) → materialInstanceId → materialId` 的 CPU 映射、上传与版本管理；
2. **`lobePixel0` color attachment**（1 × `rgba32uint`，16 个固定 8bit 槽，D3）进 forward / defer 与 MSAAinfo 的 targets 与 RPD；
3. **`DeferDrawCommandGenerator`** 新增 storage bindGroup、lobePixel 纹理 binding、id 纹理 binding，pipeline layout 扩到 group0–group3（group3 IBL 本步接入 layout，步骤 5 才在 WGSL 消费）。

**本步不做**（边界，写入退出判据）：

- 不写真实 lobe 派生量：几何 pass 对 `lobePixel0` 写默认值 `vec4u(0u)`，真实采样结果在步骤 4 写入。
- 不做 BRDF / IBL 消费：`deferRender.fs.wgsl` 本步只到「声明资源 + 取 materialId」级别，求光照在步骤 5。
- 不改 S2 冻结的 feature 位表 / 层序 / 默认值 / `materialKind` 3bit 语义（只读映射，不重定义）。
- 不新建 e2e 用例 / GPU 基线；像素零漂移由既有 6 张 deferRender + 全部 forward 基线在 `npm run ci` 中保证。

---

## 2. 现状与缺口（源码证据，2026-12-14 复核）

| 事实 | 证据 | 本步动作 |
| --- | --- | --- |
| `E_GBufferNames` 无 `lobePixel0`；`V_ForwardGBufferNames` 仅 depth/color/id/normal/pbr | `src/we/core/gbuffers/base.ts:19-36,63-131` | 追加枚举项与 target 定义 |
| `getColorAttachmentTargetsOfForward()` 遍历 `V_ForwardGBufferNames` 跳过 depth → 4 目标/36B；MSAAinfo 跳过 depth+color → 3 目标/28B | `base.ts:280-298` | 追加后自动变 5 目标/52B、4 目标/44B（无需改 getter） |
| `GBuffers.initGBuffer` 按 `V_ForwardGBufferNames` 循环建纹理与 RPD attachments，非 color 走 `clearValue:[0,0,0,0]` 的 `else` 分支 | `src/we/core/gbuffers/GBuffers.ts:176-222,253-261` | lobePixel0 自然进 `RPD_forward` 与 `RPD_MSAAinfo`；换代 / `reInitGBuffer` 自动覆盖（`:505-525`） |
| `st_gbuffer.fs.wgsl` 的 `ST_GBuffer` 是 `@location(0..3)`；MSAAinfo 是 `@location(0..2)` | `src/we/core/shaders/gbuffers/st_gbuffer.fs.wgsl:3-13`、`st_MSAAinfo_gbuffer.fs.wgsl:3-10` | 各加一个 uint location；输出片段写默认值 |
| `maxColorAttachmentBytesPerSample` 现申请 36，adapter 上限校验 + `requestDevice` 已就位 | `src/we/core/scene/scene.ts:153-165,473-493` | 36 → 52（> 规范默认 32，按现有路径实测校验） |
| defer group1 已用 binding 0/1/6/7/8（8 = 相机 uniform），2–5 注释保留；group1 layout 同构 | `src/we/core/camera/DeferDrawCommandGenerator.ts:70-191` | lobePixel → binding 9；id → binding 2；storage → 新 group2 |
| pipeline layout 仅 `[group0, group1]` | `DeferDrawCommandGenerator.ts:204-207` | 扩为 `[g0,g1,g2,g3]`；group3 用 `scene.IBL` 的 bindGroupLayout |
| `deferRender.fs.wgsl` include 了 `bindgroup3.wgsl` 但无 `u_ibl_*` 引用 → 静态消除；`u_idTexture` 曾被注释 | `src/we/core/shaders/defer/deferRender.fs.wgsl:4,14-24` | 本步恢复 id 读取、加 material storage 声明；IBL 声明保留（步骤 5 消费） |
| `id` GBuffer 存 `entityID`（拾取 id），VS flat 传递；全库无 `materialInstanceId` | `commonGBufferValue.wgsl:11`、`st_vertex_output.wgsl:14`、`replace_gbuffer_output.fs.wgsl:6`；全库检索 0 命中 | 新建 CPU 映射表，`entityID` 作 defer 查表键，`materialInstanceId` 作值 |
| S3 无 material table，只有 cluster 灯表 storage buffer 可镜像（createBuffer / writeBuffer / destroy） | `src/we/core/light/lightsManager.ts:184-205,405`；`buildLightTable.wgsl:1-2` | storage buffer 生命周期照此范式，映射/换代版本号照 `transmissionBackdropVersion`（`GBuffers.ts:83,479`） |
| `GltfPBRMaterial` uniform 实为 800B（featureMaskLow/High 在 offset 48/52），不复用为新表布局 | `src/we/core/material/gltfPbr/GltfPBRMaterial.ts:197-198,295-349` | 新表独立 struct，勿搬 uniform 偏移 |
| 无 console PASS/FAIL 示例惯例；诊断类示例输出到 DOM | `examples/clusteredForward/sponzaDiagnostics.ts:142-169`、`examples/deferRender/defer_transmission_cameras.ts:149-154` | 本步新建 console 自检约定（§4.2） |

---

## 3. 实施契约（方案）

### 3.1 GBuffer target、字节预算与 RPD 派生（无像素变化）

1. `E_GBufferNames` 增 `lobePixel0 = 'lobePixel0'`；`V_ForwardGBufferNames` 在 `pbr` **之后**追加：
   `format:'rgba32uint'`，`usage = RENDER_ATTACHMENT | COPY_SRC | COPY_DST | TEXTURE_BINDING`。
   - 顺序硬约束：target 遍历顺序 == `st_gbuffer.fs.wgsl` 的 `@location` 顺序（depth 除外，`base.ts:59-62`），故 `lobePixel0` 为 `@location(4)`。
2. getter 与 RPD 自动派生（验证重点：改一处 target 定义，下游全跟进）：
   - `getColorAttachmentTargetsOfForward()` → 5 目标 / 52B；`getColorAttachmentTargetsOfMSAAinfo()` → 4 目标 / 44B。
   - `GBuffers.initGBuffer` 自动创建 `lobePixel0` 纹理、`clearValue:[0,0,0,0]`，进 `RPD_forward` 与 `RPD_MSAAinfo`；`removeGBuffer` / `reInitGBuffer` / resize 换代自动覆盖。
3. limits：`scene.ts:164` `36 → 52`，注释同步 `52 = 8(color)+4(id)+8(normal)+16(pbr)+16(lobePixel0)`；MSAAinfo = 44，其余 pass = 8。
   - 52 > 规范默认 32，必须经 `scene.ts:475-482` adapter 上限校验；`requestDevice` 已按此值申请。**实测项**：启动日志（`scene.ts:504-507`）确认 `maxColorAttachmentBytesPerSample = 52`。
   - 与工作方案 §2 注记的口径统一：本步只需 52B（B+ 常见档）；68B 仅 `lobePixel1` 满配才出现，届时再上调并单独登记，不在本步阻塞。
4. WGSL 输出契约（默认值，步骤 4 改真实值）：
   - `st_gbuffer.fs.wgsl`：`@location(4) lobePixel0: vec4u`；
   - `st_MSAAinfo_gbuffer.fs.wgsl`：`@location(3) lobePixel0: vec4u`（MSAAinfo 无 color，pbr 在 location 2）；
   - `replace_gbuffer_output.fs.wgsl`、`replace_MSAAinfo_gbuffer_output.fs.wgsl`：追加 `output.lobePixel0 = vec4u(0u);`。
   - 三个 forward 材质 fs（PBR / phong / gltfPBR）的 `#tag gbuffers_output` 由同一 replace 片段注入，无需逐个改。
5. **零像素论证**：新增 attachment 只被写默认值 `0`，`color/id/normal/pbr` 的写入与 layout 顺序不变；defer 全屏 pass 的 fragment target 仍是单张 `V_weLinearFormat`（`DeferDrawCommandGenerator.ts:216-220`），不受几何 pass attachment 数变化影响。退出时用 §4.2 L1 + §4.4 e2e 双重证明。

### 3.2 material storage buffer 与映射表

新增 `src/we/core/gbuffers/deferMaterialTable.ts`（class `DeferMaterialTableManager`，`Manager` 后缀遵循命名约定）：

1. **WGSL struct**（固定名 `st_materialParams`，以 `WGSL_st_materialParams` 文本常量保存并注册进 `WGSL_Include`），per-material 常量全部 f32 优先（D4 / GBuffer 方案 §9.4），16B 对齐：

   ```
   struct st_materialParams {
     featureMask       : vec2u,   // low / high，bit 表沿用 S2，只读不改
     textureFlags      : u32,     // texture presence flags（lobePixel 扩展 §6.3）
     iblIntensity      : f32,     // D4：gltfPbrIblIntensity 独立字段，不再借 pbr.transmission.z
     specularColorFactor : vec3f,
     specularWeight    : f32,
     ior               : f32,
     iorF0             : f32,
     compat            : f32,     // 0/1
     pad0              : f32,
     iridescence       : vec4f,   // factor, ior, thicknessMin, thicknessMax（nm 用 f32）
     anisotropy        : vec2f,   // strength, rotation（弧度，f32）
     clearcoat         : vec2f,   // factor, roughness
     sheenColor        : vec3f,
     sheenRoughness    : f32,
   };                             // stride = 6 × 16B = 96B
   ```

   - TS 侧配套 `V_materialParamStride = 96`、`V_materialParamCapacity = 256`（初始）、`I_DeferMaterialParams`（输入值用 `IV_` 前缀时为 `IV_DeferMaterialParams`）、`T_materialIdMap`。struct 字段偏移由单一 TS 常量表导出，WGSL 文本由该表生成或与之同源，避免双写漂移。
   - **不在本表放**：`volume`（S4 已裁定透射附属，D2）、纹理采样结果（per-pixel，步骤 4 进 `lobePixel0`）。

2. **CPU 映射与版本管理**：
   - `Map<entityID, I_deferMaterialSlot>`，`I_deferMaterialSlot = { materialInstanceId, materialId, version }`。
   - `materialInstanceId` 由 draw 元数据 / CPU 表在实体加入时登记（取材质实例 UUID，per-object override 时取 override 实例 id）；**不在 shader 猜**（D5）。`entityID` 是 GBuffer `id` 的拾取 id，作为 defer 查表键。
   - `materialId` 为 storage buffer 的稠密下标；`registerMaterial(entityID, materialInstanceId, params) → materialId`、`updateMaterial(materialId, params)`、`lookupMaterialId(entityID)`、`entityMaterialId: array<u32>` 上传给 shader（见 §3.3 binding1）。
   - `writeBuffer` 上传：`Float32Array` / `DataView` 一次写入整表；任何 params 变化 → `version++`；容量不够 → 重建 buffer（`ST_xxx_Size` 常量按 `V_materialParamCapacity` 计算）、`destroy()` 旧 buffer、换代后由 `DeferDrawCommandGenerator.add(UUID)` 重建 group2 bindGroup（缓存键含 version）。
   - 生命周期照灯表范式（`lightsManager.ts` 的 create/write/destroy）＋ `transmissionBackdropVersion` 的换代失效范式。

### 3.3 `DeferDrawCommandGenerator` 资源、binding 与 pipeline layout

在 `add(UUID)` 内（`DeferDrawCommandGenerator.ts:70-227`）：

1. **group1 追加两项**（binding 8 已被相机 uniform 占用，顺延；binding 2 原注释保留位可用）：
   - `binding 2` = `GBuffer[UUID].id.createView()`，layout `texture: { sampleType:'uint' }`，visibility FRAGMENT → WGSL `@group(1) @binding(2) var u_idTexture: texture_2d<u32>`（恢复被注释的 id 读取）。
   - `binding 9` = `GBuffer[UUID].lobePixel0.createView()`，layout `texture: { sampleType:'uint' }` → WGSL `@group(1) @binding(9) var u_lobePixel0: texture_2d<u32>`。
2. **group2（新增）** = material storage bindGroup：
   - `binding 0`：`u_materialParams: array<st_materialParams>`，`buffer: { type:'read-only-storage' }`；
   - `binding 1`：`u_entityMaterialId: array<u32>`（entityID → materialId 查表），`read-only-storage`；
   - resource 来自 `DeferMaterialTableManager` 的两个 buffer；`visibility: FRAGMENT`；bindGroup 以 version 为缓存键，换代重建，`clear()` 时销毁。
3. **group3（IBL）**：取 `scene.IBL` 的 bindGroupLayout / bindGroup（现有 `DrawCommand.ts:229-232` 用法：`scene.IBL.bindGroup()`）。
   - `pipelineLayout.bindGroupLayouts = [g0, g1, g2, g3]`；`uniforms.push(...)` 按索引补齐 g0/g1/g2/g3。
   - `scene.IBL` 未就绪时跳过 group3（保持 3 groups），避免空 bindGroup 触发 validation error；步骤 5 完成 feature bit 门控消费后再固定 4 groups。
4. WGSL 声明（`deferRender.fs.wgsl`，本步只声明、不消费）：
   - `#includeFile "graphic/bindgroup3/bindgroup.wgsl"` 保留（步骤 5 用）；新增 `#includeFile` 引入 `st_materialParams` 与两个 storage 声明片段。
   - 本步可在 `fs()` 顶部仅取 `let materialId = u_entityMaterialId[entityID];`（验证取数链路），**不得**进入光照计算分支。

### 3.4 `lobePixel` slot 预算门禁

- 纯函数 `computeDeferLobePixelSlots(featureMaskLow, featureMaskHigh): number`，按 [lobePixel 扩展](../gbuffer/关于lobePixel的扩展理解.md) §4.1：
  specular 4 / clearcoat 4 / sheen 4 / anisotropy lite 2（frame 4–5）/ iridescence 纹理 2；transmission / volume 计 0（不进 GBuffer）。
- 门禁：本步只分配 `lobePixel0`（16 槽）。`slots ≤ 16` 通过；`slots > 16` → 返回 `{ ok:false, needLobePixel1:true }` 并使数据契约测试失败（提示满配需第二张 target，按 D3「满配才加 `lobePixel1`」另开变更）。
- 覆盖组合（单测枚举）：base only 0、clearcoat 4、sheen 4、specular+ior 4、cc+sheen 8、spec+cc+sheen 12、aniso+cc+sheen 14–15、spec+iri+aniso+cc+sheen 18–21（应触发超预算）。

### 3.5 WGSL 硬性流程定位

- 本步 WGSL 改动限于**结构体 / binding 声明与默认值写入**，无新 lobe 数学；方向（D1/D3/D4/D5）已由用户拍板冻结，本文 §3.1–§3.3 即为编码前的字段 / binding 契约确认载体。
- 步骤 5 引入真实 lobe BRDF / IBL 时，必须另走 GLSL 对照 + 用户明确确认（`../s2/WGSL编码硬性流程.md` 第 3 步）；本步不得提前写入光照逻辑。

---

## 4. 验证方案

### 4.1 分层与分工

| 层 | 手段 | 覆盖 | 产物 |
| --- | --- | --- | --- |
| L1 数据契约 | vitest 纯函数单测 | struct stride/偏移、slot 预算、映射表版本/换代/销毁计数 | 单元测试 |
| L2 GPU 资源 | browser test（`pushErrorScope` / `popErrorScope`） | target 数量与字节、lobePixel0 默认值读回、换代无 validation error、binding/layout 身份 | `*.browser.test.ts` |
| L3 **console 自检示例** | `npm run dev` 打开示例、看 console | §4.2 全部检查项，逐条 PASS/FAIL 输出到 console | `examples/deferRender/s5_step3_resource_probe.*` |
| L4 门禁与基线 | `npm run ci` | 113 项 e2e、既有 6 张 deferRender + 全部 forward 基线零漂移 | CI 全绿记录 |

> L3 是本步主验证手段：因为本步「不产像素变化」，截图无法区分「资源未建」与「建对了」，而 console 自检可精确断言资源数量 / 字节 / binding / 版本 / 预算。L4 只负责证明没有意外像素回归。

### 4.2 console 自检示例（主验证手段）

**文件**：`examples/deferRender/s5_step3_resource_probe.html` / `.ts`，入口追加到 `examples/deferRender/index.html`（参照 `defer_transmission_cameras` 模板）；从 `@we3d` 导入。打开页面（只渲染一帧小画布），**全部验证结果打印在浏览器 DevTools console**，不写 DOM、不截图、不生成基线。

#### 4.2.1 示例测试哪些功能（11 项，逐项可对照方案条款）

示例只测 **S5-3 新增的资源 / 数据契约**（不测 lobe 光照结果、不测像素画面——那是步骤 4/5/6 和 e2e 的事）。每项都对应上文一条实施契约：

| # | console 检查名 | 测试的功能 | 通过条件（判据） | 对应方案条款 / 源码 |
| --- | --- | --- | --- | --- |
| 01 | `limits` | WebGPU 每样本颜色附件字节上限的申请与 adapter 支持 | `required === 52 && adapter >= 52` | §3.1.3；`scene.ts:164,475-493` |
| 02 | `forward targets/bytes` | forward/defer GBuffer **targets 派生**：新增 `lobePixel0` 后 attachment 数/字节自动跟上 | `forwardTargets === 5 && forwardBytes === 52` | §3.1.1–2；`base.ts:280-288` |
| 03 | `MSAAinfo targets/bytes` | MSAAinfo RPD 的 targets 派生（无 color，含 lobePixel0） | `msaaInfoTargets === 4 && msaaInfoBytes === 44` | §3.1.1–2；`base.ts:290-298` |
| 04 | `lobePixel0 target` | `lobePixel0` GPUTexture 已创建、格式 `rgba32uint`、尺寸随相机、usage 可渲染可采样可拷贝 | `format === 'rgba32uint'` 且 `width/height > 0` 且 usage 含 `RENDER_ATTACHMENT/TEXTURE_BINDING/COPY_SRC` 位 | §3.1.1；`GBuffers.ts:178-221` |
| 05 | `lobePixel0 默认值为 0` | 几何 pass 对未启用 lobe 写**默认值 0**（退化路径，像素零变化的前提） | GPU 读回 `lobePixel0` 后非 0 的 u32 字数 `=== 0` | §3.1.4–5；`replace_*_gbuffer_output.fs.wgsl` |
| 06 | `material storage buffer` | material 参数 storage buffer 的**结构布局与容量**：stride 96B、buffer 字节数 = 容量 × stride、已注册材质 | `stride === 96 && bufferBytes === capacity*96 && registered >= 1` | §3.2.1 |
| 07 | `material mapping/version` | `entityID → materialInstanceId → materialId` **查表可用**，且 `updateMaterial` 后 **version 自增**（换代失效 bindGroup 的依据） | `lookupOk === true && versionAfterUpdate > version` | §3.2.2；D5 |
| 08 | `defer bindings/layout` | defer 全屏 pass 的**资源接线**：id=binding2、lobePixel=binding9、material storage=group2、IBL=group3 布局就位 | `groupCount>=3 && idBinding===2 && lobePixelBinding===9 && materialStorageGroup===2`（IBL 就绪时 groupCount===4） | §3.3；`DeferDrawCommandGenerator.ts:70-207` |
| 09 | `slot budget` | **lobePixel 槽位预算门禁**：常见组合 ≤16 槽通过、满配被正确标记为超预算（需 `lobePixel1`） | 每个组合 `slots <= 16` 或 `overBudget === true`，且满配项确实 `overBudget` | §3.4；lobePixel 扩展 §4 |
| 10 | `lobePixel0 换代重建` | GBuffer **换代 / resize** 后 `lobePixel0` 随新 RPD 重建（旧资源已 destroy） | `reInitGBuffer` 后诊断对象非空且 format 仍为 `rgba32uint` | §3.1.2；`GBuffers.ts:505-525` |
| 11 | `无 GPU validation error` | 以上全流程（建纹理 / pipeline / bindGroup / 渲染 / 换代）**无 WebGPU 校验错误** | `popErrorScope() === null` | §4.3；browser test 同判据 |

> 覆盖映射：01–05/10 = §3.1 GBuffer/RPD；06–07 = §3.2 映射与 storage buffer；08 = §3.3 binding/layout；09 = §3.4 预算门禁；11 = 全局资源合法性。**不覆盖**：lobe 数学与 parity（步骤 5/6）、像素画面（e2e 基线）。

为避免深层相对导入，本步新增一个最小公共诊断面 `scene.getDeferResourceDiagnostics()`（返回纯对象，见下；其中 `lookupOk` / `versionAfterUpdate` 由诊断方法做一次只读查表 + 一次 no-op update 探测得到，不改场景状态），按 [公共 API 约定](../../../../AGENTS.md) 加入 `src/we/index.ts` barrel 并刷新 `check:exports` 基线：

```
I_DeferResourceDiagnostics {
  requiredBytesPerSample: number;       // scene.webGPULimits.maxColorAttachmentBytesPerSample
  adapterBytesPerSample: number;        // device.limits.maxColorAttachmentBytesPerSample
  forwardTargets: number;               // getColorAttachmentTargetsOfForward().length
  forwardBytes: number;                 // 各 target format 字节和
  msaaInfoTargets: number;
  msaaInfoBytes: number;
  lobePixel0: { format: GPUTextureFormat; width; height; usage: number } | null;
  lobePixel0NonZeroWords: number;       // 读回后非 0 的 u32 字数，期望 0
  materialTable: {
    capacity; stride; bufferBytes; version; registered;
    lookupOk: boolean;                  // entityID → materialId 探测结果
    versionAfterUpdate: number;         // no-op update 后的 version
  };
  deferBindings: { groupCount; idBinding; lobePixelBinding; materialStorageGroup };
  slotBudget: { combo: string; slots: number; overBudget: boolean }[];
}
```

#### 4.2.2 console 输出规范

- 每条检查输出**一行**：`[S5-3] PASS|FAIL <检查名> — <实际观测值>`，`detail` 为实际值而非期望值，便于对照；失败时 detail 写成 `期望 X / 实际 Y`。
- 最后固定一行汇总：`[S5-3] SUMMARY <通过>/<总数> PASS · <失败> FAIL · forward 像素零漂移由 e2e 基线保证`。
- 检查名带两位编号（01–11），与 §4.2.1 表格一一对应，便于从输出反查测试项。
- 全部走 `console.log`；不使用 `console.table` / DOM `<output>`，避免输出格式漂移。

**示例逻辑**（`.ts` 骨架，编号与表格一致）：

```ts
import { initScene, PerspectiveCamera } from '@we3d';

const results: { name: string; ok: boolean }[] = [];
function check(name: string, ok: boolean, detail = '') {
    results.push({ name, ok });
    console.log(`[S5-3] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
const scene = await initScene({
    initConfig: { canvas: canvas.id, renderMode: 'deferRender', backgroudColor: [0, 0, 0, 1] },
});
await scene.add(new PerspectiveCamera({ fov: Math.PI / 3, aspect: 1, near: 0.1, far: 10, position: [0, 0, 3] }));
scene.device.pushErrorScope('validation');
try {
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.device.queue.onSubmittedWorkDone();

    const d = scene.getDeferResourceDiagnostics();
    check('01 limits', d.requiredBytesPerSample === 52 && d.adapterBytesPerSample >= 52,
        `required=${d.requiredBytesPerSample} adapter=${d.adapterBytesPerSample}`);
    check('02 forward targets/bytes', d.forwardTargets === 5 && d.forwardBytes === 52,
        `期望 5/52 / 实际 ${d.forwardTargets}/${d.forwardBytes}`);
    check('03 MSAAinfo targets/bytes', d.msaaInfoTargets === 4 && d.msaaInfoBytes === 44,
        `期望 4/44 / 实际 ${d.msaaInfoTargets}/${d.msaaInfoBytes}`);
    check('04 lobePixel0 target', d.lobePixel0?.format === 'rgba32uint'
        && (d.lobePixel0.width > 0) && (d.lobePixel0.usage & GPUTextureUsage.RENDER_ATTACHMENT) !== 0
        && (d.lobePixel0.usage & GPUTextureUsage.TEXTURE_BINDING) !== 0
        && (d.lobePixel0.usage & GPUTextureUsage.COPY_SRC) !== 0,
        JSON.stringify(d.lobePixel0));
    check('05 lobePixel0 默认值为 0', d.lobePixel0NonZeroWords === 0,
        `nonZero=${d.lobePixel0NonZeroWords}`);
    const m = d.materialTable;
    check('06 material storage buffer', m.stride === 96 && m.bufferBytes === m.capacity * 96 && m.registered >= 1,
        `capacity=${m.capacity} stride=${m.stride} bufferBytes=${m.bufferBytes} registered=${m.registered}`);
    check('07 material mapping/version', m.lookupOk && m.versionAfterUpdate > m.version,
        `lookupOk=${m.lookupOk} version ${m.version}→${m.versionAfterUpdate}`);
    const b = d.deferBindings;
    check('08 defer bindings/layout', b.groupCount >= 3 && b.idBinding === 2
        && b.lobePixelBinding === 9 && b.materialStorageGroup === 2,
        `groups=${b.groupCount} id=${b.idBinding} lobePixel=${b.lobePixelBinding} storage=g${b.materialStorageGroup}`);
    const full = d.slotBudget.find((s) => s.combo === 'full');
    check('09 slot budget', d.slotBudget.every((s) => s.slots <= 16 || s.overBudget) && !!full?.overBudget,
        d.slotBudget.map((s) => `${s.combo}:${s.slots}${s.overBudget ? '!' : ''}`).join(' '));

    await scene.cameraManager.GBufferManager.reInitGBuffer(scene.defaultCamera.UUID);
    const after = scene.getDeferResourceDiagnostics().lobePixel0;
    check('10 lobePixel0 换代重建', after?.format === 'rgba32uint', JSON.stringify(after));
} finally {
    const err = await scene.device.popErrorScope();
    check('11 无 GPU validation error', err === null, err?.message ?? 'null');
}
const failed = results.filter((r) => !r.ok);
console.log(`[S5-3] SUMMARY ${results.length - failed.length}/${results.length} PASS · ${failed.length} FAIL · forward 像素零漂移由 e2e 基线保证`);
```

#### 4.2.3 console 中显示什么（实现完成后，逐行）

```
[S5-3] PASS 01 limits — required=52 adapter=128
[S5-3] PASS 02 forward targets/bytes — 5/52
[S5-3] PASS 03 MSAAinfo targets/bytes — 4/44
[S5-3] PASS 04 lobePixel0 target — {"format":"rgba32uint","width":480,"height":360,"usage":8457}
[S5-3] PASS 05 lobePixel0 默认值为 0 — nonZero=0
[S5-3] PASS 06 material storage buffer — capacity=256 stride=96 bufferBytes=24576 registered=1
[S5-3] PASS 07 material mapping/version — lookupOk=true version 1→2
[S5-3] PASS 08 defer bindings/layout — groups=4 id=2 lobePixel=9 storage=g2
[S5-3] PASS 09 slot budget — base:0 cc:4 sheen:4 spec+ior:4 cc+sheen:8 spec+cc+sheen:12 aniso+cc+sheen:15 full:21!
[S5-3] PASS 10 lobePixel0 换代重建 — {"format":"rgba32uint","width":480,"height":360,"usage":...}
[S5-3] PASS 11 无 GPU validation error — null
[S5-3] SUMMARY 11/11 PASS · 0 FAIL · forward 像素零漂移由 e2e 基线保证
```

每行含义（`!` 表示该项被门禁标记为超预算，属**预期正确行为**）：

| 行 | 显示内容解读 |
| --- | --- |
| 01 | 引擎申请 52B/样本，适配器上限 128B → 申请可通过；若 adapter < 52 会 FAIL 并在 detail 显示实际值 |
| 02 | forward/defer GBuffer 现在是 5 个颜色附件、合计 52 字节（color8+id4+normal8+pbr16+lobePixel16） |
| 03 | MSAAinfo 是 4 个附件、44 字节（无 color） |
| 04 | `lobePixel0` 纹理真实存在、格式 uint、尺寸 480×360、usage 三位齐全 |
| 05 | 整张 `lobePixel0` 读回全 0 → 步骤 3 未写派生量、退化路径生效，像素零变化成立 |
| 06 | material 表 stride=96B，256 槽共 24576B，已注册 1 个材质 |
| 07 | 查表成功；一次 no-op update 把 version 从 1 推到 2 → 换代失效机制工作 |
| 08 | defer 管线接线正确：4 个 bind group（IBL 已就绪），id/lobePixel/storage 三个索引符合契约 |
| 09 | 8 个 lobe 组合的槽位数与门禁结果；常见组合全 ≤16，满配 21 槽被标 `!`（需 `lobePixel1`，本步不提供） |
| 10 | `reInitGBuffer` 后 `lobePixel0` 以同格式重建 → 换代/resize 不丢资源 |
| 11 | `popErrorScope()` 返回 null → 全流程无 WebGPU validation error |
| SUMMARY | 11 项全过；forward 像素零漂移不由本示例断言，交由 e2e 基线（见 §4.4） |

**实现前的对照输出**（步骤 3 未落地时打开同一示例，用于证明示例确实在测这些功能）：

```
[S5-3] FAIL 01 limits — required=36 adapter=128
[S5-3] FAIL 02 forward targets/bytes — 期望 5/52 / 实际 4/36
[S5-3] FAIL 03 MSAAinfo targets/bytes — 期望 4/44 / 实际 3/28
[S5-3] FAIL 04 lobePixel0 target — null
[S5-3] FAIL 05 lobePixel0 默认值为 0 — 无 lobePixel0，跳过读回
[S5-3] FAIL 06 material storage buffer — capacity=0 stride=0 bufferBytes=0 registered=0
[S5-3] FAIL 07 material mapping/version — lookupOk=false version 0→0
[S5-3] FAIL 08 defer bindings/layout — groups=2 id=undefined lobePixel=undefined storage=none
[S5-3] FAIL 09 slot budget — 无 material table，无法计算
[S5-3] FAIL 10 lobePixel0 换代重建 — null
[S5-3] PASS 11 无 GPU validation error — null
[S5-3] SUMMARY 1/11 PASS · 10 FAIL · forward 像素零漂移由 e2e 基线保证
```

> 前 → 后对照的意义：10 项 FAIL 恰好是步骤 3 的 10 条新增契约，全部转 PASS 即宣告资源与 RPD 骨架收口；第 11 项在前后都应 PASS，用于排除「示例本身引发 GPU 错误」的假阴性。示例只做资源自检，**不截图、不生成基线**，因此不触发 `AGENTS.md` §三.5 的 gltfPbr 人工复核门槛。

### 4.3 browser test（GPU 佐证）

新增 `src/we/core/gbuffers/deferResources.browser.test.ts`，模板取自 `DeferDrawCommandGenerator.browser.test.ts`（S5-2）与 `gbufferEncoding.browser.test.ts`（S5-1）：

- `pushErrorScope('validation')` + `try/finally` + `popErrorScope().message === undefined` 包裹全程；canvas 创建/移除；
- 断言：`getColorAttachmentTargetsOfForward().length === 5`、`getColorAttachmentTargetsOfMSAAinfo().length === 4`；`GBuffer[uuid]` 含 `lobePixel0` 纹理，format/size/usage 正确；
- GPU 读回 `lobePixel0` all-zero（copyTextureToBuffer，参照 `defer_transmission_cameras.ts:24-40` 的 `readBuffer`）；
- `dcg.clear(); dcg.add(uuid)` 后断言 `dcArray[uuid]` 的 `BaseDrawCommand` pipeline layout groups 数、bindGroup 的 lobePixel/id storage 资源身份指向本相机 GBuffer 与本表 buffer（参照 S5-2 browser test 的 `CopyCommandT2T` 身份断言写法）；
- `reInitGBuffer` 后旧纹理已 `destroy`、新纹理入 RPD；`materialTable.updateMaterial` 后 version 自增并触发 group2 重建。
- L1 vitest：slot 预算 8 组合、struct stride=96、映射版本/换代/销毁计数，纯函数无需 GPU。

### 4.4 门禁与基线纪律

- `npm run ci`（含真实 GPU e2e）全绿；`git diff -- tests/e2e/baseline/` 为空 → 像素零漂移成立。
- 新增示例入口后跑 `npm run examples:generate` 刷新 `examples/files.json`；本步不新增 e2e 用例，无需 `npm run e2e-index`。
- 新增公共 API 后 `npm run check:exports` 通过；`src/we` 改动提交前 `npm run ci`（`AGENTS.md` §三.1）。
- 源码改动涉及 shader 结构，遵循 §3.5 WGSL 硬性流程；本步不建/不改任何 GPU 基线，故无人工复核门槛。

---

## 5. 验证矩阵与退出判据

| 项 | 判据 |
| --- | --- |
| GBuffer targets | forward 5 目标/52B，MSAAinfo 4 目标/44B；`lobePixel0` format `rgba32uint`、size 随相机、usage 含 RENDER_ATTACHMENT/TEXTURE_BINDING/COPY_SRC |
| limits | `requiredBytesPerSample = 52` 且 adapter 支持（启动日志确认），无 device 创建失败 |
| lobePixel0 默认值 | 读回全 0；forward/defer/MSAA 三模式 pipeline 创建与绘制无 validation error |
| material table | stride 96B；`entityID → materialInstanceId → materialId` 查通；version 随 update 自增；换代重建并 destroy 旧 buffer；bindGroup 按 version 失效 |
| defer bindings / layout | id=binding2、lobePixel=binding9、storage=group2、IBL=group3；pipeline layout groups 数符合 `scene.IBL` 就绪状态 |
| slot 预算 | 常见组合 ≤16 通过；满配 18–21 触发超预算门禁（数据契约测试失败为预期） |
| console 自检 | §4.2 示例 `SUMMARY` 全 PASS，FAIL=0；实现前 FAIL 项实现后转 PASS |
| 像素零漂移 | `npm run ci` 全绿；`git diff -- tests/e2e/baseline/` 为空（既有 6 张 deferRender + 全部 forward） |
| 门禁 | lint / format:check / check:quality / typecheck / test:run / test:browser / check:exports / build:lib 全绿；`examples:generate` 已刷新 |

---

## 6. 风险与边界

- **52B > 规范默认 32**：adapter 若不支持 52 会在 `scene.ts:477` 抛错。现有实现已按 `webGPULimits` 申请，实测通常 ≥128；若真机不支持，退路是把 `lobePixel0` 降为 `rgba16float`(8B，forward 44B) 或暂缓该 attachment，并重新评审 D3 精度登记——不得静默跳过校验。
- **68B 口径统一**：工作方案 §2 注记「B+ 无 68B 阻塞」指常见档；本步 52B 已需实测，68B 只在 `lobePixel1` 满配时出现，另行登记，不在本步混谈。
- **binding 复用**：binding 2 原为注释保留位，须确认 `system.wgsl` / `structOfCamera.wgsl` 未占用 group1 binding2；group2 为 defer shader 空闲 group（material FS 的 group2 属几何 pass，不同 pipeline，不冲突）。
- **group3 / IBL 就绪态**：`scene.IBL` 可能未初始化；本步 layout 按就绪态分支，避免空 bindGroup validation error；步骤 5 再固定 4 groups + feature bit 门控。
- **entityID 复用**：拾取 id 在实体销毁后可能复用，映射表换代时须清旧项，避免查到过期 materialId（与 `transmissionBackdropVersion` 失效同理）。
- **默认值写入遗漏**：`lobePixel0` 默认值必须同时进 `replace_gbuffer_output.fs.wgsl` 与 `replace_MSAAinfo_gbuffer_output.fs.wgsl`，漏一处会导致 MSAA 模式 pipeline target 数不匹配 → validation error。
- **共享纯函数**：`gltfPbrLight()` 与 `lobe_*.wgsl` 本步不改动；公共库收敛留给步骤 5，避免两步交叉冲突。
- **命名合规**：新增符号按 `E_/I_/IV_/V_/T_/WGSL_` 与 `Manager` 后缀约定（`ts-naming-convention.md`），private 字段不加下划线；不引入新的无前缀 interface/enum。

---

## 7. 交付物清单

1. 本文（步骤 3 执行方案）；
2. `src/we/core/gbuffers/base.ts`、`src/we/core/scene/scene.ts`、`src/we/core/shaders/gbuffers/*`、`src/we/core/camera/DeferDrawCommandGenerator.ts`、`src/we/core/shaders/defer/deferRender.fs.wgsl` 的改动；
3. 新增 `src/we/core/gbuffers/deferMaterialTable.ts`、slot 预算纯函数与 WGSL 声明片段；
4. `scene.getDeferResourceDiagnostics()` 公共 API + `src/we/index.ts` barrel + `check:exports` 基线刷新；
5. L1 vitest + L2 `deferResources.browser.test.ts` + L3 console 自检示例（含 `index.html` 入口、`examples:generate`）；
6. `npm run ci` 全绿记录、`git diff -- tests/e2e/baseline/` 为空的证明；
7. GBuffer 方案 D-06 / D-11 / D-15 状态回填（本步完成资源与 RPD 骨架，D-15 全量 parity 待步骤 5/6）。
