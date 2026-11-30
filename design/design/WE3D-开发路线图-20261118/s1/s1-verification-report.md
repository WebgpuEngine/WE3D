# S1 阶段设计验证报告（2026-11-30）

> **验证对象**：`s1/` 下已冻结的 S1 RFC 全套（主 RFC + RFC-01~05 + F2 评审记录 + 工作方案/README/方向文档状态）。
> **方法**：按工作方案 §四 7 条退出条件逐条核对；跨 RFC 一致性对读；源码行号与官方出处抽查；状态残留全文检索；`npm run ci:no-e2e` 门禁。
> **结论**：**验证通过**。7 条退出条件满足；发现并修复 7 类文档级缺陷，均**不改变已拍板的技术决策**；CRLF 旧表述遗留项已于 2026-11-30 一并修复（3 份项目既有文档），无剩余条件。

---

## 1. 退出条件逐条核对（工作方案 §四）

| # | 退出条件 | 证据 | 结论 |
| --- | --- | --- | --- |
| 1 | 主 RFC 成文 + 与 J3/J5/J6、`gbuffer-design.md`、SHR/WGSL guide 无矛盾 | 主 RFC §6.2 核对表；§6.3 内部矛盾处理；SHR 文档旧表述已修复 | ✅ |
| 2 | 官方强制依据核对通过，glTF 条目无出处项为 0；§5.19 / Appendix B 勾稽表齐备；取舍表 27+1 逐项完成 | 主 RFC §6.1 勾稽表；RFC-01 §1.2（12 行）；RFC-02 §3.2（11 项）；RFC-04 §2.2（15 行逐项有 O2 出处/阶段）；`design/.refs/gltf/manifest.json` 实测存在 | ✅ |
| 3 | A1–D5、E1–E4 每项有可验证验收口径 | 主 RFC §3 验收总表 21 项，每项指向分册 | ✅ |
| 4 | legacy PBR 冻结边界定稿 | RFC-05 §E4（文件/别名/kind/白名单）；P5 已拍板 | ✅ |
| 5 | P1–P9 全部拍板收敛，无悬空项 | `f2-review-record.md` §1：9 项（P9 为 11-27 拍板、11-30 确认维持） | ✅ |
| 6 | 用户评审通过，主 RFC 标记「已冻结」 | 主 RFC 状态行；F2 15 项逐项选择；F3 已同步 3 处状态文档 | ✅ |
| 7 | 无生产代码改动 | `git status`：仅 `design/` 下 3 改 + 8 新增；`src/we` 零改动 | ✅ |

**补充核对**：F2 追加 6 项 + P3 联动项共 7 行全部 ✅；§2.1 补录 4 项「遗留实施项」（非设计待决）。

---

## 2. 跨 RFC 一致性对读

| 主题 | 对读结果 | 结论 |
| --- | --- | --- |
| 变体 seed / FNV-1a / 三元组身份 | RFC-01 §3.3.3/4/5 ↔ RFC-02 §B1 完全一致 | ✅ |
| `materialKind` 3 bit / 复用 1 | RFC-03 §C4 ↔ 主 RFC §5.5 ↔ RFC-05 §E4 ↔ P4 拍板一致 | ✅ |
| BRDF oracle（B.2 Normative / B.3 Informative） | RFC-02 §B3 判据与主 RFC §6.1 一致；有意偏离项（Schlick-GGX）已标注 | ✅ |
| 像素容差 2/255 · 8/255 | RFC-05 §3.4 ↔ F2 追加 6 ↔ 主 RFC §3 一致 | ✅ |
| bindgroup 0/1/2/3 与全屏 pass 独立布局 | RFC-05 §E1 ↔ `wgsl-authoring-guide.md` §2/§11 一致 | ✅ |
| 光源字段（`KHR_lights_punctual` → `st_light`） | RFC-03 §C1 ↔ RFC-04 §3.1 ↔ RFC-01 §2.4（`ext.lightsPunctual` bit38）一致 | ✅ |
| 90 用例 / 90 基线 | 实测 `e2e-cases` 15 目录、90 个 html、`tests/e2e/baseline` 90 文件 | ✅ |

---

## 3. 发现的问题与修复

### 3.1 事实性矛盾（阻断级，已修复）

| # | 问题 | 核实 | 修复 |
| --- | --- | --- | --- |
| 1 | **CRLF 结论互矛盾**：RFC-01 §3.4 写「WGSL 必须 CRLF、`code.split('\r\n')`」；RFC-02 §B4 与主 RFC §5.3 写「`/\r?\n/` 双兼容」 | 源码 `shaderRegister.ts:332-334` = `code.split(/\r?\n/)`；`:264/:278` 同；`.gitattributes` = `* text=auto eol=lf`（提交 `940d142` 实测存在） | RFC-01 §3.4 改为勘误，指向 RFC-02 §B4 |
| 2 | **F1 / RFC-02 误判方向文档 §8.8**：称「`design/` 无 CRLF 声明、属失准提示」 | **属实**：`design/shaders/shader-register-mechanism.md` §5.4 写「按 `\r\n` 切分」、§8 第 1 条写 `code.split('\r\n')` + 要求 CRLF；`design/workBuddy/core/01-设计思路.md`、`03-API速查手册.md` 亦记「硬编码 `\r\n`」；`design/gbuffer/normal-buffer-format.md:176` 记录 2026-11-05 提交 `95a75d3` 已修复 | RFC-02 §B4 与主 RFC §6.2/§6.3 更正为「方向文档属实，设计文档为修复前旧表述，运行时源码已双兼容」 |

**已一并修复（2026-11-30）**：`design/shaders/shader-register-mechanism.md` §5.4/§8、`design/workBuddy/core/01-设计思路.md` §3.9、`design/workBuddy/core/03-API速查手册.md` 三处旧表述均已更新为 `/\r?\n/` 双兼容，并标注修复提交 `95a75d3` / `.gitattributes` 提交 `940d142`。

### 3.2 数值错误（已修复）

| # | 问题 | 核实 | 修复 |
| --- | --- | --- | --- |
| 3 | RFC-02 §1.2 seed 例 `0x0000000000400001` 标注为 `baseColorTexture + clearcoat` | `0x400000 = 2^22` → bit22 = `ext.iridescence`（RFC-01 §3.2）；clearcoat 是 bit20 = `0x100000` | 改为 `0x0000000000100001`（bit0 + bit20）；补注 `maskHex` = `0x` + 16 位大写 hex |

### 3.3 归属与口径不严密（已修复）

| # | 问题 | 修复 |
| --- | --- | --- |
| 4 | `lightingMode` 归属：RFC-01 §3.3.6 写「由 C1 冻结」，但 RFC-03 C1 明确不重新定义，最终由 F2 追加 1 拍板 | RFC-01 §3.3.6、RFC-02 §0.3、RFC-03 §0.6 统一为「F2 拍板冻结 `{forward, defer}`」 |
| 5 | RFC-02 §2.1 位域边界未明示：22 位只列 core 0–9 + ext 16–27，未说明为何排除 bit 28–31/45/46/47/48–55 | 补「位域边界」段：预留位不产生变体；45/46 归 `renderMode=blend`；48–55 恒 0；预留位启用需重算基数 |

### 3.4 状态残留（已修复）

| # | 问题 | 修复 |
| --- | --- | --- |
| 6 | 冻结后 5 个分册状态头仍写「待 F1 汇总后标记已冻结」；4 个分册末尾仍列「待决（F2 追认）」；主 RFC §2 标题仍写「待 F2 追认」；RFC-01 §3.4 仍写「P4/C4 待拍板」；RFC-01/RFC-04 诊断码仍写「P8 待追认」 | 全部同步为已冻结 / 已拍板；「待决」段改写为「F2 已拍板 + 遗留实施项」并指向 `f2-review-record.md` |
| 7 | `f2-review-record.md` 漏列 P3 / P5；未收录分册末尾 4 项遗留实施项 | §1 补 P3/P5；§2.1 新增「遗留实施项（非设计待决）」表并说明为何不计入 15 项 |

---

## 4. 源码引用抽查

| 引用 | 实测 | 结论 |
| --- | --- | --- |
| `shaderRegister.ts:332-334` `splitByLine` | `code.split(/\r?\n/)` | ✅ |
| `shaderRegister.ts:264/:278` | 同用 `/\r?\n/` | ✅ |
| `derivedCache.ts:26-33` LRU(60) | `LruPolicy(60)` × 2（shaderModules / pipelines） | ✅ |
| `structOfCamera.wgsl:108-125` `st_light` | 字段与 RFC-03 §1.2 一致 | ✅ |
| `encodeAndDecode.wgsl:166-275` `materialKind` 3 bit | 位域 `acceptShadow<<7 \| shadowKind<<4 \| acceptlight<<3 \| materialKind` | ✅ |
| `deferRender.fs.wgsl:139-147` kind 分派 | 0 无光照 / 1 PBR / 2 Phong | ✅ |
| `include.ts:481-485` 5 别名 | `material.pbr.{forward,defer,Msaa,MsaaInfo,blend}` | ✅ |
| `coreDefine.ts:118/:122` | `V_shadowMapSize=1024` / `V_lightNumber=8` | ✅ |
| `index.ts:179-180/:301` | `PBRMaterial` + `IV_PBRMaterial` / `WePbrMaterial` 导出 | ✅ |
| `PBRfunction.wgsl` BRDF 行号 | RFC-02 §3.2 legacy 列行号与文件一致 | ✅ |

---

## 5. 门禁与改动范围

- `npm run ci:no-e2e` 全绿：lint / `format:check`（全仓 Prettier）/ `check:quality`（ratchet 与基线一致）/ `typecheck` / `test:run` / `test:browser`（82 passed）/ `check:exports`（barrel 272、游离 410 无新增）/ `build:lib`。
- `git status`：仅 `design/design/WE3D-开发路线图-20261118/` 下文档变动；**`src/we` 零改动**，未提交。

---

## 6. 结论

**S1 设计验证通过**：7 条退出条件全部满足，21 项验收口径可验证，15 项拍板无悬空，跨 RFC 契约一致，源码引用准确，无生产代码改动，**无剩余附条件**。

本次验证修复的 7 类问题均为**文档级勘误与状态同步**，未改动任何已冻结的技术决策（P1–P9、6 项追加、BRDF oracle、容差、位表、bindgroup 契约均保持原值）。按 F2 §4 第 3 条「变更须走 RFC 修订」，本次勘误已在各分册以「勘误 2026-11-30」显式标注，可追溯；CRLF 旧表述涉及的 3 份项目既有文档亦已一并更新。
