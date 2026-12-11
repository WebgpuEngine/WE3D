# S3 步骤 3 · GPU 建表与分簇着色

> 执行方案，2026-12-10。S3-3 实现 GPU 建表主路径和 CPU 建表对照路径，两者共用 gltfPbr 不透明着色入口。交付 **2 个人工示例、1 个经复核后迁移的 e2e**。 [S3 基础方案](S3-基础方案.md) · [S3-2](S3-步骤2-分簇坐标与CPU参考.md)

## 1. 两条路线与帧准备

CPU 在进入 `RenderManager.render()` 前完成灯光世界位置、着色方向、相机矩阵和网格输入的更新及上传。两条路线共用这份帧数据和同一种簇灯表格式。

| 路线 | 建表与绘制顺序 | S3-3 用途 |
| --- | --- | --- |
| GPU 建表（默认） | CPU 上传灯表、相机与分簇输入。`RenderManager.compute` 计算有限灯对各簇的归属并写入索引。opaque 片元直接读取同一缓冲。 | Clustered Forward 的正式渲染路径。以真实 GPU 验证计算、资源绑定和着色。 |
| CPU 建表（对照） | 在 `Scene.update()` 内复用 S3-2 的 `ClusterGrid` 和灯光相交判定，生成同格式的簇灯表并上传。opaque 片元使用同一 shader 和布局。 | 通过示例、浏览器测试和性能测量入口显式选择，支持同场景对照。切换生产者时将簇表标为需要重建。 |

| 时机 | 工作与数据来源 |
| --- | --- |
| `Scene.onBeforeUpdate()` 到 `root.update()` | 应用 resize、动画与相机控制，更新层级世界矩阵。S3 相机先准备实际附件尺寸和有效 viewport，透视投影使用有效 viewport 的宽高比。 |
| `LightsManager.update()` | 应用增删与销毁，计算最终灯参数，再以当帧 `list` 顺序打包单份 CPU 字节快照和上传。沿用 32 B 表头和 112 B 灯记录。簇内索引指向灯表槽位，灯 ID 和阴影索引由原记录提供。 |
| `CameraManager.update()` 完成后，`Scene.update()` 返回前 | 冻结存活相机的 viewport 和矩阵。CPU 的 world-to-view 取 `MVP[1]`，与 GPU 的 `u_mvp.view` 一致。从同一份灯表字节准备相机级网格、全局灯索引和局部灯包围球。按所选路线上传 compute 输入并按需入队，或在 CPU 上建表并上传结果。 |
| `Scene.render()` → `RenderManager.render()` | 编码时使用对应相机已发布的 viewport 和绑定。先执行已入队的 compute，opaque 片元随后按位置读簇表。 |

[Scene 帧循环](../../../../src/we/core/scene/scene.ts#L752) · [灯表](../../../../src/we/core/light/lightsManager.ts#L366) · [相机更新](../../../../src/we/core/camera/cameraManager.ts#L159) · [相机矩阵上传](../../../../src/we/core/camera/baseCamera.ts#L741)

```mermaid
flowchart TD
    U["CPU 更新层级、灯光和相机"] --> L["冻结灯表槽位和相机输入"]
    L --> W["上传灯表与相机 uniform"]
    L --> G["GPU 路线：上传分簇输入并按需入队"]
    L --> C["CPU 路线：计算归属并上传簇灯表"]
    G --> R["RenderManager.compute 生成每簇索引"]
    W --> F["opaque 片元查询当前簇并着色"]
    C --> F
    R --> F
```

- 复用现有灯记录口径。按字节复制灯记录，`kind` 按 i32 读取，位置、方向、距离和 `angle.y`（外锥半角，弧度）按上传后的 f32 读取。当前 `BaseLight.updateSelf()` 先写记录再调用 `updateMVP()`，聚光的后者可更新方向。实现时在打包前完成方向更新，并以移动、翻转和连续删除的跨帧测试锁定数据。灯表槽位以变更全部应用后的顺序为准。 [灯光记录](../../../../src/we/core/light/baseLight.ts#L316) · [聚光方向](../../../../src/we/core/light/spotLight.ts#L130) · [现有销毁检查](../../../../src/we/core/organization/manager.ts#L34)
- 每帧检查是否需要重新建表。首帧、灯光槽位或类型变化、有限灯的位置/距离/聚光方向/角度变化、相机 view/projection/viewport 或附件尺寸改变时重建受影响相机的表。仅颜色或强度变化时上传灯表并复用簇灯表。投影、尺寸及 viewport 一致时可复用观察空间网格。后端切换、容量变化或输出 buffer 替换都触发重建。
- 自动和手动帧使用同一发布点。`onAfterUpdate`、`onBeforeRender` 和 `onRender` 发出的灯或相机结构性变更由下一次 update 应用，保护当前帧绑定引用的资源。`DrawCommand` 从当帧快照应用 viewport。GPUQueue 依次接收帧 N 的上传与提交，再接收帧 N+1 的覆盖写入。资源替换或移除时撤下旧绑定，将旧资源交给现有 GPU 资源生命周期处理。 [DrawCommand viewport](../../../../src/we/core/command/DrawCommand.ts#L145)

## 2. RenderManager compute 通道

普通 Scene 的预处理顺序为 `compute → texture → material → renderTarget`，之后才执行阴影和不透明绘制。`doCommand()` 可通过 `ComputeCommand.doWithComputePass()` 将 dispatch 记入同一个 encoder。输入已就绪且输出由后续 draw 读取的前置 GPU 任务适合这个位置。依赖当前帧的阴影或 opaque 输出时，计算需要排在相应生产者之后。NDC 分支独立提交 draw。 [调度](../../../../src/we/core/scene/renderManager.ts#L330) · [命令分派](../../../../src/we/core/scene/renderManager.ts#L745) · [ComputeCommand](../../../../src/we/core/command/ComputeCommand.ts#L252)

当前 `listCommandType` 持有初始队列。`clean()` 替换前四个 `RC` 数组，`push()` 写入新队列，而 `render()` 仍遍历旧引用，正常帧清理后可漏执行命令。S3-3 首先让调度按既有顺序读取当前 `RC`，在浏览器验证两帧分别入队、各执行一次 dispatch，随后的 draw 读到各自结果。再验证数据未变化的帧复用原表，新增的 compute dispatch 为 0。 [队列引用](../../../../src/we/core/scene/renderManager.ts#L87) · [帧清理](../../../../src/we/core/scene/renderManager.ts#L175) · [入队](../../../../src/we/core/scene/renderManager.ts#L214)

## 3. GPU 建表、共用布局与容量

CPU 按相机提供同一批 f32 边界、每个 XY tile 的四个归一化侧面、全局槽位和有限灯的观察空间包围球。Z 的前后平面从对应的深度边界取得。计算输入使用独立的 compute bind group。输出 buffer 用 `STORAGE | COPY_DST` 创建，compute 以可写 storage 绑定，opaque 以只读 storage 绑定。两个 pass 依顺序编码到同一 encoder，生产路径直接消费 GPU 输出。

首版按 `Nx × Ny × Nz` dispatch，每个 workgroup 负责一个簇。按升序槽位分批测试有限灯球与六平面的相交，各 lane 记录该批命中状态，组内按槽位顺序写入这个簇的独立区段和 count。复用 S3-2 的相交余量。恰好满容量仍为有效列表，发现额外命中时写溢出标记。拟用可跨相机复用的 64 lane compute 管线，核对 `maxComputeWorkgroupsPerDimension`、workgroup 大小与各绑定预算。用同一份 f32 预处理输入诊断 CPU/GPU 在数值边界的差异。 [S3-2 分簇坐标](../../../../src/we/core/clusteredForward/clusterGrid.ts) · [球与视锥测试](../../../../src/we/core/clusteredForward/clusterLightLists.ts)

相机 group(0) 的 S3 opaque 布局增加 `binding(5)`，类型 `read-only-storage`，可见性为 `FRAGMENT`。两种 S3 别名共享簇表布局，GBuffer 按各自 `#tag` 输出。相机、灯表和阴影沿用绑定 0–4。管线创建与实际 draw 用同一布局，管线键包括布局、shader 和输出变体。bind group 按相机 UUID、布局与资源身份缓存；灯表或阴影资源替换时使引用它们的相机绑定失效。相机各自持有簇表，新建、resize 与移除按 UUID 管理。 [系统绑定](../../../../src/we/core/scene/sceneBindGroupZero.ts#L37) · [管线布局](../../../../src/we/core/command/DrawCommandGenerator.ts#L226)

簇表采用一个 `array<u32>`。偏移以 buffer 起始处的 32 位字为单位，浮点以位模式写入并在 WGSL 中用 `bitcast<f32>` 读取。

| 字号或区段 | 内容 |
| --- | --- |
| 0–3 | viewport 的 `x, y, width, height`，f32 物理像素 |
| 4–7 | `tileWidth, tileHeight, Nx, Ny` |
| 8–11 | `Nz, clusterCount, flags, usedWords`。flags 的 bit 0 表示整相机全灯回退。 |
| 12–15 | `edgeOffset, globalOffset, globalCount, clusterOffset` |
| Z 边界段 | S3-2 计算的 `Nz + 1` 个 f32 边界 |
| 全局灯段 | 升序光源槽位 |
| 每簇记录段 | `localOffset, localCount`，按线性簇索引排列。`0xffffffff` 的 count 表示该簇全灯回退。 |
| 局部灯段 | 按簇预留固定容量，每簇只读取 `localCount` 个升序槽位 |

- 沿用 S3-2 默认的 32×32 tile 和 16 层。每簇局部候选目标容量 **64**，实际容量按局部灯总数及预算取小值。全局灯另计。固定区段让每个簇独立写入，CPU 对照也使用同样的区段与溢出规则。
- 拟定每相机输出表上限为 `min(8 MiB, maxStorageBufferBindingSize, maxBufferSize)`。令 `C = clusterCount`，固定开销为 `16 + (Nz + 1) + globalCount + 2 × C` 个字。局部段每簇容量取 `64`、当帧有限灯数和剩余字数除以 `C` 向下取整三者中最小值。按相机统计输入缓冲的字节数并分别检查设备上限。整表头和元数据超限、局部灯存在但容量为 0，或网格/dispatch 参数不受支持时发布 64 B 回退 header。簇绑定无法纳入管线预算时使用兼容原 group(0) 的 S3 全灯变体。
- 有效空簇仍遍历全局灯。零灯帧刷新记录并置 `lightNumber = 0`。重建时覆盖所有簇的 count、溢出标记与有效索引，片元只消费当前 count 范围。无效坐标、表段范围异常或溢出时用同帧完整灯表。环境光继续读取灯表头。读回和溢出统计在诊断、测试与度量入口执行。

## 4. gltfPbr 光源遍历

`KHR_lights_punctual` 给出有限 range 和聚光外锥的零贡献边界。S3-2 使用这两个边界将光源保守地划入簇。方向光与无有限作用范围的灯进入全局列表。有限点光用范围球，外锥有效且不超过 π/4 的有限聚光用 S3-2 球冠包围球，其余聚光用保守的范围球或全局列表。两条路线依据同一份当帧灯光参数和 f32 边界计算归属。 [KHR_lights_punctual](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_lights_punctual) · [glTF 2.0 附录 B](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#appendix-b-brdf-implementation)

已核对本地 Sample Renderer 1.1.0 与 Sample Viewer 1.0.10 的 `pbr.frag`，以及 Renderer 的 `punctual.glsl`。 [Renderer](https://github.com/KhronosGroup/glTF-Sample-Renderer/blob/main/source/Renderer/shaders/pbr.frag) · [Viewer](https://github.com/KhronosGroup/glTF-Sample-Viewer/blob/main/source/Renderer/shaders/pbr.frag)

| 官方 GLSL 操作 | 拟写 WGSL 与依据 |
| --- | --- |
| Renderer 238–240 / Viewer 180–182，循环 `LIGHT_COUNT` 取 `u_Lights[i]` | S3 opaque 用当前簇的全局和局部有序列表归并出 `i`，仍然读 `u_lights.lights[i]`。按原槽位顺序累加。以有限灯在作用范围外为零贡献作为省略依据。 |
| Renderer 242–265 / Viewer 184–206，以世界空间表面点计算 `pointToLight`、归一化并求衰减 | 复用 `gltfPbrPunctualLightAt(light, worldPosition)`，距离为场景单位，锥角为弧度。官方有限 range 衰减为 `clamp(1 − (d/r)^4, 0, 1) / d²`，聚光是余弦插值平方。WE3D S2 使用 `clamp(1 − d/r, 0, 1)^4 / max(dot(delta,delta), 1e-6)` 及 `smoothstep`。本步以 S2 画面为对照复用其曲线和退化保护，剔除只依赖共同的有限作用边界。 |
| Renderer 266 起 / Viewer 207 起，执行 BRDF、可选 lobe 并累加 | 复用 S2 逐灯循环体、阴影记录、feature 门控及纹理采样参数。以一次表面点查询决定灯集合。材质的隐式导数采样继续在灯表迭代外执行。第 4 步扩大 lobe、MASK、unlit、IBL 和阴影的验证。 |
| Renderer 287–307 / Viewer 231–236，透射在出射点重新求光 | BLEND 和光学透射使用全灯槽位。按 S2 的表面点和出射点分别求光，第 5 步验证跨簇出射。 |

Renderer 1.1.0 的 `punctual.glsl` 用 `smoothstep` 计算聚光衰减，Viewer 1.0.10 和扩展附录用余弦插值平方。Renderer 的透射块在移动求光位置后沿用表面光强，Viewer 在出射点重新求光强。S3 沿用 WE3D S2 的 `smoothstep` 和出射点重算规则，剔除依据是范围球和外锥的共同零贡献边界。

簇查询以当前片元的像素中心和世界位置为输入，每片元查询一次。表访问是整数 storage load，新增纹理采样次数为 0，材质 UV、翻转、LOD 及阴影样本沿用 S2。正视深使用相机上传的 view 矩阵，不读取设备深度。无效坐标、无效表段、容量回退及光学透射统一选择原槽位序列，环境光和 unlit 按既有路径处理。

[WE3D 衰减](../../../../src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl#L204) · [现有灯循环](../../../../src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl#L329)

片元先检查 viewport 的 XY 半开区间和有限视深。Z 内部边界归入较远切片，末边界归入最后一层。Reversed-Z 使用同一套正视深。下例中的查找用上传的 f32 边界。

```wgsl
let xy = fsInput.position.xy - viewport.xy;
let d = -(u_mvp.view * vec4f(fsInput.worldPosition, 1.0)).z;
// After validating viewport, depth and header:
let tile = vec2u(floor(xy / vec2f(f32(tileWidth), f32(tileHeight))));
let tz = min(upperBoundOfDepthEdges(d) - 1u, Nz - 1u);
let clusterIndex = tile.x + Nx * (tile.y + Ny * tz);
```

`clusteredForward`、`clusteredForwardPicking` 在各自 `#renderMode` 展开时通过 `#includeFile` 引入簇表声明与查询，共用一个逐灯循环体。其他模式与回退走全灯索引。`#replace` 沿用用户 shader 插槽，`#tag` 继续选 HDR、深度及按需 ID。展开测试核查两种 S3 输出、布局和索引入口。实施 gltfPbr WGSL 前按硬性流程确认本节原理及对照。 [硬性流程](../s2/WGSL编码硬性流程.md) · [SHR 机制](../../../shaders/shader-register-mechanism.md) · [WGSL 编写契约](../../../shaders/wgsl-authoring-guide.md)

## 5. 人工示例

新增 **2 页**。均登记在 `examples/clusteredForward/index.html` 并刷新 `examples/files.json`。从 `@we3d` 导入，页首写操作步骤和预期效果。采用确定性预设、固定灯顺序和探针、DPR 1。探针读引擎当帧发布的表。

| 页面 | 操作与功能 | 人工验收 |
| --- | --- | --- |
| `examples/gltfPbr/material/clustered_forward_direct_lights.html` | 左右并排呈现 `forwardRender` 和 `clusteredForward`。同一透视相机、基准 MR 材质、灯与曝光。关闭 IBL、环境光和阴影以隔离直接光。方向光常亮，有限点光可切换左侧、跨 XY 接缝、右侧。聚光可翻转。另提供仅方向光、全关状态。探针显示簇 ID、全局/局部槽位和候选数。 | 灯的亮区跟随预设，跨簇时光照连续。远端空局部簇仍有方向光。全关后直接光为零。至少一个有几何的探针候选数小于总灯数，同一预设的两模式取样满足 §6 容差。 |
| `examples/clusteredForward/cluster_light_updates.html` | 同一 S3 Scene 两台透视相机，B 使用带偏移的 viewport 并启用拾取。通过控件切换 GPU/CPU 建表、移动点光、翻转聚光、删除靠前槽位、增灯、修改 B 的 viewport 和尺寸、将局部上限降到 1 并恢复。显示每台相机的当前建表方式、帧号、网格、探针灯槽位及溢出数。 | 下一次 update 的首帧反映新的灯和槽位，两种建表方式的固定探针和 HDR 结果一致。调整 B 时 A 的网格与绑定有效。用两盏重叠有限灯触发至少一个簇溢出，回退画面满足 §6 同帧全灯容差，恢复容量后溢出归零。 |

示例 A 的 S3 视图使用默认 GPU 建表，该页也登记在 gltfPbr 示例目录，供用户明确复核并映射 e2e。示例 B 的多状态由浏览器连续帧断言覆盖。 [Clustered Forward 示例索引](../../../../examples/clusteredForward/index.html) · [gltfPbr 示例索引](../../../../examples/gltfPbr/index.html)

示例 A 使用一面跨多个 tile 的粗糙平面作为受光面，两模式用同样大小的渲染附件。至少在亮区左、右和远端各布一个面内探针，跨簇预设增加一对位于 tile 接缝两侧的探针。示例 B 将可删除的第一盏灯与两盏会重叠的有限灯依次入表，删除第一盏后核对后两盏槽位各前移一位。用于 HDR 验收的探针位置、灯顺序和预设与浏览器测试共用。

## 6. 测试与收口

| 层级 | 入口与验收 |
| --- | --- |
| Node 单测 | `npm run test:run`。覆盖快照解码、CPU 建表、共享格式、预算和入队决策。用 S3-2 fixture 比对全局 `[0, 1]`、初始簇 0 局部 `[2, 3]`、位置和方向预设。断言 offset/count、总字节数和槽位升序无重复。覆盖空表、恰好满、超一盏、整表超限、仅颜色变化、灯增删/重排、建表方式切换和相机隔离。 |
| 浏览器 WebGPU | `npm run test:browser`，在有头或无头 Chromium 执行。扩展 `clusteredForward.browser.test.ts`，通过普通 Scene 入口实际 dispatch 和 draw。测试缓冲启用 `COPY_SRC`，对比 GPU 生成表、CPU 上传表与固定 fixture，逐簇核对有效 count、槽位次序和溢出标记。数值边界样本覆盖相切和边界内外。另用测试片元验证 viewport、Z 接缝、Reversed-Z 和越界。真实 gltfPbr draw 覆盖连续两帧入队、静止帧复用、灯光更新、建表方式切换、普通和拾取输出、双相机、resize/移除及溢出恢复。GPU validation 和 uncaptured error 为 0。 |
| HDR 对照 | 同设备读回 S2 Forward、S3 GPU 建表和 S3 CPU 建表的 `rgba16float`。S3 两条路线的固定探针均以 S2 为基准，RGB 值有限，逐通道误差 `≤ max(0.002, 0.005 × abs(forwardChannel))`。探针取面内像素中心，覆盖 tile 内、接缝两侧、无灯、仅全局灯和回退。 |
| Playwright e2e | 用户明确复核示例 A 后，迁移为 `e2e-cases/gltfPbr/clustered_forward_direct_lights.html`。使用同目录 WE3D CSS、容器 div 和 canvas。固定跨簇预设，验证 S2/S3 画面以及真实硬件 GPU 截图。运行 `npm run e2e-index`，局部生成该用例的 GPU 基线。 |

[S3-2 固定样本](../../../../public/fixtures/clusteredForward/s3-2.json) · [现有 WebGPU 测试](../../../../src/we/core/scene/clusteredForward.browser.test.ts) · [e2e 规范](../../../e2e-cases-convention.md) · [仓库门禁](../../../../AGENTS.md)

实施顺序为修复 compute 队列并验证跨帧执行 → CPU 快照与共用表布局 → CPU 对照路径及 GPU 建表 → 共用片元读取入口 → 两个示例与 Node/WebGPU 测试 → 既有 GPU e2e → 人工复核 → 迁移对照 e2e 和生成局部基线 → 完整 `npm run ci`。收口记录两个示例的复核意见、读回结果、GPU adapter、e2e 与对应基线。

S3-3 用同机、同场景和相同灯光及镜头预设测量两条建表路线，覆盖少灯、分散多灯、密集重叠和无变更的缓存帧。分别记录 CPU 更新和上传耗时、GPU compute 与 opaque 耗时、溢出率和整帧 P95。计时跑次关闭诊断读回。S3-6 在此基础上扩展到 1024 灯的整体验收。

