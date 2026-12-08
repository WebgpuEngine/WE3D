# P-04 · KHR_materials_iridescence 实现方案

> 状态：**待从头实现**（2026-12-04 起）。历史实验与视觉复核记录已归档至 `../_archive/`，不作为实现依据。
> 依赖顺序：见 `../S2-工作方案.md` §S2-D「8 项扩展实现顺序」。
> §2 / §3 为编码前必填（`../WGSL编码硬性流程.md` 硬门槛），§8 / §9 为 GLB 裸数据 ↔ 公式双向论证闭环。

## 1. 扩展定义与官方依据

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_iridescence/README.md`
- 官方参考实现：`d:\tools\tom\gltf\glTF-Sample-Renderer\glTF-Sample-Renderer-1.1.0\source\Renderer\shaders\`
  - `iridescence.glsl`：`evalIridescence` / `evalSensitivity` / `Fresnel0ToIor` / `IorToFresnel0`（薄膜干涉 BRDF 本体）
  - `material_info.glsl:332-351`：`getIridescenceInfo`（字段 + 纹理采样）
  - `pbr.frag:142-149 / 204-207 / 318-321`：接入 BRDF/IBL 的调用点
  - `brdf.glsl:9-40`：`F_Schlick`（Fresnel 近似，被 iridescence 复用）
- 官方对照资产：`public/models/gltf/base/extensions/CompareIridescence/` + 官方截图 `screenshot_Large.jpg`

## 2. 原理与数据流（编码前必填）

iridescence 不是「在 F0 上叠加薄膜颜色」，而是**用薄膜多界面干涉得到的、随视角（NdotV）与波长变化的光谱反射率 `I`，整体替换 BRDF 中的 Fresnel 项 F**，再按 `iridescenceFactor` 与基础 BRDF 混合。官方采用 Belcour 薄膜 BRDF（多界面、多重反射、相位跳变、TIR）+ `evalSensitivity`（XYZ 色匹配函数傅里叶域 3 高斯近似 → sRGB）。

| 项 | 内容 |
| --- | --- |
| 输入字段 | `iridescenceFactor`(0)、`iridescenceTexture`(R,线性,乘 factor)、`iridescenceIor`(1.3,范围[1,5])、`iridescenceThicknessMinimum`(100nm)、`iridescenceThicknessMaximum`(400nm)、`iridescenceThicknessTexture`(G,线性,mix(min,max))。无厚度纹理时 `thickness = maximum` |
| 数学公式 | `evalIridescence(outsideIOR=1.0, eta2=iridescenceIor, cosTheta1=NdotV, thickness, baseF0)` → 光谱反射率 `I`（见下） |
| 坐标系/单位 | `cosTheta1=NdotV`（入射介质空气 `outsideIOR=1.0`）；`thickness` 单位 **nm**；`OPD=2·n·d·cosθ2`(nm)；`evalSensitivity` 内 `phase=2π·OPD·1e-9` 后与 `pos`(1/m) 相乘 |
| 采样点与权重 | `I` = m=0 直流项 + m=1,2 两对谐波（`Sm=2·evalSensitivity(m·OPD,m·φ)`）；`evalSensitivity` 用 3 高斯近似 XYZ + X 通道 1 修正高斯，`XYZ_TO_REC709` 转 sRGB |
| 退化保护 | ① `iridescenceIor=mix(outsideIOR,eta2,smoothstep(0,0.03,thickness))` 厚度→0 退化；② `cosTheta2Sq<0`→TIR 返回白 `vec3(1)`；③ `baseF0` clamp [0,0.9999] 防除 0；④ `R123` clamp [1e-5,0.9999]；⑤ 输出 `max(I,0)` 截负 |
| 输出链路 | `I` 作**矢量 Fresnel**：介电 `rgb_mix(f_diffuse,f_specular,I)`；金属 `f_specular_metal·I`；再 `mix(基础BRDF,薄膜BRDF,iridescenceFactor)`（IBL + punctual 各一次）。**不是替换 F0** |

### 核心公式（对齐 `iridescence.glsl:42-100`）

```
iridescenceIor = mix(outsideIOR, eta2, smoothstep(0, 0.03, thickness))       // 46
sinTheta2Sq    = (outsideIOR/iridescenceIor)²·(1−cosTheta1²)                 // 48 Snell
if (1−sinTheta2Sq < 0) return vec3(1)                                        // 51-54 TIR
cosTheta2      = sqrt(1−sinTheta2Sq)                                         // 56

R0  = IorToFresnel0(iridescenceIor, outsideIOR)                              // 59
R12 = F_Schlick(R0, cosTheta1);  T121 = 1−R12                                 // 60-62
φ12 = (iridescenceIor<outsideIOR)?π:0;  φ21 = π−φ12                          // 63-65

baseIOR = Fresnel0ToIor(clamp(baseF0, 0, 0.9999))                            // 68
R23  = F_Schlick(IorToFresnel0(baseIOR, iridescenceIor), cosTheta2)          // 69-70
φ23  = (baseIOR<iridescenceIor)?π:0（逐通道）                                // 71-74

OPD = 2·iridescenceIor·thickness·cosTheta2;  φ = φ21+φ23                     // 77-78
R123 = clamp(R12·R23,1e-5,0.9999);  r123 = sqrt(R123);  Rs = T121²·R23/(1−R123)  // 81-83
C0 = R12+Rs;  I = C0                                                         // 86-87
Cm = Rs−T121                                                                 // 90
for m=1..2: Cm*=r123; I += Cm·2·evalSensitivity(m·OPD, m·φ)                  // 91-96
return max(I, vec3(0))                                                       // 99
```

`evalSensitivity`（`iridescence.glsl:28-40`）：`phase=2π·OPD·1e-9`；`xyz = val·sqrt(2π·var)·cos(pos·phase+shift)·exp(−phase²·var)`；`xyz.x += 9.747e-14·sqrt(2π·4.5282e9)·cos(2.2399e6·phase+shift.x)·exp(−4.5282e9·phase²)`；`xyz/=1.0685e-7`；`return XYZ_TO_REC709·xyz`。常量 `val=(5.4856e-13,4.4201e-13,5.2481e-13)`、`pos=(1.6810e6,1.7953e6,2.2084e6)`、`var=(4.3278e9,9.3046e9,6.6121e9)`。

## 3. GLSL → WGSL 逐行对照（编码前必填）

现有 `function/brdf/lobe_iridescence.wgsl` 是「3 波长单程干涉 + 替换 F0」占位实现（`gltfPbrIridescenceWeight`/`gltfPbrApplyIridescence`），**物理模型不符，整体废弃重写**。复用已有 `fresnelSchlick(cosTheta,F0)`（`brdf_f.wgsl:4-7`，语义等价 `F_Schlick(f0,VdotH)`，已核口径一致）。

### 3.1 拟写 WGSL（lobe 文件完整重写）

```wgsl
// XYZ→sRGB（列主序，与官方 mat3 一致）
const GLTFPBR_XYZ_TO_REC709 = mat3x3f(
     3.2404542, -0.9692660,  0.0556434,
    -1.5371385,  1.8760108, -0.2040259,
    -0.4985314,  0.0415560,  1.0572252);
const GLTFPBR_PI = 3.14159265;

fn gltfPbrIridescenceFresnel0ToIor(f0: vec3f) -> vec3f {
    let s = sqrt(f0);
    return (vec3f(1.0) + s) / (vec3f(1.0) - s);
}
fn gltfPbrIridescenceIorToFresnel0Scalar(tIor: f32, iIor: f32) -> f32 {
    let q = (tIor - iIor) / (tIor + iIor);
    return q * q;
}
fn gltfPbrIridescenceIorToFresnel0Vec(tIor: vec3f, iIor: f32) -> vec3f {
    let q = (tIor - vec3f(iIor)) / (tIor + vec3f(iIor));
    return q * q;
}
fn gltfPbrIridescenceFresnelSchlickScalar(f0: f32, cosTheta: f32) -> f32 {
    return f0 + (1.0 - f0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

fn gltfPbrIridescenceSensitivity(opdNm: f32, shift: vec3f) -> vec3f {
    let phase = 6.2831853 * opdNm * 1.0e-9;
    let val = vec3f(5.4856e-13, 4.4201e-13, 5.2481e-13);
    let pos = vec3f(1.6810e+06, 1.7953e+06, 2.2084e+06);
    let variance = vec3f(4.3278e+09, 9.3046e+09, 6.6121e+09);
    var xyz = val * sqrt(6.2831853 * variance) * cos(pos * phase + shift)
        * exp(-(phase * phase) * variance);
    xyz.x += 9.7470e-14 * sqrt(6.2831853 * 4.5282e+09)
        * cos(2.2399e+06 * phase + shift.x) * exp(-4.5282e+09 * phase * phase);
    xyz = xyz / 1.0685e-7;
    return GLTFPBR_XYZ_TO_REC709 * xyz;
}

fn gltfPbrEvalIridescence(outsideIor: f32, eta2: f32, cosTheta1: f32,
                          thicknessNm: f32, baseF0: vec3f) -> vec3f {
    let iridescenceIor = mix(outsideIor, eta2, smoothstep(0.0, 0.03, thicknessNm));
    let sinTheta2Sq = (outsideIor / iridescenceIor) * (outsideIor / iridescenceIor)
        * (1.0 - cosTheta1 * cosTheta1);
    if (1.0 - sinTheta2Sq < 0.0) { return vec3f(1.0); }
    let cosTheta2 = sqrt(1.0 - sinTheta2Sq);

    let R0 = gltfPbrIridescenceIorToFresnel0Scalar(iridescenceIor, outsideIor);
    let R12 = gltfPbrIridescenceFresnelSchlickScalar(R0, cosTheta1);
    let T121 = 1.0 - R12;
    let phi12 = select(0.0, GLTFPBR_PI, iridescenceIor < outsideIor);
    let phi21 = GLTFPBR_PI - phi12;

    let baseIOR = gltfPbrIridescenceFresnel0ToIor(clamp(baseF0, vec3f(0.0), vec3f(0.9999)));
    let R23 = fresnelSchlick(cosTheta2, gltfPbrIridescenceIorToFresnel0Vec(baseIOR, iridescenceIor));
    let phi23 = select(vec3f(0.0), vec3f(GLTFPBR_PI), baseIOR < vec3f(iridescenceIor));

    let OPD = 2.0 * iridescenceIor * thicknessNm * cosTheta2;
    let phi = vec3f(phi21) + phi23;

    let R123 = clamp(R12 * R23, vec3f(1.0e-5), vec3f(0.9999));
    let r123 = sqrt(R123);
    let Rs = (T121 * T121) * R23 / (vec3f(1.0) - R123);

    var I = vec3f(R12) + Rs;
    var Cm = Rs - vec3f(T121);
    for (var m = 1; m <= 2; m++) {
        Cm = Cm * r123;
        let Sm = 2.0 * gltfPbrIridescenceSensitivity(f32(m) * OPD, f32(m) * phi);
        I = I + Cm * Sm;
    }
    return max(I, vec3f(0.0));
}
```

### 3.2 数据契约层 + 集成点

| 官方 GLSL | 拟写 WGSL | 偏离说明 |
| --- | --- | --- |
| `getIridescenceInfo`：factor/ior/thickness(337=maximum) | `pbr.iridescence.x/.y/.w`（已就位） | 无 |
| `factor *= tex(iridescence).r` (339-341) | **缺失**，需新增采样（R 通道） | parser/材质未绑定该纹理（§4） |
| `thickness = mix(min,max,tex(thickness).g)` (343-347) | **缺失**，需新增采样（G 通道）；无纹理时 `=maximum` | 同上 |
| `evalIridescence` 一次性算 dielectric/metallic Fresnel（pbr.frag:143-144） | NdotV 后一次性算 `iridFresnelDielectric/iridFresnelMetallic` | 无 |
| `if (thickness==0) factor=0` (146-148) | `if (thickness<=0.0) { factor=0.0; }` | 无 |
| IBL/punctual：金属 `f_specular·I`，介电 `rgb_mix(f_diffuse,f_specular,I)`，再 `mix(base,film,factor)` (204-207/318-321) | 在 IBL 与 punctual 两处，用 `I` 重算 Fresnel 后按 factor `mix` | 集成方式同 sheen/clearcoat；移除旧「循环前改 f0Base/F0」 |

**关键偏离（废弃旧实现）**：3 波长→`evalSensitivity` 全谱；单界面→双界面多反射；无相位→φ12/φ23 逐通道 ±π；无 TIR/退化→补；`mix(f0,interference,0.5)`→`I` 整体替换 F；`thickness=mix(min,max,0.5)=250nm`→`maximum=400nm`；替换 F0→替换整个 F。

## 4. 数据契约

- **handler**：`gltfExtensionHandlers.ts:219-243` 已注册（`supported`，conflicts `[pbrSpecularGlossiness, unlit]`），读 4 标量 + 2 纹理（`readTextureInfo`）。✅
- **uniform**：`GltfPBRMaterial.ts:268` `iridescence`@offset144，`views.iridescence=[factor,ior,min,max]`（`:426-429`）。✅
- **feature 位**：`variantKey.ts` `ext.iridescence`=bit22 ↔ `gltfPBR.fs.wgsl:124` `V_BIT_IRIDESCENCE=22u`。✅
- **缺口**：① `gltfMaterialParser.ts` 缺 `normalizeIridescenceTextures()`（sheen/specular/clearcoat/anisotropy 均有）；② `GltfPBRMaterial.ts` 未写纹理启用 flag（`iridescence` vec4 四通道被标量占满，需追加独立 flag 位，参照 `sheenFlags`）；③ WGSL 缺纹理采样器绑定与采样；④ `T_GltfPbrTextureSlot` / `_textureSlots` 未登记 `iridescence` / `iridescenceThickness` 两槽。
- **纹理按需绑定（硬约束，防超 16 槽）**：iridescence 的两个纹理（`iridescenceTexture`、`iridescenceThicknessTexture`）必须走 P-03 已建立的按需绑定机制 —— 加入 `V_GLTF_PBR_EXTRA_TEXTURE_SLOTS` 候选 + 由 `_activeExtraTextureSlots` 过滤（仅 `input.textures?.[slot] !== undefined` 才声明/绑定 texture+sampler），**不得无条件占用整个 gltfPbr 的纹理槽**。依据：WebGPU 默认 `maxSampledTexturesPerShaderStage=16`，全量 9 扩展槽 + 5 核心 + 透射背景 + IBL = 19 已超限（`GltfPBRMaterial.ts:175-179` 注释）；缺席槽 uniform flag 恒 0、WGSL 采样分支由 `#ifTexture` 预处理裁剪，数值路径不变。

## 5. 实现步骤

1. §2/§3 对照表经用户确认（含 §9 闭环结论）。
2. parser + 材质补齐：`normalizeIridescenceTextures()` + 纹理 flag 写入；`iridescence` / `iridescenceThickness` 两槽登记进 `T_GltfPbrTextureSlot` / `_textureSlots`，并加入 `_activeExtraTextureSlots` **按需绑定**（防超 16 槽，见 §4 硬约束）。
3. lobe WGSL 重写 + `gltfPBR.fs.wgsl` 集成（punctual + IBL 两处按 factor mix）。
4. `examples/gltfPbr/extensions/ext_iridescence.html` 人工验证 → e2e 同步 → 局部基线。
5. `npm run ci` 全绿（提交门禁）。

## 6. 验收标准

- 官方对照模型与截图一致（用户人工确认：右球随视角出现紫/青干涉环，左球为基准深色金属球）。
- `test:browser` 通过；`npm run ci` 全绿。
- 不影响其他扩展用例；examples 人工复核通过后方可建 e2e 用例/基线（§三.5 硬门槛）。

## 7. 依赖 / 风险

- 依赖：软依赖 ior；依赖 F0 基础已就位。被依赖：无。
- 风险：`mat3x3f` 列主序与官方一致但需数值单测（§9 基准值）；金属路径 `baseF0=baseColor`（极暗→baseIOR<1.5→φ23=π 相位翻转，必须逐通道）；IBL+punctual 两处集成改动面大，需保证与 sheen/clearcoat 叠加顺序不冲突；iridescence 两纹理必须走 `_activeExtraTextureSlots` 按需绑定，若无条件占槽将与 5 核心 + 9 扩展 + 透射背景 + IBL 合计超 WebGPU 16 槽上限（§4 硬约束）。

## 8. GLB 裸数据详解（`CompareIridescence.glb` 逐字节解析）

> Node 逐字节读 GLB（header + JSON/BIN chunk），`jpeg-js` 解内嵌 JPEG。一次性临时脚本，解析完即删。

### 8.1 容器与 chunk

| 项 | 值 |
| --- | --- |
| 文件大小 / magic / version / length | 214756 B / `glTF`(0x46546C67) / 2 / 214756 |
| chunk[0] JSON | off=12，len=3152（数据 20..3172），尾部 padding `"  "`（2 空格） |
| chunk[1] BIN | off=3172，len=211576（数据 3180..214756），对齐 4B |
| buffers[0] | byteLength=211576（与 BIN 一致） |

### 8.2 顶层与扩展

- JSON 12 键：`accessors, asset, bufferViews, buffers, extensionsUsed, images, materials, meshes, nodes, scene, scenes, textures`。
- `extensionsUsed = ["KHR_materials_iridescence"]`；**无 `extensionsRequired`**（扩展可选）。
- `asset.generator = "Created by RapidCompact v6.8.1"`，`version=2.0`。
- `scenes[0].nodes = [0,1]`；**无 cameras / lights / samplers**（无 punctual，全靠 IBL + 材质）。

### 8.3 两材质（唯一差异点）

```jsonc
// material[0] "glTF Logo"（基准球）
{ "pbrMetallicRoughness": { "baseColorTexture": {"index":0},
    "metallicRoughnessTexture": {"index":1}, "roughnessFactor": 0.69999 } }

// material[1] "glTF Logo Iridescence"（薄膜球）
{ "pbrMetallicRoughness": { /* 同上，index 0/1，roughnessFactor 0.69999 */ },
  "extensions": { "KHR_materials_iridescence": {
      "iridescenceFactor": 1.0,
      "iridescenceIor": 1.5,
      "iridescenceTexture": {"index": 2}
      // 无 thicknessMinimum/Maximum/ThicknessTexture → 全部取默认
  } } }
```

**关键结论**：两球共享同一 baseColor(0) 与 metallicRoughness(1) 纹理，唯一差异是 material[1] 挂了 iridescence 扩展——这是比 sheen 更干净的对照。`iridescenceThicknessMinimum/Maximum` 未给 → 取默认 100/400 nm；无 thickness 纹理 → **`thickness = maximum = 400 nm`**。

### 8.4 纹理 / 图像（3 张，均 2048×1024 JPEG，无 sampler）

| image | 用途 | bufferView/字节 | 通道均值(sRGB) | 关键分布 |
| --- | --- | --- | --- | --- |
| 0 | baseColor（两球共享） | bv8 / 50295 | R 0.0146 / G 0.0196 / B 0.0091 | R[0,161] G[0,212] B[0,135]，整体很暗 |
| 1 | metallicRoughness（两球共享） | bv9 / 53497 | R 0.0004 / G 0.0242 / B 0.9796 | G：p50=1,p95=1,p99=255（≈95% 平滑、~1% 粗糙）；B：p5=255,p50=255（≈95% 金属） |
| 2 | iridescenceTexture（R 通道） | bv10 / 49345 | R 0.9757 / G 0.0002 / B 0.0003 | R：p1=0,p5=254,p50=254,p100=255（≈95% 为 1.0、~1% 为 0） |

**材质语义推导**（G=粗糙、B=金属、R 忽略）：
- 主体（≈95% 区域）：`roughness = 0.69999×0.0039 ≈ 0.0027`（镜面），`metallic = 1.0×1.0 = 1.0`（纯金属）。
- 小区域（~1%，logo）：roughness→0.7、metallic→0、iridescence R→0（该区域薄膜关闭）。
- 结论：两球是**深色、镜面金属球**，薄膜作用在金属 specular 上，logo 区为介电且 iridescence 关闭。

### 8.5 几何 / 节点（两球几何完全相同，各自独立 mesh）

| 项 | mesh[0] GeoSphere001（基准） | mesh[1] GeoSphere002（薄膜） |
| --- | --- | --- |
| primitive mode | 4（TRIANGLES） | 4 |
| attributes | POSITION=1, NORMAL=3, TEXCOORD_0=2 | POSITION=5, NORMAL=7, TEXCOORD_0=6 |
| indices | acc0（3840 × ushort，[0,672]） | acc4（3840 × ushort） |
| 顶点/三角 | 673 顶点 / 1280 三角 | 673 顶点 / 1280 三角 |
| POSITION 范围 | [-0.5, 0.5] | [-0.5, 0.5] |
| node translation | (-0.55, 0, 0) | (+0.55, 0, 0) |
| node rotation | (0.7071, 0, 0, -0.7071)（绕 X 约 90°） | 同左 |

两球相距 1.1（x=±0.55），几何、UV、法线完全一致，仅 material 不同 → 渲染差异**完全由 iridescence 公式产生**。

## 9. 裸数据 ↔ 公式闭环论证（双向互证）

### 9.1 正向：公式每个输入都能在 GLB 定位

| 公式输入 | GLB 来源 | 实测值 |
| --- | --- | --- |
| `outsideIOR` | 常量（空气） | 1.0 |
| `eta2 = iridescenceIor` | material[1] `iridescenceIor` | 1.5 |
| `cosTheta1 = NdotV` | 球面几何 + 相机方向（无 camera 由 IBL/默认相机决定） | 球心 1.0 → 边缘 0.0 |
| `thinFilmThickness` | 无 thickness 纹理 → `maximum` 默认 | 400 nm |
| `baseF0`（金属）= `baseColor.rgb` | baseColorTexture（两球共享） | 主体线性 ≈0.001~0.02（暗金属） |
| `iridescenceFactor` | material[1] `iridescenceFactor` × `iridescenceTexture.r` | 1.0 × R（主体≈1.0，logo≈0） |

### 9.2 反向：GLB 每个差异都能落到公式

| GLB 事实 | 落到公式 | 效果 |
| --- | --- | --- |
| 两球仅 material 差异 | 只有 `iridescenceFactor/ior` 改变 | 左球因子 0 走基础 BRDF，右球走薄膜 BRDF |
| `iridescenceIor=1.5` | `eta2` | 决定界面反射率 R12/R23、相位 φ12/φ23、OPD 系数 |
| thickness 缺省→400nm | `thickness` | 决定 OPD 与干涉谱 |
| `iridescenceTexture` R≈1（主体）/0（logo） | `factor` 空间调制 | logo 区因子→0，薄膜只在主体生效 |
| baseColor 极暗 + metallic≈1 | 金属路径 `baseF0=baseColor` | baseIOR≈1.05~1.33 < 1.5 → φ23=π（相位翻转） |

### 9.3 定量：官方公式 vs 当前 WGSL（`ior=1.5, thickness=400nm, baseF0=暗金属0.02`）

> 官方值 = JS 移植 `evalIridescence` 实测；当前 WGSL = 旧 3 波长模型（且 thickness 被错误算成 `mix(100,400,0.5)=250nm`）。

| NdotV | 官方 `evalIridescence` | 当前 WGSL | R 通道偏差 |
| --- | --- | --- | --- |
| 1.00 法线 | [0.024, 0.046, 0.052]（略偏蓝） | [0.460, 0.096, 0.190]（强红） | 19.1× |
| 0.60 | [0.066, 0.042, 0.051] | [0.488, 0.402, 0.026] | 7.4× |
| 0.20 掠射 | [0.390, 0.362, 0.327] | [0.387, 0.505, 0.197] | 1.0× |
| 0.08 边缘 | [0.696, 0.680, 0.652]（Fresnel 抬升） | [0.372, 0.508, 0.223] | 0.5× |

**论证**：官方反射率随 NdotV 从「法线略偏蓝 [0.024,0.046,0.052]」→「掠射亮白 [0.70,0.68,0.65]」平滑抬升，且中间出现色调交替（蓝→红→白），这正是截图「紫/青干涉环 + 边缘亮」的来源。当前 WGSL 法线处 R 高 19×、且掠射处不升反降（缺 Fresnel 抬升），颜色与幅度全错，**必须废弃重写**。

**其他定量锚点**：
- `OPD@法线 = 2×1.5×400×1 = 1200 nm`（官方）；当前错误厚度 250nm → `opticalPath=750nm`，偏差 1.6×。
- `baseF0=0.02 → baseIOR=1.329 < 1.5 → φ23=π`；`baseF0=0.5 → baseIOR=5.828 > 1.5 → φ23=0`。相位翻转只出现在暗金属，当前 3 波长模型无此分支。

### 9.4 闭环结论

GLB 裸数据（ior=1.5、thickness=400nm、暗金属 baseColor、factor 纹理）与官方 `evalIridescence` 公式**互相吻合**：每个公式输入可定位到 GLB 字段，每个 GLB 差异可落到公式变量，官方公式代入 GLB 实测参数产出的角度相关光谱反射率与截图「紫/青干涉环」现象一致；当前 WGSL 为 3 波长单程占位，数值偏差 0.5×~19×，物理模型（多界面/相位/TIR/Fresnel 替换）缺失，结论成立 → 按 §3 重写。

## 10. 裁决记录

| 决策点 | 裁决 | 依据 | 状态 |
| --- | --- | --- | --- |
| 废弃旧 `lobe_iridescence.wgsl` 3 波长模型 | 是，整体重写 | §9.3 定量偏差 0.5×~19× + 缺多界面/相位/TIR | ✅ 已确认 |
| thickness 语义 | 无纹理 → `maximum`（400nm），有纹理 → `mix(min,max,G)` | `material_info.glsl:337,343-347` | ✅ 已确认 |
| `I` 替换整个 Fresnel F，非 F0 | 是（介电 `rgb_mix(diffuse,specular,I)`、金属 `specular·I`，再按 factor mix） | `pbr.frag:204-207,318-321` | ✅ 已确认 |
| 纹理启用 flag | 追加独立 flag（参照 `sheenFlags`），标记 `iridescenceTexture` 与 `iridescenceThicknessTexture` | `iridescence` vec4 四通道已占满（§4 缺口②） | ✅ 已确认 |
| 金属 `baseF0 = baseColor.rgb`，介电 `baseF0 = f0_dielectric` | 是 | `pbr.frag:143-144` | ✅ 事实项（无备选） |
| 复用 `fresnelSchlick`（`brdf_f.wgsl`） | 是 | 口径一致（§3 开头已验证） | ✅ 事实项（无备选） |
| iridescence 纹理按需绑定（防超 16 槽） | 两纹理走 `_activeExtraTextureSlots` 按需绑定，不无条件占整个 gltfPbr 纹理槽 | `GltfPBRMaterial.ts:175-179` WebGPU 16 槽上限 | ✅ 已确认（硬约束） |

## 11. 实施记录

- **2026-12-08**：§2/§3 原理与对照表经用户逐条选择确认（裁决记录 4 项全部通过：模型重写 / thickness=maximum / 整体替换 Fresnel F / 独立 flag 位）。§8 GLB 裸数据 + §9 双向论证闭环已就绪。→ 进入 §5 实现步骤（parser/材质契约补齐 → WGSL 重写与集成）。
- **2026-12-08 实现完成（§5 步骤 2/3）**：
  - parser：`normalizeIridescenceTextures()`（factor R / thickness G，`r-linear`/`g-linear`）接入扩展规范化入口。
  - 装配：`gltfMaterials.ts` 装载 iridescence 两纹理到 `textures`，走按需绑定候选（未带纹理不占槽）。
  - 材质：`T_GltfPbrTextureSlot` + `V_GLTF_PBR_EXTRA_TEXTURE_SLOTS` + `_textureSlots` 新增 `iridescence`/`iridescenceThickness`；uniform 追加 `iridescenceFlags`（bit0/bit1）+ 两组 UV（buffer 688→768 B）；binding 从 14 起连续分配（两槽被激活时占 32..35，缺席不声明）。
  - WGSL：`lobe_iridescence.wgsl` 整体重写为 Belcour 薄膜 BRDF + `evalSensitivity`；`gltfPBR.fs.wgsl` 在 fs 按 flag 采样 R/G，NdotV 后一次性算 `iridDielectric`/`iridMetallic`，punctual + IBL 两处按 `iridFactor` mix（移除旧「替换 F0」逻辑）。
  - 验证：`npm run ci:no-e2e` 全绿（lint / format / quality / typecheck / 255 单测 / browser shader 五模式编译 / exports / build:lib）。新增 unit 覆盖 parser 规范化、uniform flag/UV 写入；shader 测试声明补 binding32..35；SHR 断言改新函数名。
  - **2026-12-08 示例视觉复核准备**：`ext_helper.setupExtScene()` 增加可选 `skybox` 参数（默认关，其余 7 个扩展示例/e2e 基线不变），iridescence 示例开启；新增 `PrefilteredCubemap` + `BoxGeometry` + `CubeTextureMaterial(cubeType:'sky')` 加载 `/IBL/pine_attic_2k/ktx1/output_skybox.ktx`，相机 far 在 skybox 模式放大到 5000（原 100 会裁掉 scale=4000 的天空盒）。
  - **2026-12-08 关键根因定位（「球全黑」）**：经 shader 逐段 debug（最终输出红生效、IBL 块内红无效 → 顺藤摸瓜）确认，根因是 `gltfPBR.fs.wgsl` 的 `gltfPbrLight()` 最终 `return vec4f(color.rgb * direct + emissiveFinal, 1.0)` **二次乘以 baseColor**：albedo 已在 `gltfPbrDiffuse` / `gltfPbrF0` / `ambient` 中消费过一次。该 GLB 是暗金属球（baseColor 线性≈0.01），二次乘后为 0.0001 → 全黑。这是 gltfPbr 的引擎既有 bug（非 P-04 引入），被暗金属资产暴露。**修复**：`return vec4f(direct + emissiveFinal, color.a)`，与 unlit 分支口径一致。
  - 修复后浏览器实测（playwright，IBL 强度 1×）：左球清晰反射 pine_attic 阁楼环境（暗金属镜面），右球呈强紫/红/青/橙薄膜干涉环，与官方 screenshot 的物理现象一致（环境不同：官方城市、本例阁楼）。
  - **IBL 强度统一回 1×**：shader 二次 baseColor 修复后，原先为补偿过暗而设的 `gltfPbrIblIntensity = 8`（扩展组 `ext_helper.ts` 共享函数 + LittlestTokyo/hen/fox + e2e ext_sheen/ext_clearcoat）反而过亮。全部改回引擎默认 1×；全仓库已无 `= 8` 残留。`ext_helper.ts` 的 skybox 开关与 far=5000 仅 iridescence 启用。
  - **影响面**：该修复改变所有 gltfPbr lit 材质的最终亮度，需重跑 e2e 基线（受影响用例用 `npm run test:baseline` 显式更新）；`ci:no-e2e` 不受影响（typecheck/单测/shader 编译均通过）。
  - **2026-12-08 e2e 用例落地**：按用户要求将示例转为 e2e 用例，**不用天空盒**、与 e2e 统一口径一致（`e2e-cases/gltfPbr/ext_sheen.ts` 模板）：`pine_attic_2k` IBL（SH + `output_ibl.ktx`）+ 1× 强度、linear tone mapping、cameraZ=2.4、白底、无天空盒。新增 `e2e-cases/gltfPbr/ext_iridescence.{html,ts}`，自动探测纳入（总用例 96→97）。GPU 版生成基线 `gltfPbr-ext-iridescence.png`（600×600，右球紫/青干涉环清晰），`npx playwright test -c playwright.config.ts --grep ext_iridescence` 通过。
  - **P-03 sheen 亮度复核（用户反馈「变亮不少」）**：浏览当前渲染 vs 旧基线 vs 官方 `CompareSheen/screenshot_Large.jpg` 三方比对——旧基线两球被二次 baseColor bug 压成深暗红（8× 补偿都没救回），当前修复后 1× 左球明亮红色，**更接近官方**（官方左球明亮红、右球深红绒边）。结论：变亮是 shader bug 修复的正确结果，非过度提亮。
  - **2026-12-08 深挖「右球偏暗」（用户要求定位并修正）→ 结论：非 sheen 实现 bug**，逐项排除：
    1. **公式逐行核对**：官方 `brdf.glsl:101-164`+`punctual.glsl:105-108`+`ibl.glsl:148-160`+`pbr.frag:214-220,328-337` 与当前 WGSL `lobe_sheen.wgsl`/`gltfPBR.fs.wgsl` 一致（Charlie D/ν、E LUT R 通道、IBL brdf B 通道、`color = f_sheen + base*albedoSheenScaling`）。Charlie LUT 合并资源 `charlie_lut.hdr` 采样验证 E(NdotV,0.3)=0.34~0.83、brdf(B)=0.07~0.64，与官方口径吻合。
    2. **受控实验排除法**：① sheen 能量削减减半（punctual+IBL）→ 球上部仅 [83,46,42]→[86,48,44]，远不到官方 [114,73,81]；② sheenEnv 采样改 mip0 → 几乎无变化。证明「削减过强」「env mip 选择」均非主因；已全部恢复原状。
    3. **像素定量定位真因**：官方 vs 当前右球非 logo 区，球下部/右侧几乎一致（[69,27,13] vs [67,28,19]）、仅球上部有差；采样**左球（无 sheen 基准）**官方 [180,53,64] vs 我们 [169,53,50] 也有 10~20 差 → 整体亮度/色相差异来自 IBL 环境不同（官方 studio HDR 亮且偏冷，e2e 统一 pine_attic 暗暖），非 sheen。
    4. **决定性证据**：`CompareSheen.glb` 两球 baseColor 纹理**本就不同**——材质0（左球）用 image2 底色 sRGB(129,1,0) 亮红，材质1（右球/sheen）用 image0 底色 sRGB(51,1,0) 暗红，线性亮度差 ≈8×（(51/129)^2.2≈0.13）。资产设计如此：官方用明亮 studio 环境把右球暗底 sheen 照亮；pine_attic 暗环境无法补偿到同等亮度。
  - **结论**：P-03 sheen 实现无需修改；「右球偏暗」= 暗资产底图 + 暗 IBL 环境的组合结果。若要视觉对齐官方截图须换更亮 IBL（偏离 e2e 统一口径），本次不改。
  - 待办：shader 修复 + 8×→1× 改变了其他 gltfPbr e2e 用例的渲染，需按 GPU 版全量重生成基线（`npm run test:baseline`）并跑全量 `npm run ci`。

