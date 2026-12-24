# P-01A · anisotropy 竖条 / 横条伪影补充方案

> 来源：`P-01-anisotropy.md` §4 A 子问题。本文只处理条纹 / 跳舞伪影，不处理 BRDF 高光形态与颜色。
> 纹理细致度 / UV 缩放问题已独立立项：`P-01B-anisotropy-texture-density.md`，并于 2026-12-03 解决（sampler wrap 规范修复 + 删除全部 mode 硬编码）。
> 状态：极点圆斑已消除；条纹方向已纠正为横向，渲染完全由 glTF 数据驱动（每个材质按自身 `KHR_texture_transform` 采样，无测试开关），端面放射纹保留，高光圈仍不存在。

## 1. 现象

用户复核结论：

- 横向条纹只在局部小部分出现，并非整体都有。
- 两个球体的左侧半球均存在不明显的竖向「跳舞」条纹，且集中在左侧。
- 上述现象与修正前完全一致，尚未得到改善。

## 2. 已掌握的代码证据

### 2.1 法线贴图采样与 TBN 使用的 UV 不一致

`gltfPBR.fs.wgsl` 中：

- 法线贴图采样使用变换后的 `uvT = gltfPbrTransformUv(...)`。
- 但构造法线贴图 TBN 时仍传入原始 `uv`：

```wgsl
let tbn = getTBN_ForNormalMap(normal, fsInput.worldPosition, uv);
```

`CompareAnisotropy` 的 `normalTexture` 带有 `KHR_texture_transform`（资产 scale `[6,2]`）。采样 UV 与导数 UV 不一致，会让法线扰动方向相对纹理发生旋转 / 缩放错位，是最符合「局部横条、左侧竖条」的可疑点。

### 2.2 anisotropy 切线基同样使用原始 UV

`gltfPbrAnisotropyFrame()` 内部用 `getTBN_ForNormalMap(geometricNormal, worldPosition, uv)` 构造基；`anisotropyTexture` 的实际采样 UV 却是 `uvA`：

```wgsl
let uvA = gltfPbrTransformUv(...);
anisotropyDir = textureSample(u_texture_anisotropy, u_sampler_anisotropy, uvA).rg * 2.0 - vec2f(1.0);
```

当前资产 `anisotropyTexture` 无 transform，因此本例影响较小；但作为通用实现必须统一，否则一旦扩展带 transform 就会复现同类错位。

### 2.3 导数 TBN 缺少退化保护

`getTBN_ForNormalMap()` 直接使用：

```wgsl
let f = st1.x * st2.y - st2.x * st1.y;
let T = normalize(f * (Q1 * st2.y - Q2 * st1.y));
```

在 UV 极点、接缝或退化三角面上 `f → 0`，`normalize(0)` 会产生不稳定方向，逐帧抖动即用户描述的「跳舞」。导数调用必须保持 uniform control flow，保护应放在 `dpdx/dpdy` 之后。

### 2.4 顶点 TANGENT 与几何法线尚未完全统一

`code_entity_output.vs.wgsl` 已让 TANGENT 随模型矩阵变换，但 `gltfPbrAnisotropyFrame()` 仍在切线有效时重新用 `geometricNormal` 正交化，并在末尾用 `shadingNormal` 再投影一次。两条路径混用几何法线与着色法线，可能在法线贴图扰动强的区域产生局部翻滚。

## 3. 目标

- 消除左半球竖向「跳舞」条纹。
- 消除只出现在局部的横向条纹。
- 保留资产应有的两类方向性纹理：
  - grooved：端面同心环纹。
  - spiral：端面放射状纹路。
- 不改颜色、不改 BRDF 高光强度；本方案只修几何 / UV / 法线链路。

## 4. 实施步骤

### 步骤 1：建立隔离对照（先定位，不盲改）

在 `examples/gltfPbr/extensions/ext_anisotropy.html` 通过浏览器临时切换 feature 位，分别截图：

1. 关闭 `V_BIT_NORMAL_TEXTURE`，保留 anisotropy：判断条纹是否来自 anisotropy 切线基。
2. 关闭 `V_BIT_ANISOTROPY`，保留 normalTexture：判断条纹是否来自法线贴图 TBN。
3. normalTexture 保留但把 `KHR_texture_transform` 归零：确认 scale `[6,2]` 是否触发错位。
4. 强制使用顶点 TANGENT 路径 vs 强制使用导数 TBN 路径：确认哪条路径产生左半球条纹。

> 先把结论写成对照表，再改代码；不要直接通过降低高光强度掩盖条纹。

### 步骤 2：统一 TBN 的 UV 来源

- 法线贴图：把 `uvT` 传给 `getTBN_ForNormalMap()`，使采样 UV 与导数 UV 一致。
- anisotropy：把 `uvA` 传给 `gltfPbrAnisotropyFrame()`；若 anisotropyTexture 缺席，则传 default `(1,1)` 变换后的 UV。
- 两者共用同一个「基础 TBN」，避免法线贴图与 anisotropy 各自造基。

### 步骤 3：给导数 TBN 加退化保护

在 `getTBN_ForNormalMap()` 中：

1. 先无条件计算 `dpdx/dpdy`。
2. 若 `abs(f) < 1e-8` 或 `dot(rawT, rawT) < 1e-8`：
   - 优先回退到已变换的顶点 TANGENT；
   - 否则用几何法线与世界 up 构造稳定正交基，避免 `abs(normal.y) > 0.9` 的硬切换。
3. 对回退向量统一做 `normalize(t - N * dot(N, t))`，保证与法线正交。

### 步骤 4：统一法线口径

- 基础 TBN 只由 `geometricNormal` 构造。
- 法线贴图只负责扰动 `shadingNormal`。
- anisotropy 切线在基础 TBN 内旋转后，投影到 `shadingNormal` 的切平面；不再在顶点 TANGENT 分支中重复用 `geometricNormal` 造第二套基。

### 步骤 5：回归与基线

- 先在 example 页人工复核，确认条纹消失。
- 再同步 `e2e-cases/gltfPbr/ext_anisotropy`。
- 只局部更新 `gltfPbr-ext-anisotropy.png`。
- 跑 `npm run ci`，确认既有 95 张基线零漂移。

## 5. 验收标准

- 用户目视确认左半球竖向「跳舞」条纹消失。
- 用户目视确认局部横向条纹消失。
- grooved 端面同心环、spiral 端面放射纹仍然存在，且两球差异可辨。
- 不通过降低各项异性强度、IBL 强度或整体亮度来掩盖条纹。

## 6. 风险 / 边界

- 修改 `getTBN_ForNormalMap()` 可能影响所有使用法线贴图的 legacy / gltfPbr 材质；若必须改公共函数，应加新函数 `getTBN_ForNormalMapSafe()` 供 gltfPbr 路径使用，避免既有基线漂移。
- WGSL 导数函数必须在 uniform control flow 中调用；退化保护不能包裹 `dpdx/dpdy`。
- 本方案不处理 B（BRDF 高光像螺纹）与 C（颜色，已按用户决定不改）。

## 实施记录（2026-12-03）

### 隔离对照结论

| 对照 | 现象 | 结论 |
| --- | --- | --- |
| baseline | 左球端面同心环纹；右球端面放射纹 + 窄亮带 | 两种纹理都在参与，需继续隔离 |
| 关闭 `V_BIT_NORMAL_TEXTURE` | 两球端面都变为光滑，条纹完全消失 | 条纹来源确定为法线贴图链路，不是 anisotropy lobe 本身 |
| 关闭 `V_BIT_ANISOTROPY` | 右球端面变为同心环纹，左球保持同心环纹 | anisotropy 负责把右球环纹方向转成放射纹，法线贴图负责纹理本身 |
| normalTexture transform 归零 | 两球出现贯穿球面的宽横条 | `scale=[6,2]` 是必要参数；采样 UV 与 TBN 导数 UV 不一致会显著改变条纹形态 |

### 已落地改动

1. `math/TBN.wgsl` 新增 `getTBN_ForNormalMapSafe()`：
   - 先无条件计算 `dpdx/dpdy`，保持 uniform control flow。
   - `abs(f) < 1e-8` 或退化时优先回退到顶点 TANGENT，再回退到稳定 up 基。
   - 所有回退切线都投影到法线切平面，避免 `normalize(0)` 与硬切换。
   - 旧函数 `getTBN_ForNormalMap()` 保留，legacy 路径零改动。
2. `gltfPBR.fs.wgsl`：
   - 法线贴图 TBN 改用 `uvT`（与采样一致）。
   - anisotropy 采样 UV 提升为 `uvA`，无纹理时退化为 `uv`；TBN 与采样统一使用 `uvA`。
3. `lobe_anisotropy.wgsl`：
   - `gltfPbrAnisotropyFrame()` 改用 `getTBN_ForNormalMapSafe()`，继承退化保护与顶点 TANGENT 回退。

### 验证

- `npm run test:browser` 通过，新 WGSL 可编译。
- 已删旧基线并只重建 `gltfPbr-ext-anisotropy.png`。
- 待用户目视确认条纹是否消除；若仍有残留，按隔离结论继续收敛法线贴图 TBN，不通过降低高光强度掩盖。

### 二次反馈追加（2026-12-03）

用户反馈：

1. 球面上出现两个不同的高光面且有可见分界线，不对。
2. 两个球体非截面处应满布横向条纹，目前只有一小部分；怀疑 UV 方向有误，BRDF 各向异性应在此之后再处理。

追加处理：

- `gltfPBR.fs.wgsl`：移除 SH 主方向高光瓣；后续追加的平滑 `iblRoughness` + 强度因子仍会在端面形成高光圈，本轮也一并移除，IBL 恢复完全各向同性。
- `code_entity_output.vs.wgsl`：修复无 TANGENT 资产在 VS 中 `normalize(0)` 产生 NaN 的问题，缺席时输出零向量。
- `math/TBN.wgsl`：安全 TBN 的副切线按 glTF 手性构造（`cross(N,T) * sign(f)`）；`getTBN_FromVertexTangent()` 保留给未来带 TANGENT 的资产。
- 对照实验确认：转置 UV 只能得到竖向条纹且只覆盖半个球；世界 Y/Z 轴 TBN、强制 LOD0、拉伸反射方向均无效。
- 分析 UV 与顶点坐标相关性后确认：资产 `u≈z`、`v≈x`，没有纬度信息。
- 尝试过 `objectPosition` + 球面纬度/经度 UV：虽然一度覆盖全球，但条纹混杂无序；已全部回退，未保留该方案。

回退后保留的修复：

- 安全 TBN、VS NaN 修复、TBN 手性修正。
- IBL 完全各向同性，不再有临时高光圈/高光分界线。
- 不再保留任何资产专属 UV 开关。

当前结论：

- 高光圈已移除。
- 第一步：竖纹覆盖问题已修复——根因是沿用 `KHR_texture_transform` 的 `scale=[6,2]` 后转置 UV，导致半球退化；改为直接转置原始 UV（`normalUvMode=9`）后满布。
- 第二步：方向修正回到 TBN——按 `TBN.wgsl` 注解，WebGPU 的 UV V 轴与 WebGL 相反，`f` 的符号必须显式进入副切线；新增 `getTBN_ForNormalMapSafe()`，先算 `dpdx/dpdy`，再做退化回退与手性修正。

### 分两步实施（2026-12-03）

1. **竖纹满布**：`normalUvMode=9` 绕过纹理变换，只用原始 UV 转置 `(1 - v, u)`；对照 `normalUvMode=1`（带 transform）只覆盖半球。
2. **TBN 差异化**：`gltfPBR.fs.wgsl` 法线分支改用 `getTBN_ForNormalMapSafe()`；不再旋转 `mapNormal.xy` 来改方向。实验过旋转 TBN 基与旋转法线，均不作为最终方案。
   - example / e2e 已切到 `normalUvMode=9`；`normalUvMode=1` 竖纹参考仍保留。
   - 极点圆斑修复：安全 TBN 原用 `abs(N.y) > 0.9` 硬切换回退轴，在球顶形成圆形区域；改为 Y/X 世界轴投影按连续性混合，圆斑消失。

### 方向纠正（2026-12-03）

-  root cause：该资产是沿 X 轴的半圆柱，`u` = 绕轴环向角、`v` = 轴向位置；法线纹理 image2 的竖线沿纹理 v 延伸。
-  `normalUvMode=9` 的转置把纹理 u 绑到轴向，竖线在世界空间沿环向延伸，表现为竖向条纹。
-  `normalUvMode=15` 用原始 UV 恒等采样（`uvT = uv`），纹理 u 绑回环向角，竖线沿轴向延伸，表现为横向条纹；example / e2e 已切到 15。
-  竖纹满布对照（`mode=9`）与参考（`mode=1`）保留；不再旋转 `mapNormal.xy` 或 TBN 基。
-  UV 缩放系数排查：资产 grooved `normalTexture` 确有 `KHR_texture_transform.scale=[6,2]`。**2026-12-03 由 P-01B 解决**：唯一根因是 sampler wrap 缺省值违反 glTF 规范（引擎用 clamp-to-edge，规范为 REPEAT）。此前所有 `normalUvMode` 模式均为基于错误数据理解的 hack，已全部删除；现为纯规则化实现，横纹细密满布、端面正常。详见 `P-01B-anisotropy-texture-density.md` 与 `../备忘录-glTF规则化与调试纪律.md`。

### 端面各向异性恢复（2026-12-03）

- `gltfPbrAnisotropyFrame()` 不再把切线投影到被法线贴图扰动的 `shadingNormal`，改为固定在 `geometricNormal` 切平面，避免端面方向被环纹法线卷动。
- IBL specular 在方向相关粗糙度之外，沿切线 `±R` 各取一个 prefiltered 样本并取三点平均（`spread = anisotropyStrength * 1.5`），形成端面放射纹；不叠加强度因子、不恢复 SH 高光瓣，目视确认未出现高光圈。
- 试过但已回退：法线贴图 TBN 改用各向异性方向（环纹仍是环纹）、小幅度 SH 方向项（整体增亮）、旋转法线 TBN 90°（仍为环纹）。
