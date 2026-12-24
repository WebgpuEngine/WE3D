# RFC-03 · 光源语义 / 剔除 / shadow / GBuffer `materialKind`（S1-C）

> **状态**：S1-C 已定稿；主 RFC 已于 2026-11-30 标记「已冻结」（F1/F2/F3 完成）。
> **范围**：`S1-工作方案.md` §二 S1-C 的 C1 / C2 / C3 / C4。**不改生产代码**。
> **上游依赖**：RFC-01 §2.4 / §3.2（`ext.lightsPunctual`、`light.*`、`scene.shadowReceiver` 位）、RFC-02（变体矩阵与 LRU）、RFC-04 D3（`KHR_lights_punctual` schema）。
> **出处缩写**：O1–O5 同工作方案 §一；引擎内部机制（剔除 / shadow / `materialKind`）不受规范约束，但必须服务于 glTF 光源的可实现性。

---

## 0. 冻结口径

1. **`st_light` 统一**：dir / point / spot 的衰减、锥角、`range` 截断语义共用一套函数；前向与延迟共用同一份光源缓冲与剔除结果。
2. **`materialKind` 3 bit（0–7）**沿用现有编码位域；legacy `materialKind=1` 冻结，新材质族复用 1（同为 PBR），扩展差异走 feature mask（RFC-01 A3）而非新 kind。
3. **shadow 绑定契约**（`system.wgsl` group0 binding 2/3/4）冻结；PCSS 参数化与 shadowmap 动态化是**演进路径**，不改现有调用点签名。
4. **剔除选型** = clustered 3D grid（P2 建议），CPU 侧 BVH 做几何可见、GPU compute pass 做光源分桶；方向光单列、不占 cluster。
5. 官方字段语义以 **O2 `KHR_lights_punctual`** 为准；现状与本 RFC 不一致处逐项标注「现状 / 冻结口径 / 有意偏离」。
6. 变体轴 `lightingMode` 为 `{forward, defer}`（F2 已冻结，见 `f2-review-record.md` 追加 1），**本册不重新定义**（C1 仅统一光源语义，不触碰变体枚举）。

---

# C1 · 光源语义统一

## 1.1 官方 `KHR_lights_punctual` 字段（O2，Ratified）

| 字段 | 官方默认 / 范围 | 单位 | 适用 |
| --- | --- | --- | --- |
| `type` | 必填：`directional` / `point` / `spot` | — | 三类 |
| `color` | `[1,1,1]`，linear | — | 三类 |
| `intensity` | `1.0` | directional=lux；point/spot=candela | 三类 |
| `range` | 缺省无限；`>0` 才有效 | m | 仅 point / spot |
| `spot.innerConeAngle` | `0` | rad | 仅 spot |
| `spot.outerConeAngle` | `π/4` | rad | 仅 spot |

节点变换继承位置 / 方向，scale 不影响 light 属性（O2）。

## 1.2 `st_light` 字段映射定稿

现状 `struct st_light`（`structOfCamera.wgsl:108-125`，112 B，`baseLight.ts:376-438`）字段：**position / decay / color / intensity / direction / distance / angle(vec2) / shadow / visible / size / kind(0=dir,1=point,2=spot) / id / shadow_map_type / shadow_map_array_index / shadow_map_array_lenght / shadow_map_enable**。

| glTF 字段 | `st_light` 落点 | 冻结语义 |
| --- | --- | --- |
| `type` | `kind`（0/1/2） | `E_lightType.direction/point/spot` 对齐（0/1/2）；`area/ambient` 不进 glTF 路径 |
| `color` | `color` | linear，factor 直乘 |
| `intensity` | `intensity` | dir=lux、point/spot=candela；**不改变现有数值**，仅在公式中按类型区分 |
| `range` | `distance` | `>0` 时截断（见 §1.3）；`0` 视为无限 |
| `spot.inner/outerConeAngle` | `angle.x/y` | 以 cos 域参与锥角衰减（见 §1.3） |
| — | `decay` | 预留；官方 punctual 用物理平方衰减，默认 `decay=2` 语义，**不开放给 glTF 配置** |
| — | `position` | world position（每帧更新），节点变换继承 |

## 1.3 三光源统一公式（冻结）

```text
L = normalize(lightPos - P)        // point / spot
attenuationByDistance(d):
  d2 = dot(d, d)
  falloff = 1 / max(d2, eps)                       // 平方反比
  if (range > 0) falloff *= pow(clamp(1 - sqrt(d2)/range, 0, 1), 4)  // O2 平滑截断（有意实现选择）
spotCone(L):
  cosOuter = cos(angle.y); cosInner = cos(angle.x)
  cone = smoothstep(cosOuter, cosInner, dot(L, normalize(-direction)))
dirLight: L = direction, attenuation = intensity, 无锥角、无 range
point:    attenuation = intensity * attenuationByDistance(d)
spot:     attenuation = intensity * attenuationByDistance(d) * spotCone(L)
```

- 现状差异（`PBRfunction.wgsl:69-80`、`deferRender.fs.wgsl:204-215`）：`kind!=0` 一律 `intensity/(d*d)`，**未用 `distance/range`、`decay`、`angle`**；spot 锥角只在延迟 Phong 分支（`phongfunction.wgsl:113-118`）。
- 现状 Phong point/spot 用 `intensity/length(d)`（一次衰减），与 PBR 平方不一致 → 冻结口径统一为平方反比 + 平滑截断；属**有意偏离现状**（不改 legacy 行为，仅用于新材质族/统一光照函数）。
- 截断形式 `pow(1-d/range,4)` 为 WE3D 实现选择（O2 只规定「range 之外为零」），标注为**有意实现选择**，F2 可改。

## 1.4 C1 验收

三光源语义一致、字段可无损映射（§1.2 表逐行 ✅）；官方出处 O2 `KHR_lights_punctual` ✅；现状差异逐项记录且 legacy 不改 ✅。

---

# C2 · 剔除方案

## 2.1 选型：Clustered 3D Grid（P2）

| 候选 | 结论 | 理由 |
| --- | --- | --- |
| **Clustered（选定）** | ✅ | 3D 网格带深度切片，点/聚光深度衰减均匀；方向光单列不占 cluster；与前向/延迟共用同一 light list 天然契合 |
| Tiled（2D） | ❌ | 无深度维，长深度范围会退化成「tile 内全光源」，对点/聚光深度衰减不友好 |
| CPU-only | ❌ | 1024 光源下 CPU→GPU 每帧上传与逐对象可见判定成为瓶颈 |

## 2.2 CPU / GPU 分界

| 侧 | 职责 | 产出 |
| --- | --- | --- |
| CPU | 补齐 `getVisibleInBVH()`（当前 3 处 `return true`）、对象级视锥/实例可见、光源候选初筛（distance/range + 视锥） | 活跃光源紧凑数组（CPU 侧） |
| GPU compute pass | 按 camera frustum 分 cluster（XY tile × Z slice），对每 cluster 做光源-包围体相交，写 cluster light list | `clusterLightIndex` storage buffer + `clusterLightCount` |

## 2.3 compute pass 产出与消费方（前向 / 延迟共用）

```text
产出：@group(0) 新增 cluster storage buffer（count + index）
消费：
  - 前向 PBR FS：按 pixel 的 cluster id → 遍历 index list（替代 for i in 0..lightNumber）
  - 延迟 deferRender FS：同 cluster id → 同一 index list（同为全屏 pass，可用相同 dispatch 结果）
```

**共用约束**：前向与延迟必须消费**同一份** `clusterLightIndex` / `clusterLightCount`，不得各建一套；cluster 参数（tile 尺寸、Z 切片数）进入 B1 变体 key 或 uniform，但不乘入材质 feature mask（RFC-02 §2.1 光照轴独立）。

## 2.4 1024 光源「声明即可用」门槛

- 现状 `V_lightNumber=8`（`coreDefine.ts:122`）用于 shader 数组替换；`lightsUniformGPUBuffer` 按 `getLightNumber()` 分配。1024 需解除「编译期固定数组 + 全量循环」，改为 storage buffer + cluster list。
- 门槛：CPU 侧活跃光源打包不超 storage buffer 上限；cluster 单格光源数设上限（建议 256，F2 可调），超限按 intensity 截断并告警（不静默错渲染）。
- compute dispatch 每帧一次；前向/延迟不重复 dispatch。

## 2.5 C2 验收

选型与理由 ✅；compute pass 产出/消费方明确、前向延迟共用一份 ✅；1024 门槛路径明确 ✅。属 S4-b 实施范围，S1 只定契约。

---

# C3 · shadow 绑定

## 3.1 绑定契约（冻结）

`system.wgsl:20-24`：group0 binding1 `u_lights`、binding2 `u_shadowmap_matrix`、`binding3` `u_shadowmap_depth_texture`（`texture_depth_2d_array`）、binding4 `u_shadowmap_sampler`（comparison）。**签名不改**，legacy 冻结。

## 3.2 PCSS 参数化

- 现状 `fn_pcss.wgsl`：`shadowMapVisibilityPCSS` / `PCF` / `PCF_3x3` / `Hard` + `getVisibilityOflight`，采样数硬编码（PCSS 100 样本 × 10 rings，见方向文档 §四现状表）。
- 冻结：`sampleCount` / `ringCount` / `lightSize` / `bias` 从硬编码改为 uniform 参数，按**质量档**（low/medium/high）+ **光源距离**选取；档位切换不新增 shader 变体（走 uniform，对齐 RFC-02 fallback 原则）。
- `getVisibilityOflight(onelight, position, normal)` 调用签名不变；内部按档位选 PCSS/PCF/Hard。

## 3.3 shadowmap 分辨率 / 层数动态化演进

| 阶段 | 分辨率 | 层数 | 回滚边界 |
| --- | --- | --- | --- |
| 当前（冻结） | `V_shadowMapSize=1024`（`coreDefine.ts:118`） | 按 `getLightNumber()*6` 预留（`lightsManager.ts:189`） | legacy renderMode 保持现状 |
| 演进 1 | 按质量档选 1024/2048 | 按实际投影面数分配（point=6、dir/spot=1） | 新材质族启用，legacy 不切 |
| 演进 2 | 按光源屏幕占比动态分级 | 动态数组 + 按需重建 | 需独立 e2e 用例与基线（E3） |

- 现状态：`generateShadowMapTexture(layerNumber)` 已按 `shadowIndexID+count` 动态重建纹理，但尺寸固定 1024²；`reNewLightsNumberOfShadow` 预留未用（`lightsManager.ts:133/172`）。
- **回滚边界**：legacy `material.pbr.*` 5 别名与 90 张 GPU 基线使用固定 1024²/每灯 6 面；动态化只对 `material.gltfPbr.*` 与显式 opt-in 场景生效。

## 3.4 C3 验收

绑定契约冻结 ✅；PCSS 参数化（质量档 + 距离）✅；固定 1024²/每灯 6 面的演进路径与回滚边界 ✅。

---

# C4 · GBuffer `materialKind` 编码分配

## 4.1 位域（现有，冻结）

`encodeAndDecode.wgsl:166-275` 的 `encodeLightAndShadowFromU8x4To*` / `decode*`：

```text
packedU8 = acceptShadow<<7 | shadowKind<<4 | acceptlight<<3 | materialKind
materialKind: 3 bit (0..7)   // 当前 8 值上限
```

`deferRender.fs.wgsl:68/139-147` 消费：`0` → 直接 color（无光照）；`1` → PBR；`2` → Phong。

## 4.2 分配表（8 值内）

| kind | 归属 | 状态 | 说明 |
| --- | --- | --- | --- |
| 0 | 无光照 / unlit | 冻结 | 直接输出 color |
| 1 | legacy PBR **和新材质族 `gltfPbr`** | 冻结（值）/ 新族复用 | P4 建议：同为 PBR，扩展差异走 feature mask，不新增 kind |
| 2 | legacy Phong | 冻结 | 不扩展 |
| 3–7 | 预留 | 未分配 | 留给非 PBR 材质族（如未来的 spec-gloss / OpenPBR），需 F2 授权 |

- **与现有 0/1/2 不冲突** ✅；新材质族复用 1 使 `deferRender.fs.wgsl` 的 PBR 分支无需新增 kind 分支（与 B3 共享 BRDF include 一致）。
- `shadowKind`（3 bit）语义保持，不参与本次分配。

## 4.3 C4 验收

新材质族 kind 明确（复用 1）✅；legacy=1 冻结 ✅；8 值上限内且不与 0/1/2 冲突 ✅。

---

# 5. S1-C 汇总与待决

| 项 | 冻结内容 | 下游消费 |
| --- | --- | --- |
| C1 | `st_light` 字段映射、三光源统一公式 | S2 glTF 光源解析；S3 defer 全屏光照统一、S4 统一光照函数 |
| C2 | clustered 选型、CPU/GPU 分界、compute 产出/消费、1024 门槛 | S4-b 剔除 pass |
| C3 | shadow 绑定冻结、PCSS 参数化、分辨率/层数演进与回滚 | S4-c 阴影动态化 |
| C4 | `materialKind` 3 bit 分配、新族复用 1 | S2 deferRender 消费、E3 基线 |

**F2 已拍板（2026-11-30）**：P2 Clustered + CPU BVH/GPU compute；P4 复用 `kind=1`；`range` 四次平滑截断；cluster 单格上限 256。详见 `f2-review-record.md`。

**一致性核对**：本册未改 `src/we`；与 RFC-01 §2.4/§3.2/§3.3、RFC-02 §2.1、RFC-04 D3、O2 `KHR_lights_punctual`、`gbuffer-design.md`、`wgsl-authoring-guide.md` 无冲突；official 出处可追溯（O2 一条）。全量 O1–O5 + 项目内文档交叉核对归 F1。
