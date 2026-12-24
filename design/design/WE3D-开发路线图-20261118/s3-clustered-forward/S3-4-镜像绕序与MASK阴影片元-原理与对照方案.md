# S3-4 · 镜像绕序与 MASK 阴影片元覆盖 —— 原理与 GLSL→WGSL 对照方案（待用户确认）

> **性质**：WGSL 硬性流程第 1–2 步产物（**原理与数据流 + GLSL→WGSL 逐行对照**），**不含编码**；须用户确认后才可进入第 3 步编码（见 `../s2/WGSL编码硬性流程.md` §强制步骤 1–3）。
> **依据**：`S3-步骤4-材质IBL与阴影.md` §3/§4/§5、`AGENTS.md` §三.3/§三.5、O1 glTF 2.0 §3.7.3（负行列式与正面）、Appendix B（Alpha Coverage）、O3 `glTF-Sample-Renderer` 1.1.0 `material_info.glsl` / `pbr.frag`。
> **现状核实（2026-12-24）**：`src/we/core` 全目录无 `frontFace` 设置（`DrawCommandGenerator.ts:683-685` 仅 volume boundary 改 `cullMode:'none'`）；MASK 裁剪在 `gltfPBR.fs.wgsl:766-768` 与 `minimalClusteredPBR.fs.wgsl:229` 走主通道 alpha 公式，阴影片元覆盖未独立接入。两项缺口与 S3-步骤4 §5 记录一致。

---

## 一、缺口 1 · 镜像绕序（负行列式 world 变换的正面定义）

### 1.1 原理与数据流（O1 §3.7.3 + O3 `material_info.glsl:159-167`）

- glTF 规范：节点的 world 变换矩阵行列式为负时，三角形绕序在光栅化阶段反转；实现必须据此补偿，使硬件剔除、`front_facing` 与法线/切线基使用一致的正面定义。
- 官方 Renderer `material_info.glsl:161-166`：对背面（`gl_FrontFacing == false`）翻转切线基 `t、b` 与几何法线 `ng`：
  ```
  if (gl_FrontFacing == false) { t *= -1.0; b *= -1.0; ng *= -1.0; }
  ```
  为保证光栅化正面与 `front_facing` 一致，对负行列式实例在管线层切换 `frontFace`，而不是在 WGSL 里翻转绕序。
- 数据流：节点 world 矩阵 → `det(M) < 0` 判定 → 该实例的绘制命令切换 `GPUPrimitiveState.frontFace`（`ccw ↔ cw`）→ 管线键纳入 `frontFace` → 主通道 / 阴影投影通道共用同一正面定义。

### 1.2 对照表（TS 管线层为主，WGSL 无公式变更）

| 官方 / 规范 | 拟改 WE3D 落点 | 公式 / 语义 | 坐标系 / 单位 | 偏离与理由 |
| --- | --- | --- | --- | --- |
| O1 §3.7.3 负行列式补偿 | `DrawCommandGenerator.ts` 生成 `primitiveState` 处（`:683-685` 附近） | `frontFace = det(world) < 0 ? flip(default) : default` | 世界空间矩阵行列式，无量纲 | 无偏离 |
| O3 `material_info.glsl:161-166` 背面翻切线基 | `gltfPBR.fs.wgsl` 现有 `front_facing` 分支（需核对是否已按 `front_facing` 翻 `t/b/ng`） | `if (!front_facing) { t=-t; b=-b; ng=-ng; }` | 世界空间切线基 | 若已实现则无需改 WGSL；编码前须逐行核对 |
| 管线键纳入绕序 | `DrawCommandGenerator.ts` 缓存 key（`:735-762`） | `primitive` 已进 `stableStringify`（`:759`），含 `frontFace` | — | 已覆盖，确认即可 |
| 阴影投影通道正面一致 | caster 命令生成路径（待定位） | caster 与主通道同一 `frontFace` | — | 需编码前定位具体文件 |

### 1.3 风险与基线影响

- **会改变像素**：负行列式实例（镜像单面探针、单轴负尺度对象）当前两侧被剔除产生双黑像素；修复后应正确显现。涉及既有 e2e 基线 `e2e-cases/clusteredForward/material_mask_unlit`（含镜像单面探针）——按 `AGENTS.md` §三.3，须 GPU 硬件版局部更新受影响基线并人工复核，与代码同提交。
- **结构性改动**：属管线层 + 可能的实体分批（奇偶性混合时按绕序拆批），非简单参数调整；须单变量、可回退。

---

## 二、缺口 2 · MASK 阴影片元覆盖（caster 的 alpha cutoff 裁剪）

### 2.1 原理与数据流（O1 Appendix B + O3 `material_info.glsl:201-218` / `pbr.frag:350-375`）

- glTF Alpha Coverage（MASK）：线性 alpha = `baseColorFactor.a × baseColorTexture.a × vertexColor.a`，`alpha < alphaCutoff` 丢弃，等于/大于阈值保留。
- 官方 Renderer `getBaseColor()`（`material_info.glsl:201-218`）：`baseColor = u_BaseColorFactor; baseColor *= texture(u_BaseColorSampler, getBaseColorUV()); return baseColor * getVertexColor();`；`pbr.frag` 用严格小于判定 `alpha < u_AlphaCutoff`。
- 阴影片元覆盖：MASK caster 在自己的片元阶段用与备份主通道相同的材质绑定、UV 公式和顶点 alpha 计算覆盖，仅提交通过阈值的深度；投影相机的光栅导数决定该 pass 的 mip。

### 2.2 对照表（GLSL → WGSL）

| 官方 GLSL | 拟写 / 现有 WE3D WGSL | 数学公式 | 坐标系 / UV | 采样点 / 退化 | 偏离与理由 |
| --- | --- | --- | --- | --- | --- |
| `material_info.glsl:201-218` `getBaseColor()` | `gltfPBR.fs.wgsl:453-465` baseColor 采样链 | `factor × texture × vertexColor` | 主通道保留 S2 texture transform 与 V 轴 | 主 pass 采样一次 | 已实现于主通道 |
| `pbr.frag:350-375` MASK 判定 | `gltfPBR.fs.wgsl:766-768` `if (pbr.alphaMode == 1u && materialColor.a < pbr.mrAlpha.w) { discard; }` | 严格 `<` 丢弃，`>=` 保留 | 线性 alpha | 无纹理时因子乘顶点 alpha | 与 O1/O3 一致；RFC-04 D5 已确认严格 `<` |
| MASK caster 阴影路径 | 待定位：阴影 caster 的片元着色入口（当前 S3-步骤4 §5 记「MASK 在阴影片元的覆盖待按 §3 接入」） | 同 `getBaseColor()` + 同 alpha cutoff 判定 | 与投影相机导数决定 mip | 每阴影 pass 独立采样一次 | **待编码前定位并补齐** |

### 2.3 风险与基线影响

- **会改变像素**：MASK 阴影片元提交通过阈值的深度后，阴影轮廓与接收面亮度会变化；涉及 `e2e-cases/clusteredForward/material_shadow_slots` 等阴影基线。按 `AGENTS.md` §三.3 须 GPU 硬件版局部更新 + 人工复核。
- **uniformity 风险**：隐式导数 `textureSample` 在动态分支的 `derivative_uniformity` 问题（与 S8-5 #1 同类），编码前须确定 caster 用显式 LOD（`textureSampleLevel`）还是全程无条件采样后 discard。

---

## 三、待用户确认清单（硬性流程第 3 步前置）

| # | 确认项 | 说明 |
| --- | --- | --- |
| 1 | 是否批准 S3-4 进入编码 | 本方案确认后才可改 `DrawCommandGenerator.ts` / 阴影 caster / 必要 WGSL |
| 2 | 镜像绕序的基线更新授权 | 修复翻转负行列式实例，需按 §三.3 局部更新 `material_mask_unlit` 等受影响 GPU 基线并人工复核（与既有「零漂移」纪律的例外） |
| 3 | MASK 阴影片元覆盖的基线更新授权 | 同上，涉及 `material_shadow_slots` 等阴影基线 |
| 4 | MASK caster mip / 采样策略 | 显式 LOD（`textureSampleLevel`）还是无条件采样后 discard，需结合 `derivative_uniformity` 与投影相机导数确定 |
| 5 | 是否一并拆批混合奇偶实例 | 单次绘制出现混合奇偶性时的绕序拆批，影响范围与成本 |

> **纪律声明**：本方案只做原理与对照，未改任何源码、未触碰 GPU 基线、未新增 e2e。用户逐项确认后，按硬性流程第 3–4 步编码，并以 `npm run ci`（含 e2e 全绿）收口；程序化验证不得替代人工复核结论。
