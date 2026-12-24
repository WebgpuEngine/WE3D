# RFC · glTF PBR v2 + 光照架构（S1 总入口）

> **状态**：✅ **已冻结（2026-11-30）** —— S1-A ~ S1-E 全部成文，F1 交叉核对完成，F2 的 15 项待决全部拍板收敛，F3 状态已同步。
> **工作方案**：`S1-工作方案.md`（2026-11-27 定稿，2026-11-30 本地一手资料复核）。
> **定位**：纯设计阶段，不改生产代码；S2 直接按本 RFC 分册实施。
> **官方依据**：O1 glTF 2.0.1 规范、O1s 规范源文件、O2 KHR 扩展注册库、O3 Sample Renderer、O4 Sample Viewer、O5 Sample Assets；URL 与强制引用规则见 `S1-工作方案.md` §一。

---

## 1. 文档地图

| 分册 | 覆盖任务 | 状态 | 文件 |
| --- | --- | --- | --- |
| RFC-01 | A1 材质 schema / A2 消费点 / A3 feature mask | ✅ 已定稿（S1-A） | `rfc-01-material-schema.md` |
| RFC-02 | B1–B4 变体 key / 矩阵 / BRDF include / SHR 复核 | ✅ 已定稿（S1-B） | `rfc-02-variants-brdf-shr.md` |
| RFC-03 | C1–C4 光源 / 剔除 / shadow / materialKind | ✅ 已定稿（S1-C） | `rfc-03-lighting-and-shadow.md` |
| RFC-04 | D1–D5 扩展校验 / 分批 / 批 A schema / alpha·双面 | ✅ 已定稿（S1-D） | `rfc-04-extensions-and-alpha.md` |
| RFC-05 | E1–E4 bindgroup / API / 基线 / legacy 冻结 | ✅ 已定稿（S1-E） | `rfc-05-contract-api-baseline.md` |
| 汇总 | F1 交叉核对 / F2 评审 / F3 状态更新 | ✅ F1 / F2 / F3 全部完成（2026-11-30） | `f2-review-record.md`（15 项拍板记录） |

---

## 2. 顶层决策索引（来自工作方案，F2 已追认）

| # | 决策 | 本 RFC 当前落点 |
| --- | --- | --- |
| D1 | legacy PBR 到 S1 冻结为 legacy；S1 不改 `PBRMaterial.ts` / `PBR.fs.wgsl` | RFC-05 E4；RFC-01 只读引用其边界 |
| D2 | `GltfPBRMaterial` 切换时点 = 批 A 完成 + 核心 MR 与 legacy 像素对齐后（S2） | RFC-01 定义 schema/消费点，不切换 |
| D3 | 性能对照口径推迟 | RFC-02/03 不预设指标 |
| D4 | 官方 GLSL 以原理参考为主，不直译、不 vendor | RFC-02 B3 Appendix B oracle；RFC-04 D3 参考模型表 |
| D7 | 不引入云端 e2e/perf 门槛 | RFC-05 E3 基线策略仅本地 |

---

## 3. 验收总表（S1-A ~ S1-E，全部成文）

| 项 | 验收判据 | 证据 | 状态 |
| --- | --- | --- | --- |
| A1 | 官方 §5.19 字段按工作方案枚举全量勾稽（12 项，计数口径见 RFC-01 §1.2）；§3.9 数值口径齐备；批 B + Archived schema 入表；可 JSON 序列化 | `rfc-01-material-schema.md` §1.2 / §1.2.1 / §1.4 / §1.5 | ✅ |
| A2 | 唯一消费点；Default material / cameras / morph / JOINTS 核心规范路径；扩展校验钩子；与 `GltfDataAtTransform` 边界清晰 | `rfc-01-material-schema.md` §2.1–2.4 | ✅ |
| A3 | 每 feature 唯一 64-bit 位；mask 确定性 hash；OpenPBR 位预留且零实现 | `rfc-01-material-schema.md` §3.2 / §3.3 | ✅ |
| D1 | `extensionsRequired ⊆ extensionsUsed` 硬校验；required 未支持拒载；used 未知告警；覆盖各层 `extensions` | `rfc-04-extensions-and-alpha.md` §1 | ✅ |
| D2 | O2 快照 27 + Archived 1 + scatter 标注；第一期材质 14+1 逐项；第二期 13 项占位；核心特性分表 | `rfc-04-extensions-and-alpha.md` §2 | ✅ |
| D3 | 批 A 4 项 KHR schema、官方字段/默认/出处、unlit 与 emissive_strength 互斥判据 | `rfc-04-extensions-and-alpha.md` §3 | ✅ |
| D5 | alpha 三模式、over 混合因子、双面/绕序、renderMode 衔接 | `rfc-04-extensions-and-alpha.md` §5 | ✅ |
| B1 | 变体 seed 编码、FNV-1a 分离、与 `computeVariantKey` 边界 | `rfc-02-variants-brdf-shr.md` §B1 | ✅ |
| B2 | 变体矩阵维度、K/G/H 阈值、fallback、LRU(60) 交互 | `rfc-02-variants-brdf-shr.md` §B2 | ✅ |
| B3 | `brdf/` include 目录、Appendix B 勾稽表、legacy/新材质二义消除 | `rfc-02-variants-brdf-shr.md` §B3 | ✅ |
| B4 | `splitByLine` 行尾复核、`#ifFeature` 特化规划 | `rfc-02-variants-brdf-shr.md` §B4 | ✅ |
| C1 | 三光源语义统一、`KHR_lights_punctual` 字段无损映射 | `rfc-03-lighting-and-shadow.md` §C1 | ✅ |
| C2 | clustered 选型、CPU/GPU 分界、compute 产出/消费、1024 门槛 | `rfc-03-lighting-and-shadow.md` §C2 | ✅ |
| C3 | shadow 绑定冻结、PCSS 参数化、分辨率/层数演进与回滚 | `rfc-03-lighting-and-shadow.md` §C3 | ✅ |
| C4 | `materialKind` 3 bit 分配、新族复用 1、legacy=1 冻结 | `rfc-03-lighting-and-shadow.md` §C4 | ✅ |
| E1 | group0/1/2/3 布局、新族动态 group2、全屏 pass 独立布局 | `rfc-05-contract-api-baseline.md` §E1 | ✅ |
| E2 | 新增导出清单、barrel + ratchet | `rfc-05-contract-api-baseline.md` §E2 | ✅ |
| E3 | 官方截图 vs 自产基线、90 基线零改动、局部更新 | `rfc-05-contract-api-baseline.md` §E3 | ✅ |
| E4 | legacy 冻结清单与 bugfix 白名单 | `rfc-05-contract-api-baseline.md` §E4 | ✅ |

**待决项：0（全部收敛）**。15 项待决（P1–P9 + 6 项追加）已于 2026-11-30 逐项拍板，记录见 `f2-review-record.md`；退出条件 6 已满足。

---

## 4. 官方出处与一致性核对

| 核对项 | 当前状态 |
| --- | --- |
| 官方一手来源可追溯（O1–O5） | ✅ 本地镜像 manifest 已就位（2026-11-30）；RFC-01 每条 glTF 条目均有 O1/O2 出处 |
| Material §5.19 字段勾稽表 | ✅ RFC-01 §1.2 |
| Appendix B BRDF 勾稽表 | ✅ RFC-02 §3.2（D/G/F/metal/dielectric/IBL 逐项，含有意偏离标注） |
| 官方扩展取舍表（O2 快照 27 + Archived 1） | ✅ RFC-04 §2（第一期 14+1+scatter、第二期 13 项逐项覆盖） |
| 项目内文档一致性（方向文档 / gbuffer / SHR / WGSL guide） | ✅ F1 已全量核对（见 §6）：方向 J3/J5/J6、8.2/8.8、WGSL guide §2/§5/§6/§11、SHR 行尾、gbuffer 位域均无矛盾 |
| 官方出处勾稽表（F1） | ✅ 见 §6；glTF 条目全部有 O1/O2 精确出处，无出处项 0 |
| 无生产代码改动 | ✅ 本阶段仅产出 `design/` 下 Markdown |

---

## 5. 不变量（S2 实施时不得破坏）

1. `src/we/index.ts` 是唯一公共 API 入口；新增导出走 `check:exports`。
2. 材质 FS 不写 `@group(2)`；`@group(0/1/2/3)` 遵守 `wgsl-authoring-guide.md` 与手动 pipeline layout。
3. WGSL 源文件由 `.gitattributes` 统一 LF；`splitByLine()` 按 `/\r?\n/` 切分（LF/CRLF 双兼容，输出 `\n` 归一），不依赖 CRLF（RFC-02 §B4）。
4. 现有 GPU 基线零改动（实测 90 用例 / 90 基线，RFC-05 E3）；新材质/新扩展另建 e2e 用例与基线。
5. legacy `material.pbr.*` 5 别名与 `materialKind=1` 不受新路径影响（RFC-05 E4）。

---

## 6. F1 交叉一致性核对记录（2026-11-30）

### 6.1 官方出处勾稽表（glTF 条目）

| 主题 | 官方出处 | RFC 落点 | 状态 |
| --- | --- | --- | --- |
| Material §5.19 字段 / §3.9 数值口径 | O1 §5.19 / §3.9（含 sRGB、线性乘、`F0=0.04`、normal/occlusion/emissive） | RFC-01 §1.2 / §1.2.1 | ✅ 逐字段 |
| Default material / cameras / morph / JOINTS | O1 §3.9.6 / §3.10 / §3.7.2.2 / §3.7.2.1 | RFC-01 §2 | ✅ 核心规范，非 KHR |
| `extensionsUsed` / `extensionsRequired` | O1 §3.12 / §5.17.1–2 | RFC-04 §1（D1） | ✅ required ⊆ used、required 未支持拒载 |
| 扩展全集（27 + Archived 1 + scatter 标注） | O2 `extensions/2.0/Khronos/` 本地快照 + `Archived/` | RFC-04 §2（D2） | ✅ 锁定版本，分两期 |
| 批 A 4 项 KHR schema | O2 `KHR_texture_transform` / `emissive_strength` / `unlit` / `lights_punctual` | RFC-04 §3（D3） | ✅ 字段/默认/依赖/出处 |
| alpha / 双面 | O1 §3.9.4–5（alpha-coverage / double-sided） | RFC-04 §5（D5） | ✅ 三模式 + over + 法线反转 |
| BRDF oracle | O1 Appendix B.1/B.2（Normative）、B.3（Informative） | RFC-02 §B3 | ✅ 逐项勾稽 + 有意偏离标注 |
| punctual light 语义 | O2 `KHR_lights_punctual` | RFC-03 §C1 | ✅ type/color/intensity/range/spot 映射 |
| 官方截图语义 | O5 `Models/<Name>/screenshot/screenshot.jpg`（无统一相机/HDRI/曝光） | RFC-05 §E3 | ✅ 仅视觉参考，不作严格基线 |

**无官方出处的 glTF 条目：0**。引擎内部机制（feature mask / 变体 / 剔除 / shadow / `materialKind` / bindgroup）按工作方案 §一不要求规范出处，已在各 RFC 标「WE3D 决策」。

### 6.2 项目内文档一致性核对

| 文档 | 核对结论 | 落点 |
| --- | --- | --- |
| `WE3D-下一步开发方向分析与建议.md` J3/J5/J6 | 新材质族 + 共享 BRDF + 编译期特化；光照与 PBR v2 同步设计；编辑器契约前置 | RFC-01/02/03 无矛盾；J5 的「四件事」全部落到 RFC-03/05 |
| 同文档 §四 方向2/3、§八 8.2/8.8 | S3-b/c/d（旧 S4-b/c/d / 更早 S3-b/c/d）；clustered 剔除、shadow 动态化、SHR 行尾复核；defer 全屏光照归 S5 兼容补齐 | RFC-03 §C2/§C3、RFC-02 §B4 无矛盾 |
| `design/gbuffer/gbuffer-design.md` | GBuffer 4 attachments、`materialKind` 位域 | RFC-03 §C4 沿用 3 bit 编码，无冲突 |
| `design/shaders/shader-register-mechanism.md` | `#` 指令处理、`splitByLine()` | ✅ 该文档 §5.4/§8 旧表述（要求 CRLF）已于 2026-11-30 更新为 `/\r?\n/` 双兼容，与源码一致（RFC-02 §B4 勘误） |
| `design/shaders/wgsl-authoring-guide.md` | group0/1/2/3 与手动 layout、§6 discard、§11 全屏 pass | RFC-05 §E1、RFC-04 §D5 一致 |
| 方向文档 §五 8.11 / §八「透明渲染」/ §六「独立渲染特性序列」（A-Buffer 条目） | A-Buffer 为独立立项的 BLEND 合成后端，不改 D5 冻结的 over 排序契约；RFC-04 §5.1 已补「实现选择边界」并在 F2 §4 完成冻结后修订登记 | ✅ 与 S1 冻结项无冲突（2026-12-02 复核） |

### 6.3 内部矛盾处理

- 方向文档「89 用例 / 89 基线」为 2026-11-18 快照；2026-11-30 实测 **90 / 90**，RFC-05 §E3 以实测为准（口径差异已记录）。
- **CRLF 勘误（2026-11-30 验证并修复）**：方向文档 §8.8「设计文档称依赖 CRLF」**属实**——`shader-register-mechanism.md` §5.4/§8 及 `design/workBuddy/` 两份手册确有旧表述。F1 原判「无对应声明、属失准提示」有误，已更正：源码 `splitByLine()` 为 `/\r?\n/`（双兼容，提交 `95a75d3` 修复），`.gitattributes` 统一 LF（提交 `940d142`）；RFC-01 §3.4、RFC-02 §B4 及上述 3 份项目既有文档均已同步为双兼容口径，**无剩余遗留项**。
- `KHR_materials_scatter` 在线 main 有、O2 本地快照无；RFC-04 §D2 标「在线来源、本地待更新」，不阻塞冻结。
- 本轮**未改生产代码**，无需跑 `test:baseline`；文档提交按 `AGENTS.md` §三走 `ci:no-e2e`。

---

## 7. 架构增补登记（2026-12-07，冻结后修订登记）

> 本节**不改动 S1 已冻结的技术决策**（RFC-01~05 / F2 15 项拍板 / §5 不变量全部不变），只登记后续阶段新增的架构层方案，按 `f2-review-record.md` §4 第 3 条留痕。

| 增补 | 内容 | 归属 | 文档 |
| --- | --- | --- | --- |
| 阶段顺序 | 2026-12-07 二次重排：S2 forward 完整性 → S3 Clustered Forward → S4 透明独立补齐 → S5 defer 兼容补齐 → S6 扩展第二期 → S7 能力补齐 → S8 上层生态。`22f984f` 的旧顺序仅作历史锚点 | 2026-12-07 用户决策 | `../README.md`、`../WE3D-下一步开发方向分析与建议-20261118.md` §六 |
| 阶段顺序（三次重排） | 2026-12-10 三次重排：S2 forward → S3 Clustered Forward → S4 透明 → S5 defer 兼容 → **S6 gltfPbr material 性能调优** → **S7 渲染竖向优化（不透明 BVH + 距离顺序提交）** → **S8 扩展第二期（原 S6）**。原 S7 能力补齐 / S8 上层生态移出主路线，分别成为独立项目草案（见上级目录 `../WE3D-能力补齐独立项目草案-20261210.md`、`../WE3D-上层与生态独立项目草案-20261210.md`）；不改变 S1 已冻结的技术决策 | 2026-12-10 用户决策 | `../README.md`、`../WE3D-下一步开发方向分析与建议-20261118.md` §一 / §六 |
| 阶段顺序（四次重排） | 2026-12-16 四次重排：新增 **S8 glTF VS buffer BOL 整合**，原 S8 扩展第二期（原 S6）顺延为 **S9**；S0–S7 不变。原 S7 能力补齐 / 原 S8 上层生态仍为独立项目草案；不改变 S1 已冻结的技术决策 | 2026-12-16 用户决策 | `../README.md`、`../WE3D-下一步开发方向分析与建议-20261118.md` §一 / §六 |
| defer 契约预留 | 复核 `E_GBufferNames.pbr` = `rgba32uint` / 128bit / 16 个 8bit 字段（已满）；8 项 lobe 参数零进入 GBuffer；新增独立 lobe 数据通道的容量核算与字段清单；P-01/02/03 契约回填 | S2 定语义、S5 defer 兼容实现 | `../gbuffer/README.md` §1–§2 |
| 透明三路径 | 不透明 / alpha 透明（coverage）/ 物理透明（BTDF）三路径表；alpha 与物理透明共用 `RC[transparent]` 按距离排序；对齐 O3 的 transparent 前一次共享 backdrop copy；`rfc-04 §5.3` 补物理透明列 | S4 透明独立补齐 | `../transparent/README.md` §1、§4 |
| 难度分级与覆盖率 | 8 项扩展 L/M/H 分级、O2 快照材质类 14 项口径 8/14≈57%、落地覆盖率 2/14≈14% | 方案级 | `../gbuffer/README.md` 附录 A |
| GBuffer 兼容设计 | `shadow` 合并（acceptShadow 1bit + shadowKind 3bit → 1 字节，腾出 `pbr.a` 低 8bit）、5 项 lobe 透传 + sheen IBL、36→68B 预算与新旧构造对照；仅作为 S5 defer 兼容投影，不是 S3 Clustered Forward 前置 | S5 实现；S2 定契约 | `../gbuffer/README.md` §3–§5、`../gbuffer/关于ClusteredForward的GBuffer扩展理解.md` |
| 设计缺陷登记 | 18 项缺陷按主题并入两份唯一入口：GBuffer / defer 相关见 GBuffer 方案 §8，透明 / 透射相关见透明方案 §8 | 方案级 | `../gbuffer/README.md` §8、`../transparent/README.md` §8 |

**§5 不变量兼容性核对**：新增方案均不改 `src/we`、不改 legacy 5 别名 / `materialKind=1`、不新增游离导出、不重出既有 90 张 GPU 基线；`rfc-04 §5.3` 的三路径扩表属冻结后修订，已在透明方案 §1 登记；gltfPbr 新 e2e 用例仍受 `AGENTS.md` §三.5 人工复核门槛约束。
