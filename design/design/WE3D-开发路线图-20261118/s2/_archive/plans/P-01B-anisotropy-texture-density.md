# P-01B · 各向异性横纹细致度 / UV 缩放立项

> 来源：`P-01A-anisotropy-stripes.md` 方向修正后的遗留问题：当前横向条纹方向正确，但明显比官方 / Babylon 截图粗。
> 状态：**已解决（2026-12-03）**；根因是引擎 sampler wrap 缺省值违反 glTF 规范，**不是材质 / UV / TBN 问题**。最终方案为纯规则化实现（无任何 hack、无 mode 开关、无资产分支）：每个材质按自身 `KHR_texture_transform` 采样，sampler 按规范映射。已人工复核通过，`npm run ci` 全绿（96 e2e）。
> ⚠️ 本文 §2 与部分实施记录含**已证伪的错误理解**（「端面与球面共用材质」「高频被抹平」「mode 开关」等），保留作为复盘素材，结论以文末「最终修正」与 `../备忘录-glTF规则化与调试纪律.md` 为准。

## 1. 现象

- 当前 `normalUvMode=15`（原始 UV 恒等采样）已得到横向条纹，端面放射纹保留，球顶圆斑已消除。
- 但球面横纹过于粗糙，纹理密度和细腻程度不及官方 `screenshot_Large.jpg` / Babylon Sandbox。
- 直接套回资产自带的 `KHR_texture_transform.scale=[6,2]` 后，侧面横纹被抹平，几乎不可见；端面纹理形态反而变化。

## 2. 资产侧事实（CompareAnisotropy.glb）

| 材质 | 法线纹理 | transform | anisotropyTexture |
| --- | --- | --- | --- |
| `grooved-anisotropy` | image2 | `KHR_texture_transform.scale=[6,2]` | 无 |
| `spiral-anisotropy` | image0 | 无 | image4，无 transform |
| `grooved` | image2 | `scale=[6,2]` | 无 |
| `spiral` | image0 | 无 | 无 |

> ⚠️ **以下「结论」已被 2026-12-03 裸数据复核证伪，仅作复盘保留。**

结论（**错误，已废弃**）：

- ~~**截面（端面圆面）不存在单独的缩放系数**：端面与球面共用同一材质与纹理引用。~~
- ~~因此端面放射纹的密度不应靠新增截面专用 scale 解决~~

**裸数据事实（正确）**：

| node | mesh | material | normalTexture transform | 顶点数 | 几何 |
| --- | --- | --- | --- | --- | --- |
| Spheroid002_primitive0 | 0 | `grooved-anisotropy` | `scale=[6,2]` | 5313 | 球面 |
| Spheroid002_primitive1 | 1 | `spiral-anisotropy` | 无 | 4258 | 端面 |
| Spheroid001_primitive0 | 2 | `grooved` | `scale=[6,2]` | 5313 | 球面 |
| Spheroid001_primitive1 | 3 | `spiral` | 无 | 4258 | 端面 |

- 球面与端面是**不同的 mesh、不同的 material**，glTF 数据层面本来就不存在「共用材质」问题：球面 grooved 材质自带 `[6,2]`，端面 spiral 材质无 transform（恒等）。
- 唯一 sampler 为 `{ magFilter: 9729, minFilter: 9987 }`，**未写 wrapS/wrapT** → glTF 2.0 §5.30 缺省为 `REPEAT(10497)`。
- 球面 UV `u:[0,1] v:[-0.0007,1]`；端面 UV `u:[0.0053,0.9966] v:[0,1]`，均在 [0,1] 内。
- 法线 `|Nx|` 分布区间重叠（球面 322 个顶点在 0.7–0.9，端面 320 个在同一区间），因此**用法线阈值区分端面根本不可靠**。

详见 `../备忘录-glTF规则化与调试纪律.md` §二。

## 3. 已做排除实验

| 实验 | 结果 | 结论 |
| --- | --- | --- |
| `normalUvMode=15`，原始 UV 恒等 | 横纹方向正确，但偏粗 | 当前基线 |
| `normalUvMode=16`，应用 `scale=[6,2]` | 侧面横纹几乎消失，端面形态改变 | 不能直接套回 transform |
| 环向 `u` 单独 ×2 / ×4 / ×6 / ×8 | 侧面未明显变细，端面纹理变化 | 不是单纯乘 UV 系数 |
| 环向 ×4 + LOD0 强制采样 | 侧面仍被抹平 | 不是 mip LOD 单点问题 |
| 旋转法线 / 旋转 TBN 基 | 方向错乱或无效 | 已回退，不作为方案 |

## 4. 根因假设

1. **UV 缩放与 WebGPU TBN 手性耦合**：`[6,2]` 是按 WebGL/Babylon UV 约定调出来的；在当前 WebGPU 安全 TBN + `f` 符号修正下，高频法线扰动被导数 / 采样平均抵消。
2. **采样频率过高导致抗锯齿抹平**：环向乘以 6 后，屏幕空间导数变大，mip / 线性采样把细节平均掉；LOD0 单独打开仍不足，因为 TBN 本身由同一高频 UV 构造。
3. **法线强度不足**：`normalTexture.scale=0.5`，在当前方向下不足以让高频扰动在暗部可见。
4. **端面与球面共用材质**：直接改 transform 会同时改变端面放射纹，必须允许“球面 / 端面分路径”或做材质级隔离。

## 5. 实施步骤

### 步骤 1：建立可判定对照

1. 固定相机、IBL、曝光和 `normalUvMode=15`。
2. 对同一截图分别导出：球面侧面裁剪、端面裁剪，与官方 `screenshot_Large.jpg` 同区域对照。
3. 明确目标密度：侧面的横纹条数 / 清晰度，端面的放射纹条数 / 清晰度。

### 步骤 2：按变量逐项隔离

只改一个变量，记录截图：

1. `normalTexture.scale`：0.5 → 1.0 → 2.0，保持 UV 恒等；
2. 采样器 `minFilter` / mipmapFilter：linear-mipmap-linear vs linear；
3. 环向 `u` 缩放与轴向 `v` 缩放分离：只乘 `u`、只乘 `v`、同时乘；
4. TBN 导数 UV 与采样 UV 分离：采样用高频 UV，TBN 用低频 UV，验证是否被导数抹平；
5. 端面单独路径：用几何法线（|N.x| 接近 1）识别端面，端面保持现有采样，球面尝试细节增强。

### 步骤 3：选定实现路径

候选方案（择一，不叠加）：

- **A · 采样 UV 与 TBN UV 分离**：采样用高密度 UV，TBN 用稳定低密度 UV，兼顾细节与稳定；
- **B · 法线强度补偿**：保持 UV 恒等，提高 `normalTexture.scale` 或引入材质级 detail strength；
- **C · 球面 / 端面分路径**：端面保持当前正确放射纹，球面单独使用细节 UV；
- **D · 资产侧修正**：由资产提供专用高密度法线纹理或正确 TANGENT，引擎不改 hack。

### 步骤 4：回归

- 先 `npm run test:browser` 验证 WGSL 可编译；
- examples 页面人工确认；
- 用户确认后再同步 e2e，并只局部更新 `gltfPbr-ext-anisotropy.png`；
- **涉及 `src/we` 的每次修正必须先跑完整 `npm run ci`（含 e2e）后才可提交**（2026-12-04 修订，原「S2 收口前不跑完整 CI」已作废）；`test:browser` 与人工复核只是过程自检，不替代完整门禁。

## 6. 验收标准

- 侧面横纹密度接近官方 / Babylon 截图，不再呈粗波浪带；
- 端面 grooved 同心环、spiral 放射纹保持可辨，且与球面新增细节互不破坏；
- 球顶圆形区域不复现；
- 高光圈、硬分界线不复现；
- 不通过整体提亮 / 降暗或改 IBL 强度掩盖纹理问题。

## 实施记录（2026-12-03）

### 隔离实验结论

按 §5 步骤 1–2 的固定对照与逐变量隔离，结论如下：

1. **资产侧缩放系数确认存在**：`grooved-anisotropy` / `grooved` 的 `normalTexture` 带 `KHR_texture_transform.scale=[6,2]`；`spiral` 系列无。端面无独立系数，与球面共用同一材质 / 纹理引用。
2. **当前粗糙不是「漏乘 scale」**：直接套回 `scale=[6,2]`（`normalUvMode=16`）后侧面横纹被抹平、端面形态改变；环向 `u` 单独 ×2/×4/×6/×8、强制 LOD0 均无法提升侧面密度（§3 已列）。
3. **根因定性**：高频法线扰动在当前**安全 TBN + 采样链路**下被平均掉。这是采样频率 / TBN-UV 耦合问题，不是单纯的 UV 系数缺失。
4. **方向约束**：直接改回 transform 会让方向 / 可见性再次坏掉（`P-01A` 已多轮验证），不能作为修复手段。

### 步骤 2.4 / 方案 A 实测（采样 UV 与 TBN UV 分离）

- 实验实现：临时新增 `normalUvMode=17`，采样端用带 `scale=[6,2]` 的 `uvT0`（高频），TBN 导数端用原始 `uv`（低频），examples/e2e 同步切换。
- 诊断确认：`description.normalUvMode=17`、`grooved-anisotropy` 的 `normalTexture.transform.scale=[6,2]` 均已进材质；vite 下发的 WGSL 含 mode=17 分支。
- 渲染结果：球面横纹**几乎完全抹平**，退化为平滑铜色球面；端面放射纹保留。与 §3 中 mode=16 的失败现象一致。
- **结论**：高频抹平发生在**采样链路本身**，与 TBN 导数 UV 是否同频无关。方案 A 不成立，已**完整回退**全部实验代码。
- 这一步把根因从「TBN-UV 耦合」进一步收紧为「高频法线纹理采样被平均」，与结论 §3 完全吻合。

### 步骤 2.1 / 方案 B 实测（法线强度补偿）

针对「法线也同频缩放」的追问，追加两组实验（600×600 SwiftShader 人工复核，过程截图按调试纪律已删除）：

1. **mode=18：高频采样 + 法线强度 ×6**（`uvT0` 采样、TBN 原始 uv、scale 0.5→3.0）：球面变成**密集竖纹**，端面纹路错乱——高频采样把方向带偏，否决。
2. **mode=19：原始 UV 采样 + 法线强度 ×6**（uv 采样、scale 0.5→3.0）：横纹方向正确、对比度变强，看似「变细」，实为错觉。
3. **强度梯度** scale=1.0 / 1.5 / 2.0：横纹**条数始终不变**（约 5–6 条粗带），只有黑线对比度与锐度递增；scale≥1.5 出现硬边 / 块状伪影。

**结论**：提高 `normalTexture.scale` 只能增强**清晰度**，不能增加**密度**。密度上限由「原始 UV 下纹理只铺一次」决定，与法线强度无关。方案 B 不满足细致度目标，已完整回退实验代码。

### 官方文档与官方参考实现核查（2026-12-03）

一手来源：O2 `KHR_materials_anisotropy/README.md`（web 获取）；O3 `glTF-Sample-Renderer` 1.1.0（本地库 `../gltf/glTF-Sample-Renderer`，已解压）。

**官方文档（README）关键条文**：
- 扩展本身**不规定** `KHR_texture_transform` / UV 缩放交互；示例采样直接用 `texture(..., uv)`。
- 若同时有 `normalTexture` 与 `anisotropyTexture`，两者 **SHOULD** use the same texture coordinates（同一切线空间、纹素相关）。
- primitive **MUST** 有定义好的切线空间（`NORMAL`+`TANGENT` 或 base material 有 normal texture）；glTF 2.0 不规定切线推导算法，故 **SHOULD** 始终提供 `NORMAL`+`TANGENT`。
- IBL 明确建议 **bentNormal** 技术：`bentNormal = mix(anisotropicNormal, n, (1-anisotropy*(1-roughness))^4)`，再 `reflect(-v, bentNormal)` 采 PMREM，并沿 `anisotropicT` 两侧按 α_t 布点。

**官方参考实现（Sample Renderer 1.1.0）关键事实**：
1. `textures.glsl:getNormalUV()`：`normalTexture` 的 `KHR_texture_transform` **确实被应用**（`u_NormalUVTransform * uv`）；`getAnisotropyUV()` 同理，各自 transform。
2. `material_info.glsl:getNormalInfo()`：TBN 的 `dFdx/dFdy(UV)` 用的是**同一个变换后的 `getNormalUV()`**——采样 UV 与导数 UV **完全同频**，且都带 `scale=[6,2]`。这正是我们已证伪的 mode=16 配置，说明**差异不在 UV 是否同频**。
3. TBN 构造用 `t_=(uv_dy.t*dFdx(P)-uv_dx.t*dFdy(P))/(uv_dx.s*uv_dy.t-uv_dy.s*uv_dx.t)`，退化保护是 `length(uv_dx)<=1e-2 → (1,0)` / `length(uv_dy)<=1e-2 → (0,1)`，副切线 `b=cross(ng,t)`（无手性 `*sign(f)`）。
4. `ibl.glsl:getIBLRadianceAnisotropy()`：**用 bentNormal**（按官方 README 建议），不是我们的「三点反射平均」。
5. 资产事实：`CompareAnisotropy.glb` 的 primitive **只有 `NORMAL`/`POSITION`/`TEXCOORD_0`，无 `TANGENT`**（已用脚本确认），所以官方走的是 `getNormalInfo()` 的**导数 TBN 分支**（`HAS_TANGENT_VEC4` 未定义）。
6. `webgl.js:setSampler()`：若 minFilter 是 mipmap 型且支持 `EXT_texture_filter_anisotropic`，设 `maxAnisotropy`（16×AF）。

**对我方实现的启示（下一步候选，均未实施）**：
- 我方 `getTBN_ForNormalMapSafe()` 与官方 `getNormalInfo()` 有三处实质差异：①退化阈值（我方 `abs(f)<1e-8`，官方 `length(uv_dx)<=1e-2` 分量替换）；②副切线手性（我方 `cross(T,N)*sign(f)`，官方 `cross(ng,t)`）；③构造顺序（我方先算 `f` 再条件回退，官方先无条件算 `t_` 再投影）。
- 高频抹平发生在采样链路，而官方在同频高频下仍能出细纹，最可能差异是**采样器各向异性过滤（16×AF）**或 **TBN 退化保护阈值**——WebGPU 侧当前 sampler 未启用等效 AF，且 `abs(f)<1e-8` 在高频 UV 下更容易触发回退。
- IBL 应改为官方 bentNormal 方案（当前三点平均是自创近似），但这属于 BRDF/IBL 形态问题（P-01 子问题 B），不是纹理密度根因。
- 以上为官方文档/代码事实与假设，**不代表已验证结论**。

#### 官方 TBN 复刻实测（mode=20）

- 实验：临时新增 `getTBN_OfficialSampleRenderer()`（复刻 `getNormalInfo()` 的 t_ 公式、`length(uv_dx/uv_dy)<=1e-2` 阈值、`cross(N,T)` 无手性）+ mode=20（同频 UV + 官方 TBN）。`test:browser` 92 测试通过。
- 结果以 600×600 SwiftShader 截图人工对照（过程截图按调试纪律已删除）。
- 结果：mode=20 与 mode=16 一样**横纹被抹平**，球面平滑；仅端面纹路略有差异。
- **结论**：TBN 实现（退化阈值 / 手性）**不是**高频抹平的决定因素。根因进一步锁定在**采样链路**（mip / 过滤平均）。

#### 16×AF 实测（mode=20 + maxAnisotropy:16）

- WebGPU 原生支持 `maxAnisotropy`（≤16，且 mag/min/mipmap 须全为 linear）；`CompareAnisotropy` 资产 sampler 为 `9729/9987`，满足条件。
- 实现：`gltfTextures.ts:initSamplers()` 的 `createSampler()` 加 `maxAnisotropy: 16`（带 filter linear 判断）。
- `test:browser` 92 测试通过；AF 开关前后截图量化对比：7.4 万字节变化（AF 确实生效），但**球面横纹仍被抹平**（过程截图按调试纪律已删除）。
- **结论**：AF 也不是根因。官方同频高频下能出细纹的原因仍未定位，剩余差异可能在 WebGPU 与 WebGL 的 mip LOD 选择行为、或官方渲染器的其它链路细节。

### 逐个复核实验（用户人工浏览器验证，2026-12-03）

前面基于 SwiftShader 截图的结论被用户人工复核推翻——软件渲染截图未能暴露覆盖问题（"被抹平"实为 UV 覆盖坍缩）。改为「每步只改一个变量、用户刷新浏览器复核」的方式重新定位：

| 步骤 | 单变量 | 用户复核结果 | 判定 |
| --- | --- | --- | --- |
| ① | 仅开 16×AF | 无变化 | 回退 |
| ② | 仅环向 u×2 | 纹理变细，但覆盖缩到下半 / 截面错位 | 正向线索：缩放有效，覆盖另有根因 |
| ③ | uv 都 ×2 | UV 缩到 1/4 区域 | 定位到 wrap |
| ④ | 修 wrap 默认 REPEAT + 球面 uv×2、端面原始 UV（阈值 0.9） | 球面变细且按 glb scale 平铺，端面出现 4 个圆 | 端面阈值不对 |
| ⑤ | 端点阈值 0.9→0.7 + 球面改用 glb `scale=[6,2]` transform | **球面细纹满布、端面单一圆形正常，完全正确** | 采纳 |

**根因定位（两个独立 bug 叠加）**：
1. **sampler wrap 默认值违反 glTF 规范**：`gltfTextures.ts:initSamplers()` 在没有 `wrapS/wrapT` 时保持 `undefined` → WebGPU 默认 `clamp-to-edge`；glTF 规范 §5.30 规定缺省为 `REPEAT(10497)`。UV 缩放后超出 [0,1] 的部分被 clamp，表现为覆盖坍缩到局部。修复：默认值改为 `'repeat'`。
2. **端面与球面共用 UV 路径**：资产沿 X 轴半圆柱，端面 primitive 有 320 个边缘顶点 `|Nx|` 在 0.7–0.9，阈值 0.9 会把它们误判为球面。修复：阈值降到 0.7，端面保持原始 UV、球面走 glb transform。

**最终方案（mode=22，采纳）**：
- `gltfPBR.fs.wgsl`：`uvMode=22` 时 `uvT = select(uvT0, uv, abs(geometricNormal.x) > 0.7)`——球面用 glb 的 `KHR_texture_transform.scale=[6,2]`（配合 REPEAT 平铺出细横纹），端面保持原始 UV（不缩放不重复）。
- `gltfTextures.ts`：sampler wrap 默认 REPEAT（规范修复，全局生效）。
- examples/e2e：切到 mode=22；mode=15 基线保留在 shader 中可对照。
- 安全 TBN 保持不变；16×AF 未采纳（实测无帮助）。

### 路径选择

- §5 步骤 3 的 A/B 早期经 SwiftShader 截图否决；但最终人工复核表明 C（球面/端面分路径）+ wrap 规范修复才是正解。
- 未做资产侧修正（D）；不需要改 TBN 或 AF。
- 验收标准已达成：侧面细纹满布、端面圆形正常、球顶圆斑不复现、高光圈不复现、未动 IBL 强度。

### 回归

- `npm run test:browser`：10 文件 / 92 测试全通过。
- `npm run ci:no-e2e`：全绿（lint / format / check:quality / typecheck / test:run / test:browser / check:exports / build:lib）。
- 渲染结果有变更（球面细纹），已**局部更新** `gltfPbr-ext-anisotropy.png` GPU 基线（只更新该用例）。
- `npm run ci`：**全绿，96 项 e2e 全部通过，既有基线零漂移**。
- 中间实验截图均为调试期产物，按 `../备忘录-glTF规则化与调试纪律.md`「收口时全部回退」的要求已删除，不作为最终方案依据。

---

## 最终修正（2026-12-03，用户复核裸数据后）

### 上述「mode=22 方案」已废弃

用户要求提供 glTF 裸数据后复核发现：**本文 §2 的资产理解是错的**，进而导致 §实施记录里一整串错误结论与 hack。具体见 `../备忘录-glTF规则化与调试纪律.md` §二。

错误清单：

1. 「端面与球面共用材质」→ 实际是 4 个 mesh / 4 个 material，球面 grooved 自带 `[6,2]`、端面 spiral 无 transform。
2. 「需要按 `|Nx|>0.7` 区分端面」→ 多余且不可靠（法线分布区间重叠）；材质本身已区分。
3. 「高频法线被 TBN / 采样链路抹平」「需要分离 UV」「需要 16×AF」→ 全部基于 SwiftShader 截图误读「覆盖坍缩」，均不成立。
4. **`normalUvMode` / `normalUvSwizzle` 是硬编码测试开关**，不由 glTF 数据驱动（parser 从不写它，只有示例页在解析后手工改写 description）。按用户约定，**测试模式不得作为最终实现**。

### 唯一真正的根因

`gltfTextures.ts:initSamplers()` 在资产未写 `wrapS/wrapT` 时保持 `undefined` → WebGPU 默认 `clamp-to-edge`，而 glTF 2.0 §5.30 规定缺省 `REPEAT`。`scale=[6,2]` 使 UV 超出 [0,1]，被 clamp 后表现为覆盖坍缩到局部，被误读成「纹理被抹平」。

### 规则化实现（当前生产代码，无任何 hack）

- `gltfPBR.fs.wgsl`：删除全部 `uvMode` 分支，法线 UV = `gltfPbrTransformUv(gltfPbrSelectUv(...), 该材质自己的 uvNormal / uvNormalExtra)`。球面 grooved 材质走 `[6,2]`，端面 spiral 材质无 transform 即恒等——**数据自然产生正确结果**。
- `gltfTextures.ts:initSamplers()`：按 glTF §5.30 枚举表逐项映射；缺省 mag=LINEAR / min=LINEAR_MIPMAP_LINEAR / wrap=REPEAT；`MIRRORED_REPEAT` 常量修正为 `33648`；删除覆盖 `minFilter` 的分支；`bindingType` 由最终 filter 组合推导。
- 删除 `normalUvMode` / `normalUvSwizzle` 字段声明、`GltfPBRMaterial` 的 uniform 写入、examples/e2e 的手工改写循环；`anisotropy.w` 回归保留位 0。
- 未改 TBN、未开 16×AF、未调 IBL / 法线强度。

### 影响面与验证

- 审计范围：全部 `.gltf` / `.glb` 资产、parser transform 链路、测试断言。带 `KHR_texture_transform` 的仅 `CompareAnisotropy.glb`；`testTexture.gltf`（33648）、5 个 `9986` 资产受常量 / minFilter 修正影响，但 GPU e2e 94 项全过，无可见漂移。
- `npm run typecheck`、`test:run`（251）、`test:browser`（92）、`npm run ci`（96 e2e）全绿。
- 规则化后数值路径与此前 mode=22 完全等价，故 `gltfPbr-ext-anisotropy.png` 基线无需再更新。
- **人工浏览器验证**：用户确认规则化方案成立，球面细纹与端面均正确。

### 遗留（独立立项，非本方案范畴）

用户复核指出球面各向异性「应该是连续的光条，现状是三个点状的光斑形成的」，归 `P-01` 子问题 B（BRDF / IBL 各向异性形态）。

根因已在 `P-01-anisotropy.md` §4 B 定位：`gltfPBR.fs.wgsl` IBL 分支的**三点反射采样平均**（P-01A 时期自创 hack）在 prefiltered cubemap 上取三个离散方向，形成三个点状光斑；官方 `glTF-Sample-Renderer` 用 bentNormal 单次采样表达各向异性。修正须按官方实现替换，不得调参拼凑。

**本文件（P-01B）的细致度 / UV 缩放问题已解决并收口**，不再承载各向异性 BRDF 形态问题。
