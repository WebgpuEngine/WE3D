# T1/T2 · 透射背景快照逐文件实现分析

本文按工作区中基于 `227f806` 的 T1/T2 实现核对。T1 为相机管理可采样的颜色快照，T2 将本帧颜色复制、mip 生成和透明绘制排入同一个 GPU command encoder。P-06 的 T3 从相机接口取得快照，再接入材质绑定和透射着色。 [T1/T2 落地方案](T1-T2-transmission-backdrop.md) · [透明渲染总览](README.md) · [P-06](../s2/plans/P-06-transmission.md)

## 1. 帧内顺序与颜色来源

透明 pass 的颜色附件是当前相机的 `forward.GBuffer.color`。后续透射着色需要将不透明场景作为纹理采样，WebGPU 要求在同一个 pass 中区分采样资源和正在写入的附件。T2 在透明 pass 开始前将颜色复制到独立纹理，透明 pass 继续向相机颜色附件写入。透明排序沿用现有远到近顺序。 [GBuffers.ts](../../../../src/we/core/gbuffers/GBuffers.ts#L234) · [renderManager.ts](../../../../src/we/core/scene/renderManager.ts#L506)

```mermaid
flowchart TD
    F["Forward 写入单采样颜色和深度"] --> A["afterDeferRender"]
    M["MSAAinfo 写入单采样深度<br/>MSAA resolve 写入单采样颜色"] --> A
    D["Defer 合成并回写相机颜色"] --> A
    A --> Q{"相机透明队列有透射 draw"}
    Q -->|"有"| C["按需要清除缺失的颜色或深度"]
    Q -->|"仅普通 Alpha"| P["现有透明 pass"]
    C --> R{"可用的当前帧颜色源"}
    R -->|"可用"| B["复制到快照 mip 0 并逐级生成 mip"]
    R -->|"Defer 缺少合成回写"| U["本帧快照查询返回 undefined"]
    B --> T["共享透明 pass 加载相机颜色和深度"]
    U --> T
    P --> O["Tone Mapping 和后处理"]
    T --> O
```

| 路径 | 当前帧颜色的判定 | 深度与空队列 |
| --- | --- | --- |
| Forward | `forward` pass 结束后标记颜色和深度有效。 | 只有透明物体时，先用相机背景色和深度清除值初始化本帧附件。 |
| MSAA | resolve pass 结束后标记**单采样**颜色有效。 | `forward` 队列在 MSAA 模式下走 MSAAinfo，写入单采样深度。仅有 resolve 时，透明入口单独清除缺失的深度。 |
| Defer | 按源和目标纹理身份识别 `finalRender.color → forward.GBuffer.color` 的复制，并在该命令编码完成后标记回写有效。 | 默认相机有回写且不透明队列为空时，先清除完整 GBuffer，再执行 Defer 合成。没有回写的相机本帧返回 `undefined`。当前 Defer 生成器只为默认相机构建回写命令。 |

三条路径最终取同一相机的 `forward.GBuffer.color`。`afterDeferRender` 中的命令在复制快照之前执行，已经写入该颜色附件的内容会进入快照。 [帧级调度](../../../../src/we/core/scene/renderManager.ts#L310) · [Forward 和 MSAA](../../../../src/we/core/scene/renderManager.ts#L382) · [Defer 回写识别](../../../../src/we/core/scene/renderManager.ts#L637)

## 2. 逐文件修改说明

| 文件 | 修改目的与设计方向 | 实现 |
| --- | --- | --- |
| `src/we/core/material/gltfPbr/GltfPBRMaterial.ts` | 由材质定义透射背景需求，沿用 glTF 透射因子的材质语义。 | 构造时根据 `transmissionFactor > 0` 设置只读 `requiresTransmissionBackdrop`，与当前透明路由使用同一个判断。这个字段独立于迁移前用于额外 Forward draw 的 `needDualPassOfTransmission`。 [源码](../../../../src/we/core/material/gltfPbr/GltfPBRMaterial.ts#L214) |
| `src/we/core/command/DrawCommand.ts` | 将材质需求映射到送进渲染队列的具体 draw。 | `requiresTransmissionBackdrop` getter 同时要求 `TT` 绑定类型、材质为 `GltfPBRMaterial`、材质标志为真。调度器读取 getter，因此正在执行的透明队列决定该相机的开销。 [源码](../../../../src/we/core/command/DrawCommand.ts#L66) |
| `src/we/core/scene/renderManager.ts` | 统一管理本帧颜色、深度和 Defer 回写的有效状态，并控制复制时序。 | `clean()` 重置每帧集合和快照就绪标记。各 pass 在命令编码后记录对应附件。在 `renderTransParentDC()` 中按相机扫描队列，有透射时调用 `prepareTransmissionPass()`，按需清除缺失附件，编码快照，并返回颜色和深度均为 `load` 的透明描述符。Defer 合成前另处理无不透明 draw 的 GBuffer 初始化。 [帧重置](../../../../src/we/core/scene/renderManager.ts#L159) · [透射入口](../../../../src/we/core/scene/renderManager.ts#L585) · [Defer 调度](../../../../src/we/core/scene/renderManager.ts#L637) |
| `src/we/core/gbuffers/GBuffers.ts` | 让快照跟随相机 GBuffer 的生命周期，分开记录纹理身份和帧内就绪状态。 | 以相机 UUID 缓存源纹理、快照纹理和对外元数据。首次捕获时从源读取真实尺寸与格式，创建单采样全 mip 纹理。源身份变化时换代。先用 `CopyCommandT2T.copy(encoder)` 写 mip 0，再调用 `BaseTexture.encodeMipmaps()`，随后标记本帧就绪并阻止同帧重复捕获。`removeGBuffer()` 销毁快照并清理记录。 [资源记录](../../../../src/we/core/gbuffers/GBuffers.ts#L40) · [捕获与释放](../../../../src/we/core/gbuffers/GBuffers.ts#L327) |
| `src/we/core/texture/baseTexture.ts` | 让快照复用已有的逐级下采样，并控制它与 copy 的提交顺序。 | `encodeMipmaps(device, encoder, texture)` 接受调用方的 encoder。每一级读取前一层单 mip view，写入当前层单 mip view，结束后进入下一层。按设备和格式缓存 pipeline 与 sampler，按纹理缓存每级 view、bind group 和 pass 描述符。常规贴图入口 `generateMips()` 使用包装方法自行提交。 [源码](../../../../src/we/core/texture/baseTexture.ts#L215) |
| `src/we/core/camera/cameraManager.ts` | 给 T3 提供按相机查找的入口，并让固定尺寸相机保留自己的附件。 | 新增内部接口 `getTransmissionBackdrop(uuid)`，委托 GBuffer 管理器返回本帧快照。窗口 resize 时，随窗口变化的相机重建 GBuffer，`FixedSize` 相机复用原 GBuffer。相机移除沿用现有 `removeGBuffer()` 路径。 [相机移除](../../../../src/we/core/camera/cameraManager.ts#L112) · [resize](../../../../src/we/core/camera/cameraManager.ts#L165) · [查询接口](../../../../src/we/core/camera/cameraManager.ts#L388) |
| `src/we/core/camera/DeferDrawCommandGenerator.ts` | 保证默认相机的 Defer 合成回写使用该相机附件的实际尺寸。 | 延续默认相机回写条件，以目标 `GBuffer.color.width/height` 设置复制范围。`RenderManager` 识别这条回写，并在之后把已合成的颜色复制到快照。 [源码](../../../../src/we/core/camera/DeferDrawCommandGenerator.ts#L254) |
| `src/we/core/camera/toneMappingCommand.ts` | 让具有独立尺寸的默认相机在 Tone Mapping 后仍能写入场景最终目标。 | 复制宽高逐轴取相机输出 `finalRender.color` 和场景 `finalTarget.color` 的较小值，按原点对齐复制共同范围。这是透明 pass 之后的最终画面回写，快照在此时已准备好。 [源码](../../../../src/we/core/camera/toneMappingCommand.ts#L175) |
| `src/we/core/scene/transmissionBackdrop.browser.test.ts` | 用真实设备验证快照能在透明 pass 内被同一帧采样。 | 测试调用 `RenderManager.render()`，探针在透明 pass 从绑定的快照 view 按 mip 取样，写到相机颜色后读回半精度数据。用验证作用域捕获 WebGPU 错误，并检查复制次数、深度、相机隔离和分辨率换代。 [测试源码](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts#L149) |
| `design/.../transparent/T1-T2-transmission-backdrop.md` | 记录执行结果和后续材质接入契约。 | 更新落地状态、T3 查询接口、版本与就绪规则，以及 CI 和浏览器验证结果。 [落地方案](T1-T2-transmission-backdrop.md) |

## 3. 快照生命周期与纹理读写

### 3.1 Copy 目标纹理的全生命周期

```mermaid
flowchart TD
    Start["相机创建 · 按 UUID 管理 GBuffer"] --> Frame["帧开始 · 清除快照就绪标记"]
    Frame --> Need{"本帧有透射 draw 且背景颜色可用？"}
    Need -->|"否"| Idle["跳过 copy 和 mip 生成<br/>已分配的快照继续驻留"]
    Need -->|"是"| Source{"已有快照且源 GBuffer.color 相同？"}
    Source -->|"是"| Reuse["复用目标纹理、view 和 version"]
    Source -->|"否"| Allocate["按当前源的尺寸和格式创建目标与全 mip view<br/>若存在旧快照则销毁并替换 · version 递增"]
    Allocate --> Copy["用主 encoder 复制 GBuffer.color 到 mip 0"]
    Reuse --> Copy
    Copy --> Mip["逐级生成 mip · 标记本帧快照就绪"]
    Mip --> Ready["透明 draw 可查询快照供 T3 绑定<br/>帧尾提交主 encoder"]
    Idle --> Event{"下一帧前的相机事件"}
    Ready --> Event
    Event -->|"继续渲染或 FixedSize 相机遇到窗口 resize"| Frame
    Event -->|"随窗口缩放的相机 resize"| Rebuild["重建 GBuffer<br/>销毁旧快照并清除记录"]
    Rebuild --> Frame
    Event -->|"移除相机"| Destroy["销毁快照纹理并删除 UUID 记录"]
```

resize 后的 copy 目标按需分配，最早在下一次具备可用颜色源的透射绘制前创建。旧纹理由 `GBuffers.removeGBuffer()` 显式销毁，每张纹理的 mip 视图和绑定组以该纹理为 `WeakMap` 键缓存。 [相机 resize](../../../../src/we/core/camera/cameraManager.ts#L165) · [快照分配与销毁](../../../../src/we/core/gbuffers/GBuffers.ts#L337) · [mip 缓存](../../../../src/we/core/texture/baseTexture.ts#L9)

下表中的纹理是 copy **目标**。它由 `GBuffers` 按相机 UUID 持有，复制源是相机已有的单采样 `forward.GBuffer.color`。

| 阶段与时点 | 触发者 | 执行者与读写对象 | 结果或使用者 |
| --- | --- | --- | --- |
| 帧开始 | `RenderManager.clean()` | `GBuffers.clearTransmissionBackdropReadiness()` 清除当帧就绪标记。 | 快照查询返回 `undefined`，已分配的纹理继续由 `GBuffers` 持有。 [帧重置](../../../../src/we/core/scene/renderManager.ts#L159) |
| 首次分配 · 当前相机透明 pass 前 | `RenderManager.prepareTransmissionPass()` 在队列含透射 draw 且颜色源可用时发起捕获。 | **创建者和持有者是 `GBuffers`**。`captureTransmissionBackdrop()` 读取源颜色附件的尺寸和格式，创建 copy 目标纹理及全 mip view，记录 `version`。 | 同相机后续帧在源纹理身份相同的情况下复用该资源。 [创建和复用](../../../../src/we/core/gbuffers/GBuffers.ts#L337) |
| Copy · 在 render pass 外编码 | `GBuffers.captureTransmissionBackdrop()` | `CopyCommandT2T.copy()` 读取源颜色的 mip 0，写入快照的 mip 0。 | 每相机每帧至多一次，结果供同一 encoder 中的 mip 生成使用。 [Copy 调用](../../../../src/we/core/gbuffers/GBuffers.ts#L369) |
| Mip · Copy 后、透明 pass 前 | `GBuffers.captureTransmissionBackdrop()` | `BaseTexture.encodeMipmaps()` 逐级采样快照的上一层并写入当前层，缓存单 mip view 和绑定组。 | 所有 mip 命令编码后由 `GBuffers` 标记本帧就绪，整条 mip 链可由后续 draw 绑定。 [mip 编码](../../../../src/we/core/texture/baseTexture.ts#L223) · [就绪标记](../../../../src/we/core/gbuffers/GBuffers.ts#L376) |
| 读取 · 透明 pass 内 | draw 持有相机 `mergeID`。 | `CameraManager.getTransmissionBackdrop(uuid)` 查找本帧 view 和元数据。T1/T2 的实际采样者是 WebGPU 测试探针。 | P-06 T3 将由 glTF PBR 透射材质绑定该 view，透射 shader 读取快照 RGB。 [查询接口](../../../../src/we/core/camera/cameraManager.ts#L388) · [测试采样](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts#L130) |
| 无捕获 · 空队列、纯 Alpha 或 Defer 无回写 | `RenderManager` 按当前相机队列及颜色源判定。 | 本帧跳过快照分配、copy 和 mip 生成。 | 查询返回 `undefined`，已有快照纹理继续驻留。 [捕获判定](../../../../src/we/core/scene/renderManager.ts#L523) · [Defer 条件](../../../../src/we/core/scene/renderManager.ts#L623) |
| Resize · 随窗口缩放的相机 | `CameraManager.onResize()` 调用 `reInitGBuffer()`。 | `GBuffers.removeGBuffer()` 显式销毁旧快照并删除记录。 | 下一次捕获按新源尺寸分配，view 换代且 `version` 递增。`FixedSize` 相机在窗口 resize 时复用原资源。 [相机 resize](../../../../src/we/core/camera/cameraManager.ts#L165) · [重建](../../../../src/we/core/gbuffers/GBuffers.ts#L395) |
| 移除相机 | `CameraManager.remove()` | `GBuffers.removeGBuffer()` 对快照调用 `GPUTexture.destroy()`，清除该 UUID 的资源和就绪记录。 | 该 UUID 的快照查询返回 `undefined`。 [相机移除](../../../../src/we/core/camera/cameraManager.ts#L112) · [销毁](../../../../src/we/core/gbuffers/GBuffers.ts#L380) |

### 3.2 单帧 copy 与 mip 生成时序

```mermaid
sequenceDiagram
    participant RM as RenderManager
    participant GB as GBuffers
    participant BT as BaseTexture
    participant TT as 透明 pass
    RM->>GB: clean 清除本帧就绪标记
    RM->>GB: captureTransmissionBackdrop 相机 UUID 和主 encoder
    GB->>GB: 同源复用纹理，首次或换代时分配
    GB->>GB: 编码 color mip 0 到快照 mip 0 的复制
    GB->>BT: encodeMipmaps 使用同一 encoder
    loop 每个目标 mip
        BT->>BT: 采样上一层，写当前层，结束 pass
    end
    GB->>GB: 标记本帧快照就绪
    RM->>TT: 开始透明 pass
    Note over GB,TT: T3 按 mergeID 查询全 mip view
    RM->>RM: 帧尾提交主 encoder
```

- **纹理规格。** 当前快照格式为线性 `rgba16float`。用途包括 `COPY_DST`、`TEXTURE_BINDING` 和 `RENDER_ATTACHMENT`。mip 层数为 `1 + floor(log2(max(width, height)))`。 [纹理创建](../../../../src/we/core/gbuffers/GBuffers.ts#L337)
- **就绪含义。** `getTransmissionBackdrop(uuid)` 返回 `view`、`width`、`height`、`mipLevelCount`、`version`，或在本帧快照命令尚未编码时返回 `undefined`。就绪只表示生产命令已经排在同一 encoder 上，GPU 执行的先后顺序由提交的命令流保证。同一纹理跨帧刷新内容时 `version` 保持不变，资源重建后递增。 [就绪与版本](../../../../src/we/core/gbuffers/GBuffers.ts#L327) · [帧尾提交](../../../../src/we/core/scene/renderManager.ts#L379)
- **每帧成本。** 有可用颜色源且含透射 draw 的相机编码 1 次整张 mip 0 复制和 `mipLevelCount - 1` 次下采样。纯 Alpha 和空透明队列的快照复制次数为 0。1920×1080 时，单相机的 `rgba16float` 快照全 mip 链约占 21.09 MiB。 [捕获触发](../../../../src/we/core/scene/renderManager.ts#L526) · [资源预算](T1-T2-transmission-backdrop.md#2-t1--相机快照资源)

## 4. 验证结果与覆盖范围

| 新增浏览器测试 | 断言 |
| --- | --- |
| Copy 次数、同帧 HDR 与 mip | 同相机有多个透射 draw 时每帧只复制一次。以 7×3 纹理读回 mip 0–2。连续两帧线性 HDR 值分别为 2 和 4，结果跟随当帧颜色。远到近顺序保留。 [测试](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts#L165) |
| 多相机与生命周期 | 两台透射相机读回不同颜色。纯 Alpha 与空队列相机无快照。调用实际 resize 路径后，动态相机换为 1×1、view 与版本换代，`FixedSize` 相机复用快照，移除后查询为空。 [测试](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts#L229) |
| Forward 深度 | 先绘制更近的不透明几何，再绘制更远的透射 draw。读回颜色确认不透明几何仍可遮挡透明绘制。 [测试](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts#L319) |
| MSAA resolve | 先生成 MSAA 颜色，再从透明 pass 读回 resolve 后的快照。缺失的单采样深度由透明入口初始化。 [测试](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts#L394) |
| Defer 回写 | 空不透明队列下从同帧合成回写读取颜色，另一台缺少回写的相机查询返回 `undefined`。测试用受控的合成输出验证 copyback 时序。 [测试](../../../../src/we/core/scene/transmissionBackdrop.browser.test.ts#L432) |

T1/T2 落地时的 `npm run ci` 结果为 **255 项单测、103 项浏览器测试、98 项 GPU e2e 全部通过**。现有 `CompareTransmission` 示例用实际材质和 draw 路径生成了 1280×720、11 级 mip 的相机快照，浏览器无报错。透射画面验收安排在 P-06 T3/T4 接入之后。 [验证记录](T1-T2-transmission-backdrop.md#5-验收条件) · [示例](../../../../examples/gltfPbr/extensions/ext_transmission.html)
