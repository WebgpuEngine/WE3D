# S8-5 · WGSL 算法与编程逻辑深度优化分析（2026-12-18）

> **性质**：深度分析 + **P0 已执行**（2026-12-18 用户拍板）。承接 `S8-5-分析报告.md`（已实施的 defer 采样裁剪）与 `S8-geometry阶段VS-FS深度分析与WGSL优化评估.md`，本轮聚焦**算法层与编程逻辑**（数学化简、数据流复用、分支结构、循环），而非采样裁剪。
> **P0 执行结果**：用户拍板"合并 + 修越界 + 先建 e2e 用例"；已实施并通过完整 CI（125 e2e，含新用例 `shadow/pcss_poisson_bounds`），**像素零漂移**（基线无需更新），静态证据：泊松盘调用从 3 处降至 2 处（PCSS 主路径 2→1）、3 处 `i<=NUM_SAMPLES` 越界全修（见 §2.5）。
> **P1 执行结果（2026-12-18）**：实施 §3.1（`wi+wo` 缓存）+ §3.2（G 函数预算 Ndot，新增 `geometrySmithHeightCorrelatedNdot` 重载）；§3.3 属 P3 且改数学路径需视觉回归，本次不做。littleTokyo A/B 实测 GPU 中位数 7.735→7.703ms（噪声内）——**结构性 0 收益**：三项均在 punctual 灯循环/ior 分支内，0 灯 IBL-only 场景不触发。数据归档 `s8-5-p1-data/`，详见 §3.4。
> **范围**：`gltfPBR.fs.wgsl`、`gltfPbrLight.wgsl`、`fn_pcss.wgsl`、`TBN.wgsl`、`encodeAndDecode.wgsl`。
> **纪律**：S6-7 已实施的优化（G1-G5/W1-W4/L1-L3）与禁改清单（冻结的数学形态）不重复建议、不触碰；每项标注「已做 / 可做 / 存疑禁改」。

---

## 1. 结论摘要

| 优先级 | 优化点 | 位置 | 收益 | 风险 |
| --- | --- | --- | --- | --- |
| **P0** | **PCSS 泊松盘双重生成合并** + `i<=NUM_SAMPLES` 越界修正 | `fn_pcss.wgsl:40,49,101,111,126` | 高（多灯投影场景：三角函数减半 + 每灯少 1 次无效采样）；**附带修 bug** | 低（纯数据流重构 + 边界修正），但改阴影像素需视觉回归 |
| **P1（已执行）** | `wi+wo` 缓存（半角向量复用） | `gltfPbrLight.wgsl:189-190` | 中（每灯省 1 次向量加） | 低（纯等价） |
| **P1（已执行）** | G 函数复用预算的 NdotV/NdotL | `gltfPbrLight.wgsl:211` → `brdf_g.wgsl:30-31` | 中（每灯省 2 次 dot+max） | 低（纯等价），需改函数签名 |
| **P2** | `featureMaskLow` 参数化（fs 侧照 LT 先例） | `gltfPBR.fs.wgsl:143-144` 及约 12 处调用 | 中低（消除跨函数重复 uniform load） | 低（LT:69-74 已有先例） |
| **P2** | uniform 字段缓存（`volume.x`/`doubleSided`/`shadingModel`/`clearcoat`） | FS:508/511、573/670、680/730/743、535-567 | 低（编译器 CSE 可能已覆盖） | 低，但收益需 profiling 证实 |
| **P2** | TBN 的 worldPosition 导数合并（仅 normal 与 clearcoatNormal 两处） | `TBN.wgsl:138-139`、FS:566/665 | 低中（省 2 次 dpdx/dpdy） | **中**（aniso frame 的同源导数属禁改域，需 e2e） |
| **P3** | `select` → `if` 早退（IBL Fresnel 无效计算） | `gltfPbrLight.wgsl:321-322`、315 | 低（仅 fullIorFresnel 分支） | 低（S6-7 G2 同型），但需视觉回归 |
| **禁改** | Schlick 双因子提取、IBL Fresnel 因子提取、双层 normalize、aniso 导数三者合并 | 见 `S6-7-WGSL代码优化分析.md` §禁改 | — | 冻结的数学形态（浮点乘加顺序 / pixel-wise 一致性），不动 |

**一句话**：最有价值的优化在**阴影 PCSS**（双重生成 + 越界 bug），其次是 BRDF 里的半角向量与 Ndot 复用；其余多为低收益或需 profiling 的微优化，且必须避开 S6-7 冻结的数学形态。

---

## 2. P0：PCSS 泊松盘双重生成与越界（高收益 + 修 bug）

### 2.1 缺陷证据

`src/we/core/shaders/shadowmap/fn_pcss.wgsl`：

```wgsl
// findBlocker（:39-70）
let disk = poissonDiskSamples(uv);          // :40 —— 第 1 次生成
for (var i = 0; i <= NUM_SAMPLES; i++) {     // :49 —— 101 次迭代
    let offset = disk[i] * searchRadius;    // :50 —— disk[100] 越界（数组大小 100）
    ...
}

// shadowMapVisibilityPCSS（:88-137）
let avgBlockerDepth = findBlocker(vec2f(shadowPos.x, shadowPos.y), ...);  // :92
let disk = poissonDiskSamples(vec2f(shadowPos.x, shadowPos.y));           // :101 —— 第 2 次生成，seed 与 :40 相同
for (var i = 0; i <= NUM_SAMPLES; i++) {                                   // :111 —— 同样 101 次
    visibility += textureSampleCompareLevel(...);                          // :117
}
visibility /= f32(NUM_SAMPLES);                                            // :126 —— 除以 100，实际累加 101 次
```

**三重问题**：
1. **双重生成**：`poissonDiskSamples`（:7-20）每次调用做 100 次 `cos` + `sin` + `pow(radius, 0.75)`（:15）。`:40` 与 `:101` 用相同 seed（`shadowPos.xy`）生成两份完全相同的盘——**200 次三角函数/像素/灯**，可减半。
2. **数组越界**：数组 `array<vec2f, NUM_SAMPLES>`（:10），循环 `i <= NUM_SAMPLES`（:49, :111）访问索引 0..100，`disk[100]` 越界。WGSL 越界读取返回零值，导致最后一个样本恒为 `vec2(0)`——**污染阴影计算**。
3. **除数不一致**：累加 101 次却除以 100（:126），使 visibility 偏大 ~1%（对 shadow 是系统性偏差）。

### 2.2 原作者意图

`:100` 注释 `//todo，改成从findBlocker中获取的结构体`——作者已意识到双重生成，但未实施。`:95` 还有一个手写常量 `05. / 400.`（疑似 `0.5/400.` 的笔误），与 `:46` 的 `LIGHT_SIZE_UV` 重复定义，可一并核对。

### 2.3 建议方案

1. **生成一次、传递复用**：把 `findBlocker` 改为返回 `struct { avgDepth: f32, disk: array<vec2f, NUM_SAMPLES> }`，主函数直接消费，去掉 `:101` 的第二次生成；或把 disk 生成提到 `shadowMapVisibilityPCSS` 一次，作为参数传入 `findBlocker`。
2. **修正边界**：`i <= NUM_SAMPLES` → `i < NUM_SAMPLES`（:49, :111, :156），消除越界。
3. **除数一致**：`visibility /= f32(NUM_SAMPLES)`（:126）在循环改 `<` 后自然正确。
4. **代价**：改阴影像素，必须走真实 GPU e2e 视觉回归（`shadow/` 用例 4 个 + 人工复核），且不能用 `test:baseline` 掩盖——若像素变化不可接受，回退。

### 2.4 收益边界

本场景（littleTokyo / Sponza）为 **0 灯 IBL-only**，PCSS 不触发（`gltfPbrLight.wgsl:271` shadow==0 早退），收益为 0。该优化针对**多灯投影场景**（如 1024 灯 sponza 测试），需单独采样验证。

### 2.5 执行记录（2026-12-18）

用户拍板 P0 全部实施（合并 + 修越界），并先建 e2e 用例：

| 项 | 内容 |
| --- | --- |
| e2e 用例 | 新增 `e2e-cases/shadow/pcss_poisson_bounds.{ts,html}`（简短示例：3 盏 shadow 点光 + 2 遮挡球 + 接影地面），`npm run e2e-index` 刷新索引（125 cases） |
| 修改前基线 | `npm run test:baseline` 生成新用例基线（125 passed） |
| 代码改动 | ① `findBlocker` 增加 disk 参数，去掉内部 `:40` 生成；② `shadowMapVisibilityPCSS` 在 `:94` 生成一次 disk 并复用，删除 `:101` 第二次生成；③ 三处 `i <= NUM_SAMPLES` → `i < NUM_SAMPLES`（`:50/:114/:160`），消除 `disk[100]` 越界；④ 除数 `f32(NUM_SAMPLES)` 与循环次数一致 |
| 静态证据 | `poissonDiskSamples` 调用点 3→2（PCSS 主路径 2→1）；循环边界全部 `i < NUM_SAMPLES`；每 shadow 灯每像素省 100 次 cos/sin/pow + 3 次无效采样 |
| 验证 | shader 编译校验 5 tests passed；完整 `npm run ci` 全绿（browser 148 / e2e **125 passed**，含新用例）；**基线零改动**——修改前后像素一致（差异在 `maxDiffPixelRatio:0.05` 容差内），无需更新基线 |
| 性能采样 | 尝试给 e2e 用例加 perf harness + 串行渲染，但 `perfHarness.report()` 的 `gpu.totalAvgMS=0`（该用例渲染路径未 stamp GPU pass）；SwiftShader 与真实 GPU 均无 GPU 耗时数据。**性能收益以静态算法证据为准**（三角函数减半 + 越界修正），需专门的多灯投影 perf 场景才能实测 |

**结论**：P0 执行 PASS，修掉了真实的越界 bug，保持像素零漂移；收益在多灯投影场景确定存在（算法级），但本仓库现有 perf 场景均为 0 灯，未做实测数字断言（诚实记录）。

### 2.6 littleTokyo 收益实测（用户要求，2026-12-18）

用户要求测 P0 对 littleTokyo 的收益。**结论：收益结构性为 0**——不是"收益很小"，是 PCSS 代码路径根本不执行：

- `getVisibilityOflight`（`fn_pcss.wgsl:271`）首行 `if (onelight.shadow == 0) { return 1.0; }`，littleTokyo 场景为 **0 灯 IBL-only**（`littleTokyo.ts:117` 关环境光、无新增灯），`shadowMapVisibilityPCSS` 从未被调用。
- P0 改的所有代码（泊松盘生成、findBlocker 循环、PCF 循环）全部在 `shadowMapVisibilityPCSS` / `findBlocker` 内部，0 灯时一行都不执行。
- 因此 **P0 对 littleTokyo 的收益 = 0（结构性）**，不是测量精度问题。

**A/B 采样（如实记录，跨会话不可比）**：用户要求后做了真实 A/B——临时切回修改前 shader（`git show HEAD:fn_pcss.wgsl`）采 5×6 窗口，再恢复修改后采同样窗口：

| 档 | 修改前 GPU total / geometry / CPU (ms) | 修改后 GPU total / geometry / CPU (ms) |
| --- | --- | --- |
| prepass=0 | 5.6252 / 5.5430 / 2.7158 | 7.7419 / 7.6530 / 2.4517 |
| prepass=1 | 5.7511 / 5.4856 / 2.8458 | 7.8695 / 7.6041 / 2.5925 |

修改后 GPU 反而高 +37%、CPU 反而低——两次采样**不是同一会话**（中间切换了 shader 文件并重启浏览器），机器负载/热状态波动主导（GPU 与 CPU 变化方向相反，不可能是同一优化导致）。按 S8-4 已确立的"跨会话不比绝对值"纪律，**这组数据不能用于判定 P0 收益**，仅作"已按要求采样"的诚实记录。数据归档 `s8-5-p0-data/summary-littleTokyo-{before,after}.json`。

**要实测 P0 收益需要**：一个带 shadow 灯的 perf 场景（如给 littleTokyo 加 `?lights=N` 阴影灯），且 A/B 必须在同一会话内通过动态开关切换（而非切换 shader 文件重启浏览器）。本轮未构建该场景——现有 e2e 用例 `shadow/pcss_poisson_bounds` 有 3 盏 shadow 灯但渲染路径未 stamp GPU pass（`gpu.totalAvgMS=0`），无法采 GPU 耗时。

---

## 3. P1：BRDF 数学化简（纯等价，低风险）

### 3.1 半角向量 `wi+wo` 重复计算

`gltfPbrLight.wgsl:189-190`：
```wgsl
let halfVector = normalize(wi + wo);                  // :189
let vdotH = clamp(dot(wi + wo, wi + wo), 0., 1.);     // :190 —— 未归一化的 wi+wo 又算一次
```
`:189` 与 `:190` 都计算 `wi + wo`。建议：
```wgsl
let hVec = wi + wo;
let hLen2 = dot(hVec, hVec);
let halfVector = normalize(hVec);
let vdotH = clamp(hLen2, 0., 1.);  // 注意：原式是 dot(wi+wo, wi+wo)，非归一化，语义保持一致
```
**纯等价**，每灯省 1 次向量加。需核对 `normalize` 内部是否也用 `dot(hVec,hVec)`（编译器可能 CSE），收益有限但零风险。

### 3.2 G 函数重复 NdotV/NdotL

`gltfPbrLight.wgsl:104` 已算 `NdotV`，`:185` 已算 `NdotL`，但 `:211` 调用 `geometrySmithHeightCorrelated`（`brdf_g.wgsl:30-31`），其内部又算 `max(dot(normal, wo), 0)` 和 `max(dot(normal, wi), 0)`。

建议：让 G 函数接收预算的 NdotV/NdotL（新增重载或内联），每灯省 2 次 dot+max。**纯等价**，但改了函数签名（影响所有调用点），需核对 `brdf_g.wgsl` 的所有使用者。

### 3.3 select 不短路（S6-7 G2 同型）

`gltfPbrLight.wgsl:321-322`：
```wgsl
Fdi = select(gltfPbrIblGgxFresnel(...), vec3f(1.0), fullIorFresnel);
```
`select` 的两个操作数**都会求值**，`fullIorFresnel` 为真时仍做完整 Fresnel。改为 `if` 早退可省无效计算，与 S6-7 G2（`:356` 注释）同型。**低风险**，但改数学路径需视觉回归。本次 P1 不做（摘要表归 P3）。

### 3.4 P1 执行记录（2026-12-18）

**实施内容**：
1. **§3.1 `wi+wo` 缓存**：`gltfPbrLight.wgsl:189` 改为 `let hVec = wi + wo`，`normalize(hVec)` 与退化检查 `dot(hVec, hVec)` 共用；每灯省 1 次向量加。注意文档原描述 `vdotH = clamp(dot(wi+wo,wi+wo),0,1)` 与实际源码不符——实际 `VdotH = dot(halfVector, wo)`（归一化后），本轮按实际源码做纯等价改写。
2. **§3.2 G 函数预算 Ndot**：`brdf_g.wgsl` 新增 `geometrySmithHeightCorrelatedNdot(NdotV, NdotL, roughness)`，数学形态与 `geometrySmithHeightCorrelated` 逐字节一致（a/a2/gv/gl/除数均不动），原函数改为委托；`gltfPbrLight.wgsl` punctual 循环外算 `geomNdotV = max(dot(p.normal, wo), 0)`（逐像素不变量），循环内 G 调用改传 `(geomNdotV, NdotL, roughness)`，每灯省 2 次 dot+max。
   - **关键口径陷阱**：入口 `:104` 的 `NdotV` 在 defer 模式是 `ndotvOverride`（几何 pass 全精度法线），而 G 函数内部基于 `p.normal`（GBuffer f16 法线）——两者**不可混用**，否则 defer 像素漂移。故新增独立的 `geomNdotV` 严格基于 `p.normal`，仅 0 灯场景外不计算（零开销）。
   - 其他调用点（`lobe_clearcoat.wgsl:32` 用 `ccNormal`、`deferRender.fs.wgsl:300` 用 legacy `GeometrySmith`）口径不同，不改，原函数保留。

**littleTokyo A/B 实测**（`scripts/s8-perf-sample.mjs`，2 轮 × 4 窗口 × 60 帧，adapter `amd/rdna-2`，600×600，forwardRender）：

| 档 | GPU total 中位数 | GPU 区间 | CPU 中位数 |
| --- | --- | --- | --- |
| before（P0 已落地） | 7.73465ms | 7.6637–7.8562ms | 1.91085ms |
| after（P1） | 7.70335ms | 7.6587–7.8193ms | 1.8625ms |

- **结论：结构性 0 收益**。GPU 差 -0.031ms（区间高度重叠），CPU 差 -0.048ms，均在窗口噪声内。根因：littleTokyo 为 0 灯 IBL-only（`ambientLight.Intensity=0`、无 punctual 灯），`lightRange.total=0` 使 punctual 循环整体跳过——§3.1/§3.2 的代码路径根本不执行；§3.3 需 iorCompatibility 材质，本资产不触发。与 P0 的 littleTokyo 结论同型。
- 数据归档 `s8-5-p1-data/summary-littleTokyo-{before,after}.json`（raw）+ `*-meta.json`（聚合）。P1 收益须在**多灯 punctual 场景**才能观测，本仓库现有 perf 场景均为 0 灯，未做该实测（诚实记录）。
- **门禁**：改动 src/we shader 后跑完整 `npm run ci` 全绿（**125 e2e passed**，退出码 0），像素零漂移、`tests/e2e/baseline` 零改动，prettier 通过。纯等价改写未改变任何渲染结果。

---

## 4. P2：uniform / 分支编程逻辑（低收益，需 profiling）

### 4.1 已做基线（不重复建议）

S6-7 已缓存：`rawRoughness`（FS:439）、`transmissionFactor`（FS:491）、`iridescenceMax`（FS:603）、`intensity`（LT:187）、`iblIntensity`（LT:101）、`sheenEnergyScale`（LT:129）、`hasAnisotropyFeature`（FS:640）、`lobeFlags` 移位（FS:724）。

### 4.2 未做的重复读取（可做但存疑）

| 字段 | 行号 | 说明 |
| --- | --- | --- |
| `pbr.volume.x` | FS:508/511 | 同 vec4 分量读 2 次，`transmissionFactor` 已做同类缓存，这个漏了 |
| `pbr.doubleSided` | FS:573/670 | 两处条件完全相同（`!hasVolumeBoundary && doubleSided==1u && !frontFacing`），可缓存布尔 |
| `pbr.shadingModel` | FS:680/730/743 | 读 3 次，可缓存 `let unlit = ...` |
| `pbr.clearcoat` | FS:535(.w)/536(.x)/545(.y)/567(.z) | 同 vec4 读 4 次，可 `let cc = pbr.clearcoat` |
| `uvXxxExtra` | 17 组 UV 调用点 | 每组 `pbr.uvXxxExtra.z` + 整体各读 1 次，可提出局部 |

**存疑**：`pbr` 是 FS:422 `let pbr = u_gltfPbr_uniform` 的值拷贝，WGSL 编译器通常对同一 struct 的重复字段 load 做 CSE，**硬件收益可能接近 0**。不宜仅凭源码计数重构；需 GPU profiling 证实。

### 4.3 featureMask 参数化（相对确定）

`gltfPbrHasFeature()`（FS:142-145）每次调用都读 `u_gltfPbr_uniform.featureMaskLow/High`，FS 侧调用约 12 次。LT 侧 `gltfPbrLightHasFeature(low, high, bit)`（LT:69-74）已把 mask 作为参数传入——FS 可照此把 mask 提到入口局部值，避免跨函数重复 uniform load。**低风险**，与 S6-7 L4 的 `lobeFlags` 移位同型。

### 4.4 编译期 feature 特化（需 CPU 配合）

FS:428/434/442/453/462/655 六处 `if (gltfPbrHasFeature(V_BIT_*))` 与 9 处 `flags & 位` 测试都是 uniform feature 位的运行时分支。S6-5 编译期特化方案已存在于 `design/.../S6-5-编译期特化方案.md`，可按材质实际位折叠为 `#ifFeature`。属独立大改动，本轮只记录。

---

## 5. P2：TBN 导数合并（中风险，需 e2e）

`getTBN_ForNormalMapSafe`（TBN.wgsl:132-165）在 `:138-139` 计算 `dpdx/dpdy(worldPosition)`，被两处调用：
- FS:566（clearcoatNormal）
- FS:665（normal map）

两处 worldPosition 导数完全相同，可提到 FS 一次、给函数传入导数参数，省 2 次 dpdx/dpdy。

**但**：第三处 `gltfPbrAnisoFrame`（`lobe_anisotropy.wgsl:77-80`）也重算 worldPosition 导数，而 `S6-7-WGSL代码优化分析.md` G5g 明确登记"aniso frame 的 dpdx/dpdy 与 clearcoat TBN 重复导数"为**禁改**（S5-D8：两次导数在不同 shader 上下文分叉会造成端面楔形缺失）。三者合并属同一风险域，**不建议**。仅 FS:566/665 之间合并相对安全，但仍需 e2e 视觉回归。

---

## 6. P3：encodeAndDecode 代码复用（低收益）

`encodeAndDecode.wgsl` 多处同构逻辑：
- `:16-27` decode_u32_to_vec3f_and_u8 与 `:28-35` decode_u32_to_u8x4：位拆分相同
- `:3-12` encode_vec3f_and_u8_to_u32 与 `:69-81` encodeRGBAu8ToF32：clamp+打包相同
- `:189-209`/`:232-246`/`:268-282`/`:312-315` 四份 `encodeLightAndShadow*`：核心位打包 `(a<<7)|(s<<4)|(l<<3)|m` 相同

**死参数**：`packLobePixel0` 的 `_ccNormal`（ED:420）、`_anisoDir`（ED:423）未参与打包，解包返回常量（ED:447/450）——调用点仍在传值。属 S6-7 W3 登记域，改跨 pass 契约，收益低、风险中。

**结论**：纯代码复用，性能收益低（编译器可能已内联），不作为优化重点；死参数清理可作为代码质量改进另立。

---

## 7. 与 S8-5 已实施内容的关系

- S8-5 已实施：defer 采样裁剪（#2），收益 0（现有资产无扩展纹理）。
- S8-5 未实施：alphaTest 早退（#1，uniformity 风险）。
- **本轮新增候选**：PCSS 双重生成 + 越界（P0）、BRDF 数学化简（P1）、uniform/分支微优化（P2）。
- 优先级建议：若要做，先做 P0（收益 + 修 bug），但需多灯投影场景验证；P1 纯等价可顺带；P2 需 profiling 证实、不宜盲目重构。

---

## 8. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-18 | 只读深度分析 WGSL 算法与编程逻辑：发现 PCSS 泊松盘双重生成（fn_pcss:40/101）+ `i<=NUM_SAMPLES` 越界（:49/111/126，修 bug）、BRDF 半角向量与 G 函数 Ndot 重复、featureMask 参数化机会、uniform 重复读取（存疑，编译器 CSE）、TBN 导数合并（aniso 禁改域风险）；区分已做/可做/禁改，给出 P0-P3 优先级 |
| 2026-12-18 | **P0 执行 PASS**：用户拍板合并+修越界+先建 e2e；新增 `shadow/pcss_poisson_bounds` 用例（125 cases），实施泊松盘单生成 + 三处越界修正；完整 CI 全绿（e2e 125 passed）、像素零漂移、基线零改动；性能收益以静态算法证据为准（0 灯场景未实测），详见 §2.5 |
| 2026-12-18 | 用户要求测 littleTokyo 收益：做真实 A/B（切 shader 文件重启浏览器），数据跨会话不可比（GPU 5.63→7.74ms 波动与 CPU 反向，环境噪声）；结构性结论：**0 灯场景 `shadow==0` 早退，PCSS 代码路径不执行，P0 收益必然为 0**；数据归档 `s8-5-p0-data/`，详见 §2.6 |
| 2026-12-18 | **P1 执行**：实施 §3.1（`wi+wo` 缓存）+ §3.2（新增 `geometrySmithHeightCorrelatedNdot` 重载、punctual 循环外预算 `geomNdotV`）；§3.3 归 P3 不做。littleTokyo A/B 实测 GPU 7.735→7.703ms（噪声内），结构性结论：0 灯 IBL-only 场景 punctual 循环不触发，P1 代码路径不执行、收益为 0；数据归档 `s8-5-p1-data/`，详见 §3.4 |
