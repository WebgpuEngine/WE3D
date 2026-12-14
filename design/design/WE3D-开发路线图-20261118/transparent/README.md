# gltfPbr 透明 / 透射方案（唯一入口）

> **状态**：S4 透明独立补齐的主题方案（S4 已于 2026-12-14 收口，见 `../s4-transparent/README.md`）；2026-12-07 改为对齐 O3 `glTF-Sample-Renderer` 的「单次共享透射背景」路线（删除逐物体 copy / pass 切分设定），该路线已随 S2/S3 全部落地。
> **本文件已合并**：此前三路径、透射链路、架构增补、缺陷补充中所有透明、透射、volume 相关文档。旧分散文件已删除，**任何引用请只指向本文件**。
> **关联**：`../s2/S2-工作方案.md`、`../s3-clustered-forward/README.md`、`../s4-transparent/README.md`、`../s5-deferRender/README.md`、`../gbuffer/README.md`（S5 defer 兼容投影）、`../s1/rfc-04-extensions-and-alpha.md` §5、`./abuffer-oit-plan.md`、`./关于glTF-Sample-Renderer的transmission与BLEND扩展理解.md`、`./WE3D透明渲染极简建议草案.md`、`./WE3D(0.03)透明与不透明渲染的判断与实现.md`（当前源码快照）。
> **阅读顺序**：路线图总 README → S2 工作方案 → S3 Clustered Forward → 本文件 / S4 README → S5 defer 兼容 README → GBuffer 方案。

---

## 0. 范围与阶段口径

- 本文件管 **alpha 透明（coverage）** 与 **物理透明（BTDF / transmission / ior / volume）**；不透明 GBuffer 与 defer lobe 兼容投影由 `../gbuffer/README.md` 管。
- S2：先在 forward 路径冻结全 lobe 语义与三路径表，并作为后续路径的语义基准。
- S3：Clustered Forward 主路径；提供稳定、正确且可度量的不透明背景。
- S4：三路径、共享 snapshot、transmission / ior 透明语义 / volume 已随 S2 T1/T2 + P-06/07/08 与 S3-5 落地，人工复核与局部 GPU 基线完成，阶段已收口（见 `../s4-transparent/README.md`）。
- S5：defer 兼容补齐只改变背景来源——defer 开启时 transparent 开始时 `gbuffers.color` 已是 defer 合成后的不透明结果；共享 backdrop 的 copy 时机仍在 transparent 之前，须复核 H7。

---

## 1. 三条路径定义（冻结分类口径）

P-06 实现后的部件通道、深度策略和对后续 mesh 的影响见 [P-06 渲染通道与深度行为记录](P-06-渲染通道与深度行为记录.md)。

| 路径 | 判定条件 | pass / attachment | blend / depth | 排序 | 背景来源 | defer 行为 |
| --- | --- | --- | --- | --- | --- | --- |
| **A 不透明** | `alphaMode=OPAQUE` / `MASK`，且透射 factor 为 0 或缺席 | `forward` / `defer` GBuffer pass，`[color,id,normal,pbr]` 4 target | 无 blend；depth write **on**；MASK 先 discard | 不需要 | — | GBuffer 写几何，全屏 pass 做光照 |
| **B alpha 透明（coverage）** | `alphaMode=BLEND`，无透射 | `transparent` pass，只写 `color` 1 target | 直 alpha over；depth write **off** | 与 C 共队列，按距离远→近 | 不采样背景 | 永远 forward 叠加，不进 GBuffer |
| **C 物理透明（BTDF）** | `transmissionFactor > 0`（含 `ior` eta / `volume` 衰减） | 同一个 `transparent` pass，颜色 target 为 `color` | OPAQUE/MASK 保留片元 depth write **on**，coverage=1；BLEND depth write **off**，按 coverage 混合 | 与 B 共队列，同一距离序 | **transparent 前一次性 copy 的共享 snapshot**（defer 合成后的 color，所有 C 物体共用） | 永远 forward 着色；背景取共享 snapshot |

**语义边界**（沿用 `rfc-04 §5.1:209`）：`alphaMode` 只描述 alpha coverage，`KHR_materials_transmission` 是光学透射，**不复用 `BLEND` 表达**；但二者在渲染通道层面共用 `RC[transparent]` 与同一距离排序，不新增 pass 类别、不引入 A-Buffer。

`rfc-04 §5.3` 原表只有 `OPAQUE/MASK` 与 `BLEND` 两列，物理透明列缺失；按上述三路径表补列，属 S1 冻结后修订，按 `f2-review-record.md` §4 第 3 条登记。

---

## 2. 官方参考实现与现状代码复核

### 2.1 O3 参考实现（`glTF-Sample-Renderer`，1.1.0 与 main 同构）

一手来源：本地 O3 1.1.0 `d:/tools/tom/gltf/glTF-Sample-Renderer/glTF-Sample-Renderer-1.1.0/source/Renderer/`；线上 main `source/Renderer/renderer.js` 结构一致。

1. **条件触发一次 backdrop prepass**：只要 `transmissionDrawables.length > 0`，把环境 + 全部不透明 + 全部 alpha BLEND 画进 `opaqueFramebufferMSAA`，blit 到 `opaqueRenderTexture` 后 `generateMipmap`（`renderer.js:304-337`）。这张纹理就是全体透射物体共享的「透射背景」。
2. **主 pass 一次画完**：画布上再画环境 + 不透明；`transmissionDrawables` 按深度排序后在一个循环里逐个绘制，全部传入**同一张** `opaqueRenderTexture`（`renderer.js:339-371`；uniform 绑定见 `renderer.js:619-625`）；最后画 alpha BLEND。main 增加了主 FBO + tonemap 与可选 scatter pass，但透射仍共用同一张 backdrop，pass 数不随透射物体数量增长。
3. **shader 侧屏幕空间折射**：`getIBLVolumeRefraction()`（`ibl.glsl:70-120`）由 ior / thickness 求折射出射点，投影到 NDC→UV，用 `textureLod(u_TransmissionFramebufferSampler, uv, lod)` 采样 backdrop；lod 由 `applyIorToRoughness(roughness, ior)` 与 framebuffer 宽度决定（`ibl.glsl:58-65`），粗糙透射用 mip 模糊近似；最后叠加 volume attenuation 与 GGX specular。
4. **成本**：有透射时固定「1 次额外场景绘制 + 1 次 blit + 1 次 mipmap」，与透射物体数量无关。

### 2.2 O3 的取舍（WE3D 随之接受）

| 取舍 | 说明 |
| --- | --- |
| 共享 backdrop | 所有透射物体采样同一张快照；彼此不出现在对方的折射背景里，不追求逐物体正确。 |
| 屏幕空间近似 | 折射出屏后只能取边界 / 环境近似；不是多 bounce 或光线追踪。 |
| 粗糙度用 mip LOD | 单次 `textureLod` 模糊近似粗糙透射，不做多点采样。 |
| alpha BLEND 位置 | 官方 prepass 与 main 都画 alpha BLEND；顺序仍是近似，不引入 A-Buffer / OIT。 |
| 固定帧成本 | 代价与透射物体数无关，换取可预测的帧预算。 |

### 2.3 WE3D 现状代码复核

| 事实 | 证据 |
| --- | --- |
| 共通道已成立 | `GltfPBRMaterial.ts:204-212`：`hasTransmission \|\| alphaMode==='BLEND'` → `transparentMode='blend'`；`:223` 置 `needDualPassOfTransmission` |
| 单一队列 / 单一 pass | `renderManager.ts:52,130-132,234-247,496-555`：`RC[transparent]`、一次 `beginRenderPass`、`:520` 按距离排序、`:553` `end()` |
| 排序粒度是 DC × instance | `renderManagerTypes.ts:37-42,58-61`；`entityManager.ts:115-145`；距离来自 `entityBundleMaterial.ts:600-602` |
| 透明 pass 的 color attachment 就是 `gbuffers['color']` 本身 | `GBuffers.ts:218-232`：`view: gbuffers['color']`、`loadOp:'load'`；`cameraManager.ts:358-360` 取 `blendRPD` |
| 纹理 usage 已具备 | `base.ts:73-81`：`RENDER_ATTACHMENT \| COPY_SRC \| COPY_DST \| TEXTURE_BINDING`（问题不在 usage） |
| 背景目前是静态贴图占位 | `GltfPBRMaterial.ts:50-54,686-691` binding12/13 = `scene.transmissionBackground ?? baseColor`；唯一注入者是 `examples/gltfPbr/extensions/ext_helper.ts:78-87` 棋盘格；`gltfPBR.fs.wgsl:647-668` 采样 |
| 现有 copy 全在 pass 外 | `copyCommandT2T.ts:22-25`；`renderManager.ts:577-578,614-615`；`toneMappingCommand.ts:178-184`、`DeferDrawCommandGenerator.ts:256-262`、`atmosphere/renderBase.ts:84-93`、`sceneSurface.ts:28-33` |
| 单一 transparent pass 已满足共享 backdrop 路线 | `renderPassName.ts` 无 `beforeTransparent` / `afterTransparent`；不需要为透射物体切 pass（`beforeDeferRender` 等仍为 todo） |

**结论**：共用一个通道 + 按距离排序**无需改队列结构**；缺口只在「物理透明所需的真实背景」——当前是 shader 内 mix + 静态贴图占位，且没有 forward/defer→transparent 之间的一次共享 color copy。按 §2.1 / §2.2 对齐 O3 路线即可，不需要逐物体快照。

---

## 3. 用户决策（冻结 U1–U4）

| # | 决策 |
| --- | --- |
| U1 | alpha 透明与物理透明共用 `RC[transparent]`，按距离远→近排序；**不考虑 A-Buffer** |
| U2 | **transparent pass 前一次性 copy** GBuffer color 主输出到共享 snapshot，全部物理透明物体共用；对齐 §2.1 的 O3 路线 |
| U3 | 背景必须是真实不透明场景（defer 合成后的 color），不得用静态贴图冒充；接受 §2.2 的共享快照取舍 |
| U4 | 透明需独立设计、独立方案；不塞进 S2 工作方案正文 |

U2 / U3 使 pass 数与物理透明物体数量无关：每帧只 copy 一次、所有 C 物体采样同一张 snapshot；代价是 C 物体之间不互相折射。

---

## 4. 硬约束 H1–H8

| # | 约束 | 依据 / 后果 |
| --- | --- | --- |
| H1 | **WebGPU render pass 内禁止 `copyTextureToTexture`** | `copyCommandT2T.ts:22-25`；一次性 copy 放在 transparent pass 之前，不在 pass 内 |
| H2 | 同一 pass 内 `gbuffers['color']` 既作 color attachment 又被采样属 usage 冲突 | copy 目标必须是独立 snapshot 纹理（`COPY_DST \| TEXTURE_BINDING`） |
| H3 | snapshot 只需 1 张：同帧先写后采样，不重叠 | 单相机每帧一次 copy；多相机按相机粒度各持一张，不再逐物体 ping-pong |
| H4 | transparent 保持单次 `beginRenderPass` / `end()`，`loadOp='load'` | `autoChangeRPDloadOP` 只调用一次，不重复 stamp；无 pass 切分 |
| H5 | 排序粒度保持 DC × instance | 与 B 共队列按距离排序；不再为 copy 按 entity 分组 |
| H6 | 透射材质 bind group 按相机缓存 | 同相机共用固定 snapshot view，跨相机用 UUID 区分，换代时失效 |
| H7 | defer 开启时 copy 源应是 **defer 合成之后**的 color | ✅ 基础回写已由 S5 步骤 2（2026-12-14）覆盖所有 defer 相机：`DeferDrawCommandGenerator.add()` 为每台相机生成 `finalRender.color → gbuffers.color` copy，发生在 transparent 之前；非默认相机快照可用由 3 e2e + browser test 验证。完整 parity 待 S5 步骤 5/6 |
| H8 | 新增 gltfPbr e2e 用例 / GPU 基线有人工复核门槛 | `AGENTS.md` §三.5；增删后 `npm run e2e-index` |

**成本登记**：有物理透射 draw 的相机每帧 **1 次全屏 color copy + 逐级生成 mip**，每相机共享 1 张快照；transparent 不切分 render pass。

---

## 5. 目标帧结构

```text
shadowmapOpaque ─> forward（路径 A：不透明，写 4 target）
                ─> [defer 全屏光照 + copy 回 gbuffers.color]（S5 defer 兼容路径，仅 defer 开启时）
                ─> afterDeferRender
                ─> CopyCommandT2T(gbuffers.color → transmissionBackdrop)  ← 每帧一次
                ─> transparent（单一 begin/end；B/C 共队列按距离排序）
                     ├─ 路径 B：alpha over
                     └─ 路径 C：采样共享 transmissionBackdrop（屏幕空间折射 / mip 模糊 / volume 衰减）
                ─> toneMapping ─> postprocess ─> submit
```

- `rpd` 复用 `blendRPD`（只 1 个 color target），不切分 pass，attachment 构成不变。
- `u_transmissionBackground` 改为绑定当前相机的共享快照，并使用显式 mip 和相机级可用标志。具体契约见 §6.1。
- 与 O3 的结构差异：O3 用独立离屏 FBO 重绘环境 + 不透明 + alpha BLEND；WE3D 复用 GBuffer / defer 结果一次 copy。alpha BLEND 仍与 C 共队列、不进 backdrop，该项偏差按 §2.2 接受。
- 路径 A 的 forward / forward+ 不透明结果由 S2/S3 提供；defer 全屏兼容光照由 S5 负责。本方案只依赖「transparent 开始时 `gbuffers.color` 已是正确不透明结果」。

---

## 6. 实施步骤 T1–T5

T1/T2 的资源描述、帧内命令顺序和验收条件见 [T1/T2 透射背景快照落地方案](T1-T2-transmission-backdrop.md)。

| 步 | 内容 | 落点 | 退出判据 |
| --- | --- | --- | --- |
| T1 | 共享 snapshot 资源：1 张，格式对齐 `V_weLinearFormat`，`COPY_DST \| TEXTURE_BINDING` | `GBuffers.ts:182-191`、`base.ts` | 尺寸随相机 surface 变化正确重建；同帧只执行一次 mip 0 copy，每个有效透射片元采样一次 |
| T2 | copy 插入点：defer 合成后、transparent pass 前，一次 `CopyCommandT2T` | `renderManager.ts:496-555`、`copyCommandT2T.ts` | transparent pass 外完成；`loadOp='load'`；90 张既有基线零漂移 |
| T3 | binding12/13 按相机绑定并缓存共享 snapshot view | `GltfPBRMaterial.ts:686-691` | 无 `No bind group set` / validation error；所有 C 物体采样同一张 |
| T4 | shader 门控与屏幕空间折射 | `gltfPBR.fs.wgsl:647-668`、`GltfPBRMaterial.ts:204-223` | 去掉静态贴图 mix；按 §2.1 的 ior/thickness 投影取 UV、roughness→LOD、volume 衰减；相机转动背景同步 |
| T5 | 互斥 / 组合语义 + 用例与基线 | `rfc-04 §3.2`、`e2e-cases/gltfPbr/` | `transmission × BLEND` 有判据；CompareIor / CompareTransmission / CompareVolume + alpha 混排用例；先人工复核 examples 后局部出基线 |

**归属**：T1–T2 是 P-06 / P-07 / P-08 的**前置项**，须在 P-06 开工前完成；T3–T5 随 P-06/07/08 落地。

---

## 6.1 WE3D 物理透射背景落地

### 渲染顺序与源纹理

普通 alpha 在固定功能 blend 阶段使用当前片元对应的 destination。物理透射的 shader 需要主动读取背景，支持投影坐标、粗糙度 mip 和后续体积折射。现在的 `blendRPD` 将相机的 `forward.GBuffer.color` 作为写入附件。同一 pass 里用它做采样会发生 WebGPU usage 冲突，因此新增一张独立的透射快照，源仍是这一张 GBuffer color。 [GBuffers.ts](../../../../src/we/core/gbuffers/GBuffers.ts#L218)

```text
RenderManager.render()
  forward → MSAA color resolve（如开启）→ defer → afterDeferRender
  renderTransParentDC()
    遍历相机 UUID
      确认单采样颜色和深度在本帧有效
      有透射 draw 时：color → snapshot mip 0 → 逐级生成 mip
      beginRenderPass(blendRPD，color/depth load)
      按现有距离排序绘制 alpha 和 transmission
      end()
  toneMapping → postprocess → 提交同一 command encoder
```

- **精确插入点**。在 `renderTransParentDC()` 的相机循环内，透明列表非空后、`beginRenderPass` 前编码。扫描该相机的透明 draw，由 gltfPbr 材质明确暴露是否需要透射背景，例如材质已经就绪且 `transmissionFactor>0`。纯 alpha 相机本帧为 **0 次 copy、0 个 mip pass**。同一相机的任意数量透射 draw **共用 1 次 copy**。场景中的环境只有实际写入相机颜色才会出现在快照里，单独存在的 IBL 立方体负责材质表面照明与镜面反射。 [renderManager.ts](../../../../src/we/core/scene/renderManager.ts#L333) · [透明相机循环](../../../../src/we/core/scene/renderManager.ts#L496)
- **各入口的源**。`cameraManager.getGBufferTextureByUUID(uuid, E_GBufferNames.color)` 返回单采样 `forward.GBuffer.color`，已经带 `COPY_SRC`。forward 直接取得该结果，MSAA 取得 resolve 目的纹理，defer 取得全屏合成后写回的结果。当前 defer 回写只在默认相机的分支建立。P-06 对 forward/MSAA 和已确认合成回写的 defer 相机接入透射。其他 defer 相机须先在 S5 补齐各自回写，再纳入支持矩阵。 [color 定义](../../../../src/we/core/gbuffers/base.ts#L73) · [MSAA resolve](../../../../src/we/core/scene/renderManager.ts#L454) · [defer 写回](../../../../src/we/core/camera/DeferDrawCommandGenerator.ts#L255)
- **清屏和深度**。`renderForwaredDC()` 会跳过空队列。`autoChangeRPDloadOP()` 按通道计次，初次调用会将附件设置为 `clear`。透射分支需依据同帧同相机的实际写入状态区分颜色和深度。有效附件直接 `load`。只有透明物体、或者缺少本帧附件写入时，在 copy 前以设备现有的背景色和深度清除值初始化缺少的附件，再让透明 pass 加载。缺失 defer 合成的相机走下文的无背景回退。glTF 的 OPAQUE 透射片元和通过 MASK 阈值的透射片元执行深度测试并写深度。alpha BLEND 沿用普通透明深度状态。 [空队列跳过](../../../../src/we/core/scene/renderManager.ts#L400) · [loadOp 管理](../../../../src/we/core/scene/renderManager.ts#L622) · [相机清除值](../../../../src/we/core/gbuffers/GBuffers.ts#L146)

### 快照纹理、mip 和生命周期

| 项目 | 实施细节 |
| --- | --- |
| 资源所有权 | 相机 UUID 对应的 GBuffer 记录持有可选快照，首个实际透射 draw 出现时分配。同相机跨帧复用。尺寸、格式或源 GBuffer 更换时重建并更新资源版本。相机销毁或 GBuffer 重建时，释放快照，失效引用该 view 的 bind group 缓存。帧内有效标记从空开始，由同一 encoder 的 copy 和 mip 编码标记就绪。 |
| 纹理描述 | 2D、单采样、单层。大小及格式读取源纹理实际 `width/height/format`，当前颜色为线性 `rgba16float`。用途为 `COPY_DST`、`TEXTURE_BINDING`、`RENDER_ATTACHMENT`。mip 数为 `1+floor(log2(max(width,height)))`。正式 shader 使用全 mip view，快照 alpha 通道可原样复制，BTDF 只读 RGB。 |
| Copy | 主 encoder 的 pass 外调用 `CopyCommandT2T.copy(commandEncoder)`，将源 mip 0 整张复制到目的 mip 0。复制尺寸取相机实际附件，覆盖独立相机尺寸、奇数尺寸和单像素附件。 |
| Mip | 把现有 mip helper 中的逐级绘制逻辑提取为可接收外部 encoder 的内部实现。旧贴图入口保留自己的提交方式。按设备和目标格式缓存 mip pipeline。每一级用前一级的单 mip view 采样，当前级的单 mip view 作颜色附件，绘制结束后才开始下一级。复用资源版本下的 view 和 bind group，避免每帧重复创建。 |
| 预算 | 1920×1080 的 `rgba16float` 快照 mip 0 约 15.82 MiB，全链约 21.09 MiB。每台有透射 draw 的相机每帧复制 mip 0 一次，另编码 `mipLevelCount-1` 个下采样 pass。成本随相机数量和尺寸增长。 |

现有 `BaseTexture.generateMips()` 会新建 encoder 并立即 `queue.submit()`，直接调用会排在尚未提交的当前帧 copy 前。帧内路径必须按上表把所有操作编入同一个 encoder。 [CopyCommandT2T](../../../../src/we/core/command/copyCommandT2T.ts#L22) · [现有 mip helper](../../../../src/we/core/texture/baseTexture.ts#L206) · [GBuffer 销毁与重建](../../../../src/we/core/gbuffers/GBuffers.ts#L310)

### 材质绑定与采样

1. `DrawCommand.doDraw()` 已把相机 `mergeID` 传给材质 `getBindGroup()`，但 `BaseMaterial` 的 TT 路径转入普通 forward bind group 时丢掉了 UUID。为有透射能力的 `GltfPBRMaterial` TT 路径接住该 UUID。其余材质继续复用现有路径。透射 TT 的 group(2) 按材质、相机与视图版本缓存。uniform 指针重建、动态材质资源变化和快照 view 换代时失效。同视图下的新一帧像素通过 GPU copy 更新，缓存仍可复用。 [DrawCommand.ts](../../../../src/we/core/command/DrawCommand.ts#L195) · [BaseMaterial.ts](../../../../src/we/core/material/baseMaterial.ts#L602)
2. binding 12 提供线性 2D 快照 view，binding 13 使用独立的 filtering sampler，min/mag/mipmap 均为 linear，U/V 为 clamp-to-edge。三处从同一材质布局生成声明、layout entries 和 bind group entries。透射 TT 额外在动态扩展纹理 binding 之后预留一个小 uniform binding，提供当帧快照可用标志和相机 viewport 的像素 `x/y/width/height`。尺寸和 mip 数直接从纹理获取。现有 `pbr.transmission.y` 与静态背景注入一同退场，避免同一材质跨相机读取一个全局可用标志。 [GltfPBRMaterial.ts](../../../../src/we/core/material/gltfPbr/GltfPBRMaterial.ts#L652)
3. 仅在快照已就绪且有效透射强度大于 0 时采样。薄面直接以片元像素位置除以快照尺寸取得 UV。正厚度用 VP 投影出射点，经 WebGPU Y 映射到相机 viewport，再归一化到整张快照。出射点无效时回到片元坐标，越过 viewport 时钳制到其边缘。纹理以 `textureSampleLevel` 读取，粗糙度决定 LOD。屏幕辐射按 [P-06 §2](../s2/plans/P-06-transmission.md#2-原理与数据流) 进入介电合成，shader 最后按 alphaMode 输出 coverage。
4. 无背景时使用格式相容的占位 view 和可用标志 0，环境分支保留已有环境光照，直接光 BTDF 仍可独立求值，确保不会采到上帧或其他相机的画面。普通 alpha 与透射同 pass，但透射只读取不透明快照。透明物体之间的遮挡继续依赖既有距离排序，背景采样的目标范围为同一相机的不透明场景。

### 联调验收

- T1/T2 先核对实际 GPU 命令序。无透射相机无 copy。有透射相机恰好一份 copy，且顺序为本帧颜色写入、copy、mip、transparent。T3 用两台相机共享同一个透射材质验证不同的视图和背景，覆盖 resize、FixedSize、非全屏 viewport、仅透射物体以及开启/关闭 MSAA。已完成颜色回写的 defer 相机单独验证。
- T4 用 `CompareTransmission` 或在背景放置可移动的不透明物体验证。右球在同一帧读取新位置，光滑区域棋格对齐，粗糙区域选用模糊 mip，反光和发光仍可见。另用不透明几何挡在玻璃前检验透明 pass 加载了正确深度。
- 只含普通 alpha 的现有用例验证 GPU 基线。P-06 新 e2e 用例及局部 GPU 基线等对应 example 获用户人工复核通过后再创建。

---

## 7. 历史裁定（P-06 实施以 §6.1 和 P-06 方案中的覆盖率、连续透射契约为准）

### 7.1 三个反馈的根因（已核实，均非 P-02 ior 回归）

| 反馈 | 根因 | 归属 |
| --- | --- | --- |
| 相机一动背景变、球内还是棋盘格 | 折射采样 `scene.transmissionBackground` 静态贴图，不是 framebuffer | P-07 D4 |
| 无纹理（看不到 logo） | `transmissionTexture` 读出后材料层从未消费；`mix` 又用 baseColor 覆盖 | P-07 D4 |
| 无 IBL 反射 | IBL 在 `gltfPbrLight()` 算好，随后透射 `mix` 覆盖 | P-07 D4 |

### 7.2 沿用裁定

| 编号 | 裁定 | 新版口径 |
| --- | --- | --- |
| D1 | 接受新增 copy，真实不透明场景作折射源（否决的是静态贴图冒充，不是帧缓冲复制） | 对齐 U2：transparent 前一次共享 backdrop copy |
| D2 | 透明 shader 内一次性输出：先透射 → 再加 IBL → 输出 `vec4f(transmitted+ibl, alpha)`，走现有 `one/one-minus-src-alpha` | 保留，不新增 overlay pass |
| D3 | 早期采用 `if (t >= threshold)` 硬切 | P-06 方案按线性透射强度连续混合，计划在快照就绪后移除硬切与额外 forward draw |
| D4 | 归属本期，落入 P-07（带动 P-08 volume） | 按 12-04 重排改记为 **P-06 / P-07 / P-08** |

### 7.3 快照实现路径

- **现行定稿（对齐 O3）**：transparent 前一次 `CopyCommandT2T(gbuffers.color → transmissionBackdrop)`，所有物理透明物体共用；不做逐物体 copy、不做 ping-pong、不在 pass 内切分。
- 独立 `transparentColor` attachment 方案不再采用：会引入额外合并 / copy 回写，收益不足以抵消复杂度。

### 7.4 既有硬切路径（迁移前）

`CompareIor` 的 logo 在 `transmissionTexture`（image3）R 通道，是非二值图案；逐像素透射强度 `t = r × transmissionFactor`。

- `t < threshold` → 不透明部分（logo 区域）→ forward pass，写 depth。
- `t ≥ threshold` → 透明部分 → transparent pass，blend 透出背景。
- 第一期硬切保证两 pass 互补；第二期 `smoothstep(lo, hi, t)` 需约定过渡带 alpha，属质量提升。

---

## 8. 缺陷登记（透明 / 透射相关）

| # | 缺陷 | 严重度 | 处置 | 状态 |
| --- | --- | --- | --- | --- |
| D-02 | alpha 透明与物理透明未成体系，`rfc-04 §5.3` 物理透明列为空 | 阻断 | 三路径表 + 共通道按距离排序 + 每帧一次共享 backdrop copy | ✅ 方案已定 |
| D-12 | 透明通道未考虑物理透明 copy 需求；pass 内 copy 违规 | 阻断 | H1–H8 + T1–T5 | ✅ 方案已定 |
| D-16 | 设计状态分散：旧透射文档待审核、编号重复 | 低 | 本文件合并取代，旧文件删除 | ✅ 已处理 |

GBuffer / defer 相关缺陷 D-01 / D-04 ~ D-11 / D-14 / D-15 / D-18 见 `../gbuffer/README.md`。

---

## 9. 验收 / 门禁

- `CompareIor` / `CompareTransmission` / `CompareVolume` 与 alpha `BLEND` 混排场景：折射方向随相机变化、背景来自当帧共享 snapshot、无静态棋盘格冒充。
- 既有 90 张 GPU 基线零改动；新增用例只为受影响项局部出 GPU 基线（`AGENTS.md` §三.3）。
- 所有 gltfPbr 相关改动以 `npm run test:e2e`（或 `npm run ci`）全绿收口（`AGENTS.md` §三.1 gltfPbr 专属收口）。
- `npm run e2e-index` 刷新索引；提交前按 `AGENTS.md` §六 Conventional Commits。

---

## 10. 三项裁定（S4 收口时已按实现确认）

1. `transmission × BLEND` 优先级：**物理透射主导、alpha 作为 coverage 乘子**，FS 一次性输出 `coverage * C_surface + (1 - coverage) * C_destination`，走既有 `one / one-minus-src-alpha`，不新增 overlay pass。依据见 `./关于glTF-Sample-Renderer的transmission与BLEND扩展理解.md`、`./WE3D透明渲染极简建议草案.md`；实现见 P-06 §7 与 `gltfPBR.fs.wgsl`。
2. 多相机共享 snapshot：**按相机 UUID 各持一张**，由 `GBuffers` 按源纹理身份管理换代，同相机同帧至多一次 copy + 一条 mip 链，不跨相机复用。见 H3 / H6、T1/T2 落地记录。
3. `volume`：**透射附属、不进 GBuffer**。厚度图走线性 G + 各自 UV 变换，沿出射 ray 施加 Beer–Lambert 吸收；直接灯与快照背景共用该衰减，零路径 / +∞ 哨兵 / c=0/1 有显式保护。见 P-08 §6；与 GBuffer 方案 §9 同项口径一致。

> 遗留复核项（不阻塞收口）：非默认 defer 相机的合成回写（H7）已由 S5 步骤 2 完成基础回写，完整 parity 待 S5 步骤 5/6；CompareTransmission 官方示例逐项人工复核、是否单独建 gltfPbr e2e / 基线由用户拍板。
