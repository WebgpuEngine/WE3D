# P-05B · 本项目各向异性实现 vs glTF-Sample-Renderer 官方实现

> 状态：**对照记录 + 官方对齐实验版，正确性未确认**（2026-12-08）。
> 本文逐项列出本项目与 Khronos 官方参考实现 `glTF-Sample-Renderer 1.1.0` 的差异，供后续定位与裁决。
> **重要**：当前代码已按本文 §2 把 anisotropy frame 严格对齐官方，等待用户人工浏览器复核是否仍扭曲。
> 文中「一致」仅指公式/代码文本对齐，不代表视觉结果正确。
> 关联：`P-05A-anisotropy-frame-versions.md`（三版 frame 对照与扭曲根因定位）、`P-05-anisotropy.md`（实现方案）。

---

## 0. 对照基准

| 代号 | 来源 |
| --- | --- |
| 官方 O3 | `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Renderer/main/source/Renderer/shaders/`：`material_info.glsl`、`brdf.glsl`、`ibl.glsl`、`pbr.frag` |
| 本项目 | `src/we/core/shaders/function/brdf/lobe_anisotropy.wgsl`、`src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`（当前 P-05A 修复版） |

---

## 1. 已对齐的公式（文本级一致）

| 项 | 官方 | 本项目 | 备注 |
| --- | --- | --- | --- |
| `anisotropicT` | `mat3(t,b,n) * normalize(vec3(direction,0))` | `mat3x3f(t,b,n) * normalize(vec3f(dir,0.0))` | 一致 |
| `anisotropicB` | `cross(ng, anisotropicT)` | `ba = normalize(cross(ng, ta))` | 多一个 `normalize`（`ta⊥ng` 且单位时等价） |
| `at` / `ab` | `mix(α,1,S²)` / `clamp(α,0.001,1)` | `gltfPbrAnisoAlphas` 同式 | 一致 |
| 方向解码 | `RG*2-1` + rotation 矩阵 | `anisotropySample.rg*2-1` + `gltfPbrAnisoDirection` | 一致 |
| D / V | `D_GGX_anisotropic` / `V_GGX_anisotropic` | `gltfPbrAnisoD` / `gltfPbrAnisoV` | 逐项对照一致 |
| IBL bentNormal | `cross(B,v)` → `cross(...,B)`，`bend⁴` mix，`reflect(-v,bent)` | `gltfPbrAnisoIblBentNormal` 同式 | 一致 |
| IBL lod | `roughness*(mipCount-1)`；`tangentRoughness` 算而不用 | 同（未算 tangentRoughness，无功能差异） | 一致 |
| 贴图 B 通道 | `S = clamp(u_Anisotropy.z * strengthFactor,0,1)` | `anisotropyStrength * anisotropySample.b` | 一致 |

---

## 2. 实质差异（对齐前的历史记录；当前状态见 §3）

> 以下 §2.1–§2.6 记录的是**对齐实验之前**本项目与官方的差异。当前代码已按 §3 逐项对齐，其中 §2.1/§2.2/§2.4/§2.5 已消除，§2.3/§2.6 部分保留。保留本节供偏差溯源。

### 2.1 顶点 TANGENT 的优先级 — 最大差异

**官方** `getNormalInfo()` 在 `HAS_TANGENT_VEC4` 时直接用顶点 TBN，完全不用 UV 导数：

```glsl
t = normalize(v_TBN[0]);
b = normalize(v_TBN[1]);
ng = normalize(v_TBN[2]);
```

**本项目**永远先算 UV 导数切线；顶点 TANGENT 仅在 `dot(t,t) < 1e-16` 退化时回退，且重新投影到 `ng` 切平面，`tangent.w` 已不再参与手性：

```wgsl
var t = select(rawT, -rawT, det < 0.0);
if (dot(t, t) < 1e-16) {
    t = vertexTangent.xyz - ng * dot(ng, vertexTangent.xyz);
}
```

- 对照资产 `CompareAnisotropy.glb` 无 TANGENT，此差异对当前复核不影响。
- 对带 TANGENT 的资产是行为差异：官方信任顶点数据，本项目信任屏幕导数。
- **未裁决**：哪个更符合 glTF 规范意图，需后续确认。

### 2.2 退化保护策略不同

**官方**：对 UV 导数分量做阈值替换，保证分母不为零：

```glsl
if (length(uv_dx) <= 1e-2) uv_dx = vec2(1.0, 0.0);
if (length(uv_dy) <= 1e-2) uv_dy = vec2(0.0, 1.0);
vec3 t_ = (uv_dy.t*dFdx(P) - uv_dx.t*dFdy(P)) /
          (uv_dx.s*uv_dy.t - uv_dy.s*uv_dx.t);
```

**本项目**：`sign(det)·rawT`，`1e-16` 才回退顶点 TANGENT，无分量替换。

- 这是 P-05A 为避免「近距离幅值塌缩触发 1e-8 阈值 → 零 TANGENT → NaN 高亮」而**有意偏离**官方。
- 副作用未知：极端 UV 退化区的行为与官方不同，需人工复核。
- **未确认正确性**。

### 2.3 切平面法线口径

官方 `anisotropicT` 的基第三列用 `normalInfo.n`（法线贴图扰动后），`b = cross(ng,t)` 用几何法线；本项目 `n` / `ng` 混用方式相同。

但两者 `n` 的来源不同：

- 官方：`info.n = normalize(mat3(t, b, ng) * info.ntex)`
- 本项目：`normal = tbn * mapNormal`，其中 `tbn = getTBN_ForNormalMapSafe(...)`，含 handedness 与连续混合退化保护（见 P-05A §2）

因此即便公式相同，`n` 的数值口径也不同。

### 2.4 背面处理

官方在 `getNormalInfo()` 中对背面翻转整个切线基：

```glsl
if (gl_FrontFacing == false) {
    t *= -1.0; b *= -1.0; ng *= -1.0;
}
```

本项目只在双面材质上 `normal = -normal`，**tangent 基没有单独翻转**。

- 当前对照资产为单面，不影响复核。
- 双面材质上各向异性方向可能与官方不同，**未验证**。

### 2.5 手性（handedness）

官方完全不乘 `tangent.w` 或 `sign(det)`，手性隐含在 `v_TBN[1]` 或 UV 导数公式中。本项目显式用 `sign(det)` 给 `t` 定向：

```wgsl
t = select(rawT, -rawT, det < 0.0);
```

归一化后与官方 `rawT/det` 同向，但这是为 WebGPU V 轴反向引入的额外一步。

### 2.6 环境旋转与强度

官方 `getSpecularSample` 用 `u_EnvRotation * reflection` 并乘 `u_EnvIntensity`。本项目 IBL 采样未见 env rotation，强度借道 `transmission.z`（P-05 D-6 临时项）。

- 属于全局 IBL 配置差异，非各向异性特有。
- 会影响与官方截图的亮度/方向对照。

---

## 3. 官方对齐实验版（2026-12-08 当前状态）

按用户要求，把 anisotropy frame 严格按官方 `getNormalInfo()` + `getAnisotropyInfo()` 重写：

| 差异项 | 对齐动作 |
| --- | --- |
| 顶点 TANGENT 优先级 | 已改为 TANGENT 优先：`t=normalize(vertexTangent.xyz)`、`b=cross(ng,t)*sign(w)` |
| 退化保护 | 已改为官方分量替换：`length(st1)<=1e-2 → (1,0)`、`length(st2)<=1e-2 → (0,1)`，切线用 `(st2.y*q1 - st1.y*q2)/det` |
| 背面翻转 | 已加 `frontFacing`，背面 `t/b/ng` 全部取反；`gltfPbrLight` 签名与两处调用同步 |
| 手性 | 已去掉 `sign(det)` 定向与额外 handedness，切平面完全按官方构造 |
| `Ba` | 已改为 `cross(ng, ta)`，去掉额外 `normalize` |
| 切平面法线口径 | `n` 仍为法线贴图扰动后的着色法线（官方 `info.n` 同口径），`ng` 为几何法线 |

**尚未对齐**：IBL env rotation / intensity（§2.6）；诊断期 IBL 仍为 `sky`。

单测：`npm run test:browser` 98/98 通过。

### 3.1 官方对齐版的近距离失败与修正（2026-12-08 复核）

用户复核发现：远距离效果与上一版一致，但**近距离各向异性方向相反（竖↔横），且存在明确的 camera 切换距离**。

根因：O3 的 `getNormalInfo()` 有硬阈值退化保护：

```glsl
if (length(uv_dx) <= 1e-2) uv_dx = vec2(1.0, 0.0);
if (length(uv_dy) <= 1e-2) uv_dy = vec2(0.0, 1.0);
```

`st = dpdx(normalUv)` 是屏幕空间导数，大小与物体屏幕占比成反比。近距离时球被放大，每像素覆盖的表面区域变小，UV 变化率跌破 `1e-2` → 触发分量替换 → 切线方向变成屏幕轴方向，各向异性竖变横。远距离不触发，所以与上一版一致。这个 `1e-2` 是针对官方分辨率/资产 UV 尺度标定的，本项目 `scale=[6,2]` 与常用视距使阈值落入工作范围。

修正：删除两行绝对阈值替换，无 TANGENT 分支改用 `sign(det)*rawT` 定向（等价 O3 `rawT/det` 的归一化方向，幅值不塌缩、无距离相关跳变）。保留 O3 主体：顶点 TANGENT 优先、背面翻转、`Ba=cross(ng,Ta)`。

## 4. 当前未决问题（写明正确性未确认）

1. **官方对齐版未经用户人工浏览器复核**。此前 P-05A 两版修复分别出现「球面扭曲」（世界轴投影版）与「近距离高亮失真、远距离正确」（`det*rawT` 版）。当前官方对齐版是否同时解决两种现象，尚未确认。
2. 本资产无 TANGENT，顶点 TANGENT 优先路径在本资产不生效；对其他资产的行为未验证。
3. 双面材质背面切线基翻转已实现，但视觉未验证。
4. **IBL env rotation / intensity 口径**未对齐官方，影响绝对亮度对照。
5. **诊断期 IBL 仍为 `sky`**（原始为 `pine_attic_2k`），复核通过后需决定是否回退。

---

## 4. 后续动作

- [ ] 用户人工浏览器复核 P-05A 修复：近距离无高亮失真、远距离有条状反光带、左右半球方向一致。
- [ ] 复核通过后更新 `P-05A-anisotropy-frame-versions.md` 验收状态与本文 §3。
- [ ] 裁决是否将顶点 TANGENT 提为优先路径（对齐官方）。
- [ ] 补齐背面切线基翻转。
- [ ] 决定是否对齐 IBL env rotation / intensity，回退 IBL 资产。
- [ ] 修复 `shaderRegister.test.ts` 中过时的 `smoothstep` 断言，使单测与当前代码一致。
