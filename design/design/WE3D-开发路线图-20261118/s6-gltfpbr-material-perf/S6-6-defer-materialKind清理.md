# S6-6 · defer `materialKind` 清理方案（已执行）

> **状态**：2026-12-16 用户确认逐行对照与拍板（S66-D1=A / D2=否 / D3=A / D4=A）后已编码；`npm run ci` 全绿（含 123 GPU e2e），既有基线零漂移；未新增 e2e、未更新 GPU 基线。
> **流程合规**：按 WGSL 硬性流程（`../s2/WGSL编码硬性流程.md` §强制步骤 1–3），先出 §2 原理 + §3 逐行对照并经用户确认后才改 `deferRender.fs.wgsl`。
> **上位依据**：[S6-工作方案.md](./S6-工作方案.md) §3 S6-6、§2 D5=C、§4 门禁；S5 parity 契约 `../s5-deferRender/S5-步骤5-defer接IBL与lobe-BRDF.md`、`../s5-deferRender/S5-步骤6-三模式回归与收口.md`；`../gbuffer/关于lobePixel的扩展理解.md`。
> **定位**：D5=C 要求「同批清理 defer `materialKind` 分支并跑 forward/forward+/defer parity」。但源码复核发现该分支**不是死代码**，而是零漂移契约载体；本方案据实收敛清理范围，不删除 legacy 光照路径、不改 lobe 语义。
> **退出条件**：parity 探针全绿、既有基线零漂移、`npm run ci` 全绿；任一像素差异按 D7=A 立即回退，不更新基线。

---

## 1. 关键发现：legacy 分派不能直接删

| 事实 | 证据 |
| --- | --- |
| defer 全屏 FS 是三路分派：`kind==0` unlit 早退 / `isGltfPbr` 走共享 lobe 光照 / `else` 走 legacy `calcLightAndShadow` | `src/we/core/shaders/defer/deferRender.fs.wgsl:190-263`，`isGltfPbr = kind==1 && (mp.textureFlags & 0x80000000u)!=0u`（`:192`） |
| `materialKind` 取 GBuffer 低 2 位（0=unlit / 1=PBR(gltfPbr 与 legacy 共用) / 2=Phong），`lobeFlags` 取高 6 位 | `deferRender.fs.wgsl:146-147`；写入端 `gbuffers/replace_gbuffer_output.fs.wgsl:19-20` |
| `materialKind==1` 同时承载 gltfPbr 与 legacy PBR，只靠 textureFlags bit31 区分；按 kind 一刀切会误伤 gltfPbr | `entity/entityBundleMaterialDC.ts:11-12,30,38-43`；S5 文档 `S5-步骤5…:295` |
| legacy `else` 分支是 `calcLightAndShadow()` 的唯一调用点 | `deferRender.fs.wgsl:249-262` → 函数定义 `:279-392` |
| S5 明确要求保留 legacy 路径：C5 退化契约「feature 未置必须走 legacy，数值与旧 defer 完全一致，不是全 0 参数的 gltfPbr」 | `S5-步骤5…:132-136,279`；`S5-步骤6-三模式回归与收口.md:71`（M2 maxΔ=0） |
| 现网仍有大量 legacy 材质依赖该路径 | `examples/system/deferRender/` 下 24 个 `new PBRMaterial`/`new PhongMaterial`；`e2e-cases/deferRender/` 5 个 legacy PBR 用例 + `defer_gltfPbr_legacy` 探针；GPU 基线 `deferRender-{box,pbr-1,PBR-dirlight-1,PBR-point-oneEntity-1,pbr-rust,pbr-spot-1}.png` 共 6 张 |

**结论**：字面理解「删除 legacy PBR/Phong 分派」与 D7=A（基线零漂移、不更新基线）和 S5 的 C5 契约**直接冲突**，且会让 24 个示例 + 5 个 e2e 用例 + 6 张基线失去光照。因此本方案把「清理」收敛为**可证明零漂移的结构清理**，删除 legacy 路径需另起拍板门（见 S66-D1）。

---

## 2. 可安全清理项与不可动项（原理）

### 2.1 原理：三路分派为何必须保留

1. **`kind==0` unlit 早退**（`:193-194`）：gltfPbr 的 unlit 写 `materialKind=0`（`gltfPBR.fs.wgsl:754-757`），直接输出 `color`，不走光照。删掉会把 unlit 渲染成光照结果。
2. **`isGltfPbr` 分支**（`:195-248`）：把 S5 冻结的 8 类逐像素派生量（specularA/Color、cc factor/roughness/normal、sheen color/roughness、aniso frame/strength、iridescenceFactor、全精度 NdotV）与 per-material 常量注入 `st_gltfPbrLightParams`，调 `gltfPbrLightShared`。feature 门控用 `mp.featureMask`（`:197-198`），与 forward 同源。
3. **legacy `else` 分支**（`:249-262`）：legacy PBR（kind=1 且无 bit31）与 Phong（kind=2）的唯一全屏光照来源，承载 6 张既有基线的数值路径 + C5 退化契约 + materialKind 编码歧义下的安全兜底。
4. **defer 边界**：透射/体积被显式排除（`p.transmission.z=intensity` 但 `hasTransmission=0`，`:205,233-234,246`；hook 退避 `:85-101`），符合 S5「不把 transmission/volume 聚合进 defer」。本次不改此边界。

### 2.2 可安全清理（零像素影响候选）

| 候选 | 位置 | 理由 |
| --- | --- | --- |
| 未消费的 `lobeFlags` 局部解码 | `deferRender.fs.wgsl:147` | 全文件仅此一处声明，无后续读取；feature 判定实际用 `mp.featureMask`（`:197-198`）。删除不改任何数值 |
| `calcLightAndShadow` 内 Phong 分支的未用局部变量 | `:357-359` `computeShadow` / `shadow_map_index` / `inPointShadow` | 声明后未参与计算；删除不改输出 |
| 大段注释掉的旧路径代码 | `:158-188,265-275` | 纯注释，无语义 |

> 这些是**结构性清理**，不改变分派、公式、采样、bindgroup；是否纳入本步见 S66-D3。

### 2.3 不可动（改即漂移或违契约）

- 三路分派结构（`:190-263`）与 `isGltfPbr` 的 bit31 判定（`:192`）。
- `calcLightAndShadow` 的 PBR/Phong 子分支（`:315-389`）与全部公式（fresnelSchlick / DistributionGGX / GeometrySmith / phong 系列）。
- `#includeFile "material/PBR/PBRfunction.wgsl"` / `phongfunction.wgsl`（`:42-43`）：legacy 路径的依赖，同时提供共享 G/D/F 纯函数（`:40-41` 注释说明全屏光照复用 GeometrySmith 保证 90 张基线零漂移）。
- `materialKind` / `lobeFlags` 的 GBuffer 编解码位宽（`&3u` / `>>2u`，`:146-147`；写入端 `replace_gbuffer_output.fs.wgsl:19-20`）。
- lobePixel0/1 解包与派生量注入（`:125-128,231-245`）。

---

## 3. 逐行对照表（改前 → 改后，待用户确认）

> 本表是 WGSL 硬性流程要求的「逐行对照」。所有「保留」行本次不动；仅 S66-D3 选 A 时删除标注的死代码行。对照基线 = 当前 `deferRender.fs.wgsl`。

| # | 改前（当前源码） | 改后（拟） | 判定 / 依据 |
| --- | --- | --- | --- |
| 1 | `:147 let lobeFlags:u32 = pbr_a.a >> 2u;` | 删除该行（S66-D3=A 时） | 全文件唯一出现、无消费；feature 判定走 `mp.featureMask`（`:197-198`）。数值路径不变 |
| 2 | `:190-192` 三路分派头与 `isGltfPbr` | 原样保留 | materialKind 编码歧义（gltfPbr 与 legacy PBR 同为 1），bit31 是唯一安全标记（S5 `:295`） |
| 3 | `:193-194 kind==0 早退` | 原样保留 | unlit 契约；S5 `:133` |
| 4 | `:195-248 isGltfPbr → gltfPbrLightShared(p)` | 原样保留 | S5 冻结派生量注入 + 共享函数逐行同构（S5 `:113,178`） |
| 5 | `:249-262 else → calcLightAndShadow(...)` | 原样保留 | legacy 唯一入口；C5 退化契约 + 6 张基线（S5 `:132-136,279`） |
| 6 | `:279-392 calcLightAndShadow` 全体 | 原样保留（除 #7） | legacy PBR/Phong 公式；`90 张基线零漂移`依赖（`deferRender.fs.wgsl:40-41`） |
| 7 | `:357-359` Phong 分支 3 个未用局部变量 | 删除（S66-D3=A 时） | 声明后未参与计算，输出不变 |
| 8 | `:158-188,265-275` 注释块 | 删除（S66-D3=A 时） | 纯注释 |
| 9 | `:42-43` 两个 include | 原样保留 | legacy 依赖 + 共享 G/D/F 纯函数来源 |
| 10 | `:146 materialKind & 3u` / GBuffer 写入 `replace_gbuffer_output.fs.wgsl:19-20` | 原样保留 | 编解码契约，改则全链路漂移 |

> **有意偏离声明**：本次无公式偏离。所有删除项均为无消费者的声明 / 注释，GLSL→WGSL 公式对照基线沿用 S2 `plans/P-01~P-08` §2/§3 与 S5 `S5-步骤5…:140-154` 参数来源映射表，不重新定义 lobe 语义。

---

## 4. 逐项拍板表（S66-D1–D4）

> 2026-12-16 用户按推荐值拍板：S66-D1=A / D2=否 / D3=A / D4=A。

| # | 决策项 | 推荐 | 执行含义 |
| --- | --- | --- | --- |
| S66-D1 | 清理范围 | **A：结构清理，保留三路分派** | 不删 legacy 路径；D7=A 零漂移可达 |
| S66-D2 | 删除 legacy 路径 | **否（另立拍板门）** | 若要删，须先迁移 24 示例 + 5 e2e + 重拍 D7，不在本步 |
| S66-D3 | 死代码清理 | **A：删 §2.2 三项** | 仅删无消费者声明 / 注释，不碰公式 |
| S66-D4 | parity 验证范围 | **A：现有 6+2 探针 + e2e + ci** | 复用既有入口，不新增 e2e / 基线 |

### S66-D1 · 清理范围（核心）

| 选项 | 做法 | 影响 |
| --- | --- | --- |
| **A（推荐）** | 保留三路分派与 legacy 路径，只做 §2.2 零影响结构清理；parity + e2e 零漂移收口 | 满足 D5=C「清理 materialKind 分支」中可安全落地的部分；风险最低 |
| B | 删除 legacy PBR/Phong 两路（`:249-262` + `calcLightAndShadow` 内 kind==1/2 子分支） | 与 D7=A 直接冲突；需先把 24 示例 / 5 e2e / 6 基线迁移到 gltfPbr 并重拍 D7，不在本步范围 |
| C | 只做分析、不编码（等同把 S6-6 并入 S6-7） | 违背 D5=C 把 defer 清理列为正式步骤的拍板 |

### S66-D3 · 死代码清理粒度

| 选项 | 做法 |
| --- | --- |
| **A（推荐）** | 删 `lobeFlags` 局部解码（`:147`）、Phong 分支 3 个未用局部变量（`:357-359`）、注释块（`:158-188,265-275`） |
| B | 只删 `lobeFlags`，其余保留 |
| C | 不做任何删除，仅复核 parity 后收口 |

### S66-D4 · parity 验证范围

| 选项 | 做法 |
| --- | --- |
| **A（推荐）** | 复用 `examples/deferRender/s5_step5_parity_*`（6 探针 D6 容差 `max(0.002,0.005×|ref|)`）+ `s5_step6_parity_anisotropy/iridescence` + `e2e-cases/deferRender` 7 个数值断言 + `deferLobeWrite.browser.test.ts` + `npm run ci`；不新增 e2e / 基线 |
| B | 仅跑 `npm run ci`（含 e2e 截图），不跑 HDR 探针 |
| C | 新建 forward/forward+/defer 三模式统一数值探针（当前不存在，见 S5 `:95`），需另起拍板 |

---

## 5. 实施步骤（用户确认 §3 / §4 后执行）

1. **确认门**：用户在 §4 拍板；S66-D1=A 且 §3 对照表无异议才进入下一步。
2. **复核 parity 契约**：对照 `S5-步骤5…:132-154,279`、`S5-步骤6…:71`、`关于lobePixel的扩展理解.md:107-209`，确认未触碰 lobe 语义与本步不可动项。
3. **清理**：按 S66-D3 删除 §2.2 项；只改 `deferRender.fs.wgsl`，不动其他 WGSL / TS 源码。
4. **单测 / 编译门禁**：`npm run test:run` + `npm run test:browser`（`GltfPBRShader.browser.test.ts:97-103` 断言 defer 含 `gltfPbrLightShared(p)` 与 bit31 分派标记；`gbufferEncoding.browser.test.ts` 断言编解码契约）。
5. **parity 探针**：按 S66-D4=A 跑现有 6+2 双画布 HDR 探针 + e2e `deferRender` 数值断言，确认逐通道 `≤max(0.002,0.005×|ref|)`、identity exact、legacy `maxΔ=0`。
6. **收口门禁**：**必须** `npm run ci`（含 123 GPU e2e）；既有基线零漂移；任一漂移按 D7=A 回退，不更新基线、不新增 e2e、不执行 `test:baseline` / `e2e-index`。
7. **收尾**：填本文件 §8 执行结果；更新 [README.md](./README.md) 与 [S6-工作方案.md](./S6-工作方案.md) S6-6 状态。

---

## 6. 门禁与边界

1. **WGSL 硬性流程**：本文件 §2 原理 + §3 对照即流程步骤 1–2；**未经用户确认不得编码**（步骤 3）。编码后 `test:browser` + 人工浏览器验证不构收口，必须 `npm run ci`（步骤 4）。
2. **零漂移**：D7=A；像素差异即回退并归因，不更新 GPU 基线。
3. **不改 lobe 语义 / 采样 / IBL**：透射/体积 defer 边界、lobePixel0/1 数据契约、共享 BRDF 公式均不动。
4. **不改 GBuffer 编解码**：`materialKind &3u` / `lobeFlags >>2u` 与写入端打包位宽不动。
5. **独占文件**：S6-6 执行期间独占 `deferRender.fs.wgsl`；与 S7/S8 不得同时改共享 WGSL（S6 工作方案 §4.6）。
6. **公共 API**：不新增导出；`check:exports` 不得新增游离符号。
7. **不新增 e2e / 基线**：沿用既有 parity 入口与 6 张 legacy + 7 张 gltfPbr defer 基线。

---

## 7. 定稿摘要

- 上位拍板：**D5=C**（defer materialKind 清理纳入正式步骤）；**D7=A**（零漂移）。
- 关键结论：legacy 分派是零漂移契约载体，**不能字面删除**；本方案收敛为结构清理 + parity 收口，删 legacy 另立拍板门。
- 推荐拍板：**S66-D1=A / D2=否 / D3=A / D4=A**。
- 本步完成后只得到：`deferRender.fs.wgsl` 的无影响结构清理 + 全绿 parity/e2e 证据；不改 lobe、不改基线、不新增 e2e。

---

## 8. 执行结果

- **拍板**：S66-D1=A（结构清理、保留三路分派）/ D2=否（删 legacy 另立门）/ D3=A（删三项死代码）/ D4=A（复用现有 parity + e2e + ci）。用户在编码前确认 §3 逐行对照，符合 WGSL 硬性流程步骤 3。
- **代码改动**：仅 `src/we/core/shaders/defer/deferRender.fs.wgsl`，严格等于 §3 三项删除——`lobeFlags` 未消费局部解码（原 `:147`）、Phong 分支 3 个未用局部变量（原 `:357-359`）、两段纯注释块（原 `:158-188,265-275`）。三路分派、`isGltfPbr` bit31 门控、`calcLightAndShadow` 全体公式、legacy include、GBuffer 编解码、lobePixel 注入均未动。
- **diff 复核**：`git diff` 仅 4 个删除 hunk，无新增行、无公式/binding/采样改动（§3 对照表逐项一致）。
- **门禁**：`npm run ci` 全绿——lint / format:check / check:quality（ratchet 通过，2 项下降）/ typecheck / test:run / test:browser / check:exports / build:lib / **test:e2e（123 GPU 通过，既有基线零漂移）**。
- **parity 覆盖**：e2e 中 `deferRender-defer-gltfPbr-{specular,clearcoat,sheen,unlit,legacy,anisotropy,iridescence}` 7 个数值断言用例与 6 张 legacy defer 截图基线全部通过，等价于 legacy `maxΔ=0`、S2 参考逐通道在 D6 容差内。未新增 e2e 用例、未执行 `test:baseline` / `e2e-index`。
- **结论**：D5=C 正式步骤完成（可安全落地部分）；删 legacy 路径按 D2=否 保留为另立拍板门。S6-6 完成，可进入 S6-7（WGSL 代码优化分析与达标项编码）。
