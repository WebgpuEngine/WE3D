# P-05A · anisotropy frame 三版本对照与球面反射扭曲根因定位

> 状态：**根因已定位，官方对齐 + 阈值修正版待 e2e/CI 验证**（2026-12-08）。
> 来源：`P-05-anisotropy.md` §11 D-2「方案 B」复核未通过后的独立调查。
> 本文只记录 frame 切线基版本差异与根因，不改 P-05 的执行结论；修复完成后回填验收结果。
> 对照资产：`CompareAnisotropy.glb`；诊断期间 IBL 曾用 `pine_attic_2k` → `gltfOfficial/Cannon_Exterior` → `sky`（见 §5）。

---

## 1. 结论摘要

| 项 | 结论 |
| --- | --- |
| 现象 | 左侧球（`grooved` / `spiral`，无各向异性）反射正常；右侧球（`-anisotropy` 材质）球面反射扭曲 |
| 隔离实验 | 关闭 `V_BIT_ANISOTROPY` 后两侧球面均正常 → 法线贴图 TBN 与 IBL 本身无问题，扭曲只在各向异性路径 |
| 根因 1 | **方案 B 退化保护用世界轴投影 `mix(xProj,yProj,smoothstep)` 替代 UV 切线**，在球面 `det→0` 区域造成方向突变 |
| 根因 2 | **`t = det·rawT` 已含 `sign(det)`，副切线又乘 `handedness = sign(det)`，手性被重复应用抵消**（`sign²=1`），左右半球方向不一致 |
| 修复 | 退化区回退到未乘 `det` 的 UV 切线方向（保留 `det` 符号），副切线不再乘 `handedness` |
| 复核 | 修复后须用户人工浏览器确认球面扭曲消失、端面方向正确 |

---

## 2. 三个版本的代码与现象对照

### 2.1 版本 A — `7f191ca`（最早，固定世界轴硬切换）

```wgsl
fn gltfPbrFallbackTBN(normal : vec3f) -> mat3x3f {
    let up = select(vec3f(0,1,0), vec3f(1,0,0), abs(normal.y) > 0.9);
    let tangent = normalize(cross(up, normal));
    let bitangent = normalize(cross(normal, tangent));
    return mat3x3f(tangent, bitangent, normal);
}
// frame：dir 旋转后 t = normalize(tbn[0]*dir.x + tbn[1]*dir.y)
// 返回 mat3(t, cross(normal,t), normal)，第三列是着色法线
```

- 切线基来自**固定世界轴 + `abs(normal.y)>0.9` 硬阈值**，与 UV 无关。
- 现象（2026-12-08 复核，sky IBL）：**端面各向异性"跳舞线条"最强**；球面效果不如版本 B。
- 对应 P-01A §2.3 记录的竖条抖动：硬阈值邻域内切线方向突变，逐帧抖动。

### 2.2 版本 B — `e5a4a78`（"跳舞版"，UV 导数 + 顶点 TANGENT 优先）

```wgsl
var tbn = getTBN_ForNormalMap(geometricNormal, worldPosition, uv);  // 原始 uv
let rawT = vertexTangent.xyz;
if (dot(rawT, rawT) > 0.25) {
    let t0 = normalize(rawT - geometricNormal * dot(geometricNormal, rawT));
    let handedness = select(1.0, -1.0, vertexTangent.w < 0.0);
    tbn = mat3x3f(t0, normalize(cross(geometricNormal, t0)) * handedness, geometricNormal);
}
let dir = rotate(direction, rotation);
var t = tbn[0] * dir.x + tbn[1] * dir.y;
if (dot(t, t) < 0.0001) { t = tbn[0]; }
t = normalize(t - geometricNormal * dot(geometricNormal, t));
return mat3x3f(t, normalize(cross(geometricNormal, t)), geometricNormal);
```

- 无 TANGENT 时走 `getTBN_ForNormalMap` 的 UV 导数路径，**无世界轴投影**。
- 传 `geometricNormal`（法线贴图扰动前），切平面锁在几何法线。
- 现象（2026-12-08 复核，Cannon IBL）：**球面扭曲消失**，但极点/接缝处仍有 `normalize(0)` 抖动。
- 注：本次对照恢复时传的是 `shadingNormal`（见 §5 临时状态表），与原版 `geometricNormal` 有偏差，记录在此供复核时参考。

### 2.3 版本 C — P-05 §11「方案 B」（当前被替换的版本）

```wgsl
let q1 = dpdx(worldPosition); let q2 = dpdy(worldPosition);
let st1 = dpdx(normalUv);     let st2 = dpdy(normalUv);
let det = st1.x * st2.y - st2.x * st1.y;
var t = det * (q1 * st2.y - q2 * st1.y);
if (abs(det) < 1e-8 || dot(t, t) < 1e-8) {
    t = vertexTangent.xyz - ng * dot(ng, vertexTangent.xyz);
    if (dot(t, t) < 1e-8) {
        let yProj = vec3f(0,1,0) - ng * ng.y;
        let xProj = vec3f(1,0,0) - ng * ng.x;
        t = mix(xProj, yProj, smoothstep(0.0, 1.0, wY / max(wX + wY, 1e-6)));  // ← 根因 1
    }
}
t = normalize(t - ng * dot(ng, t));
var handedness = select(1.0, -1.0, det < 0.0);
if (dot(vertexTangent.xyz, vertexTangent.xyz) > 1e-8) {
    handedness = select(1.0, -1.0, vertexTangent.w < 0.0);
}
let b = cross(ng, t) * handedness;   // ← 根因 2（t 已含 sign(det)）
let ta = mat3x3f(t, b, n) * normalize(vec3f(dir, 0.0));
let ba = normalize(cross(ng, ta));
return mat3x3f(ta, ba, n);
```

- 传 `normalUv`（带 `scale=[6,2]` transform）。
- 现象：**球面反射扭曲**（用户 2026-12-08 复核）。

### 2.4 三版汇总

| 版本 | 切线来源 | 退化处理 | 切平面法线 | 球面 | 端面 |
| --- | --- | --- | --- | --- | --- |
| A `7f191ca` | 固定世界轴 | `abs(n.y)>0.9` 硬切换 | shadingNormal | 不如 B | 跳舞最强 |
| B `e5a4a78` | UV 导数（原始 uv） | `dot(t,t)<1e-4 → tbn[0]`，无世界轴 | geometricNormal | **不扭曲** | 环纹/放射纹正常 |
| C 方案 B | UV 导数（normalUv） | 世界轴连续混合 | shadingNormal（`n`） | **扭曲** | 方向性待复核 |

---

## 3. 根因定位

### 3.1 根因 1：世界轴投影替代 UV 切线

`grooved` 球面的 `normalTexture` 带 `KHR_texture_transform.scale=[6,2]`。在极点/UV 接缝处 `det→0`，方案 C 的退化分支触发 `mix(xProj, yProj, smoothstep(...))`，把切线方向换成**与 UV 无关的世界轴投影**。

- 各向异性高光方向直接由切线决定，方向突变被放大成可见扭曲。
- 法线贴图使用同一套 `getTBN_ForNormalMapSafe` 世界轴连续混合却不明显：它只扰动法线，且只有极少数退化顶点受影响。
- P-05 §11 定量数据（grooved 球面 322 顶点 `|Nx|≈0.9`）指向的正是这类退化区。

### 3.2 根因 2：手性重复应用

方案 C 中：

1. `t = det · rawT` → `t` 已含 `sign(det)`；
2. `b = cross(ng, t) · handedness`，其中 `handedness = sign(det)`。

于是 `b ∝ sign(det)² = 1`，`det<0` 半球的手性被抵消。球面左右半球 UV 的 `det` 符号相反，造成一个半球方向正确、另一个半球镜像——与"左侧半球"现象吻合。

### 3.3 为什么隔离实验指向 frame

- 关闭 `V_BIT_ANISOTROPY`：两侧球面均正常 → 法线贴图 TBN / IBL / bentNormal 调用链不是扭曲源。
- D/V、alphas、bentNormal 公式已逐行对照 O3（`brdf.glsl` / `ibl.glsl` / `pbr.frag`），一致。
- 唯一未对齐的就是 frame 的切线基构造（退化路径 + 手性）。

---

## 4. 修复方案（本次执行）

对方案 C 做两处最小改动，保留其 O3 对齐主体：

1. **退化区不走世界轴投影**：`det·rawT` 接近零时，改用**未乘 `det` 的 `rawT`**（方向仍有效，只是 `det` 幅值小），并按 `det` 符号翻转；`rawT` 也退化时才回退顶点 TANGENT。删除 `xProj/yProj` 混合。
2. **去掉重复 handedness**：`t` 已含 `sign(det)`，副切线直接用 `cross(ng, t)`，不再乘 `handedness`。

```wgsl
let rawT = q1 * st2.y - q2 * st1.y;
// O3 原式 t_ = rawT / det，归一化后方向 = sign(det)*normalize(rawT)。
// 直接按 det 符号定向，避免 det*rawT 在近距离幅值塌缩触发 1e-8 阈值、
// 进而落到零顶点 TANGENT（本资产无 TANGENT）产生 NaN 高亮。
var t = select(rawT, -rawT, det < 0.0);
if (dot(t, t) < 1e-16) {
    t = vertexTangent.xyz - ng * dot(ng, vertexTangent.xyz);
}
t = normalize(t - ng * dot(ng, t));

let b = cross(ng, t);                            // t 已含 sign(det)，不再乘 handedness
let ta = mat3x3f(t, b, n) * normalize(vec3f(dir, 0.0));
let ba = normalize(cross(ng, ta));
return mat3x3f(ta, ba, n);
```

### 4.1 第一次修复的失败与修正（2026-12-08 复核）

初版修复写成 `t = det * rawT` + `dot(t,t) < 1e-8` 回退。用户复核发现**近距离高亮失真、远距离正确（球面有明显条状反光带）**。

根因：`det ∝ st²`、`rawT ∝ q·st`，故 `det·rawT ∝ st³·q`。相机拉近时 `q=dpdx(world)`、`st=dpdx(uv)` 同步变小，幅值塌缩触发 `1e-8` 阈值 → 回退 `rawT`（同样小）→ 再触发 → 落到 `vertexTangent`，而本资产无 TANGENT（零向量），`normalize(0)` 产生 NaN 高亮。远距离幅值够大，不触发回退，因此效果正确。

修正：去掉 `det` 的绝对缩放，直接用 `select(rawT, -rawT, det<0)` 对齐 O3 归一化后的方向；阈值收紧为 `1e-16`，只在 UV 真正退化时才回退顶点 TANGENT。

---

## 5. 诊断期间临时状态（复核后按需要回退）

| 项 | 诊断值 | 原始值 |
| --- | --- | --- |
| IBL | `sky`（`hdrSH.txt` 原值 + `/IBL/sky/ktx1/output_ibl.ktx`） | `pine_attic_2k` |
| frame | 本文档 §4 修复版 | P-05 §11 方案 B |
| `__DEBUG__` 开关 | 已全部移除（`gltfPbrHasFeature` 恢复原始） | 无 |
| 各向异性 | 开 | 开 |

---

## 6. 验收标准

- [ ] 用户人工浏览器复核：`CompareAnisotropy` 右侧球面扭曲消失。
- [ ] 端面各向异性方向（`spiral` 放射纹 / `grooved` 同心环）与官方截图一致，且无跳舞抖动。
- [ ] 左右半球高光方向一致（手性修复验证）。
- [ ] 复核通过后决定是否回退 IBL 到 `pine_attic_2k`，并更新 P-05 §11 收口状态。

---

## 7. 版本变化时间线（2026-12-08 全程）

| # | frame 版本 | 关键改动 | 用户复核现象 |
| --- | --- | --- | --- |
| 0 | P-05 §11 方案 B（起点） | UV 导数 + 世界轴连续混合退化保护，`det*rawT`，handedness | 球面反射扭曲 |
| 1 | 关闭各向异性开关 | `__DEBUG__` 强制 `V_BIT_ANISOTROPY=false` | 两侧球面都正常 → 锁定各向异性路径 |
| 2 | 关闭法线贴图开关 | `__DEBUG__` 强制 `V_BIT_NORMAL_TEXTURE=false` | 随后恢复；确认法线贴图链路正常 |
| 3 | IBL 换 Cannon_Exterior / sky | 排除环境反射内容干扰 | 屋顶斜、IBL 本身非扭曲源 |
| 4 | e5a4a78 跳舞版 frame | `getTBN_ForNormalMap` + 原始 UV，无世界轴投影 | **球面扭曲消失**；极点仍有抖动 |
| 5 | 7f191ca 最早版 frame | 固定世界轴 + `abs(n.y)>0.9` 硬切换 | 端面跳舞最强、球面不如跳舞版 |
| 6 | P-05A 初版修复 | `det*rawT` + `1e-8` 回退，去重复 handedness | **近距离高亮失真、远距离正确** |
| 7 | P-05A 修正版 | `select(rawT,-rawT,det<0)` + `1e-16` 回退 | 提交于 `746b744`；远距离与官方版一致 |
| 8 | 严格对齐官方 O3 | 顶点 TANGENT 优先、UV 除法公式、`length(st)<=1e-2` 分量替换、背面翻转 | 远距离同 #7；**近距离方向竖↔横反转，有明确 camera 切换距离** |
| 9 | 官方主体 + 阈值修正（当前） | 删 `length(st)<=1e-2` 替换；保留 TANGENT 优先/背面翻转/`Ba=cross(ng,ta)`；无 TANGENT 走 `sign(det)*rawT` | 待 e2e/CI 验证 |

**结论**：官方 `length(st)<=1e-2` 绝对阈值在 `scale=[6,2]` UV 与常用视距内触发，是近距离方向翻转与离散跳变的直接原因；本项目以 `sign(det)*rawT` 定向替代，避免距离相关跳变，同时保留官方其余主体。详见 P-05B §3.1。
