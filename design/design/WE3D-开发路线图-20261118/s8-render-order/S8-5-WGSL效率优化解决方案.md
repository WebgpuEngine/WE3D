# S8-5 补充 · WGSL 渲染效率优化解决方案（2026-12-21，修正版）

> **性质**：可执行方案（尚未改代码）。承接修正版 `S8-5-WGSL与glTF官方GLSL深度对比分析.md`。
> **重要修正**：用户明确 **30% 是 deferRender、70% 是 forwardRender**。初版「切 defer 即达标」方案作废。现在的目标是**把 defer 30% 压向官方 15%**，forward 70% 是同一套内核被 overdraw 放大后的结果，不作为首要目标。
> **边界**：不改资产、不删功能、默认不开 depth prepass、不动 S8-1～S8-4 冻结链路；任何 `src/we` shader 改动按 `s2/WGSL编码硬性流程.md` 跑完整 `npm run ci`（含 e2e）。
> **拍板提示**：方案 D（编译期特化 / IBL 数据契约）涉及 S6-5 未进入项与像素变更，需用户按 E3/E4 明确拍板；方案 B/C 为低风险收口，可先行。

---

## 0. 方案总览（结合 800×800 实测重排）

| 方案 | 内容 | 收益（RX 6750 / 约 800×800） | 风险 | 建议 |
| --- | --- | --- | --- | --- |
| **A · 口径校准** | 已统一 RX 6750 / 约 800×800；继续读 `gpuPhases` 确认 defer 30% 的 geometry / lighting 占比 | 零代码 | 无 | 已完成 |
| **G · 0 灯/无 shadow 变体（新增）** | 编译期把 punctual/阴影整段从 gltfPbr WGSL 移除，IBL 保留；多灯回退完整变体 | **forward 70%→27%（−43 pt）**；叠加 F 达 21–24% | 需拍板；e2e 覆盖多灯回退 | **数据指向的最高收益，待拍板** |
| **F · GBuffer 收窄（实验，已回退）** | forward 非 MSAA `opacityForward` 只写 color+depth | **70%→54%（−16 pt）**；关灯后仅再省 3–6 pt | 生产已恢复完整 GBuffer | 仅作 G 的叠加实验读数；不进入本版本 |
| **B · 低风险 WGSL 收口** | 已完成：门控派生量 + `featureMask` 参数化 + 快速 Fresnel | 实测无显著改善 | 零漂移 | 已收口 |
| **D1 · 编译期特化** | 已完成：裁 core 5 纹理位；**未裁灯/阴影整段** | 单独收益小 | 已过门禁 | 与 G 合并推进，先裁灯/阴影整段 |
| **D2 · IBL SH 契约** | 已回退为原 storage 契约 | 实测无变化 | — | 不做 |
| **E · 多灯专用** | 阴影 `computeShadow==false` 早退 | 高（仅多灯投影） | 本场景 0 灯 | 另场景做 |

**推荐组合**：G（拍板后）→ F 作为可选叠加实验（当前已回退）→ 残余 6–9 pt 再谈 lobe/IBL 内核特化；A/B/C/D1 已收口，D2 不做，E 独立排期。

---

## 1. 方案 A · 口径校准（零代码）

### 1.1 动作

1. 同窗口读取 `window.s8TokyoStats.renderMode` 与 `gpuPhases`，确认 30% 对应 `deferRender`（用户已确认），并记录：
   - `geometry`（GBuffer 几何 pass）
   - `lighting`（defer 全屏光照）
   - `post` / copy
2. 预期分布（本仓 600×600 实测）：geometry **1.4727ms（66.7%）**、lighting **0.5877ms（26.6%）**、其余≈0.147ms（6.7%）。
3. 核对用户测量分辨率 / DPR：若高于 600×600，GBuffer 多目标写入（color/id/normal/RMAO/lobe0/lobe1 + depth）权重会上升，纳入方案 F。

### 1.2 验收

- 同机 / 同 adapter / 同分辨率 / warmup 60 + 6×60 窗口 / 5 轮蛇形交替（沿用 `scripts/s8-perf-sample.mjs` 口径）。
- 不再做「切 forward/defer」验证——用户已给出 70%/30%。

---

## 2. 方案 B · 低风险 WGSL 收口（零漂移优先）

### B1 · 把 lighting pass 的无条件派生量移进 feature 门控

**位置**：`src/we/core/shaders/function/brdf/gltfPbrLight.wgsl:105-147`

现状（入口无条件执行）：

```wgsl
let hasClearcoat = feature(...) && p.ccFactor > 0.0;
let iorF0 = gltfPbrIorToF0(p.specularIor.y, p.specularIor.z);
let ccFresnel = gltfPbrClearcoatFresnel(iorF0, 1.0, max(dot(p.ccNormal, wo), 0.0));
let ccWeight = select(0.0, p.ccFactor * ccFresnel, hasClearcoat);
let hasSheen = feature(...);
let sheenMax = max(max(p.sheenColor.r, p.sheenColor.g), p.sheenColor.b);
let volumeTransmission = gltfPbrVolumeAttenuation(length(ray), p.volume.y, p.volumeColor);
```

改为（语义逐项等价）：

```wgsl
var iorF0 = 0.0;
if (hasIor || hasSpecular || hasClearcoat) {
    iorF0 = gltfPbrIorToF0(p.specularIor.y, p.specularIor.z);
}
var ccWeight = 0.0;
if (hasClearcoat) {
    let ccFresnel = gltfPbrClearcoatFresnel(iorF0, 1.0, max(dot(p.ccNormal, wo), 0.0));
    ccWeight = p.ccFactor * ccFresnel;
}
var sheenEnergyScale = 1.0;
if (hasSheen) {
    let sheenMax = max(max(p.sheenColor.r, p.sheenColor.g), p.sheenColor.b);
    sheenEnergyScale = 1.0 - sheenMax * sheenE_V;
}
var volumeTransmission = 1.0;
if (transmissionActive) {
    volumeTransmission = gltfPbrVolumeAttenuation(length(ray), p.volume.y, p.volumeColor);
}
```

**等价性**：`hasClearcoat=false` 时 `ccWeight` 原为 0；`hasSheen=false` 时 `sheenLutRb/sheenE_V=0` → `sheenEnergyScale=1`；`transmissionActive=false` 时 `ray=0`、衰减恒 1 且后续不消费；`iorF0` 仅被 `hasIor/hasSpecular/hasClearcoat` 三处消费。

**验收**：完整 `npm run ci`；e2e 基线零改动。

### B2 · `featureMask` 参数化（S8-5 原 P2）

- `gltfPBR.fs.wgsl:141-146` `gltfPbrHasFeature(bit)` 每次读全局 uniform；在 `fs` 入口把 `pbr.featureMaskLow/High` 存局部，helper 增加 `low, high` 参数（照 `gltfPbrLightHasFeature(low,high,bit)`）。
- 同步 `gltfPbrLight.wgsl:105/106/116/152` 调用点。
- **收益**：消除约 12 处跨函数 uniform load；编译器 CSE 可能已覆盖，低收益但零风险。

### B3 · `lobeFlags` 与 aniso 重复判定收紧

- `gltfPBR.fs.wgsl:640-642,713,724` 已部分缓存；把 `hasAnisotropyFeature` 透传到 `st_gltfPbrLightParams`，避免 light 侧再次 `gltfPbrLightHasFeature(...)`。
- **不改** S6-7 冻结的数学形态（G1–G5/W1–W4/L1–L3）。

---

## 3. 方案 C · 数学等价改写：`pow(x,5)` → 乘法链（lighting pass）

**位置**：
- `src/we/core/shaders/function/brdf/brdf_f.wgsl:6`（`fresnelSchlick`）
- `src/we/core/shaders/function/brdf/brdf_f.wgsl:13`（`fresnelSchlickRoughness`）
- `src/we/core/shaders/function/brdf/brdf_ibl.wgsl:25`（`gltfPbrIblGgxFresnel`）

**目标形态**（与官方 `brdf.glsl:11-14` 一致）：

```wgsl
let x = clamp(1.0 - cosTheta, 0.0, 1.0);
let x2 = x * x;
return F0 + (1.0 - F0) * x2 * x2 * x;
```

**注意**：
- `fresnelSchlickRoughness` 注释声明「pow 前未 clamp，不得顺手修正」——改写时保持不 clamp，只换 5 次幂算式。
- 先导出 Tint/Naga 生成的 SPIR-V/MSL，确认 `pow(x,5)` 未被折叠；已折叠则跳过。
- 浮点乘加顺序可能变化 → 需 e2e；若漂移超 `maxDiffPixelRatio:0.05`，按 AGENTS 只更新受影响用例基线并与代码同提交。

---

## 4. 方案 D · 结构性改造（需用户拍板 S6-5 E3/E4）

### D1 · 编译期 feature 特化（**最高优先级**，直接压 geometry 1.47ms）

**依据**：官方 `shader_cache.js` 按 `#define` 组合生成最小 program；WE3D 全仓无 `#ifFeature` 实现，defer 的 geometry pass 仍在跑单体材质 FS。

**实施顺序（先 geometry、后 lighting）**：

1. 在 `ShaderRegister` 新增 `formatShaderOfFeature(code, featureMask?)`，位于 `formatShaderOfRenderMode` 之后；语法 `#ifFeature <featureId> / #elseFeature / #endFeature`。
2. **第一步裁 geometry pass**：
   - `gltfPBR.fs.wgsl:428/442/453/462/655`（core 5 纹理位）
   - `gltfPBR.fs.wgsl:713/724`（aniso frame / lobeFlags 位）
3. **第二步裁 lighting pass**：
   - `gltfPbrLight.wgsl:105/106/116/152`（specular/IOR/sheen/iridescence 位判断）
4. **严禁**把「位 + factor>0」一起折叠为常量（会改像素）；带数值条件的分支保留运行时。
5. `VariantResolver` 消费 seed，`bundle.variantKey` 写标签；shaderModule 仍按 `MD5(final WGSL)` 自然分化，K/G/H caps（16/128/60）不变。
6. 门禁：SHR 单测（嵌套/else/多指令）、gltfPbr 既有 e2e 零漂移、完整 CI。

**预期**：geometry pass 每个材质只编译自己用到的核心纹理采样块；lighting pass 只编译自己用到的 lobe 分支。这是唯一能同时缩小两份内核的手段。

### D2 · IBL 漫反射 SH 数据契约改造（lighting pass）

**现状**：`bindgroup3/bindgroup.wgsl:2` `var<storage>`；`ibl_fn.wgsl:78-86` 每像素 9 次循环 × 3 标量 load = 27 次 storage 读取。

**推荐 A/B 顺序**：
1. **轻量版**：保持 storage，把 `f32_to_vec3f` 的 9 次循环展开为 9 条 `vec3f` load（仍是 27 标量，但去掉循环控制与动态索引）。先测收益。
2. **契约版**：`sh: array<f32>` → `array<vec4f,9>` 并改 `var<uniform>`；TS 侧 `ibl.ts:190-212` 把 27 个 float 打包为 9 个 vec4、`GPUBufferUsage.UNIFORM`。每像素 9 次 uniform load（按 draw 常量缓存）。
3. **官方对齐版**（更大改动）：改 irradiance cubemap，1 次纹理采样；需新增资产与预过滤流程，不作为第一步。

**门禁**：完整 CI + e2e 零漂移；若像素变化需人工复核后更新基线。

---

## 5. 方案 E · 多灯阴影早退（独立排期）

**位置**：`src/we/core/shaders/shadowmap/fn_pcss.wgsl:274-303`

现状：`:295` 无条件跑 `shadowMapVisibilityPCSS`（100 次 `textureLoad` + 100 次 `textureSampleCompareLevel`），`:299-301` 才把不在影响范围的结果置 0。

**改法**：把 `computeShadow` 判定提前，false 时直接 `return 0.0;`，保持原语义但省掉 200 次深度读取。

**注意**：本场景 0 灯（`gltfPbrLight.wgsl:174` 整段跳过），对 30% 零收益；必须有带 shadow 灯且 GPU pass 已 stamp 的 perf 场景才能验证。

---

## 6. 方案 F · GBuffer 带宽验证（与 A 同步，非首改）

- 若用户分辨率高于 600×600，GBuffer 多目标写入（`replace_gbuffer_output.fs.wgsl:4-28`：color/id/normal/RMAO/lobe0/lobe1 + depth）成本随像素数线性增长。
- 先在用户分辨率下读 `gpuPhases.geometry`；若 geometry 占比显著高于 600×600 的 66.7%，再考虑 GBuffer 通道压缩/格式收敛（高风险，需独立拍板）。
- **不**在 D1 之前动 GBuffer 格式——先确认「内核体积」还是「带宽」主导。

---

## 7. 明确不做

| 项 | 理由 |
| --- | --- |
| 「切 defer 解决 30%」 | 用户已确认 30% 就是 defer，前提失效 |
| depth prepass 默认开启 | S8-6 两场景四视角一致负收益（GPU +0.6~2.5%、drawcall 近翻倍） |
| 关天空盒 | 实测仅 0.17ms（3%），用户已判定恢复常开 |
| 本场景调 PCSS `NUM_SAMPLES` | 0 灯完全不执行，无收益证据 |
| alphaTest 早退 | 官方同样晚 discard；WE3D 17 处隐式导数采样有 uniformity 风险 |
| 为 0 灯场景做 uniform CSE 微优化 | 编译器可能已覆盖，优先级低于 B/C/D |

---

## 8. 验收与门禁

1. **每阶段独立 A/B**：同会话、同 adapter、同分辨率、warmup 60 + 6×60、5 轮蛇形交替；记录 GPU total / geometry / lighting / post / CPU / drawcall。
2. **像素**：B 预期零漂移（`git diff tests/e2e/baseline` 为空）；C/D 若漂移需人工复核后按规则更新受影响基线。
3. **门禁**：任何 `src/we` 改动跑完整 `npm run ci`（含 e2e）；gltfPbr 相关不得以 `ci:no-e2e` 收口。
4. **目标值（按 800×800 实测重定）**：forward **70% → 27%（仅关灯/阴影）→ 21–24%（叠加 GBuffer color+depth）**；defer **30%** 关灯无变化，仍需靠 geometry/lighting 内核特化压向 15%。官方 15% 是共同参照；B/C/D1 实测无显著改善，不再作为收益预期来源。

---

## 9. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-21 | 初版方案以「30% 是 forward」为前提，含「切 defer」方案 A。用户更正：**30% 是 deferRender、70% 是 forwardRender**。重写方案：删除模式切换，新增口径校准 A 与 GBuffer 带宽验证 F；把编译期特化 D1 提为最高优先级且明确先裁 geometry pass；B/C/E 保留但重新定位到 lighting pass 与多灯场景。未改代码。 |
| 2026-12-21 | **执行 B+C 完成**。B1：`gltfPbrLight.wgsl` 把 `iorF0/ccFresnel/sheenMax/volumeTransmission` 移入对应 lobe 门控；B2：`gltfPBR.fs.wgsl` 的 `gltfPbrHasFeature` 改为 mask 参数化并在 fs 入口局部缓存；B3：`gltfPbrLight` 包装函数接收预算的 `hasAnisotropyFeature`，删除重复 feature 位读取。C：初次全局替换 `pow(x,5)` 导致 legacy `deferRender/PBR_dirlight_1` 大面积变黑（17% 像素差异），单点回退确认后改为 **gltfPbr 专用快速版**（`gltfPbrFresnelSchlickFast` / `gltfPbrFresnelSchlickRoughnessFast`，负底数分支保留 `pow` 语义），legacy 函数恢复原样。门禁：完整 `npm run ci` 全绿（browser 148 / node / e2e **125 passed**），`git diff tests/e2e/baseline` 为空，像素零漂移。未做性能 A/B（需同会话采样才能给出数字）。 |
| 2026-12-21 | **执行 D 完成（B+C 后用户反馈无改善，明确拍板）**。D1：`ShaderRegister` 新增 `formatShaderOfFeature`（`#ifFeature/#elseFeature/#endFeature`，undefined mask 等价全部位置位），`getAliasShaderName` 增加可选 mask 参数；`BaseMaterial.getShaderFeatureMask()` 默认 undefined、`GltfPBRMaterial` 覆盖返回自身 featureMask；`gltfPBR.fs.wgsl` 标注 core 5 纹理 + aniso frame，`gltfPbrLight.wgsl` 标注 clearcoat/sheen/specular/iridescence 死分支；补 4 项 SHR 单测。D2：IBL `st_ibl_one.sh` 从 `array<f32>` storage 改为 `array<vec4f,9>` uniform（32B 头对齐），`f32_to_vec3f` 改 `ptr<uniform,array<vec4f,9>>`（WGSL 指针不能带 `read` 修饰，已修正），`ibl.ts` 缓冲/布局/打包同步改为 9×vec4。**偏离 S6-5**：未接入 VariantResolver 标签（直接传材质 mask），未做 E1/E2 新前测，依据用户跨引擎分析与明确拍板进入。D1/D2 各自完整 `npm run ci` 全绿（browser 148 / node / e2e **125 passed**），`git diff tests/e2e/baseline` 为空，像素零漂移。未做性能 A/B。 |
| 2026-12-21 | 用户反馈 forward 71%→65%、defer 不降、D2 无变化，要求**回退 D2** 并做关灯实验。D2 四个文件已完全回退（git diff 为空）。实验：临时编译期关闭 punctual 光照+阴影（保留 IBL），littleTokyo forward GPU 5.61~5.74ms → 1.50~1.52ms（−73%），CPU/drawcall 不变；实验代码已移除，恢复后完整 `npm run ci` 全绿、基线零改动。详见 `S8-5-前向光照阴影关闭实验记录.md`。下一步方向：0 灯无阴影场景编译期生成「无 punctual/无 shadow」变体。 |
| 2026-12-21 | 用户补充 **RX 6750 / 约 800×800** 同口径矩阵：forward 基线 70%，仅关光源+阴影 **27%**，仅 GBuffer color+depth **54%**，两者叠加 **21–24%**；defer 关灯无变化。重排方案总览：新增 **G · 0 灯/无 shadow 编译期变体** 为数据指向的最高收益项（待拍板），F 作为叠加实验但当前已回退，B/C/D1 已收口、D2 不做；§8 目标值改为 70→27→21–24%。详见实验记录 §5。 |
| 2026-12-21 | 按用户要求恢复光源与阴影、恢复正常 GBuffer：实验开关与 minimal GBuffer 全部移除/回退，生产行为恢复完整 GBuffer + punctual/阴影开启。完整 `npm run ci` 全绿（含 e2e **125 passed**），e2e 基线零漂移；按 CI 提示收紧质量基线。本版本提交 B+C+D1 生产改动与三份 S8-5 分析/实验文档，G 仍待拍板。 |
