# RFC-05 · bindgroup / 公共 API / 基线 / legacy 冻结（S1-E）

> **状态**：S1-E 已定稿；主 RFC 已于 2026-11-30 标记「已冻结」（F1/F2/F3 完成）。
> **范围**：`S1-工作方案.md` §二 S1-E 的 E1 / E2 / E3 / E4。**不改生产代码**。
> **上游依赖**：RFC-01（材质 schema / feature mask）、RFC-02（变体 key）、RFC-03（光源 / `materialKind`）、RFC-04（扩展校验 / alpha）。
> **出处**：项目内 `design/shaders/wgsl-authoring-guide.md`、`AGENTS.md` §三/§四、O5 官方资产截图语义（D4/E3）。

---

## 0. 冻结口径

1. group0/1/2/3 手动布局冻结；**material FS 不写 `@group(2)` 声明**（动态注入）。
2. 新增公共 API 必须入 `src/we/index.ts` barrel，并由 `check:exports` + `export-baseline.json` ratchet 兜底。
3. 现有 **90 个 e2e 用例 / 90 张 GPU 基线**（2026-11-30 实测）零改动；新材质/新扩展另建用例与基线。
4. legacy `PBRMaterial.ts` + `PBR.fs.wgsl` + `material.pbr.*` 5 别名 + `materialKind=1` 冻结为 legacy，仅收 bugfix。
5. 官方 O5 截图是**视觉参考**，不是可严格复现基线（缺相机/HDRI/曝光定义）——严格基线一律自产 GPU 硬件版。

---

# E1 · bindgroup 契约定稿

## 1.1 现有布局（`wgsl-authoring-guide.md` §2）

| group | 职责 | 声明方式 | 冻结 |
| --- | --- | --- | --- |
| 0 | system（相机/灯光/阴影：`u_mvp`/`u_lights`/阴影矩阵/深度纹理/采样器） | `#includeFile "system/system.wgsl"` | ✅ |
| 1 | entity（uniform/instance/world matrix；morph/skin 追加 binding3） | `#includeFile "entity/bindgroup_entiy_base.wgsl"` | ✅ |
| 2 | 材质（uniform/纹理/采样器） | 材质 TS `getGroupAndBindingString()` 动态注入，**wgsl 不写** | ✅ |
| 3 | 灵活（默认 IBL） | `#includeFile "graphic/bindgroup3/bindgroup.wgsl"` | ✅ |

`initUniformPart()` 固定 `DC_bindGroupLayouts = new Array(4)`，按 layoutNumber 0/1/2/3 手动填充（`DrawCommandGenerator.ts`）；WGSL 的 `@group/@binding` 必须严格一致，禁止 `layout:'auto'`。

## 1.2 新材质族 `GltfPBRMaterial` 布局

- group0 / group1 / group3：**完全沿用**上表；C2 的 cluster storage buffer 作为 group0 演进位（新增 binding，不改既有 0–4）。
- group2：按 feature mask 确定性分配 binding 序号（RFC-01 A3 / RFC-02 B1），由 TS 动态注入；**FS 中只引用变量名，不声明**。
- pipeline layout 仍手动；同一 `(variantKey, bindGroupLayoutIds, vertexLayout)` 命中同一 pipeline，避免 LRU(60) 抖动（RFC-02 B2）。
- 全屏 pass（deferRender / toneMapping / FXAA）沿用 `wgsl-authoring-guide.md` §11 独立布局，不套用 0/1/2/3。

## 1.3 E1 验收

新族遵守 guide §2/§5/§11 ✅；与 `DrawCommandGenerator.initUniformPart()` 手动布局一致 ✅；`@group(2)` 零手写声明 ✅。

---

# E2 · 公共 API 清单

## 2.1 新增导出（S2 实施时落 barrel）

| 符号 | 来源（规划） | 归属 |
| --- | --- | --- |
| `GltfPBRMaterial` + `IV_GltfPBRMaterial` | `core/material/gltfPBR/` | 新材质族主入口 |
| `GltfMaterialParser` + 规范化 description 类型 | `core/gltf/` | 唯一消费点（RFC-01 A2） |
| `ExtensionValidator` + 诊断码类型 | `core/gltf/` | 扩展校验（RFC-04 D1） |
| 光源语义映射工具（C1） | `core/light/` | `KHR_lights_punctual` → `st_light` |

现有 `PBRMaterial` / `IV_PBRMaterial` / `WePbrMaterial`（`index.ts:179-180/301`）保持导出不变（legacy 冻结）。

## 2.2 ratchet 要求

- `src/we/index.ts` 是唯一公共边界（`AGENTS.md` §二.4）；新增符号显式追加，**不写深层相对路径**。
- `npm run check:exports` 比对 `scripts/export-baseline.json`（scope：未入 barrel 的存量游离导出，当前 410 量级）；新游离导出必须入 barrel，否则硬失败。
- 新增公共 API 同步更新 `docs/`？——**否**：`docs/` 为 typedoc 产物，按 `AGENTS.md` §一/§四随版本或 tag 流程重建，不手改。

## 2.3 E2 验收

每个新增导出有归属并入 barrel ✅；ratchet 覆盖新导出 ✅；legacy 导出不变 ✅。

---

# E3 · 基线策略

## 3.1 官方视觉参考 vs 自产严格基线

| 类别 | 来源 | 用途 | 是否严格基线 |
| --- | --- | --- | --- |
| 官方截图 | O5 `Models/<Name>/screenshot/screenshot.jpg` | 视觉参考（D4） | ❌ 无统一相机/HDRI/曝光定义，不可严格复现 |
| 自产基线 | GPU 硬件版 Playwright 快照 | 逐帧 diff 比对 | ✅ 相机/环境/曝光/资产版本固定并写入用例 |

若要将官方截图升级为严格基线，须先定义相机/环境/曝光的**可复现来源**（对齐 D4 的官方 JS 要求）并单独成文；S1 不做。

## 3.2 legacy 基线零改动

- 实测：15 个用例目录、90 个 `.html` 用例、`tests/e2e/baseline/` 90 个基线文件（2026-11-30）。方向文档「89 用例」为旧口径，以实测 90 为准。
- `material.pbr.*` 5 别名、`materialKind=1`、`PBR.fs.wgsl` 的既有输出均不因新材质/新扩展改动；`npm run test:e2e` 与 GPU 基线逐帧比对必须保持全绿。

## 3.3 新用例基线口径

- 只为**新增/受影响**用例生成基线（局部更新，不全量）；基线由 `npm run test:baseline`（GPU 硬件版 `--update-snapshots`）产出并提交 git。
- 新增/删除/改名用例后跑 `npm run e2e-index` 刷新 `e2e-cases/index.html`。
- 软件版 `test:e2e:software` 与 GPU 基线比对差值，不另产基线。
- 改动 `src/we` 须跑完整 `npm run ci`（含 e2e）；仅文档改跑 `npm run ci:no-e2e`（`AGENTS.md` §三.1）。

## 3.4 像素对齐容差（建议，F2 追认）

新材质核心 MR 场景与 legacy 的像素差异：建议逐像素 diff 均值 ≤ 2/255、最大 ≤ 8/255（仅作 S2 对照的**初始判据**，非官方门槛）；超差须记录差异原因并单独出基线，不得直接改 legacy 基线。D3 不预设性能口径，本条只约束视觉一致性。

## 3.5 E3 验收

官方截图 vs 自产基线定义不混用 ✅；90 张基线零改动承诺 ✅；新用例局部更新与门禁纪律 ✅。

---

# E4 · legacy PBR 冻结边界

## 4.1 冻结清单（P5）

| 类别 | 冻结对象 | 备注 |
| --- | --- | --- |
| TS | `src/we/core/material/PBR/PBRMaterial.ts` | 含 `IV_PBRMaterial` / `WePbrMaterial` 导出 |
| WGSL | `src/we/core/shaders/material/PBR/PBR.fs.wgsl` | 现有 `if(kind)` 参数分支不改 |
| SHR 别名 | `material.pbr.{forward,defer,Msaa,MsaaInfo,blend}` 5 项（`include.ts`） | 不改注册与 `E_shaderRegisterAlianName` |
| 编码 | GBuffer `materialKind=1`（RFC-03 C4） | 不重分配 |
| 共享 include | `PBRfunction.wgsl` 的数值输出 | S2 抽取 BRDF include 时允许搬移/重排，但数值输出不变 |

## 4.2 「只收 bugfix」白名单

允许：崩溃/编译失败/与官方 §3.9 数值口径明确相悖的修复（须附官方出处与回归用例）。
禁止：为新扩展加分支、改参数语义、改 `renderMode` 分支、改 `materialKind`、重出 legacy 基线。
白名单外的改动一律走新材质族 `GltfPBRMaterial`。

## 4.3 与 S2/S3/S4 关系

legacy 继续服务非 glTF 与既有基线；新族承担 glTF 扩展、feature mask 特化、clustered 剔除与 shadow 动态化。两条路径**不共享编译期变体 key**（RFC-02 B1），但**共用纯函数 BRDF include**（RFC-02 B3）。

## 4.4 E4 验收

冻结清单明确 ✅；bugfix 白名单口径 ✅；与 RFC-02/03 的共用/隔离边界清晰 ✅。

---

# 5. S1-E 汇总与待决

| 项 | 冻结内容 | 下游消费 |
| --- | --- | --- |
| E1 | group0/1/2/3 布局、新族动态 group2、全屏 pass 独立布局 | S2 shader 注册与 pipeline |
| E2 | 新增导出清单、barrel + ratchet | S2 公共 API 实施 |
| E3 | 官方截图 vs 自产基线、90 基线零改动、局部更新 | S2/S3/S4 新用例与门禁 |
| E4 | legacy 冻结清单与 bugfix 白名单 | S2 新族隔离、E3 基线保护 |

**F2 已拍板（2026-11-30）**：E3 像素容差均值 ≤ 2/255、最大 ≤ 8/255；E2 命名 `GltfPBRMaterial` / `GltfMaterialParser` / `ExtensionValidator`。详见 `f2-review-record.md`。**遗留实施项（非设计待决，不阻塞冻结）**：cluster storage buffer 在 group0 的具体 binding 序号与 C2 联动，归 S4-b 定。

**一致性核对**：本册未改 `src/we`；与 `wgsl-authoring-guide.md` §2/§5/§11、`AGENTS.md` §三/§四、RFC-01~04 无冲突；90 用例/90 基线为实测值。全量交叉核对归 F1。
