# S2 · 官方依据复核记录（0-A / D4）

> 复核日期：2026-12-02。任务：按 O1–O5 逐条复核 RFC-01/04 中批 A/B 每项字段、默认值、单位、色彩空间、互斥与参考模型。
> 引用口径：`S1-工作方案.md` §一 O1–O5 权威来源与 6 条引用规则；扩展全集锁定 O2 快照 27 项 + Archived 1 项（不混用在线 main）。
> 冲突处理：项目内表述与官方冲突时以官方为准，偏离须记理由；无出处项必须为 0。

## 1. 核心 schema 字段（RFC-01 §1.1 / §1.2）

| 字段 / 规则 | 官方出处 | 复核结论 |
| --- | --- | --- |
| 缺省补默认值、`null` 表示未提供纹理 | O1 §3.9.2 / §3.9.6 / §5.19 | ✅ 与 RFC-01 S1 一致 |
| factor 为线性乘数，纹理分量解码后相乘 | O1 §3.9.2 | ✅ S2 一致 |
| 无纹理纹理分量恒为 1.0（不用 0） | O1 §3.9.2 | ✅ S3 一致 |
| sRGB 纹理线性过滤前解码、RGB/alpha 分标色彩空间 | O1 §3.9.2 / O1 §3.8 | ✅ S4/S5 一致 |
| `extensionsRequired ⊆ extensionsUsed`；required 未支持 → 拒载；used 未支持 → warn | O1 §5.17.1–2 / §3.2 | ✅ RFC-04 D1 与 P8 拍板一致（拒载符合官方 SHOULD NOT be loaded） |
| `alphaMode` OPAQUE/MASK/BLEND、cutoff 仅 MASK、BLEND over | O1 §3.9.4 | ✅ RFC-04 §3.3 一致；A-Buffer/OIT 属实现选择自由度（冻结后修订 `0fa5958` 已登记） |
| `doubleSided` 背面法线光照前取反 | O1 §3.9.5 | ✅ RFC-04 §5.2 一致 |
| 正面绕序按 node 行列式 | O1 §3.7.3 | ✅ RFC-04 §5.2 一致；当前实现仍未落地（遗留项，见 S2 工作方案进度） |
| morph NORMAL/TANGENT delta 用 VEC3、不改 w | O1 §3.7.2.2 | ✅ RFC-01 §2.4 一致；批次 4 已落地 |
| JOINTS_0/1+ 与 WEIGHTS 成对 | O1 §3.7.2.1 | ✅ 一致 |

## 2. 批 A（4 项 KHR 扩展）

| 扩展 | 官方出处 | 默认值 / 语义复核 | 实现状态 |
| --- | --- | --- | --- |
| `KHR_texture_transform` | O2 README | offset `[0,0]`、rotation `0`、scale `[1,1]`、texCoord 可覆盖；多挂点按 textureInfo 独立消费 | ✅ RFC-01 §1.3；批次 4 落地 T·R·S 采样 |
| `KHR_materials_emissive_strength` | O2 README | 默认 1.0 无单位乘数；与 unlit 互斥 | ✅ RFC-04 §3.2；已落地 |
| `KHR_materials_unlit` | O2 README | 布尔开关；保留 baseColor/alpha/COLOR_0、忽略其余 PBR；不得映射 ColorMaterial 丢语义 | ✅ RFC-01；已落地 unlit（shadingModel=unlit） |
| `KHR_lights_punctual` | O2 README | 顶层 lights + node 引用；directional/point/spot 三类 | ✅ 批次 3 `sceneContextLoader.ts` 落地 |

## 3. 批 B（8 项 lobe 扩展）

| 扩展 | 官方出处（O2 README） | 关键字段 / 互斥复核 | 参考模型（O5，见 `asset-manifest.md`） |
| --- | --- | --- | --- |
| `KHR_materials_specular` | O2 `KHR_materials_specular` | specularFactor / specularColorFactor；F0 与 IOR 组合后 clamp 到 1；与 Archived pbrSpecularGlossiness 互斥 | `CompareSpecular` |
| `KHR_materials_ior` | O2 `KHR_materials_ior` | ior 默认 1.5；`ior=0` spec-gloss 兼容模式且不可动态切换 | `CompareIor` |
| `KHR_materials_clearcoat` | O2 `KHR_materials_clearcoat` | factor 默认 0、roughness 默认 0；factor=0 关闭整层；层覆盖 clearcoat > sheen > base | `CompareClearcoat` |
| `KHR_materials_sheen` | O2 `KHR_materials_sheen` | sheenColorFactor 默认黑、roughness 默认 0；Charlie 分布 | `CompareSheen` |
| `KHR_materials_iridescence` | O2 `KHR_materials_iridescence` | factor 默认 0、ior 默认 1.3；thickness min>max 允许 | `CompareIridescence` |
| `KHR_materials_anisotropy` | O2 `KHR_materials_anisotropy` | strength 默认 0、rotation 默认 0；方向 RG×2−1；需 NORMAL/TANGENT 或 base normal texture | `CompareAnisotropy` |
| `KHR_materials_transmission` | O2 `KHR_materials_transmission` | transmissionFactor 默认 0；光学透明不复用 alphaMode；官方 BTDF 独立 pass（WE3D 当前标量近似，S4 尾补齐） | `CompareTransmission` |
| `KHR_materials_volume` | O2 `KHR_materials_volume` | thickness/attenuationDistance/attenuationColor；无透射时告警不推断；非零厚度时 doubleSided 无效 | `CompareVolume` |

**互斥与降级**（RFC-01 §1.4 / §3.2 / RFC-04 §3.2）：
- unlit + emissive_strength → required 拒载 / used 忽略 strength 告警 ✅
- unlit + 批 B lobe → required 拒载 / used 忽略 lobe 告警 ✅
- texture_transform 按 textureInfo 独立消费，不参与材质互斥 ✅

## 4. 官方参考实现与截图（O3/O4/O5）

- O3 Sample Renderer / O4 Sample Viewer：仅作原理 oracle，未 vendor 任何 GLSL 到 `src/we` ✅
- O5 截图：`screenshot/screenshot_Large.jpg` 已随 8 个模型下载；**仅作视觉参考，不作严格基线**（S1-工作方案 §一规则 4 / S2 E3 口径）✅

## 5. 差异与偏离登记

| # | 偏离项 | 官方口径 | WE3D 现状 | 理由 / 补齐时点 |
| --- | --- | --- | --- | --- |
| 1 | 透射 BTDF 独立 pass | O2 `KHR_materials_transmission` 官方独立 pass | Fresnel 调制的标量近似（削减 diffuse） | Q1 拍板 S2 先实现 lobe、复杂度阻塞延 S4 尾；E3 视觉核对差异须归因此项 |
| 2 | 官方截图相机/曝光 | O5 截图由 Babylon.js Sandbox 生成，相机/HDRI 与模型 README 绑定 | WE3D E1 用固定相机/光照（`ext_helper.ts`） | 截图仅参考；E3 按 S2-E3 口径记录相机/曝光来源差异，不强制像素对齐 |
| 3 | GLB 变体选择 | O5 每模型多变体（glTF / glTF-Binary / glTF-Draco 等） | 仅取 `glTF-Binary` 单模型 <2 MB | Q3 拍板轻量入库；大体积模型本地 only |
| 4 | Archived pbrSpecularGlossiness | O2 Archived Ratified | 不实现、required 拒载 | RFC-04 §2.2 判定推迟到 S5（原 S4）；与 specular 明确互斥 |

**无出处项计数：0**。所有批 A/B 扩展、核心 schema 字段与互斥规则均有 O1/O2 精确出处；冲突项已按官方为准并登记偏离。

## 6. E3 · 官方视觉参考核对（2026-12-02，复核后重写）

> **原结论已作废**：初版「8 项逐对核对通过 / 视觉参考通过」被用户逐项复核推翻。对照对象为 O5 `screenshot/screenshot_Large.jpg` 与 WE3D 自产 GPU 基线；官方截图仅作视觉参考，但**不允许仅以相机/曝光/环境差异归因结案**。
> 当前 e2e 已改为直接加载官方 Compare* GLB（两球/三球对照、内嵌纹理、白底、棋盘背板、相机居中），比初版程序化单球更接近官方；但二次复核仍有阻断问题，详见 `s2/S2-E1-E3-视觉复核修正方案.md`。

| 立项 | 扩展 / 用例 | 二次复核结论 | 必须修正项 |
| --- | --- | --- | --- |
| P-01 | `KHR_materials_anisotropy` | 不通过：相机已居中，但金色、横向细丝质感、BRDF 整体扩散缺失 | S2 必须实现，否则该项重构无意义 |
| P-02 | `KHR_materials_clearcoat` | 不通过：球体贴黑，IBL 未生效，无法判断 clearcoat | 修复 IBL 链路 + 清漆层高光 |
| P-03 | `KHR_materials_ior` | 不通过：棋盘格未铺满全屏，两球应全白 | 棋盘格全屏；折射口径待用户确认 |
| P-04 | `KHR_materials_iridescence` | 不通过：无 IBL、全黑，紫/青薄膜环不可见 | 修复 IBL 链路 + 薄膜干涉形态 |
| P-05 | `KHR_materials_sheen` | 不通过：基准红、sheen 黑，IBL/光照不对 | 修复 IBL 链路 + 绒感可辨 |
| P-06 | `KHR_materials_specular` | 基本正确但缺 IBL，反光无法判定 | 修复 IBL 链路 + F0 染色对照 |
| P-07 | `KHR_materials_transmission` | 不通过：棋盘格未铺满、透明完全不对（全白） | 棋盘格全屏 + 透明/透射链 |
| P-08 | `KHR_materials_volume` | 不通过：绿色衰减有颜色但无透明 | 依赖 P-07 透明链 + Beer-Lambert |
| P-09 | `material-gltfPbr-texture-chain` | 无法判断正确与否 | 独立立项确认预期图像/golden |

**E3 结论（复核后）**：9 张新增基线均不能作为通过基线；P-01～P-09 逐项单独立项，在 S2 阶段收口。共性根因先修 C-01（IBL 未参与 GltfPBRMaterial 采样）与 C-02（棋盘格未铺满），再修各 lobe 形态。严格回归基线仍为 WE3D GPU 硬件版自产 PNG，修正后只对受影响用例局部重建。
