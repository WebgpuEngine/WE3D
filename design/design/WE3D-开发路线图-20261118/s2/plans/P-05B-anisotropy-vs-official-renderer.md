# P-05B · 本项目各向异性实现 vs glTF-Sample-Renderer 官方实现

> 状态：**官方主体 + 阈值修正版已落地并通过 CI（98/98），待用户人工浏览器复核**（2026-12-08）。
> 本文逐项列出本项目与 Khronos 官方参考实现 `glTF-Sample-Renderer 1.1.0` 的差异，供后续定位与裁决。
> **重要**：当前代码并非严格逐行复刻官方——保留了顶点 TANGENT 优先与背面翻转，但去掉了官方 `length(st)<=1e-2` 绝对阈值替换（见 §3）。CI 全绿只证明渲染稳定、无 console error，不代表视觉与官方一致。
> 文中「一致」仅指公式/代码文本对齐，不代表视觉结果正确。
> 关联：`P-05A-anisotropy-frame-versions.md`（版本演进与根因定位）、`P-05-anisotropy.md`（实现方案）。
> 提交：`746b744`（首版对照文档）、`0dcb0c1`（官方对齐 + 阈值修正 + e2e 用例）。

---

## 0. 对照基准

| 代号 | 来源 |
| --- | --- |
| 官方 O3 | `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Renderer/main/source/Renderer/shaders/`：`material_info.glsl`、`brdf.glsl`、`ibl.glsl`、`pbr.frag` |
| 本项目 | `src/we/core/shaders/function/brdf/lobe_anisotropy.wgsl`、`src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`（当前官方主体 + 阈值修正版）；e2e 基线 `tests/e2e/baseline/examples.spec.ts-snapshots/gltfPbr-ext-anisotropy.png` |

---

## 1. 已对齐的公式（文本级一致）

| 项 | 官方 | 本项目 | 备注 |
| --- | --- | --- | --- |
| `anisotropicT` | `mat3(t,b,n) * normalize(vec3(direction,0))` | `mat3x3f(t,b,n) * normalize(vec3f(dir,0.0))` | 一致 |
| `anisotropicB` | `cross(ng, anisotropicT)` | `ba = cross(ng, ta)` | 一致（已去掉额外 `normalize`） |
| `at` / `ab` | `mix(α,1,S²)` / `clamp(α,0.001,1)` | `gltfPbrAnisoAlphas` 同式 | 一致 |
| 方向解码 | `RG*2-1` + rotation 矩阵 | `anisotropySample.rg*2-1` + `gltfPbrAnisoDirection` | 一致 |
| D / V | `D_GGX_anisotropic` / `V_GGX_anisotropic` | `gltfPbrAnisoD` / `gltfPbrAnisoV` | 逐项对照一致 |
| IBL bentNormal | `cross(B,v)` → `cross(...,B)`，`bend⁴` mix，`reflect(-v,bent)` | `gltfPbrAnisoIblBentNormal` 同式 | 一致 |
| IBL lod | `roughness*(mipCount-1)`；`tangentRoughness` 算而不用 | 同（未算 tangentRoughness，无功能差异） | 一致 |
| 贴图 B 通道 | `S = clamp(u_Anisotropy.z * strengthFactor,0,1)` | `anisotropyStrength * anisotropySample.b` | 一致 |

---

## 2. 对齐前的历史差异（供偏差溯源）

> 以下 §2.1–§2.6 记录的是**官方对齐实验之前**本项目与官方的差异。当前状态见 §3：§2.1/§2.4/§2.5 已消除，§2.2 部分消除（见 §3.1），§2.3/§2.6 部分保留。

### 2.1 顶点 TANGENT 的优先级 — 曾是最大差异

**官方** `getNormalInfo()` 在 `HAS_TANGENT_VEC4` 时直接用顶点 TBN，完全不用 UV 导数：

```glsl
t = normalize(v_TBN[0]);
b = normalize(v_TBN[1]);
ng = normalize(v_TBN[2]);
```

**对齐前本项目**永远先算 UV 导数切线；顶点 TANGENT 仅在退化时回退并重新投影，`tangent.w` 不参与手性。

- 对照资产 `CompareAnisotropy.glb` 无 TANGENT，此差异对当前复核不生效。
- **当前状态**：已改为顶点 TANGENT 优先（§3），对带 TANGENT 资产的行为与其他实现一致。

### 2.2 退化保护策略 — 部分消除

**官方**：对 UV 导数分量做阈值替换，保证分母不为零：

```glsl
if (length(uv_dx) <= 1e-2) uv_dx = vec2(1.0, 0.0);
if (length(uv_dy) <= 1e-2) uv_dy = vec2(0.0, 1.0);
vec3 t_ = (uv_dy.t*dFdx(P) - uv_dx.t*dFdy(P)) /
          (uv_dx.s*uv_dy.t - uv_dy.s*uv_dx.t);
```

**当前本项目**：无 TANGENT 时用 `sign(det)*rawT` 定向，无分量替换。

- 官方绝对阈值 `1e-2` 在本项目 `scale=[6,2]` UV 与常用视距内触发，导致近距离方向竖↔横翻转（§3.1）。
- 这是**有意偏离**，理由与复核现象见 §3.1；副作用（极端 UV 退化区）未完全验证。

### 2.3 切平面法线口径 — 部分保留

官方 `anisotropicT` 的基第三列用 `normalInfo.n`（法线贴图扰动后），`b = cross(ng,t)` 用几何法线；本项目 `n`/`ng` 混用方式相同。

但两者 `n` 的来源不同：

- 官方：`info.n = normalize(mat3(t, b, ng) * info.ntex)`
- 本项目：`normal = tbn * mapNormal`，其中 `tbn = getTBN_ForNormalMapSafe(...)`，含 handedness 与连续混合退化保护（见 P-05A §2）

因此即便公式相同，`n` 的数值口径也不同。**当前未对齐**。

### 2.4 背面处理 — 已消除

官方在 `getNormalInfo()` 中对背面翻转整个切线基：

```glsl
if (gl_FrontFacing == false) {
    t *= -1.0; b *= -1.0; ng *= -1.0;
}
```

**当前状态**：已加 `frontFacing` 参数，背面 `t/b/ng` 全部取反；`gltfPbrLight` 签名与两处调用同步。视觉未验证（本资产单面）。

### 2.5 手性（handedness） — 已消除

官方完全不乘 `tangent.w` 或 `sign(det)`，手性隐含在 `v_TBN[1]` 或 UV 导数公式中。

**当前状态**：顶点 TANGENT 分支按官方用 `w` 定手性；无 TANGENT 分支用 `sign(det)*rawT`（等价官方 `rawT/det` 归一化方向）。额外 handedness 已去掉。

### 2.6 环境旋转与强度 — 未对齐

官方 `getSpecularSample` 用 `u_EnvRotation * reflection` 并乘 `u_EnvIntensity`。本项目 IBL 采样无 env rotation，强度借道 `transmission.z`（P-05 D-6 临时项）。

- 属于全局 IBL 配置差异，非各向异性特有。
- 影响与官方截图的亮度/方向对照。

---

## 3. 当前实现（官方主体 + 阈值修正）

按用户要求先严格按官方重写，复核发现近距离翻转后做阈值修正。当前 `gltfPbrAnisoFrame`：

| 差异项 | 当前状态 |
| --- | --- |
| 顶点 TANGENT 优先级 | **已对齐**：`t=normalize(vertexTangent.xyz)`、`b=cross(ng,t)*sign(w)` |
| 退化保护 | **有意偏离**：删除 `length(st)<=1e-2` 分量替换，无 TANGENT 走 `sign(det)*rawT`（§3.1） |
| 背面翻转 | **已对齐**：`frontFacing` 背面 `t/b/ng` 全部取反 |
| 手性 | **已对齐**：顶点分支用 `w`，无 TANGENT 分支用 `sign(det)`（等价官方除法方向） |
| `Ba` | **已对齐**：`cross(ng, ta)`，无额外 `normalize` |
| 切平面法线口径 | **部分保留**：`n` 仍来自 `getTBN_ForNormalMapSafe`，与官方 `mat3(t,b,ng)*ntex` 数值口径不同（§2.3） |
| IBL env rotation/intensity | **未对齐**（§2.6） |
| 诊断期 IBL | 仍为 `sky`（原始 `pine_attic_2k`） |

### 3.1 官方绝对阈值的近距离失败与修正

严格对齐版曾保留官方 `if (length(st)<=1e-2) st=(1,0)/(0,1)`。用户复核发现：**远距离与上一版一致，近距离各向异性方向竖↔横相反，且存在明确 camera 切换距离**。

根因：`st = dpdx(normalUv)` 是屏幕空间导数，大小与物体屏幕占比成反比。近距离球被放大，每像素覆盖的表面区域变小，UV 变化率跌破 `1e-2` → 触发分量替换 → 切线方向变成屏幕轴方向。远距离不触发，所以与上一版一致。官方 `1e-2` 针对其分辨率/资产 UV 尺度标定，本项目 `scale=[6,2]` 与常用视距使阈值落入工作范围。

修正：删除两行绝对阈值替换，无 TANGENT 分支改用 `sign(det)*rawT` 定向（等价 O3 `rawT/det` 的归一化方向，幅值不塌缩、无距离相关跳变）。保留 O3 主体：顶点 TANGENT 优先、背面翻转、`Ba=cross(ng,Ta)`。

### 3.2 验证状态

| 验证 | 结果 |
| --- | --- |
| `npm run test:browser` | 98/98 通过 |
| `npm run ci`（lint/format/quality/typecheck/单测/browser/exports/build/e2e） | 全绿 |
| e2e `ext_anisotropy` | 已建用例与基线，98/98 通过 |
| 用户人工浏览器复核 | **未做**——CI 全绿不等于视觉正确 |

---

## 4. 当前未决问题（正确性未确认）

1. **当前阈值修正版未经用户人工浏览器复核**。此前各版分别出现「球面扭曲」（世界轴投影版）、「近距离高亮失真、远距离正确」（`det*rawT` 版）、「近距离方向竖↔横反转」（严格对齐官方阈值版）。当前版是否同时解决，尚未确认。
2. 本资产无 TANGENT，顶点 TANGENT 优先路径在本资产不生效；对其他资产的行为未验证。
3. 双面材质背面切线基翻转已实现，但视觉未验证（本资产单面）。
4. 切平面法线口径 `n` 的来源与官方不同（§2.3），数值影响未量化。
5. **IBL env rotation / intensity 口径**未对齐官方（§2.6），影响绝对亮度对照。
6. **诊断期 IBL 仍为 `sky`**（原始 `pine_attic_2k`），复核通过后需决定是否回退，并同步 e2e 基线。

---

## 5. 后续动作

- [ ] 用户人工浏览器复核当前版：近距离无高亮失真、无方向竖↔横跳变；远距离有条状反光带；左右半球方向一致。
- [ ] 复核通过后更新 P-05A §6 验收状态与本文 §4；若仍有问题，基于现有 e2e 基线继续迭代。
- [ ] 决定是否回退 IBL 到 `pine_attic_2k`；若回退，需更新示例、e2e 用例与基线。
- [ ] 裁决是否对齐切平面法线口径 `n`（§2.3）与 IBL env rotation/intensity（§2.6）。
- [ ] 在有 TANGENT 的资产上验证顶点 TANGENT 优先路径与背面翻转。
