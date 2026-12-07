# RFC-04 · glTF 扩展校验、分批取舍、批 A schema 与 alpha/双面管线契约（S1-D）

> **状态**：S1-D 已定稿；主 RFC 已于 2026-11-30 标记「已冻结」（F1/F2/F3 完成）。
> **范围**：`S1-工作方案.md` §二 S1-D 的 D1 / D2 / D3 / D5。**不改生产代码**，不新增扩展实现。
> **上游依赖**：RFC-01（A1 schema、A2 消费点、A3 feature mask）。本册复用其 `NormalizedMaterialDescription` / `GltfMaterialParser` / 64-bit feature 位表。
> **出处缩写**：O1–O5 同 `S1-工作方案.md` §一；O2 扩展 README 逐项引用；O4 支持数按锁定版本（Viewer v1.0.10 / Renderer v1.1.0）记录，**不混用在线 main 计数**。

---

## 0. 冻结口径

1. **扩展全集口径**：O2 本地快照 `extensions/2.0/Khronos/` **27 项 KHR** + `Archived/` **1 项**（`KHR_materials_pbrSpecularGlossiness`）。`KHR_materials_scatter` 本地 O2 快照无 README（O5 在线 model-index 有 Scatter 模型），按工作方案标注「在线来源、本地待更新」，不混入 27 项主集合。
2. **材质类第一期**：14 项 `KHR_materials_*` + Archived 1 项 + scatter 标注，逐项给判定/理由/官方出处/阶段；第二期 13 项非材质扩展逐项占位并给补齐时点。
3. **核心规范特性不是扩展**：cameras / morph / JOINTS·WEIGHTS / `extensionsRequired` 另表，归 RFC-01 §2.4 消费路径，不占批 A/B/C。
4. **判定只决定取舍与顺序，不等于已实现**；批 A/B 按 S2/S3/S4 推进，**第二期与批 C 结构性扩展按 2026-11-30 调整后的 S5 补齐阶段收口**，能力补齐/S6 与原上层/S7 不重复承接扩展。

---

# D1 · `extensionsRequired` 硬校验与降级语义

## 1.1 规范语义（强制）

| 条目 | 规范语义 | WE3D 落点 | 官方出处 |
| --- | --- | --- | --- |
| 任意 glTF 对象可挂 `extensions` | asset / material / texture / textureInfo / pbrMetallicRoughness / primitive / node / scene 等均可有 `extensions` 字典 | D1 遍历所有带 `extensions` 键的对象，不只查 material | O1 §3.12 / [[specifying-extensions]] |
| `extensionsUsed` | 资产中使用的**全部**扩展必须列入顶层数组，元素唯一 | 收集后与 support 集合比对 | O1 §3.12 |
| `extensionsRequired` | 加载/渲染所必需的扩展必须列入顶层数组，元素唯一 | required 集合校验 | O1 §3.12 / §5.17 |
| 子集关系 | `extensionsRequired` **MUST** 是 `extensionsUsed` 的子集 | 违反 → `E_REQUIRED_NOT_IN_USED`，拒载 | O1 §5.17.1–2 |
| required 未支持 | 规范要求 SHOULD NOT be loaded（§3.2 同口径） | 建议拒载：`E_REQUIRED_UNSUPPORTED`；P8 最终拍板 | O1 §3.12 / §3.2 / §5.17 |
| used 未知 | 非 required 的未知扩展不阻止加载 | `W_UNKNOWN_USED_EXTENSION` + 忽略该扩展对象 | O1 §3.12（WE3D 决策补充） |

## 1.2 校验挂点与顺序

```text
GltfDataAtTransform.init()  // I/O + 双层视图（不解释语义）
    ↓
ExtensionValidator          // D1 新增：先做 asset 级校验
    ├─ 收集所有对象 extensions 键 → observed
    ├─ required ⊆ used ?     否 → E_REQUIRED_NOT_IN_USED → reject
    ├─ required ⊆ support ?  否 → E_REQUIRED_UNSUPPORTED → reject（P8 已拍板）
    ├─ used 中 deferred/unknown → warn，记录 path
    └─ 通过：support set 传给 GltfMaterialParser（RFC-01 §2）
```

**遍历层级（不得只查 material）**：`glTF` 根、`asset`、`scene`、`node`、`mesh`、`mesh.primitive`、`material`、`pbrMetallicRoughness`、`texture`、`textureInfo`、`image`、`bufferView`、`accessor`、`animation`、`camera`、`skin` 以及任何 `extensions` 内嵌套对象的 `extensions` 键（O1 §3.12 允许任意 glTF 对象挂扩展）。

## 1.3 support 集合与 handler 契约

| 状态 | 含义 | required 命中 | used 命中 |
| --- | --- | --- | --- |
| `supported` | 已有消费点（含存量压缩/纹理扩展） | 通过 | 通过 |
| `deferred` | 本册 D2 已取舍但 S2/S3/S4 不实现 | 拒载 | warn + 忽略该扩展块 |
| `unknown` | 未注册/未识别 | 拒载 | warn + 忽略该扩展块 |

每个 `ExtensionHandler` 必须声明：`name` / `status` / `consumesAt`（asset、scene、node、material、textureInfo、primitive、bufferView 等）/ `dependencies` / `conflicts` / `read(ctx)`。新增扩展只能注册 handler + feature 位，不得新增第二条消费路径（RFC-01 §2.6）。

## 1.4 诊断码（在 RFC-01 §2.5 基础上收口）

| code | severity | 触发 | fallback | 官方性质 |
| --- | --- | --- | --- | --- |
| `E_SCHEMA_INVALID` | error | 必填缺失、类型非法、索引越界 | reject-load | 实现约束 |
| `E_REQUIRED_NOT_IN_USED` | error | required ⊄ used | reject-load | O1 MUST |
| `E_REQUIRED_UNSUPPORTED` | error | required 命中 deferred/unknown | reject-load | O1 SHOULD NOT + WE3D 收紧；P8 已拍板（2026-11-30） |
| `W_UNKNOWN_USED_EXTENSION` | warn | used 命中 unknown 且非 required | ignore-extension | WE3D 决策 |
| `W_DEFERRED_USED_EXTENSION` | warn | used 命中 deferred 且非 required | ignore-extension | WE3D 决策 |
| `E_EXTENSION_CONFLICT` | error/warn | 互斥扩展同现（RFC-01 §1.4 / §3.2） | required → reject；used → 按优先级忽略 | WE3D 决策（依据 O2 Exclusions） |
| `W_REQUIRED_DECLARED_UNUSED` | warn | required 声明但在对象树未实际出现 | 继续加载并记录 | WE3D 决策，不违反规范 |
| `W_MISSING_IMAGE_SOURCE` | warn | texture 有效但 source 缺失 | placeholder（mag/error color） | O1 §3.8 实现注记 |
| `W_TEXTURE_DROP` | warn | 资源受限降级纹理 | Emissive → Occlusion → Normal | O1 §3.9 纹理优先级 |

**硬约束**：不得出现「未产生 diagnostics 却改变像素」的路径；required 拒载优先于任何视觉 fallback。

## 1.5 D1 验收

| 验收项 | 结论 |
| --- | --- |
| required ⊄ used → 报错 | ✅ `E_REQUIRED_NOT_IN_USED` |
| required 未支持 → 拒载（或显式降级待 P8） | ✅ `E_REQUIRED_UNSUPPORTED`；偏离须在 F2 记理由 |
| used 未知 → warn | ✅ `W_UNKNOWN_USED_EXTENSION` |
| 覆盖各层 `extensions` | ✅ §1.2 遍历清单 |
| 不静默错渲染 | ✅ §1.4 硬约束 |

---

# D2 · 扩展分批与官方全集取舍表

## 2.1 版本锁定与计数勾稽

| 口径 | 锁定值 | 来源 |
| --- | --- | --- |
| O2 主集合 | 27 项 `extensions/2.0/Khronos/` | `../gltf/manifest.json`（2026-11-30 锁定；2026-12-03 路径迁移） |
| Archived | 1 项 `KHR_materials_pbrSpecularGlossiness` | O2 `Archived/` README |
| 材质类第一期 | 14 项 `KHR_materials_*` + Archived 1 + scatter 标注 | 工作方案 D2 |
| 第二期 | 13 项非材质 KHR | 27 − 14 = 13 |
| O4 支持数 | Viewer v1.0.10 README 17 项 KHR（材质 11）；Renderer v1.1.0 README 20 项（材质 13） | 仅作参考，不作为取舍依据 |
| scatter | O2 本地快照无；O5 model-index 有 Scatter 模型 | 标「在线来源、本地待更新」 |

## 2.2 第一期材质类取舍表（14 + Archived 1 + scatter）

> 判定取值：`支持` / `推迟` / `Unsupported`。`支持` 行四项（feature / 消费点 / 参考模型 / 验收口径）齐备；`推迟` 行给归属与补齐时点，不留空项。

| 扩展 | 判定 | 理由 + 官方出处 | feature bit（RFC-01 §3.2） | 消费点 | 参考模型（O5） | 验收口径 | 阶段 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `KHR_materials_anisotropy` | 支持 | Ratified；方向文档批 B；O2 README | 19 `ext.anisotropy` | `GltfMaterialParser` handler → 各向异性 lobe | `CompareAnisotropy`、`AnisotropyBarnLamp` | 数据契约测试 + GPU 基线；方向/强度与 cutoff 与官方一致 | S2 后段 |
| `KHR_materials_clearcoat` | 支持 | Ratified；批 B；O2 README | 20 `ext.clearcoat` | handler → clearcoat layer | `ClearCoatTest`、`CompareClearcoat` | 数据契约 + GPU 基线；factor=0 关闭整层 | S2 后段 |
| `KHR_materials_diffuse_transmission` | 推迟 | Release Candidate；依赖透射语义成熟；O2 README | 29（预留） | handler 未注册；归透射 handler 扩展槽 | `DiffuseTransmissionPlant`、`DiffuseTransmissionTest` | 不实现；required 走 D1 拒载；S4 前补齐 schema/基线 | S4+ |
| `KHR_materials_dispersion` | 推迟 | Ratified；依赖 `KHR_materials_volume`，中央 IOR 引用 `KHR_materials_ior`；O2 README | 28（预留） | handler 未注册；依赖 volume/ior 先落地 | `CompareDispersion`、`DispersionTest` | 不实现；required 走 D1 拒载；依赖完成后补齐 | S4+ |
| `KHR_materials_emissive_strength` | 支持 | Ratified；批 A；O2 README，默认 1.0 无单位乘数 | 17 `ext.emissiveStrength` | handler → emissive 输出乘数 | `CompareEmissiveStrength`、`EmissiveStrengthTest` | 数据契约 + GPU 基线；与 unlit 互斥判据生效 | S2 前段 |
| `KHR_materials_ior` | 支持 | Ratified；批 B；O2 README，`ior=0` 兼容模式 | 24 `ext.ior` | handler → dielectric Fresnel IOR | `CompareIor`、`IORTestGrid` | 数据契约 + GPU 基线；`ior=0` 不得动态切换 | S2 后段 |
| `KHR_materials_iridescence` | 支持 | Ratified；批 B；O2 README | 22 `ext.iridescence` | handler → thin-film lobe | `CompareIridescence`、`IridescenceLamp` | 数据契约 + GPU 基线；厚度 min>max 允许 | S2 后段 |
| `KHR_materials_retroreflection` | 推迟 | Ratified；S1-A 仅预留位；O2 README（MRM 混合，排除透射/clearcoat/sheen） | 30（预留） | handler 未注册 | `TrafficCone` | 不实现；required 走 D1 拒载；S5 补齐 | S5 |
| `KHR_materials_sheen` | 支持 | Ratified；批 B；O2 README | 21 `ext.sheen` | handler → sheen layer | `CompareSheen`、`SheenChair` | 数据契约 + GPU 基线；clearcoat 覆盖 sheen 顺序 | S2 后段 |
| `KHR_materials_specular` | 支持 | Ratified；批 B；取代 Archived spec-gloss；O2 README | 23 `ext.specular` | handler → dielectric F0/weight | `CompareSpecular`、`SpecularTest` | 数据契约 + GPU 基线；F0 clamp 与 IOR 组合 | S2 后段 |
| `KHR_materials_transmission` | 支持 | Ratified；批 B；O2 README | 25 `ext.transmission` | handler → 透射 BTDF（独立 pass） | `CompareTransmission`、`TransmissionTest` | 数据契约 + GPU 基线；不复用 alpha coverage | S2 后段 |
| `KHR_materials_unlit` | 支持 | Ratified；批 A；O2 README 布尔开关 | 18 `ext.unlit` | `shadingModel="unlit"`；保留 baseColor/alpha/COLOR_0 | `UnlitTest` | 数据契约 + GPU 基线；不得映射为旧 `ColorMaterial` 丢语义 | S2 前段 |
| `KHR_materials_variants` | 推迟 | Ratified；批 C 结构性；O2 README | 31 `ext.variants` | handler 未注册；归场景变体选择 | `MaterialsVariantsShoe` | 不实现；required 走 D1 拒载；S5 补齐 | S5 |
| `KHR_materials_volume` | 支持 | Ratified；批 B；依赖透射类扩展；O2 README | 26 `ext.volume` | handler → 体积边界/衰减 | `CompareVolume`、`AttenuationTest` | 数据契约 + GPU 基线；无透射时告警不推断 | S2 后段 |
| `Archived/KHR_materials_pbrSpecularGlossiness` | 推迟 | Archived, Ratified；被 `KHR_materials_specular` 取代；多扩展明确禁止同用 | 27（预留） | handler 未注册；仅降级转换建议 | `SpecGlossVsMetalRough` | 不承诺像素级支持；required 走 D1 拒载；S5 评估转换 | S5 |
| `KHR_materials_scatter` | 推迟 | O2 本地快照无 README；O5 model-index 有 Scatter 模型；工作方案标「在线来源、本地待更新」 | 47（预留） | handler 未注册；待官方 README 到本地后注册 | `ScatterAnemone`、`ScatterTest`（O5 在线 index） | 不阻塞 S1 冻结；本地更新后补字段/消费点/基线 | S5+（待更新） |

## 2.3 第二期 13 项非材质扩展（不阻塞 S1 冻结）

| 扩展 | 判定 | 理由 + 官方出处 | 消费点 / 落点 | 参考模型（O5） | 补齐 / 实现时点 |
| --- | --- | --- | --- | --- | --- |
| `KHR_animation_pointer` | 推迟 | Ratified；JSON Pointer 动画目标；O2 README | 动画系统扩展槽（非材质） | `PotOfCoalsAnimationPointer`、`AnimationPointerUVs` | S5（与 interactivity 同批评估） |
| `KHR_draco_mesh_compression` | 支持 | Ratified；项目已有 Worker 预解码 + 主线程回退；O2 README | `GltfDataAtTransform` / `dracoPredecode` | `Avocado` Draco 变体、`Box` Draco 变体 | 已支持；S2/S3/S4 仅做 Worker 深化 |
| `KHR_gaussian_splatting` | Unsupported | Ratified；新增 POINTS splat 核/颜色空间语义，非现有 mesh 路径；O2 README | 无消费点；D1 required → 拒载 | 无 O5 明确对应模型 | 不列入 S1–S7 承诺；新方向另立 RFC |
| `KHR_interactivity` | 推迟 | 本地无 README；`Specification.adoc` 记 Ratified；根 `graphs` 必填 | 场景行为图扩展槽 | `PotOfCoalsAnimationPointer`（相邻能力） | S5 收口（依赖 animation_pointer / 节点交互位） |
| `KHR_lights_punctual` | 支持 | Ratified；批 A；三类光源字段可无损映射；O2 README | `SceneContextLoader` → C1 `st_light` | `LightsPunctualLamp`、`PointLightIntensityTest`、`DirectionalLight` | S2 前段 + C1 |
| `KHR_mesh_quantization` | 推迟 | Ratified；整型顶点属性需扩展 accessor 路径，必须 required；O2 README | `accessorFormat` 扩展槽 | `Avocado` Quantized 变体 | S5 |
| `KHR_meshopt_compression` | 支持 | Release Candidate；项目已有解码依赖；O2 README | `GltfDataAtTransform` / `extensionDependencies` | `BrainStem` Meshopt 变体、`MeshoptCubeTest` | 已支持；S5 Worker 化评估 |
| `KHR_node_hoverability` | 推迟 | Ratified；节点 `hoverable` 布尔；O2 README | 场景节点交互槽 | 无 O5 明确对应模型 | S5 收口（编辑器交互归 S7 消费） |
| `KHR_node_selectability` | 推迟 | Ratified；节点 `selectable` 布尔；O2 README | 场景节点交互槽 | 无 O5 明确对应模型 | S5 收口（编辑器交互归 S7 消费） |
| `KHR_node_visibility` | 推迟 | Ratified；节点 `visible` 布尔（递归隐藏）；O2 README | 场景节点可见性槽 | `CubeVisibility`、`LightVisibility` | S5（简单但不在 S2 主批） |
| `KHR_texture_basisu` | 支持 | Ratified；项目已有 KTX2/Basis 转码；O2 README | `textureTranscoders` / `gltfTextures` | `CarConcept` KTX-BasisU 变体 | 已支持；S5 运行时预滤波深化 |
| `KHR_texture_transform` | 支持 | Ratified；批 A；O2 README | `TextureRef.transform`（RFC-01 §1.3） | `TextureTransformTest`、`TextureTransformMultiTest` | S2 前段 |
| `KHR_xmp_json_ld` | Unsupported | Ratified；顶层 `packets` 元数据，对渲染无规范性影响；O2 README | 无渲染消费点；D1 used → warn | `XmpMetadataRoundedCube` | 不列入渲染主批；资产元数据另议 |

## 2.4 核心规范特性分表（不计入 KHR 扩充批次）

| 特性 | 消费路径 | 官方出处 | 本册判定 |
| --- | --- | --- | --- |
| `extensionsRequired` / `extensionsUsed` | `ExtensionValidator`（D1） | O1 §3.12 / §5.17 | 核心机制，非扩展 |
| glTF cameras | `initCamerasForInstance()` / `SceneContextLoader` | O1 §3.10 | 核心，S2 前段补齐 |
| morph NORMAL/TANGENT | DCG `#reflection morphTarget` | O1 §3.7.2.2 | 核心，S2 前段补齐 |
| JOINTS_0/1+ · WEIGHTS_0/1+ | DCG skin 反射路径 | O1 §3.7.2.1 | 核心，S2 前段补齐 |
| Default Material | `materialIndex=null` → 全默认描述 | O1 §3.9.6 | 核心，已入 RFC-01 |

## 2.5 D2 验收

| 验收项 | 结论 |
| --- | --- |
| 全集口径锁定 O2 快照 27 + Archived 1 | ✅ §2.1 |
| 第一期 14 + Archived 1 + scatter 逐项无空项 | ✅ §2.2（每项有判定/理由/出处/阶段） |
| 第二期 13 项有占位与补齐时点 | ✅ §2.3 |
| 每「支持」扩展四项齐备 | ✅ §2.2 表含 feature / 消费点 / 参考模型 / 验收口径 |
| 核心特性与 KHR 分表 | ✅ §2.4 |

---

# D3 · 批 A 扩展 schema（仅 KHR 扩展）

> P7 修正口径：`extensionsRequired` / cameras / morph / JOINTS 属核心规范（§2.4），不占批 A。批 A KHR 扩展以 **4 项**为界：`KHR_texture_transform`、`KHR_materials_emissive_strength`、`KHR_materials_unlit`、`KHR_lights_punctual`。

## 3.1 字段与官方一致性判据

| 扩展 | 字段 / 默认 / 范围 | 状态 / 依赖 | 规范化落点（RFC-01） | 官方一致性判据 | 官方出处 |
| --- | --- | --- | --- | --- | --- |
| `KHR_texture_transform` | `offset` `[0,0]`；`rotation` `0`（弧度，逆时针）；`scale` `[1,1]`；`texCoord` 可覆盖 textureInfo 值；值无界 | Ratified；可挂任意 textureInfo；常需 `REPEAT` 或结果落在 `[0,1]` | `TextureRef.transform`；矩阵 `T·R·S`；覆盖 `texCoord` 后写 `core.texCoord1Plus` | UV 变换结果与官方矩阵一致；未支持时可按官方建议回退未变换 UV 集；不得写到 material 顶层 | O2 `KHR_texture_transform` |
| `KHR_materials_emissive_strength` | `emissiveStrength` 默认 `1.0`，`minimum 0`，无单位乘数 | Ratified；**不得与 `KHR_materials_unlit` 同用** | `extensions.KHR_materials_emissive_strength`；`emissive = strength × factor × srgbDecode(tex.rgb)` | 单位仍为 cd·m⁻²；>1 可影响反射/tonemapping/bloom；互斥冲突按 D1 处理 | O2 `KHR_materials_emissive_strength`；O1 §3.9.3 |
| `KHR_materials_unlit` | 无新增属性；空对象即布尔开关 | Ratified；其余核心 PBR 属性仅作不支持时的 fallback | `shadingModel="unlit"`；仅保留 `baseColor*` + `COLOR_0` + alpha coverage + `doubleSided` | 不自动升级为 PBR；**不得**映射为旧 `ColorMaterial` 而丢失 alpha/doubleSided/vertexColor | O2 `KHR_materials_unlit` |
| `KHR_lights_punctual` | `type` 必填（directional/point/spot）；`color` `[1,1,1]` linear；`intensity` `1`（dir=lux，point/spot=candela）；`range` 仅 point/spot、>0、缺省无限；spot `innerConeAngle` `0`、`outerConeAngle` `π/4` | Ratified；顶层 `lights` + node `light` 引用；节点变换继承位置/方向，scale 不影响 light 属性 | `SceneContextLoader` → C1 `st_light`；`ext.lightsPunctual` bit（场景级） | 三类光源单位/锥角/衰减无损映射；`range` 之外必须视为零 | O2 `KHR_lights_punctual` |

## 3.2 互斥与冲突优先级

1. `unlit` + `emissive_strength` → 按 O2 Exclusions 冲突；required → 拒载；used → 忽略 strength 并告警（WE3D 决策，P8 追认）。
2. `unlit` + 批 B lobe（anisotropy/clearcoat/sheen/iridescence/specular/ior/transmission/volume）→ required 拒载；used 忽略 lobe 并告警。
3. `texture_transform` 是多挂点扩展：按 RFC-01 §1.3 在**每个 textureInfo** 上独立消费，不参与材质扩展互斥表。

## 3.3 D3 验收

| 验收项 | 结论 |
| --- | --- |
| 每扩展参数入 A1 schema 且标官方出处 | ✅ §3.1 |
| unlit 不丢 alpha/doubleSided/vertexColor | ✅ §3.1 判据 |
| emissive_strength 与 unlit 互斥有判据 | ✅ §3.2.1 |
| 每项有官方一致性判据 | ✅ §3.1 |

---

# D5 · alphaMode / alphaCutoff / doubleSided 管线契约

## 5.1 模式契约

| 模式 | FS 行为 | pipeline 状态 | 深度 | 官方出处 / 性质 |
| --- | --- | --- | --- | --- |
| `OPAQUE` | 忽略 alpha，不 discard | 不透明 pass（forward/defer/Msaa/MsaaInfo）；无 blend；`alphaMode` 位均不置 | depth write on | O1 §3.9.4 |
| `MASK` | `alpha < alphaCutoff` → discard；`alphaCutoff` 仅此模式生效 | 不透明 pass；无 blend；置 `core.alphaMask`；可选 `blend.alphaToCoverage` 仅在明确启用时生效，且不改变 cutoff 语义 | 通过测试者写 depth，丢弃者不写 | O1 §3.9.4（Alpha-to-Coverage 为 MAY） |
| `BLEND` | over operator；不做 alpha test（cutoff 忽略） | blend pass；置 `core.alphaBlend` + `blend.overOperator`；按直 alpha 混合 | WE3D 决策：depth write off，按相机距离远→近排序；与 WGSL guide 的 blend pass discard 不透明片元规则一致 | O1 §3.9.4 + WE3D 决策（排序/深度由实现自定） |

**over operator 的混合因子（WE3D 决策，直 alpha 口径）**：

```text
srcFactor = src-alpha , dstFactor = one-minus-src-alpha   // color
srcFactor = one       , dstFactor = one-minus-src-alpha   // alpha
```

- 依据：glTF `baseColorTexture` 的 RGB **不得预乘 alpha**（O1 §3.9.2），故新材质 FS 输出直 alpha 颜色；legacy PBR 当前使用 `one` 源因子（预乘假设）属冻结边界，不在本册改动（`baseMaterial.ts:874–887`）。若后续引入显式预乘路径，必须新增独立 feature 位与诊断，不得隐式切换。
- `transmission` 是光学透明，**不复用** `BLEND` 表达；`alphaMode` 仍只描述 alpha coverage（O2 `KHR_materials_transmission`）。
- **实现选择边界（2026-11-30 补充）**：O1 §3.9.4 的 Real-Time Rasterizers 实现注记明确 `BLEND`「排序与深度写入由实现自定、无完美快速解」，故 **A-Buffer / OIT 是合规的 BLEND 实现**，不构成与本册契约的冲突；本册冻结的是「WE3D 当前选择排序 over」这一实现决策。后续若引入 A-Buffer，须以显式 feature 位 / scene 开关切换，不得隐式替换排序 over；演进路径见 `../transparent/abuffer-oit-plan.md` §1.1。
- **修订记录（2026-12-02 复核补记）**：本段于提交 `0fa5958`（2026-11-30 18:14，晚于冻结提交 `4a94b4a` 17:22）加入，属**冻结后修订**；仅澄清 O1 §3.9.4 的实现选择自由度，未改动 D5 已冻结的三模式 / over 因子 / 直 alpha / doubleSided 契约、P1–P9 或 15 项拍板。按 `f2-review-record.md` §4 第 3 条补登记。

## 5.2 正反面与法线

| 项 | 冻结规则 | 官方出处 |
| --- | --- | --- |
| `doubleSided=false` | `cullMode='back'`；仅前面三角渲染 | O1 §3.9.5 |
| `doubleSided=true` | `cullMode='none'`；背面三角参与渲染，且背面法线在光照前取反（`front_facing` 反射判断） | O1 §3.9.5 |
| 正面绕序 | 非蒙皮：node 全局变换行列式 > 0 → CCW（WebGPU `frontFace='ccw'`），< 0 → CW；蒙皮按 skeleton / joint LCA 行列式判定 | O1 §3.7.3 / [[instantiation]]、[[instantiation-skinned]] |
| 体积边界 | `KHR_materials_volume` 非零厚度时，`doubleSided` 对体积行为无效果；不得借其推导内部/外部传播 | O2 `KHR_materials_volume` |

## 5.3 renderMode 与 GBuffer 衔接

| renderMode | OPAQUE / MASK | BLEND |
| --- | --- | --- |
| `forward` / `defer` | 正常输出；MASK 先 discard | 不走此 pass（由 blend pass 处理） |
| `Msaa` / `MsaaInfo` | 正常输出；MASK 先 discard | 不走此 pass |
| `blend` | `materialColor.a >= 1.0` 时 discard（保留半透明片元） | over 混合输出 depth/color |

> 与 `wgsl-authoring-guide.md` §6 的 discard 模板一致；本册不改 SHR `#renderMode` 机制，只冻结 alpha/doubleSided 的语义与状态选择。

## 5.4 D5 验收

| 验收项 | 结论 |
| --- | --- |
| 三模式逐项对齐 §3.9.4–5 | ✅ §5.1 |
| 与 B1 变体 key 的 `renderMode` 维度衔接 | ✅ §5.3（位 6/7/45 已入 RFC-01 A3） |
| 有官方出处 | ✅ 每表列 O1/O2；实现决策显式标「WE3D 决策」 |

---

# 6. S1-D 汇总与待决

| 项 | 冻结内容 | 下游消费 |
| --- | --- | --- |
| D1 | 校验挂点、遍历层级、support 状态、诊断码 | S2 `ExtensionValidator`、D2 取舍表 |
| D2 | O2 快照 27 + Archived 1 + scatter 标注；第一期/第二期逐项判定 | S2/S3/S4 主批 + S5 第二期补齐实施排期、E3 基线 |
| D3 | 批 A 4 项 KHR schema 与互斥判据 | S2 前段实现、e2e 用例 |
| D5 | alpha 三模式、over 混合因子、双面/绕序、renderMode 衔接 | S2 材质管线、B1 变体 key、B3 BRDF include |

**F2 已拍板（2026-11-30）**：P8 required 拒载 / used 告警；P7 批 A = 4 项 KHR。详见 `f2-review-record.md`。**遗留实施项（非设计待决，不阻塞冻结）**：`Alpha-to-Coverage` 默认关闭（bit46 已预留），启用与否归 S2；转码/压缩类 `support` 集合随 S2 实现状态更新。

**一致性核对**：本册未改 `src/we`；与 RFC-01 的 feature 位（18/21/24/25/26/27/28–31/47）、消费点契约、legacy 冻结边界无冲突；与 `wgsl-authoring-guide.md` §6 的 blend/discard 规则一致。全量 O1–O5 + 项目内文档交叉核对归 F1。
