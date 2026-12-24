# S8-5 补充 · WE3D WGSL 与 glTF 官方 GLSL 渲染效率深度对比（2026-12-21，修正版）

> **性质**：只读深度分析 + 决策输入（不改代码、不改门禁）。承接 `S8-5-WGSL算法与编程逻辑深度优化分析.md`、`S8-geometry阶段VS-FS深度分析与WGSL优化评估.md`、`S8-性能对照-threejs差异分析.md`。
> **触发**：S8-1～S8-6 均已实施（S8-7 未执行），用户观察 littleTokyo glb：**WE3D deferRender 约 30%、forwardRender 约 70%**；three.js 约 19%，Babylon 约 15%，glTF 官方 Viewer 约 15%。要求对比官方 Renderer 的 GLSL 逻辑，重点从 WGSL 代码与编程逻辑找根因。
> **重要修正（2026-12-21）**：初版误把 30% 当作 forward。用户明确 **30% 是 deferRender、70% 是 forwardRender**。因此「切 defer 即可达标」的结论作废；defer 已生效后仍 30%，才是要解释的现象。
> **口径**：GPU 使用率是采样窗口内 GPU 有任务的时间占比，受测量工具/分辨率/DPR/刷新率影响；本报告以「用户百分比的相对关系 + 本仓同口径 GPU phase 分解」交叉验证，不把百分比硬换算成毫秒。
> **官方源码基线**：`KhronosGroup/glTF-Sample-Renderer` main 分支（2026-12-21 抓取）：`source/Renderer/shaders/{pbr.frag,ibl.glsl,brdf.glsl,punctual.glsl,material_info.glsl,primitive.vert,tonemap_main.frag}`、`source/Renderer/{shader_cache.js,renderer.js}`、`source/GltfView/gltf_view.js`。
> **WE3D 源码基线**：本工作区当前分支 `gltf`，S8-5 P0/P1 已落地后的 WGSL。

---

## 1. 结论先行

### 1.1 一句话根因（修正后）

**defer 已经把 PBR 光照从「每重叠片元」降到「每像素一次」，但没有把材质采样链从「每重叠片元」降下来：30% 的约 2/3 花在 GBuffer 几何 pass 里那份仍然单体、运行时分支的材质 FS 上；剩余约 1/4 花在全屏 lighting pass 那份同样单体、含 storage SH 与 `pow` Fresnel 的共享 BRDF 上。官方 Viewer 用按材质编译期特化的最小 GLSL 在单个 forward pass 内完成同样工作，所以 15%。**

### 1.2 用户观察 ↔ 本仓实测（交叉验证）

| 引擎 / 模式 | 用户 GPU 使用率 | 本仓 600×600 实测 GPU total | 说明 |
| --- | ---: | ---: | --- |
| WE3D forwardRender | **70%** | **5.5996ms**（geometry 5.5172ms） | 高双面色 overdraw × 完整 PBR+IBL 每重叠片元 |
| WE3D deferRender | **30%** | **2.2075ms**（geometry 1.4727 + lighting 0.5877 + 其余≈0.147） | 用户观察对象；本仓分解可直接解释 30% 的来源 |
| 比值 forward / defer | **2.33×** | **2.54×** | 两者高度一致 → 本仓 pass 分解对用户场景有解释力 |
| three.js | 19% | — | 无同仓源码级实测，仅外部参照 |
| Babylon.js | 15% | — | 同上 |
| glTF 官方 Viewer | 15% | — | 按材质编译期特化 + 单 forward pass |

**注意**：用户百分比已统一为 **RX 6750 / 约 800×800** 同口径；本仓 600×600 毫秒数只用于 pass 分解交叉验证，不与百分比硬换算。70/30 与 5.6/2.2 的同型比值证明 pass 分解可信；新增实验矩阵进一步把 forward 70% 拆成「灯/阴影代码 footprint −43 pt + GBuffer −16 pt」。

### 1.2.1 用户同口径实验矩阵（RX 6750，约 800×800）

> **记录 GPU 使用率**（RX6750，800×800 分辨率左右，前面的数据都以此分辨率为准）：单独关闭光源与阴影情况下 GPU 使用率 **27%**；单独控制 GBuffers（只有 color+depth）情况下 **54%**；关闭光源与阴影 + gbuffer（只有 color+depth）情况下 **21–24%**。

| 配置 | GPU 使用率 | 相对基线 | 说明 |
| --- | ---: | ---: | --- |
| WE3D forward 基线 | **70%** | — | punctual/阴影开 + 完整 GBuffer |
| 仅关 punctual 光源与阴影（保留 IBL） | **27%** | −43 pt | defer 同操作无变化（仍约 30%） |
| 仅 GBuffer 收敛为 color+depth | **54%** | −16 pt | 仅 forward 非 MSAA `opacityForward` |
| 关灯 + GBuffer color+depth | **21–24%** | −46～−49 pt | 距官方 15% 仅 6–9 pt |
| three.js / Babylon / glTF 官方 | 19% / 15% / 15% | — | 外部参照 |

**增量归因**：先关灯再收 GBuffer 只多省 3–6 pt；先收 GBuffer 再关灯仍省 30–33 pt → **forward 的第一主因是 punctual/阴影整段 WGSL 代码 footprint，而非 GBuffer 带宽**；GBuffer 是第二主因。详见 `S8-5-前向光照阴影关闭实验记录.md` §5。

### 1.3 根因排序（结合 800×800 实验矩阵，修正后）

| 排名 | 根因 | 证据强度 | 归属 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | **forward：punctual/阴影整段 WGSL 代码 footprint** | 强：仅关灯 70→27（−43 pt）；600×600 5.6→1.5ms（−73%） | forward 主因 | 0 灯场景循环不执行，但代码仍在 shader 内抬高寄存器/指令 footprint |
| 2 | **forward：GBuffer 多目标写入带宽** | 强：仅收 color+depth 70→54（−16 pt） | forward 次因 | 关灯后再收只多省 3–6 pt，量级远小于 #1 |
| 3 | **defer：GBuffer 几何 pass 完整单体材质 FS** | 强：`gltfPBR.fs.wgsl:418-725`；defer geometry **1.4727ms**（66.7%） | defer 主因 | 关灯对 defer 无变化；核心 5 纹理/TBN/aniso 仍逐重叠片元 |
| 4 | **defer：全屏 lighting pass 单体 BRDF** | 强：`gltfPbrLight.wgsl`；lighting **0.5877ms**（26.6%） | defer 次因 | 0 灯早退，storage SH 与 `pow` 仍每像素执行 |
| 5 | **缺编译期 feature 特化** | 强：官方按材质 `#ifdef` 生成最小 program；WE3D 用 `featureMask` 运行时分支 | 两个 pass | 放大 #1/#3/#4 的内核体积；D1 已裁 core 位但未裁灯/阴影整段 |
| 6 | defer 额外全屏 pass（lighting + 回写 copy + tonemap + canvas copy） | 中：本仓 post+copy 约 0.147ms（6.7%） | post | 小项，非主因 |
| 7 | 阴影 PCSS 逻辑浪费（点/聚光不在影响范围仍先跑 200 次采样） | 强：`fn_pcss.wgsl:295` vs `:299-301` | lighting | 0 灯场景不触发，多灯场景主因 |
| 8 | VS / 天空盒 / alphaTest 位置 | 已实测排除：VS ≤1.394ms、skybox 0.17ms；官方同样晚 discard | — | 非主因 |

---

## 2. 对比对象与证据边界

### 2.1 官方 glTF Sample Renderer（WebGL/GLSL）

- `pbr.frag`：片元主流程，全部扩展以 `#ifdef MATERIAL_*` / `HAS_*_MAP` 包裹。
- `shader_cache.js:selectShader(shaderIdentifier, permutationDefines)`：把 defines 拼成 `#define ...\n`，按 hash 缓存 shader/program；**不同 defines 组合 = 不同 program**。
- `renderer.js:drawScene()`：主场景 pass → `tonemapPass()` 直出 canvas；背景用 `EnvironmentRenderer.drawEnvironmentMap()`（专用 cubemap 绘制）。
- `ibl.glsl`：`getDiffuseLight()` 1 次 cubemap；`getIBLRadianceGGX()` 1 次 `textureLod`；`getIBLGGXFresnel()` 1 次 GGXLUT。
- `brdf.glsl`：`F_Schlick` 用 `x2=x*x; x5=x*x2*x2`；`V_GGX` 为 height-correlated Smith。
- `punctual.glsl`：灯强度/衰减；**整仓无 shadow 相关文件，punctual 循环无可见性采样**。
- `gltf_view.js:renderFrame()`：外部 rAF 每帧调用时连续渲染；无按需跳帧逻辑。

### 2.2 WE3D（WebGPU/WGSL）

- 材质 FS：`src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`（753 行）；GBuffer 打包 `gbuffers/replace_gbuffer_output.fs.wgsl`。
- 共享光照体：`src/we/core/shaders/function/brdf/gltfPbrLight.wgsl`（389 行）；全屏入口 `defer/deferRender.fs.wgsl`。
- IBL：`src/we/core/shaders/graphic/ibl/{ibl_fn.wgsl,bindgroup3/bindgroup.wgsl}`。
- BRDF：`src/we/core/shaders/function/brdf/{brdf_f.wgsl,brdf_ibl.wgsl,brdf_g.wgsl,lobe_*.wgsl}`。
- 阴影：`src/we/core/shaders/shadowmap/fn_pcss.wgsl`。
- pass 编排：`src/we/core/scene/renderManager.ts`、`src/we/core/camera/{cameraManager.ts,toneMappingCommand.ts,DeferDrawCommandGenerator.ts}`。

### 2.3 不做什么

- 不对 three.js / Babylon 做逐行源码对照（本仓无其源码）；19%/15% 只作外部量级参照。
- 不把 GPU 使用率当硬指标做单测；本报告只做归因与实验设计。
- 不修改任何代码、e2e 用例或基线。

---

## 3. 一帧管线对比（修正后）

| 维度 | glTF 官方 Viewer | WE3D forward | WE3D defer（用户 30% 的对象） |
| --- | --- | --- | --- |
| 几何 pass | 1 个，按材质编译期特化 program，直接完成 PBR+IBL | 1 个，单体大 FS，完整 PBR+IBL | 1 个 GBuffer FS（仍单体），**只写 GBuffer 但材质采样链照跑** |
| 片元光照 | forward 内完成 | forward 内完成 | 全屏 lighting pass（每像素一次 PBR） |
| 全屏 pass | 1 个 tonemap（2 次采样，直出 canvas） | 1 个 tonemap + 1 次 T2T copy | tonemap + copy + defer lighting + defer 回写 copy |
| 背景 | 专用 `drawEnvironmentMap()`，cubemap 采样 | skybox 几何材质，1 次 cubemap | 同左 |
| 阴影 | 无 shadow 文件；punctual 无可见性项 | PCSS 每灯最多 200 次深度读取；0 灯早退 | 同左（lighting pass 内） |
| 本仓 GPU phase | — | geometry 5.5172ms | geometry 1.4727ms + lighting 0.5877ms + 其余≈0.147ms |
| 用户观察 | 15% | 70% | **30%** |

**关键读法（修正）**：defer 消掉的是「PBR 光照在重叠片元上的重复执行」，**没消掉「材质纹理采样与派生量在重叠片元上的重复执行」**。官方是「一个 pass + 最小内核」，WE3D defer 是「两个 pass + 两份单体内核」。这解释了为什么 defer 仍比官方贵一倍。

---

## 4. WGSL ↔ GLSL 逐项深度对比

### 4.1 编译期特化：最大结构性差异（两个 pass 都受影响）

**官方（GLSL）**

`pbr.frag` 的每一段都是编译期宏：

```glsl
#ifdef MATERIAL_IOR
    materialInfo = getIorInfo(materialInfo);
#endif
#ifdef MATERIAL_CLEARCOAT
    clearcoatFactor = materialInfo.clearcoatFactor;
    clearcoatFresnel = F_Schlick(...);
#endif
```

`shader_cache.js` 拼成 `#define` 并按 hash 缓存 program；不同 defines 组合 = 不同 program。littleTokyo 的 15 个材质各自只编译「自己实际用到的 baseColor/MR/normal + 实际扩展」那一份最小代码。

**WE3D（WGSL）**

- `gltfPBR.fs.wgsl:37-115`：一个 **768 B** 的 `st_gltfPbr_Uniform`，装下所有扩展因子与 17 组 UV 变换。
- `gltfPBR.fs.wgsl:141-146`：`gltfPbrHasFeature()` 运行时读 `featureMaskLow/High`。
- `gltfPBR.fs.wgsl:428/442/453/462/655`：核心 5 纹理都是运行时位测试分支；12 个扩展纹理由 `//#ifTexture` 编译期裁掉（`GltfPBRMaterial.ts:659-694`），但**核心纹理和 lobe 位不裁**。
- `gltfPbrLight.wgsl:105-116`：specular / IOR / clearcoat / sheen 全是运行时 `gltfPbrLightHasFeature(...)`。
- S6-5 编译期特化方案状态为 **「未进入」**（E1–E4 均未满足）；全仓 WGSL 无 `#ifFeature` 实现。

**后果**：defer 的 geometry pass 每个被覆盖片元都从「包含所有扩展采样与派生路径」的 GBuffer kernel 出发；lighting pass 再跑一份「包含所有 lobe 分支」的 BRDF kernel。uniform 分支虽动态一致，但**寄存器分配、指令缓存占用、函数体体积**都按最坏情况计——这正是官方通过 per-material program 消掉的税。

### 4.2 defer 几何 pass：材质采样 overdraw 没有被 defer 消掉

`gltfPBR.fs.wgsl:418-725` 在 defer 模式仍执行：

- baseColor / MR / occlusion / emissive / specular / specularColor 采样（`:428-487`）；
- 核心 normal 采样 + `getTBN_ForNormalMapSafe`（`:655-667`，含 `dpdx/dpdy` 4 次导数，`TBN.wgsl:138-141`）；
- aniso frame（`:713-721`，若有 feature）；
- 768B uniform 读取与 feature 位测试。

S8-5 #2 只裁了 4 处 GBuffer 未消费的**扩展纹理**采样（transmission/volumeThickness/clearcoatNormal/iridescenceThickness），且 littleTokyo 无这些纹理 → **实测收益 0**。核心 5 纹理与 TBN 导数仍是每个重叠片元重复执行。

**与官方对比**：官方单 pass 下同样要采样纹理，但每个程序只保留该材质实际需要的采样块，且没有 GBuffer 多目标写入。WE3D defer 的 1.4727ms 是「重复采样 + 多目标写入」的合计。

### 4.3 IBL 漫反射：storage SH vs 1 次 cubemap（lighting pass）

**官方（`ibl.glsl`）**

```glsl
vec3 getDiffuseLight(vec3 n) {
    if (u_UseUniformEnvironment == 1) return u_UniformEnvironmentColor * u_EnvIntensity;
    vec4 textureSample = texture(u_LambertianEnvSampler, u_EnvRotation * n);
    textureSample.rgb *= u_EnvIntensity;
    return textureSample.rgb;
}
```

每像素 1 次硬件过滤 cubemap 采样（纯色环境 0 次）。

**WE3D（`gltfPbrLight.wgsl:289-297` → `ibl_fn.wgsl:78-86,13-47`）**

```wgsl
let sh = f32_to_vec3f(&u_ibl_base_info.sh, u_ibl_base_info.use_ibl_index);
ambientIbl = get_diffuse_from_ibl(p.normal, p.albedo, p.ao, sh);
```

`f32_to_vec3f` 9 次循环 × 3 标量 storage load；`u_ibl_base_info` 为 `var<storage>`（`bindgroup3/bindgroup.wgsl:2`）。`calc_sh_diffuse` 再做 9 项 vec3 基函数 + 加权累加 + `max`。

- 每像素 **27 次 storage buffer 标量读取** + 9 项 vec3 FMA；
- 600×600 下约 **9.72M 次/帧** storage 读取；
- 该成本在 defer 下**每像素执行一次**（lighting pass），不像 geometry pass 那样被 overdraw 放大，但仍占 lighting 的一部分。

### 4.4 Fresnel：`pow(x,5.0)` vs 两次乘法（lighting pass）

**官方**：`x2=x*x; x5=x*x2*x2`（`brdf.glsl`、`ibl.glsl`）。

**WE3D**：

- `brdf_f.wgsl:6` `fresnelSchlick`: `pow(clamp(1-cosTheta,0,1), 5.0)`
- `brdf_f.wgsl:13` `fresnelSchlickRoughness`: `pow(1-cosTheta, 5.0)`
- `brdf_ibl.wgsl:25` `gltfPbrIblGgxFresnel`: `pow(1-NdotV, 5.0)`

`fresnelSchlickRoughness` 被 `gltfPbrLight.wgsl:345` 的常规 IBL 路径每像素调用。若编译器未折叠常量指数，`pow` 会展开为 `exp2/log2`，远高于官方的 2 次乘法。源码注释声明 legacy 冻结形态，不能盲改；但**官方证明 5 次幂可写为乘法链**。

### 4.5 每像素无条件派生量（lighting pass）

`gltfPbrLight.wgsl:105-147` 入口无条件计算 `iorF0`、`ccFresnel`、`ccWeight`、`sheenMax`、`volumeTransmission`。官方对应代码都在 `#ifdef MATERIAL_CLEARCOAT` / `#ifdef MATERIAL_SHEEN` 内。单项小，但叠加在 0.5877ms lighting 上不是零。

### 4.6 反直觉：WE3D 纹理采样更少，却更慢

| 项目 | 官方 GLSL（简单 MR + IBL） | WE3D WGSL（同场景） |
| --- | ---: | ---: |
| 漫反射 IBL | 1 × cubemap | 0 × 纹理 + 27 × storage load |
| 镜面 IBL radiance | 1 × `textureLod` | 1 × `textureSampleLevel` |
| env BRDF LUT | 2 × `texture` | 1 × `textureSampleLevel`（复用） |
| IBL 小计 | **4 次纹理取样** | **2 次纹理 + SH ALU** |

慢不是纹理带宽，是 **storage 读取 + ALU + 单体内核**。

### 4.7 阴影：官方没有，WE3D 有且存在逻辑浪费

- 官方全仓无 shadow 文件；punctual 循环无可见性采样。
- WE3D `fn_pcss.wgsl:2` `NUM_SAMPLES=100`；每灯最多 200 次深度读取。
- `getVisibilityOflight`（`:274-303`）在 `shadow==0` 时早退（0 灯完全不执行，S8-5 P0/P1 对 littleTokyo 结构性 0 收益）；但点/聚光不在影响范围时 `:295` 仍先跑完 200 次 PCSS，`:299-301` 才置 0。
- 不是当前 30% 的原因，但解释了「WE3D 功能更全」与「官方更快」不矛盾。

### 4.8 与 S8-5 已实施项的关系

- P0（PCSS 合并 + 越界修复）：正确，但 0 灯不触发，收益 0。
- P1（`wi+wo` 缓存 + G 函数 Ndot 复用）：纯等价，但也在 punctual 循环内，收益 0。
- #2（defer 采样裁剪）：只裁 4 处扩展纹理，littleTokyo 无对应纹理，收益 0；**核心 5 纹理与 TBN 导数未裁**。
- P2（uniform 重复读取、featureMask 参数化）属微优化；与官方差距在**是否编译期裁掉整段代码**。

---

## 5. 对用户观察的直接解释（修正后）

1. **forward 70%**：每个重叠片元跑完整 PBR+IBL（geometry 5.5172ms）；14/15 双面色 overdraw 是放大器。
2. **defer 30%**：PBR 光照已降为每像素一次，但 geometry pass 仍在跑完整材质采样链（1.4727ms，约 2/3），lighting pass 再跑单体 BRDF（0.5877ms，约 1/4）。
3. **比值 70/30 ≈ 2.33** 与本仓 5.6/2.2 ≈ 2.54 一致，证明 pass 分解可信；绝对百分比受工具/分辨率影响，不硬换算。
4. **官方 15%**：单 forward pass + 按材质编译期特化的最小 GLSL；IBL 漫反射 1 次 cubemap；Fresnel 乘法链。
5. **three.js 19% / Babylon 15%**：同属「按材质编译期特化 + 单 pass」路线；本报告不逐行引用其 shader。
6. **S8 排序/prepass 为何无效**：littleTokyo 几乎全在视锥内、15 材质 pipeline 组少、硬件 early-Z 已生效；prepass 实测负收益。它们优化提交顺序，不是每片元内核。
7. **不是什么**：不是 VS（forward/defer 差值已把 VS 锁进 ≤1.394ms）、不是天空盒（0.17ms）、不是 alphaTest 位置（官方也晚 discard）。
8. **800×800 实验矩阵把 forward 70% 拆开**：关灯 −43 pt、收 GBuffer −16 pt、叠加到 21–24%；增量显示灯/阴影代码 footprint 是第一主因，GBuffer 是第二主因。
9. **defer 关灯无变化**：defer 30% 不能用「灯/阴影」解释，仍由 geometry pass 完整材质 FS（1.47ms）+ lighting 单体 BRDF（0.59ms）主导。
10. **距官方 15% 的剩余 6–9 pt**：在灯/阴影整段移除 + GBuffer 收窄后仍存在，指向 IBL 单体内核、核心纹理链与天空盒等残余；编译期特化仍是下一阶段主战场。

---

## 6. 下一步建议（修正后，本报告不改代码）

| 优先级 | 动作 | 预期收益 | 风险 / 前置 | 依据 |
| --- | --- | --- | --- | --- |
| P0 | **产品化 0 灯/无 shadow 的 gltfPbr 编译期变体**（保留 IBL；把 punctual/阴影整段从 WGSL 移除） | forward 70%→≈27%（实测 −43 pt）；叠加 GBuffer 收窄可达 21–24% | 需拍板；e2e 覆盖多灯回退路径 | §1.2.1、§5.8 |
| P0 | 同窗口读 `window.s8TokyoStats.gpuPhases`，确认 defer 30% 下 geometry / lighting 占比 | 定位 1.47ms 还是 0.59ms 主导 | 零代码 | §1.2、§1.3 |
| P1 | **重开 S6-5 编译期特化**（需拍板 E3/E4）：先裁 punctual/阴影整段（见 P0），再裁 geometry 核心 5 纹理位 + aniso frame，最后裁 lighting 的 6 个 lobe 位 | 高（继续缩小残余内核） | ShaderRegister 新增阶段；e2e 零漂移 | §4.1、§4.2 |
| P1 | IBL 漫反射 A/B：SH 改 **uniform vec4 数组（9 次 load）** 或官方 irradiance cubemap | 中（省 27 次 storage load） | 同会话 A/B + 像素回归 | §4.3 |
| P2 | `pow(x,5.0)` → `x2*x2*x`（`brdf_f.wgsl:6,13`、`brdf_ibl.wgsl:25`） | 中（若编译器未折叠） | 看 ISA；legacy 冻结形态需确认 + e2e | §4.4 |
| P2 | `ccFresnel`/`iorF0`/`sheenMax`/`volumeTransmission` 移入 `if (has*)` | 低中 | 纯数据流；零漂移验证 | §4.5 |
| P3 | 阴影：`computeShadow==false` 早退，省 200 次深度采样 | 高（仅多灯） | 本场景 0 灯不触发 | §4.7 |
| 不做 | 「切 defer 解决 30%」 / depth prepass 默认开启 / 关天空盒 / 为 0 灯调 PCSS | 前提已失效或负收益 | 用户已确认 30% 即 defer；S8-6 已实测 | §1.1 |

---

## 7. 验证方案（修正后）

1. **先定 pass 分解**：同窗口读 `window.s8TokyoStats.gpuPhases`，确认 30% 下 geometry / lighting / post 的实际占比；不再做「forward vs defer 模式切换」的验证（用户已给答案）。
2. **同会话 A/B 纪律**：同机、同 adapter、同分辨率、warmup 60 + 6×60 窗口、5 轮蛇形交替；禁止跨会话比绝对值。
3. **内核体积观测**：统计 geometry FS 与 lighting FS 最终 WGSL 的 `textureSample`/`pow`/storage load 计数；对比官方 per-permutation program 指令数。
4. **ISA 验证**：导出 Tint/Naga 生成的 SPIR-V/MSL，确认 `pow(x,5)` 是否折叠；未折叠才做 P2。
5. **像素门禁**：任何 WGSL 改动按 `s2/WGSL编码硬性流程.md` 跑完整 `npm run ci`（含 e2e）；gltfPbr 相关不得以 `ci:no-e2e` 收口。
6. **阴影场景**：另建带 shadow 灯且 GPU pass 已 stamp 的 perf 场景，才能验证 §4.7 收益。

---

## 8. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-21 | 初版误把用户 30% 当作 forward，得出「切 defer 即达标」结论。用户更正：**30% 是 deferRender、70% 是 forwardRender**。重写本报告：确认 70/30 与 5.6/2.2 比值同型，pass 分解可信；修正根因排序为「defer geometry 单体材质 FS（1.47ms，2/3）> defer lighting 单体 BRDF（0.59ms）> 缺编译期特化」；删除「切 defer」建议，改为「编译期特化 + IBL 数据契约 + pow 乘法链」路线。未改代码与基线。 |
| 2026-12-21 | 用户补充 **RX 6750 / 约 800×800** 同口径矩阵：forward 基线 70%，仅关光源+阴影 27%，仅 GBuffer color+depth 54%，两者叠加 21–24%，defer 关灯无变化。新增 §1.2.1 与 §5.8–10，并把根因排序改为「forward #1 灯/阴影代码 footprint（−43 pt）、#2 GBuffer（−16 pt）；defer 仍由 geometry 1.47ms + lighting 0.59ms 主导」；§6 把「0 灯/无 shadow 编译期变体」提为 P0。数据指向产品化方向，但生产默认是否关闭灯/阴影仍需用户拍板。 |
