# S3 步骤 4 · 材质、IBL 与阴影

> 执行方案。用同一套几何、材质和照明对照 S2 Forward、S3 GPU 建表和 S3 CPU 建表。现有示例先记录可复现的输入与观测结果。 [S3 基础方案](S3-基础方案.md) · [S3-3](S3-步骤3-GPU建表与分簇着色.md)

## 1. 前置与当前缺口

- S3-3 已发布相机级 CPU/GPU 簇表及 group(0) binding(5)。步骤 4 的直接光验收以 S3-3 完成两种 opaque 别名的片元查表为前置。硬件预算不足、无效表段和簇溢出时的全灯回退仍须通过对照。
- gltfPbr FS 已有 MASK、unlit、双面法线和 IBL 分支，直接光通过 `getVisibilityOflight` 使用既有的阴影过滤。S3 已接通 OPAQUE 投影命令，可用全灯路径验证方向光受影。按簇采样、MASK 投影及新过滤方案见 §3。 [gltfPbr FS](../../../../src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl) · [阴影命令入口](../../../../src/we/core/entity/baseEntity.ts)
- 通过负尺度和反面双面分别验证正反面。当前示例的镜像单面探针在两侧都被剔除。实施时以变换后的有效绕序和 glTF 负行列式规则验证，双黑像素属于缺口。

## 2. 支持矩阵

| 输入 | S3 opaque 与阴影语义 | 代表对照 |
| --- | --- | --- |
| MR OPAQUE、单 lobe、组合 lobe | 共用 S2 材质解码、feature 位、BRDF 层序、UV 与采样。直接光候选沿用 S3-3 槽位顺序。 | `gltfPbr_basic_mr`、CompareClearcoat、CompareSheen，外加步骤 4 的 clearcoat + sheen 行。对已有 specular、iridescence、anisotropy 用例保留旧模式 GPU 回归。 |
| 有 IBL 的 PBR | 无直接光时保留 SH 漫反射、预滤环境和 LUT。混合时在同一曝光下加入有限点光和方向光。 | 同一环境和镜头下切换本示例的「仅 IBL」「IBL 与多灯」。 |
| MASK | 线性 alpha 由 baseColorFactor、baseColorTexture 与顶点 alpha 相乘，按 `alpha < alphaCutoff` 丢弃。颜色、深度、ID 和阴影 caster 各自使用同样的覆盖规则。 | 常量 0.49、0.50、0.51 对 0.50。后续补带 alpha 纹理及 UV 变换的阴影片。 |
| unlit | baseColor 因子与纹理经既有颜色路径输出。沿用 MASK/OPAQUE 覆盖语义，绕过直接光、IBL 与受影。按实体现有投影开关和 alpha 覆盖决定投影。 | 同一块 unlit 在零灯和混合光中颜色一致。步骤 4 页含普通与镜像单面 unlit。 |
| 双面、镜像 | 双面关闭 cull，按有效正反面保持几何法线、切线基和法线贴图一致。负行列式补偿要同时覆盖常规与阴影绘制。单次实例绘制出现混合奇偶性时，先验证按绕序拆批的实现。 | `doubleSided` 背面与正面各放探针。相同未缩放对象和单轴负尺度对象同时可见。 |
| 阴影 | 首批验收方向光、有限聚光、有限点光六面。直接光乘各自可见度，IBL、环境光及 emissive 继承原输出。 | 主示例以方向光检查槽位迁移。另用不同光色和分离遮挡检查聚光层、点光面选择和灯表重排。 |

[S2 MR 示例](../../../../examples/gltfPbr/material/gltfPbr_basic_mr.html) · [Clearcoat](../../../../examples/gltfPbr/extensions/ext_clearcoat.html) · [Sheen](../../../../examples/gltfPbr/extensions/ext_sheen.html)

## 3. 构建顺序和资源契约

1. 先锁定 S3-3 的分簇、CPU 对照和全灯回退。补普通与拾取布局的 variant 断言。管线键纳入 shader、布局、顶点输入、附件目标和正面绕序。材质继续用现有 `featureMask` 与纹理标志。切换灯表生产者、同尺寸更新资源内容时复用管线。更换资源按相机 UUID 和资源身份刷新 group(0)。
2. 以实体 `shadow.generate` 构造 caster 命令，沿用 RenderManager 的 `compute → shadowmap → opaque` 顺序。OPAQUE caster 用深度通道；MASK caster 走带裁剪的片元路径，使用主通道相同的 baseColor alpha 公式和 UV 变换。先测正反向 Z 的清理、比较、bias 与正确层，再放开各灯型。
3. 片元从簇表获得 `slot`，通过 `u_lights.lights[slot]` 读取同帧记录。用记录的 shadow type、enable、base index 和 length 访问矩阵与纹理。先检查范围，再采样。方向光和聚光使用首层，点光使用首层加面索引。无有效阴影时可见度取 1。资源重建后原灯 ID、层与绑定都从同一帧更新，灯槽位可因删除前项而变化。
4. 首批在 S3 接入受影。S2 的 HDR 对照使用无阴影输入，S3 的阴影对照使用同一版本的 S3 全灯回退及明暗、深度探针。若后续为 S2 开启 gltfPbr 接收阴影，单独复核其渲染影响并局部更新受影响的旧基线。

[帧调度](../../../../src/we/core/scene/renderManager.ts) · [系统组](../../../../src/we/core/scene/sceneBindGroupZero.ts) · [阴影实现](../../../../src/we/core/shaders/shadowmap/fn_pcss.wgsl) · [glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)

### WGSL 对照准备

| 来源 | 拟接入点与保留语义 |
| --- | --- |
| glTF Alpha Coverage 与官方 Renderer `pbr.frag` | 用同一 texCoord/变换得到 baseColor，既有色彩空间转换只作用于 RGB。主 pass 采样一次，MASK caster 在自己的片元各采样一次。比较输入是归一化的线性 alpha，等于阈值保留。 |
| `KHR_materials_unlit` 与官方 Renderer 的 unlit 分支 | 使用因子、顶点颜色与 baseColor 纹理结果执行覆盖与输出。采样位置同 PBR baseColor，灯表和阴影可见度不参与。 |
| Appendix B 与官方 Renderer 的 punctual / IBL 分支 | 复用 S2 世界空间归一化方向、衰减、BRDF、lobe 顺序与退化保护。环境部分维持 S2 的反射方向、粗糙度 mip 与 DFG LUT 查询，采样数由既有材质 feature 决定。 |
| WE3D 阴影 helper | 阴影是引擎侧的可见度，乘到整盏灯的直接贡献。核对现有 helper 的边界和无效索引路径，裁剪空间执行齐次除法和 viewport 映射。采样次数与偏移沿用选择的既有过滤器，在 S3 单灯方向光场景中记录具体数量和 bias，再按同一口径验证聚光和点光。 |

实施前按硬性流程提交正式 GLSL 对照、坐标及采样明细供用户确认。透明和光学透射进入步骤 5。 [WGSL 编码硬性流程](../s2/WGSL编码硬性流程.md) · [官方 Renderer](https://github.com/KhronosGroup/glTF-Sample-Renderer)

### 首批 WGSL 实现对照

| 官方代码或已有实现 | 拟写 WGSL 与运行时数据 |
| --- | --- |
| Renderer 1.1.0 `material_info.glsl:201–218`，Viewer 1.0.10 `material_info.glsl:174–191` | 将线性颜色因子、可选顶点颜色和隐式 LOD 的 baseColor 样本相乘。主片元保留 S2 的 texture transform 和 WE3D 纹理 V 轴。MASK 投影片元通过相同材质绑定、同一 UV 公式和顶点 alpha 计算覆盖；投影相机的光栅导数决定该 pass 的 mip。baseColor 纹理启用时读一次，纹理缺省时因子乘顶点 alpha。 |
| Renderer `pbr.frag:350–375`，Viewer `pbr.frag:273–298` | unlit 输出 baseColor RGB，MASK 用严格小于门限的判定，等于门限时保留并写不透明。光照分支由 shadingModel 门控。主路径使用线性 HDR，后续 tone mapping 负责显示转换。投影 MASK 片元只提交通过阈值的深度。 |
| Renderer `material_info.glsl:161–171`，Viewer `material_info.glsl:135–145` | 对背面翻转法线和切线基，保持法线贴图采样位置。光栅正面由管线绕序决定，世界变换负行列式的实例单独分批并切换 frontFace；如此硬件剔除、`front_facing` 和投影 pass 使用同一个正面定义。 |
| Renderer `pbr.frag:165–229,238–266`，Viewer `pbr.frag:141–158,180–206` | 复用 S2 世界空间单位方向、法线及 BRDF，环境预滤与 LUT 不移入灯循环。按 S3-3 归并候选与全灯回退；对非透射 S3 的每盏灯，将同一份阴影可见度乘到该灯所有已启用的直接光 lobes。官方示例直接光未做场景 shadow map，此乘数来自 WE3D 场景可见性。 |
| WE3D `fn_pcss.wgsl` 中的 `shadowMapVisibilityPCF_3x3` | 在 S3 候选循环中用显式 mip 0 的 `textureSampleCompareLevel`，避免动态灯数带来的隐式导数限制。以光源 VP 乘世界坐标，有限且 `w > 1e-6` 时除以 w，x 映射到 `0.5+0.5x`，y 映射到 `0.5−0.5y`，深度沿用 WebGPU 的 [0,1]。在中心和左右各一 texel 的 3×3 网格共比较 9 次，权重各 1/9。边缘 tap 限到半 texel 内，沿用参考深度 bias 0.007、reversed-Z 反号。无接收权限、无投影、资源层越界、无有效投影或超出深度范围时直接取 1，采样次数为 0。点光先在六个有效矩阵中选定落入投影的面，再仅采该层。 |

S3 的投影与受影初版选 3×3 PCF 便于固定像素验证和控制逐灯采样成本。既有着色路径保留当前过滤器。 [WE3D 阴影 helper](../../../../src/we/core/shaders/shadowmap/fn_pcss.wgsl)

## 4. 示例、对照与验收

本步骤提供一个可切换四组预设的示例页。两个 canvas 使用 420 × 420 物理像素、DPR 1、相同相机和色调映射，并开启拾取。点击任一 canvas 会读回该相机的 ID 附件，显示节点、实例和场景层 ID。MASK 未过阈值的位置应命中后方物体，空白区显示未命中。示例同时输出固定探针的 HDR RGB，阴影预设额外报告移除首灯前后的槽位和阴影层。 [步骤 4 示例](../../../../examples/clusteredForward/clustered_forward_materials.html)

| 层级 | 验收 |
| --- | --- |
| Node 与 shader 展开 | `npm run test:run` 覆盖模式、feature 位和 layout/绕序键。断言两种 S3 输出仅在 ID 附件上有差异，裁剪语义一致。 |
| 浏览器 WebGPU | 验证固定坐标的 HDR、深度和原始 ID。MASK 分别断言背景 ID 与保留几何 ID。检查 GPU/CPU 灯表、光源和阴影层对应。覆盖双相机、单面镜像、双面反面、点光换面、移除首灯及阴影资源替换。GPU validation 和 uncaptured error 均为 0。 |
| HDR 对照 | RGB 必须有限，每通道绝对差 `≤ max(0.002, 0.005 × abs(reference))`。阴影预设先断言同一受影点开启阴影后变暗，再比较 S3 GPU、CPU 与全灯回退。无阴影、IBL-only 和 unlit 用 S2 作基准。 |
| 人工复核与 e2e | 人工复核每组代表场景后，按用户已指定的 `e2e-cases/clusteredForward/` 迁移通过项。每页固定一个受审预设，保留全屏黑底 canvas、相同镜头、稳定曝光，检查代表性整图差异比例不超过 5%。执行 `npm run e2e-index`，局部生成硬件 GPU 基线，再跑完整 `npm run ci`。 |

## 5. 实施记录

- S3 OPAQUE 已提交不透明 caster，活跃灯的阴影层在空队列时也会清深度。MASK 主通道的 0.49、0.50、0.51 探针验证了正反 Z 的 HDR、深度和可选 ID。MASK 在阴影片元的覆盖待按 §3 接入。✅ **2026-12-24 已实施**（带 FS 的 MASK caster `entity.shadowmap.mask`，显式 LOD0 alpha cutoff，见 `S3-4-实施记录.md`）。
- 示例的方向光在移除首灯后从槽位 1 移到 0，阴影层保持 0，S3 报告 1 个投影绘制批次。当前画面来自全灯片元路径，方向光阴影已在接收面读回验证。镜像绕序仍待修正。✅ **2026-12-24 已实施**（负行列式实体切 `frontFace='cw'` + FS `volumeFrontFacing` 配套，见 `S3-4-实施记录.md`）。
- 经用户确认，四组示例已分别迁移为全屏的 MASK / unlit / 双面、仅 IBL、IBL 加多灯、阴影槽位用例，并生成对应的硬件 GPU 截图基线。MASK 用例读回前后景拾取 ID，阴影用例检查移除前置灯后的投影绘制和受影点亮度。 [e2e 索引](../../../../e2e-cases/index.html)
