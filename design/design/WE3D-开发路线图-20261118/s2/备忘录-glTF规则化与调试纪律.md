# 备忘录 · glTF 规则化与调试纪律

> 记录日期：2026-12-03
> 触发：`P-01B-anisotropy-texture-density.md` 细致度问题排查过程中，因对 glTF 数据理解错误而引入硬编码开关与 hack，最终由用户复核裸数据后纠正。
> 适用范围：S2 及后续所有 glTF / 材质相关开发。

---

## 一、核心原则

> **glTF 是规则化的。只要「理解正常 → shader 正常 → 处理正常」，结果就应该正常。**

出现视觉异常时，优先怀疑**自己的数据理解**与**规范实现**，而不是给 shader 加分支、给材质加参数、给示例加开关去"凑"出想要的结果。

### 禁止事项

1. **禁止在最终代码中保留 hack 手段**：按资产名、几何法线阈值、特定 UV 区间、magic number 分支等拼凑出来的解决方案，一律不得进入生产代码。
2. **禁止用测试开关伪装成实现**：`normalUvMode` / `normalUvSwizzle` 这类由示例页在解析完成后手工改写 description 的字段，不是 glTF 数据模型的一部分，必须删除。
3. **禁止用软件渲染截图代替人工验证结论**：SwiftShader 与真实 GPU 的差异、以及截图时机，可能掩盖覆盖 / 方向问题。本次多轮"被抹平"的错误结论即由此产生。

### 调试期的例外（严格约束）

hack 参数**仅允许在调试过程中临时使用**，且必须同时满足：

- 每次只改一个变量，明确标注为实验态；
- **结果必须说明**：写清该变量对渲染的影响（正向 / 无变化 / 引入新问题），不可只写"试了一下"；
- **必须有人工浏览器验证**，并逐项记录用户复核结论；
- 收口时**全部回退**，只保留符合规范的规则化实现；
- 过程截图 / 实验记录可留档，但不得作为最终方案依据。

---

## 二、本次错误复盘

### 2.1 错误理解

| 说法 | 事实 |
| --- | --- |
| 「端面与球面共用同一材质 / 纹理引用，没有独立 scale」 | **错**。裸数据显示 4 个 mesh 对应 4 个 material：球面 `grooved-anisotropy` / `grooved` 带 `KHR_texture_transform.scale=[6,2]`，端面 `spiral-anisotropy` / `spiral` 无 transform。glTF 数据层面本来就不存在共用问题。 |
| 「需要按 `abs(N.x)>0.7` 识别端面，让端面不缩放」 | **错且多余**。材质本身已区分；法线阈值区间还重叠（球面 322 个顶点 `|Nx|` 在 0.7–0.9，端面 320 个在同一区间）。 |
| 「高频法线被 TBN / 采样链路平均掉，需分离采样 UV 与 TBN UV」 | **错**。基于 SwiftShader 截图得出的伪结论，根因不在此。 |
| 「细致度是独立问题，引擎侧 A/B 方案都不成立」 | **错**。根因是 sampler wrap 默认值违反 glTF 规范的引擎 bug。 |

### 2.2 真正的根因

1. **sampler wrap 缺省值违反 glTF 规范**：`gltfTextures.ts:initSamplers()` 在资产未指定 `wrapS/wrapT` 时保持 `undefined` → WebGPU 默认 `clamp-to-edge`；glTF 2.0 §5.30 规定缺省为 `REPEAT(10497)`。`CompareAnisotropy.glb` 的 sampler 只有 `magFilter=9729 / minFilter=9987`，UV 经 `scale=[6,2]` 后超出 [0,1] 被 clamp，表现为覆盖坍缩。
2. **误把覆盖坍缩读成"纹理被抹平"**，进而推导出 TBN / 采样频率 / 16×AF 等一连串错误假设。

### 2.3 连带发现的解析缺陷（已一并修正）

| 缺陷 | 影响 |
| --- | --- |
| `initSamplers()` 中 switch 算出的 `minFilter` 被后续分支无条件覆盖为 `linear` | `9986 NEAREST_MIPMAP_LINEAR` 等语义损坏，影响 5 个 `.gltf` 资产 |
| `MIRRORED_REPEAT` 常量写作 `33072`，规范应为 `33648` | `testTexture.gltf` 的镜像重复被误判为 repeat |
| `samplerBindingType` 只看原始 minFilter，未与最终 min/mag/mipmap 组合核对 | 与 WebGPU 的 non-filtering 约束可能冲突 |
| 描述层 `DEFAULT_SAMPLER`（parser）与 GPU sampler 缺省值（gltfTextures）两条来源 | 语义不同源，易再次漂移 |

### 2.4 影响面审计结论

- 带 `KHR_texture_transform` 的资产：仅 `CompareAnisotropy.glb`。
- 受 wrap 缺省修复影响：`CompareAnisotropy.glb`、`Fox.glb`（mipmap 且未检出 wrap）；无 sampler 定义的纹理走 `defaultResources.ts`（本就 repeat），不受影响。
- 显式声明 wrap 的资产不受缺省修复影响；`testTexture.gltf`（33648）受常量修正影响。
- **测试断言依赖**：`src/we/**/*.test.ts`、`*.browser.test.ts`、`tests/` 中**无任何断言**依赖 sampler 缺省 wrap / minFilter 行为；`initSamplers()` 本身无单测。
- GPU 硬件版 e2e 94 项 + 完整 CI 96 项全通过，既有基线零漂移，说明规范修复对现有资产无可见回归。

---

## 三、最终规则化实现

- `gltfPBR.fs.wgsl`：法线 UV = `gltfPbrTransformUv(gltfPbrSelectUv(...), 该材质自己的 uvNormal/uvNormalExtra)`，**无任何分支**。
- `gltfTextures.ts:initSamplers()`：按 glTF §5.30 枚举表逐项映射，缺省值全部按规范；`bindingType` 由最终 filter 组合推导。
- 删除 `normalUvMode` / `normalUvSwizzle` 字段声明、`GltfPBRMaterial` 的 uniform 写入、examples/e2e 的手工改写循环。
- `anisotropy.w` uniform 槽位回归保留位 0。

验证：`test:browser` 92 项、`test:run` 251 项、`npm run ci` 全绿（96 e2e）。用户人工复核：规则化方案成立，球面细纹与端面均正确。

---

## 四、遗留问题（独立立项，不在本次处理）

用户人工复核指出：**球面各向异性不明显、不连续**。这属于 `P-01` 子问题 B（BRDF / IBL 各向异性形态），与本次 sampler / UV 规则化无关。

处理纪律：
- 不通过调各向异性强度、IBL 强度、法线 scale 等参数"拼凑"出视觉效果；
- 先按官方 `KHR_materials_anisotropy` README 与 `glTF-Sample-Renderer` 的 bentNormal / PMREM 采样策略核对实现差异，再定位；
- 任何实验仍需遵守本备忘录 §一的调试期约束（单变量、结果说明、人工验证、全部回退）。

---

## 五、WGSL / shader 编码硬性流程（2026-12-04 用户约定）

**适用范围**：S2 全部 8 项材质扩展（P-01～P-08）及任何 `src/we/**/*.wgsl` 的新增或修改。

**背景**：P-01 各向异性效果被改错，根因是**先编码、后核对官方 GLSL**——底层实现逻辑未先对齐就写 WGSL，导致多轮返工与错误结论。此流程为防止复发而设，是硬性标准，不是建议。

### 强制步骤（顺序不可颠倒）

1. **先明确原理，禁止直接编码**
   - 查阅 O2 规范条文（扩展 README / core spec Appendix B）与 O3/O4 官方参考实现（本地库 `../gltf/glTF-Sample-Renderer` 1.1.0 的 GLSL、`glTF-Sample-Viewer`）。
   - 输出**实现原理与完整数据流**：输入量、公式、坐标系、单位、采样点数量与位置、退化保护、输出如何进入后续链路。
   - **未完成这一步不得修改任何 WGSL 代码**。
2. **列出 GLSL → WGSL 逐行对照**
   - 对官方 GLSL 关键函数，逐行/逐块列出拟写 WGSL 的对照表。
   - 每一项必须覆盖：数学公式、坐标系（切线空间/世界空间、UV V 轴方向）、单位与归一化、采样点（数量/位置/权重）、退化保护阈值、feature 门控。
   - 每一处**有意偏离**官方实现必须写明理由与依据；无理由的偏离视为错误。
3. **用户确认后再编码**
   - 上述原理、流程与对照表必须先提交用户，**得到明确确认后才可开始编码**。
   - 未经确认的编码一律视为违反流程，须回退并重新走流程。
4. **编码后验证**
   - `npm run test:browser`（WGSL 可编译）+ **人工浏览器验证**。
   - 实验期变量遵守本文 §一 调试纪律：单变量、结果说明、收口回退。

### 检查清单（新增，与原有并列）

- [ ] 已读官方 GLSL 与规范条文，并写出实现原理与数据流
- [ ] 已列 GLSL → WGSL 逐行对照表（公式/坐标系/单位/采样/退化/门控）
- [ ] 每处偏离均注明理由与依据
- [ ] 原理与对照表已获用户确认
- [ ] 编码后 `test:browser` 通过 + 人工浏览器验证通过

---

## 六、给后续开发者的检查清单

遇到 glTF 渲染异常时，按顺序做：

1. **先读裸数据**：用脚本导出 glb 的 `samplers / textures / materials / meshes / nodes / accessors`，确认材质归属、transform、UV 值域、法线分布，不靠猜。
2. **对照官方规范条文**（O1/O2）与官方参考实现（O3/O4）确认枚举、缺省值、语义；**shader 改动额外必须走 §五 的 GLSL→WGSL 对照流程**。
3. **检查引擎是否违反规范**：枚举映射、缺省值、被覆盖的赋值、常量错误、bindingType 推导。
4. **确认没有测试开关 / 硬编码**：搜索示例页是否在解析完成后手工改写 `description`。
5. 若确需实验，遵守调试期约束；收口时全部回退，只留规则化实现。
6. **人工浏览器验证** + `npm run ci` 全绿后方可提交。
