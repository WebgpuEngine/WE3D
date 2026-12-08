# T1/T2 · 透射背景快照落地方案

> 状态：T1/T2 已落地并通过完整 CI。P-06 从 T3 开始绑定快照并接入透射着色。 [透明渲染总览](README.md) · [P-06 transmission](../s2/plans/P-06-transmission.md)

## 1. 交付边界

一个相机本帧有可绘制的透射命令时，从该相机的单采样线性颜色附件复制 mip 0，生成完整 mip 链，并在同一 encoder 中开始现有透明 pass。同相机所有透射 draw 共享快照。纯 alpha、空透明队列与阴影队列的 copy 次数为 0。T1/T2 交付相机快照及其当帧可用状态，P-06 的 T3 通过现有 draw 的相机 UUID 取用。快照包含当前帧已写入相机颜色的不透明场景，普通 alpha 和物理透射仍共用距离排序的透明队列。 [透明渲染总览](README.md#3-用户决策冻结-u1u4)

## 2. T1 · 相机快照资源

| 项目 | 实施契约 |
| --- | --- |
| 归属 | 由相机 UUID 对应的 GBuffer 记录持有可选快照。`GBuffers.ts` 管理创建、缓存和销毁，`cameraManager.ts` 提供内部按 UUID 访问接口。 |
| 描述 | 从 `getGBufferTextureByUUID(uuid, E_GBufferNames.color)` 取得实际的 `width/height/format`。创建同尺寸、同格式的单样本 2D 单层纹理，当前格式为线性 `rgba16float`，用途为 `COPY_DST \| TEXTURE_BINDING \| RENDER_ATTACHMENT`。源颜色已有 `COPY_SRC`。 |
| mip 与 view | 复用 `numMipLevels([width,height])`，层数为 `1+floor(log2(max(width,height)))`。缓存一个覆盖完整 mip 链的 view，和逐级下采样所需的单 mip view。1×1 快照仅有 mip 0。 |
| 分配与复用 | 首次有透射 draw 且颜色源可用时分配，次帧相同源复用同一个 GPUTexture 和 view。只读查询当帧快照时不会分配 GPU 资源。 |
| 换代与销毁 | 源 GBuffer 重建时递增资源版本，并更换快照、view 与 mip bind group。沿用 `removeGBuffer/reInitGBuffer` 生命周期释放资源。FixedSize 相机以自己的附件为准。相机移除时清理 UUID 下的缓存和帧状态。 |
| 暴露给 T3 的值 | 由 UUID 读取快照的全 mip view、纹理宽高、mip 数、资源版本和当前帧就绪状态。资源版本在同一 UUID 重建时不重复。T3 用版本或 view 身份失效材质的按相机绑定缓存。同一 view 的帧间内容通过 GPU copy 更新。 |

渲染分辨率为 1920×1080 时，一张 `rgba16float` 快照的 mip 0 约 15.82 MiB，全 mip 链约 21.09 MiB。带宽开销由每台有透射命令的相机承担。 [GBuffer 色彩格式与 usage](../../../../src/we/core/gbuffers/base.ts#L73) · [GBuffer 生命周期](../../../../src/we/core/gbuffers/GBuffers.ts#L310) · [相机 resize](../../../../src/we/core/camera/cameraManager.ts#L166)

## 3. T2 · 帧内调度

### 3.1 触发与颜色源

1. 在 `RenderManager.clean()` 清除上一帧的快照就绪状态。在 `renderTransParentDC()` 的相机分支中扫描实际进入透明队列的 draw。通过 `DrawCommand.material.owner` 上的内部材质判定识别 glTF 透射，条件与现有 `GltfPBRMaterial` 构造时的 `transmissionFactor>0` 一致。材质尚未进入绘制队列时，当前相机无需分配或复制。
2. 取当前 UUID 的单采样 `forward.GBuffer.color`。Forward 在不透明 pass 结束后可用，MSAA 在 resolve 后可用，Defer 在合成颜色实际回写后可用。采集点在 `afterDeferRender` 之后。当前 Defer 回写只覆盖默认相机，其他 Defer 相机待 S5 补齐回写后接入。
3. 用同帧同相机的附件写入状态判断能否复制，分别记录单采样 color 和 depth 是否已有有效内容。Forward、MSAAinfo、MSAA resolve 和 Defer 合成回写按各自产出的附件标记有效。透明相机没有不透明 draw 时，用该相机现有背景色、深度和 reversed-Z 清除值初始化缺失附件，保留已写入附件。Defer 缺少该相机合成回写时，本帧快照状态为不可用，T3 消费时走其回退路径。 [RenderManager 帧顺序](../../../../src/we/core/scene/renderManager.ts#L333) · [MSAA resolve](../../../../src/we/core/scene/renderManager.ts#L454) · [Defer 回写](../../../../src/we/core/camera/DeferDrawCommandGenerator.ts#L255)

### 3.2 编码顺序

```text
forward / MSAA resolve / defer 合成回写
  → afterDeferRender
  → renderTransParentDC 的相机循环
    → 缺失附件按需 clear
    → CopyCommandT2T.copy(主 encoder)，color mip 0 → 快照 mip 0
    → 逐级编码 mip，下一级只读取前一级
    → 标记快照对该相机本帧就绪
    → beginRenderPass(blendRPD)，color 和 depth load
    → alpha 和 transmission 共用距离排序
    → end()
  → toneMapping → postprocess → 主 encoder 提交
```

- copy 位于所有 render pass 外，使用源纹理实际尺寸。透明 pass 继续写入相机颜色附件，深度测试使用不透明深度。透射相机分支显式加载已初始化的附件，避免 `autoChangeRPDloadOP()` 按 forward 通道计次引发再次清屏。只有普通 alpha 的相机沿用现有 pass 入口。 [透明 pass](../../../../src/we/core/scene/renderManager.ts#L496) · [loadOp 管理](../../../../src/we/core/scene/renderManager.ts#L622)
- 提取 `BaseTexture.generateMips()` 的逐级绘制逻辑作为接受外部 encoder 的内部实现。既有贴图入口仍由包装方法创建并提交命令。快照路径复用同一 device/format 的下采样 pipeline，并按资源版本缓存单 mip view 和 bind group。每一级的读取 view 和写入 view 指向不同 mip，`end()` 后进入下一级。 [纹理复制](../../../../src/we/core/command/copyCommandT2T.ts#L22) · [现有 mip 生成](../../../../src/we/core/texture/baseTexture.ts#L206)

## 4. 实施顺序与移交

1. **实现 T1。** 在 GBuffer 记录和相机访问路径接通资源分配、查询、换代和销毁。用 1×1、非方形和奇数尺寸检查描述及 mip 层数。
2. **实现 T2。** 接入透射队列判定、每帧附件有效状态和预透明阶段的 copy/mip 编码。先走 Forward，再核对 MSAA resolve，最后验证具备合成回写的 Defer 相机。
3. **交给 T3。** 记录实际用到的相机查找入口、资源版本和就绪判据。P-06 再处理材质 binding 12/13、屏幕坐标、粗糙度 LOD、BTDF 和示例静态背景迁移。 [材质绑定方案](README.md#材质绑定与采样) · [P-06 执行顺序](../s2/plans/P-06-transmission.md#6-执行顺序与验收)

T3 在透明 draw 中用 `mergeID` 调用 `cameraManager.getTransmissionBackdrop(uuid)`。返回值包含 `view`、`width`、`height`、`mipLevelCount` 和 `version`。未编码本帧 copy/mip 时返回 `undefined`。用 `view` 身份或 `version` 判定按相机缓存的材质 bind group 是否需要重建。 [CameraManager](../../../../src/we/core/camera/cameraManager.ts#L389)

## 5. 验收条件

| 场景 | 观察与通过条件 |
| --- | --- |
| 空队列、纯 alpha、factor=0 | 每相机 0 次快照 copy 和 0 个快照 mip pass。纯 alpha 既有像素基线通过。 |
| 单相机有 1 个或多个透射 draw | 每帧 1 次 copy。同帧 GPU 命令顺序为颜色写入或 resolve、copy、依次生成 mip、transparent。 |
| 当前帧内容 | 以两帧不同的线性颜色验证 mip 0 和下一级在当帧更新。GPU 测试可从快照采样到独立的可读回目标。用可辨认的 HDR 色值检查经过 copy 和下采样仍处于线性空间。 |
| 仅透射物体 | 透明相机先取得本帧背景色和清除深度，透明 pass 能加载两者。前方不透明遮挡测试中，已有深度保留。 |
| 两相机、resize、相机销毁 | 不同相机互不读取对方颜色。动态尺寸变化时按新附件换代。FixedSize 相机保持自己的尺寸。移除相机后状态和资源释放。 |
| MSAA、Defer | MSAA 读取单采样 resolve 结果。支持的 Defer 相机读取合成回写结果。回写缺席时就绪查询返回不可用。 |

实施后跑 `npm run test:browser` 并以 `npm run ci` 验证既有真实 GPU e2e。正式 `CompareTransmission` 的视觉验收归 P-06。对应示例经用户人工复核后再创建 gltfPbr e2e 用例及 GPU 基线。 [仓库门禁](../../../../AGENTS.md)

`npm run ci` 已通过 255 项单测、103 项浏览器测试和 98 项真实 GPU e2e。新增的 5 项浏览器测试用透明 pass 直接采样快照，验证同帧 HDR 颜色和 mip、相机隔离与尺寸换代、Forward 深度、MSAA resolve 和 Defer 回写。现有 `CompareTransmission` 示例也已通过快照生成验证。 [WebGPU 测试](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts)
