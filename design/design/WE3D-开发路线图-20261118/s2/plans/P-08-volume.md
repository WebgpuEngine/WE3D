# P-08 · KHR_materials_volume 执行方案

> 2026-12-10 编码前复核，§2–§3 的原实现核对至 `dca5a00`。P-06 提供透射和相机快照，P-07 提供 IOR 与兼容态。用户已要求按 P-08 实施，完成情况见 §6。 [WGSL 编码硬性流程](../WGSL编码硬性流程.md) · [P-06](P-06-transmission.md) · [P-07](P-07-ior.md)

## 1. 规范与参考实现

| 来源 | 复核范围 |
| --- | --- |
| O2 | glTF 快照 `f6925ecaa292418b810369de31949e898e81a467`。Volume README 的 Dependencies、Properties、Thickness Texture、Refraction、Attenuation 与 schema 定义输入及边界。Implementation 的 Snell 半角、BTDF 和全内反射是非规范性完整模型。Core §3.8、§3.9、Appendix B 提供 UV、覆盖率、粗糙度和基础 BRDF 语义。 [Volume 规范](https://github.com/KhronosGroup/glTF/blob/f6925ecaa292418b810369de31949e898e81a467/extensions/2.0/Khronos/KHR_materials_volume/README.md) · [Volume schema](https://github.com/KhronosGroup/glTF/blob/f6925ecaa292418b810369de31949e898e81a467/extensions/2.0/Khronos/KHR_materials_volume/schema/material.KHR_materials_volume.schema.json) · [Core Appendix B](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#appendix-b-brdf-implementation) |
| O3 | 本地 `../gltf/glTF-Sample-Renderer/glTF-Sample-Renderer-1.1.0/source/`，核对 `Renderer/shaders/{material_info,textures,punctual,ibl}.glsl`、`pbr.frag`、`renderer.js` 和 `gltf/material.js`。采用入口厚度图、出射位置近似、Beer–Lambert 和 P-06 的透射合成。 |
| O4 | 本地 `../gltf/glTF-Sample-Viewer/glTF-Sample-Viewer-1.0.10/source/`。`material_info.glsl:290–301` 同样取厚度 G；`punctual.glsl:111–141` 用 `exp(-σ*x)` 计算吸收及同一折射位移；`ibl.glsl:79–103` 在背景 BTDF 内施加吸收。 |
| O5 | 项目 GLB 与官方 Sample Assets 快照 `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea` 的 GLB 字节一致。Babylon.js Sandbox 截图用于人工核对相对效果。 [CompareVolume.glb](../../../../../public/models/gltf/base/extensions/CompareVolume/CompareVolume.glb) · [官方截图](../../../../../public/models/gltf/base/extensions/CompareVolume/screenshot/screenshot_Large.jpg) |

## 2. 原理与数据流

### 2.1 规范语义

- `thicknessFactor≥0`，缺省为 0。正值把材质设为体积边界，几何应形成闭合流形，`doubleSided` 对该边界无效。入口处取得线性 `thicknessTexture.g`，范围 [0,1]，缺图乘 1。局部厚度等于因子乘取样值。贴图某处为 0 时该处无传播位移和吸收，材质边界类别仍由因子决定。
- `attenuationDistance>0` 是世界空间长度，缺省为 +∞。线性 `attenuationColor∈[0,1]³` 缺省为白色，表示行进一个衰减距离后保留的 RGB。介质均匀，颜色和距离为材质常量。
- Volume 依赖能使光进入介质的扩展，S2 当前支持 `KHR_materials_transmission`。与 unlit、pbrSpecularGlossiness 互斥。无透射扩展的声明由项目保留诊断，当前不从 volume 推断透射。IOR 缺省 1.5，兼容态继续按 P-07 跳过实际 BTDF。

### 2.2 公式与合成

```text
r       = clamp(roughnessFactor * MR.g, 0, 1)
t       = clamp(transmissionFactor * Tx.r, 0, 1)  # Tx 缺图乘 1，独立于 alpha coverage
g       = sampleLinear(thicknessTexture, UV).g    # 缺图时取 1
h       = thicknessFactor * g                     # mesh 局部长度
eta     = 1 / ior                                 # 空气进入体积，P-07
q       = normalize(refract(-V, N, eta))
S       = (length(M[0].xyz), length(M[1].xyz), length(M[2].xyz))
ray     = q * h * S                               # 分量相乘，世界向量，h=0 时直接为零
exit    = worldPosition + ray
x       = length(ray)
σ       = -ln(c) / d                              # c=attenuationColor，d=attenuationDistance
A(x)    = exp(-σ * x) = c^(x/d)                    # x>0、d 有限，逐通道
A(0)    = (1,1,1)                                  # d=+∞ 时同样为 1
LOD     = clamp(log2(snapshotWidth) * r * iorScale, 0, mipCount-1)
T_env   = (1 - S_tx) * sample(snapshot, project(exit), LOD) * A(x) * baseColor
T_light = (1 - F_tx) * D_tx * Vis_tx * lightAtExit * visibility * A(x) * baseColor
D_mix   = mix(D_surface, T_env_or_light, t)
```

其中 `S_tx=F0_tx*LUT.r+F90_tx*LUT.g`，直接灯的 `F_tx` 为同一组端点的 Schlick 值。混合后的漫反射输入再经过 P-06/P-07 外层 Fresnel、金属度和现有光照层合成。体积吸收只乘透射辐射，表面反射、发光和 coverage 仍由各自通路计算。

| 环节 | 坐标、取样、门控 |
| --- | --- |
| 入口 | 厚度贴图用各自的 `texCoord` 或 transform 的 override，缺省 UV0。glTF UV 左上原点，沿用项目 T·R·S，无额外翻转。实际绑定厚度图时在入口片元取 G 一次并乘 factor。纹理按自身 sampler 过滤和寻址。隐式导数取样放在材质统一的门控内，逐片元 `t` 或金属度判定放在取样之后。 |
| 条件 | bit 26、材质 transmissionFactor>0、局部 `t>0`、`metallic<1` 且非 IOR 兼容态时体积路径才参与 BTDF。有效 h=0 时沿用薄面出射位置。正因子的体积边界从前表面入射，使用独立于 `doubleSided` 的判定。 |
| 射线和背景 | `N,V` 是世界空间单位向量，`M` 为实例世界矩阵。旋转与单位缩放的资产有 `x=h`。非等比缩放按 O3 的列长度分量乘积近似。相机快照坐标沿 P-06 由 VP 投影并转换为 WebGPU 左上 viewport UV。每片元一次背景 RGB，`(N·V,r)` 的 GGX LUT 读数与环境反射共用。 |
| 直接灯 | 从同一个 `exit` 到光源重算单位 L 及距离、spot 衰减。一次 P-06 镜像半角 BTDF；世界路径长度及 RGB 吸收可在灯循环前算一次，阴影可见度继续由 P-06 的表面点采样提供。 |
| 退化 | 局部厚度为零、折射向量在归一化前的长度平方 ≤`1e-12` 时使用零位移，`clip.w≤1e-5` 时用入口片元，沿用 P-06 半像素边界。GPU 以距离 0 表示 +∞，先检查零路径与该哨兵再计算吸收。有限正路径和距离时，c=0 的通道取 0、c=1 取 1，避免 `0^0` 或 `log(0)`。有效距离比允许超过 1，极端比值按通道连续极限处理并测有限输出。 |

### 2.3 偏离及修正

| 项 | 现状及理由 | 拟执行 |
| --- | --- | --- |
| 厚度纹理 | handler 读原始 `thicknessTexture`，parser、GPU 装载和 FS 尚未串接。FS 的 `gltfPbrTransmissionRay` 只消费 factor。 | 接入线性 G 和 textureInfo 通用解析。保留已有 P-06 位移和投影。 |
| 距离比 | `lobe_volume.wgsl` 把 `x/d` 钳到 1，超过一次衰减距离后的吸收被截断。未参与透射时 FS 还有对反射、环境和直接光整体乘衰减的分支。 | 用 O2/O3 的无限制指数，衰减只乘透射。无透射组合告警后走标准表面着色。 |
| 前表面 | O3/O4 renderer 按材质的 `doubleSided` 改 cull；现有 WE3D 的透明实体初始化还会把 cull 改为 `none`。O2 明确正厚度体积边界忽略 `doubleSided`。 | 在 gltfPbr 的颜色通道入口用正 factor、有效透射材质和正反面标识约束体积只取前表面，位置在依赖隐式导数的材质取样之后、颜色与深度写入之前。保留薄面的原逻辑。检查镜像变换的正面绕序，适配范围限体积路径。 |
| 屏幕空间近似 | O2 Implementation 给出带 Snell 半角、多介质和全内反射的非规范性 BTDF。O3/O4 的实时出口用入口厚度图和单向 refract，实际镜像半角由 P-06 提供。 | 沿用 O3/O4 的外部观察近似以及 P-07 的端点。它无法解析任意嵌套介质或相机处于介质内部时的出射边界。P-08 的验收限定于已支持的单表面实时透射。 |
| 资料与示例 | 现有 `ext_helper.ts` 给 CompareVolume 加了一张 z=−0.9 的外置 8×8 棋盘。资产真实棋盘约在 z=−0.8153，外置棋盘仍会出现在原棋盘边界之外并进入同一场景快照。 | 示例仅保留 GLB 的 Checker，沿用 P-07 的白色清屏及窄视口构图。按左球薄面、右球不同厚度区和金边/标记三项人工对照。 |

## 3. GLSL → WGSL 对照

WE3D 行号以 `dca5a00` 为准，FS 指 `gltfPBR.fs.wgsl`。

| O3 GLSL | WE3D 现状 → 实施位置 | 对照与偏离 |
| --- | --- | --- |
| `gltf/material.js:802–818`、`renderer.js:565–568` 传入厚度、衰减色、距离和纹理 UV | handler 已产出标量及原始 textureInfo，计划在 `gltfMaterialParser.ts` 复用 `parseTextureRef`，再由 `gltfMaterials.ts` 装载 | CPU 使用 null 表示距离缺省，uniform 用 0 哨兵，与 O3 等价。非法字段或不可用纹理走项目诊断及规范缺省。 |
| `textures.glsl:301–308` 选 UV 并乘矩阵 | FS 用 `gltfPbrSelectUv` 和 `gltfPbrTransformUv` 读取各自的 UV 数据 | 两轴采用 glTF UV 约定，同一 UV 的 T·R·S 下同值。用带 texCoord override 的独立测试覆盖资产默认 UV0 未覆盖的路径。 |
| `material_info.glsl:317–328` 读取 `u_ThicknessFactor` 并乘一次 `texture(...).g` | FS 在材质输入段取值，`gltfPbrLight` 新增传入的局部厚度，取代 FS 286 的 `pbr.volume.x` | 以 bit 26 加透射门控，`//#ifTexture volumeThickness` 裁剪缺席资源。薄面语义和单位见 §2。 |
| `punctual.glsl:128–141` 折射、模型列长缩放 | 复用 `gltfPbrTransmissionRay`，`code_entity_output.vs.wgsl` 传 modelScale，FS 283–288 算射线与长度 | 世界方向归一化、与局部厚度分量相乘。保留 P-06/P-07 的零长度和 IOR 兼容门控。 |
| `punctual.glsl:112–125` `pow(c,x/d)` 与 O4 `exp(-σ*x)` | `lobe_volume.wgsl:gltfPbrVolumeAttenuation`，入参命名强调世界路径长度 | 有效域等价，删除指数上限，保留零路径与 +∞ 哨兵，补 c=0/1 的边界保护。 |
| `ibl.glsl:59–65,96–119` 投影，取背景，吸收后应用 LUT/baseColor；`pbr.frag:178–185` 混合 | FS 483–505 复用运行时背景、P-07 加权 Fresnel 和 `volumeTransmission` | WebGPU 屏幕 Y 与 O3 Framebuffer UV 约定不同，沿用 P-06 投影。单背景采样，除以快照尺寸，按感知粗糙度选 mip。 |
| `pbr.frag:288–300` 修正透射光方向并衰减 | FS 400–408 现有出口灯光与 BTDF 乘同一个 `A(x)` | WE3D 在出射点重算衰减，并沿用表面阴影，这是 P-06 的现有取舍。移除 FS 559–580 对非透射总辐射的乘子。 |
| `renderer.js:448–464` 绕序及双面 | `gltf.ts:733–739`、`entityBundleMaterial.ts:149–158` 与 FS `frontFacing` 消费处 | 正厚度体积按 O2 前表面边界处理。区分启用体积的材质标量与局部 G=0，保留覆盖率。 |

## 4. CompareVolume.glb 裸数据与公式互证

### 4.1 容器、几何、材质

- Header `glTF`、version 2、399,760 B。JSON 起点 20、长度 6,988 B，BIN 起点 7,016、长度 392,744 B。SHA-256 为 `cb88f5dd70c1c2700e2a28caa5b612f4b6e8c34183d6261c681727d8bafdf7d2`。声明 transmission、volume，缺省 extensionsRequired，无内置相机或灯光。
- 左右玻璃的索引、POSITION、UV0 和 NORMAL 分别来自 bufferView 4–7 与 12–15，逐字节相同。每个玻璃 primitive 2,732 顶点、15,744 索引，金边另有 390 顶点、1,920 索引。金边 BIN 8–11 与 16–19 也逐字节相同。将玻璃和金边按 POSITION 精确焊接后，每球 2,946 顶点和 8,832 条边。每条边出现两次且方向相反。玻璃 primitive 单独有 128 条边界边，金边和玻璃合起来闭合。父节点 X 为 −0.525/+0.525，旋转相同、模型矩阵三列长度均为 1。
- 球体 UV0 为 `[−5.96e−8,1] × [0,1]`，Checker UV0 约 `[0,8] × [−3.005224,1.002543]`。4 个 textureInfo 只指定 index。无 texture transform 或 sampler，按 UV0、单位 UV 变换、REPEAT 解释。Checker 为独立网格，两三角，世界 z 约 −0.8153。

| 材质 | 裸 JSON 字段及规范缺省 |
| --- | --- |
| 0 · Checker | baseColorTexture=2，metallicFactor=0，roughnessFactor 缺省 1。 |
| 1 · 左球玻璃 | transmissionFactor=1，缺透射贴图、volume、IOR。baseColor 白，metallicFactor=0，MR 纹理 0，roughnessFactor 缺省 1，emissiveFactor=[0.25,0.25,0.25]，emissiveTexture=3，OPAQUE。 |
| 3 · 右球玻璃 | 左球同布局与共享贴图，加 `thicknessFactor=0.75`、`thicknessTexture.index=1`、`attenuationDistance=0.25`、`attenuationColor=[0.15,1,0.5]`。两球均用默认 IOR=1.5，玻璃材质 doubleSided 缺省 false。 |
| 2 · 两球金边 | 共用材质，doubleSided=true，roughnessFactor=0.2，baseColorFactor≈[0.882353,0.592157,0.250980,1]，metallic 缺省 1。 |

### 4.2 BIN 图像数据

偏移为相对 BIN 起点。直接按 image.bufferView 读取，JPEG 用 `jpeg-js 0.4.4` 解码，表内均为 8 bit 原始解码值。

| texture / image | bufferView / 偏移 / 长度 | 取证 |
| --- | --- | --- |
| 0 · MR | 20 / 270,668 / 32,773 B | JPEG 2048×1024。G=0–146，1,464,788 个 G=0。B=141–255，乘 metallicFactor=0 后两球始终纯介电。 |
| 1 · thickness | 21 / 303,444 / 73,315 B | JPEG 2048×1024。G 覆盖 0–255 全部 256 个值，均值 120.652108。G=0 共 50 个，G=85 共 3,615 个，G=255 共 187,737 个。R 只有 0–4，B 只有 0–3。 |
| 2 · Checker | 22 / 376,760 / 97 B | PNG 64×64，IHDR 位深 1、索引彩色，PLTE 含灰阶 RGB 153 与 102。 |
| 3 · emissive | 23 / 376,860 / 15,884 B | JPEG 2048×1024，R/G/B 的统计相同，范围 0–255。34,487 个 R=255，发光线性峰值乘 factor 后为 0.25，两球相同。 |

### 4.3 裸数据 → 公式

右球单位模型缩放，任意有效单位折射方向都有 `x=0.75*G/255`，因此 `x/d=3*G/255`。两球 `t=1`、`m=0`、`eta=2/3`、`F0=0.04`、`iorScale=1`，共用 MR 与发光。下表取纹素中心，使用解码数据，坐标从左上起，数值为线性体积透过率。

| 厚度纹素 (x,y) | G | 小数局部厚度与世界路径长 | 指数 x/d | A(R,G,B) |
| --- | ---: | ---: | ---: | --- |
| (96,382) | 0 | 0 | 0 | (1, 1, 1) |
| (206,195) | 40 | 0.117647059 | 0.470588235 | (0.409522945, 1, 0.721670289) |
| (247,168) | 85 | 0.25 | 1 | (0.15, 1, 0.5) |
| (1014,115) | 170 | 0.50 | 2 | (0.0225, 1, 0.25) |
| (0,0) | 255 | 0.75 | 3 | (0.003375, 1, 0.125) |

指数大于 1 等价于 G>85，BIN 中有 1,163,669 个这样的纹素，占整张厚度图 55.49%。这是全图纹素分布，球面可见覆盖与采样由 UV、视点和过滤决定。右玻璃 accessor 14 的顶点 60 实读 UV≈(0.9999999404,0.9369347692)，按 REPEAT 的代表性最近纹素为 (2047,959)，实测 G=255，因此高厚度值确实落在玻璃 UV 的访问范围内。运行时仍按 sampler 过滤。

当前只取 factor 时，右球在单位缩放下的厚度恒为 0.75。当前再钳位指数后，所有参与折射的右球片元得到 `A=(0.15,1,0.5)`。单修厚度纹理而保留钳位，G>85 仍一律停在同一颜色。单修指数而不读 G，右球恒为 `A=(0.003375,1,0.125)`，G=0 区也保留错误位移。两处改动分别控制路径和随路径增长的吸收。

### 4.4 公式 → 裸数据与独立核验

| 反推 | GLB 中的对应证据 |
| --- | --- |
| `G=round(255*d*ln(A_R)/(thicknessFactor*ln(c_R)))`，B 可独立反算 | 从上表未舍入的红、蓝透过率反解，均恢复 `0/40/85/170/255`。G 通道的透过率恒为 1，由线性 `c_G=1` 导致，厚度仍取图像的 G。 |
| 把 `x=d,2d,3d` 代入厚度公式，应得到 `G=85/170/255`，对应 `A(d)=c`、`A(2d)=c²`、`A(3d)=c³` | 三个 G 值均在 BIN 中实测存在。五个样本用 `pow(c,x/d)` 与 O4 的 `exp(-σ*x)` 分别计算，最大绝对差为 `1.11e−16`。 |
| 应能从厚度与入射方向预测相机采样偏移 | G=170 且入射角 60° 时，单位方向在 `N=(0,0,1)` 下为约 `(-0.577350,0,-0.816497)`，右球出口偏移 `(-0.288675,0,-0.408248)`。左球无 volume，偏移为零。右球从偏移长度反解 G 仍为 170。 |
| 射线路径会随模型缩放变化 | GLB 原始模型列长均为 1。作为单变量验收，用同一 G=170 和入射方向把世界 X scale 改为 2，按 O3 近似得 ray≈`(-0.577350,0,-0.408248)`、x≈0.707107、`A≈(0.004673413,1,0.140785716)`。该缩放值为测试输入。 |
| 颜色来源应能回到不同材质槽 | 玻璃无 baseColor 图或非白因子。相同 emissive 的牌标及共用金边可独立核对。绿色偏向来自右球 volume 的衰减色与路径，不能用截图的 sRGB 像素值直接反演厚度，因为截图还包含背景、镜面 Fresnel、发光和色调映射。 |

### 4.5 可复跑取证

从仓库根运行。脚本用已安装的 `jpeg-js` 读取内嵌厚度图，走两条等价公式，分别从红和蓝反解纹素。样本在 §4.3 对应表中可逐项复核。

```powershell
@'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const jpeg = require('jpeg-js');
const file = 'public/models/gltf/base/extensions/CompareVolume/CompareVolume.glb';
const glb = fs.readFileSync(file);
assert.equal(glb.toString('ascii', 0, 4), 'glTF');
assert.equal(glb.readUInt32LE(4), 2);
assert.equal(glb.readUInt32LE(8), glb.length);
assert.equal(glb.toString('ascii', 16, 20), 'JSON');
const jsonEnd = 20 + glb.readUInt32LE(12);
const json = JSON.parse(glb.toString('utf8', 20, jsonEnd));
assert.equal(glb.readUInt32LE(jsonEnd + 4), 0x004e4942);
const bin = glb.subarray(jsonEnd + 8);
assert.equal(bin.length, glb.readUInt32LE(jsonEnd));
assert.equal(bin.length, json.buffers[0].byteLength);
console.log(crypto.createHash('sha256').update(glb).digest('hex'), [glb.length, jsonEnd - 20, bin.length]);
function view(index) {
    const { byteOffset = 0, byteLength } = json.bufferViews[index];
    return bin.subarray(byteOffset, byteOffset + byteLength);
}
for (let index = 4; index < 12; index++) assert(view(index).equals(view(index + 8)));

const left = json.materials[1];
const right = json.materials[3];
assert.deepEqual(left.pbrMetallicRoughness, right.pbrMetallicRoughness);
assert.deepEqual(left.emissiveFactor, right.emissiveFactor);
assert.deepEqual(left.emissiveTexture, right.emissiveTexture);
assert.deepEqual(left.extensions.KHR_materials_transmission, right.extensions.KHR_materials_transmission);
assert.equal(left.extensions.KHR_materials_volume, undefined);
const { thicknessFactor: h, thicknessTexture, attenuationDistance: d, attenuationColor: c } =
    right.extensions.KHR_materials_volume;
const source = json.textures[thicknessTexture.index].source;
const image = jpeg.decode(view(json.images[source].bufferView));
const histogram = new Uint32Array(256);
for (let i = 1; i < image.data.length; i += 4) histogram[image.data[i]]++;
console.log({ pixels: image.width * image.height, g0: histogram[0], g85: histogram[85],
    g255: histogram[255], greaterThan85: histogram.slice(86).reduce((a, b) => a + b, 0) });

let maxError = 0;
for (const [x, y] of [[96, 382], [206, 195], [247, 168], [1014, 115], [0, 0]]) {
    const g = image.data[4 * (y * image.width + x) + 1];
    const distance = h * g / 255;
    const a = c.map(channel => channel ** (distance / d));
    const b = c.map(channel => Math.exp(Math.log(channel) / d * distance));
    for (const channel of [0, 2]) {
        const recovered = 255 * d * Math.log(a[channel]) / (h * Math.log(c[channel]));
        assert(Math.abs(recovered - g) < 1e-10);
    }
    maxError = Math.max(maxError, ...a.map((v, channel) => Math.abs(v - b[channel])));
    console.log({ x, y, g, distance, ratio: distance / d, a });
}
assert(maxError < 1e-14);
console.log({ maxError });

const scale = json.nodes[3].matrix;
const modelScale = [0, 4, 8].map(i => Math.hypot(...scale.slice(i, i + 3)));
assert.deepEqual(modelScale, [1, 1, 1]);
const ior = right.extensions.KHR_materials_ior?.ior ?? 1.5;
const g = image.data[4 * (115 * image.width + 1014) + 1];
const sinTheta = Math.sin(Math.PI / 3) / ior;
const direction = [-sinTheta, 0, -Math.sqrt(1 - sinTheta ** 2)];
const ray = direction.map((component, i) => component * h * g / 255 * modelScale[i]);
assert.equal(Math.round(255 * Math.hypot(...ray) / h), g);
console.log({ ior, modelScale, g, ray });
'@ | node
```

## 5. 数据契约与执行

| 层 | 落点 |
| --- | --- |
| handler 与 parser | 复用 `ext.volume` bit 26、现有互斥和诊断。保留合法范围与缺省处理。厚度纹理转换为 `I_GltfTextureRef` 的单 G 线性语义，使用 `parseTextureRef` 与 `trackTextureFeatures`。验证纹理引用、UV override、生效 sampler，非法或缺图使用中性乘子。 |
| GPU 材质 | 复用 `volume @192` 和 `volumeColor @208`。拟在现有 768 B 后追加厚度纹理的两个 UV vec4（768、784，合计 800 B），保持旧字段偏移。纹理格式 `rgba8unorm`。在实际有效材质的扩展槽中追加 `volumeThickness`，声明、布局、绑定三处共用现有动态映射。 |
| GPU 约束 | thickness 实际绑定时，使用一组新增 sampler/texture，缺席由现有按需机制移除。P-08 复用系统与 IBL 组。需用实际布局验证组合临界值，覆盖加这一槽由 15 到 16 的情况，并检查多纹理组合超过 16 的现有设备限制。超过上限时识别所需绑定与设备上限，记录可支持范围，避免静默丢失厚度数据。独立颜色与深度通路按 P-06 验证。 |

1. 按《WGSL 编码硬性流程》第 3 步确认 §2–§3，重点为前表面处理和实时出射近似。确认后按仓库约定读取 shader 注册、WGSL 编写和 TS 命名指引。
2. 建立回归判据后接通纹理和 uniform，再修改衰减与材质门控。覆盖缺席图、G=0/85/170/255、非线性通道误读、距离缺省、c=0/1、无透射、兼容态、`doubleSided` 与镜像变换。对 `x=d,2d,3d` 分别断言；用同一输入比较正厚度和薄面位置、非等比缩放及浅色区域。确认发光和表面反射独立于体积吸收。按 §4 数值进行 WebGPU 读回，先复现旧钳位和固定厚度，再验证修复。
3. 更新 `examples/gltfPbr/extensions/ext_volume.html` 对应示例配置，以 GLB 内置 Checker 验证两个球、金边及牌标。单变量检查相机运动、体积厚度和吸收范围，临时实验按项目纪律回退。 [调试纪律](../备忘录-glTF规则化与调试纪律.md)
4. 编码后先跑 `npm run test:browser` 和已有真实 GPU e2e，关注 P-07 IOR 及 P-06 相关场景。用户逐项人工复核示例后，方可创建对应 e2e 用例并生成局部 GPU 基线，新增用例后运行 `npm run e2e-index`。最终以 `npm run ci` 全绿收口。 [AGENTS.md](../../../../../AGENTS.md)

- [x] 核对 O2/O3/O4，完成原理、完整数据流、逐块对照及差异理由。
- [x] 解析 CompareVolume.glb 的 JSON、BIN 和厚度图，完成正向代入与逆向反查。
- [x] 用户要求按 P-08 实施。
- [x] 编码后浏览器回归及现有真实 GPU e2e 通过。
- [x] 用户指定将当前 CompareVolume 示例转为 e2e 用例。

## 6. 实施与验证记录

- 厚度图走线性 G、各自的 UV 变换和按需纹理槽。材质 uniform 保留原字段偏移，新布局为 800 B。加载时区分线性与 sRGB 的图片解码和 GPU 缓存，同一图用于 baseColor 和数据贴图时按各自格式取样。实测同一张图创建两个 GPU 格式，同格式请求命中缓存。
- 用 `length(ray)` 对直接灯及快照透射施加 Beer–Lambert 衰减，移除旧的指数上限 1 和未透射分支的全局吸收。零路径、+∞ 哨兵和 c=0/1 有显式保护。极大指数只在其进一步增大已无法改变 f32 通道结果的范围内饱和。
- 体积透射 draw 允许两种绕序进入 FS，再用实例世界矩阵的取向和 `front_facing` 保留体积前表面。这样同一 draw 中的镜像实例也能处理。浏览器回归覆盖 forward/MSAA、G=0/85/170/255、镜像实例以及合计 16 个采样纹理和采样器的布局。更大的组合仍受设备每阶段上限约束，超限时报告材质、所需数量和设备上限。
- 示例采用 GLB 内置 Checker、白色清屏和窄屏方形画布。AMD RDNA2 真 GPU 场景检查确认横屏和竖屏均完整显示两个球、金边和发光标记，右球呈现厚度衰减，视口变化后快照重建且相机可旋转。资源请求只使用 GLB 和 IBL 资源，浏览器无校验报错。 [CompareVolume 示例](../../../../../examples/gltfPbr/extensions/ext_volume.html)
- 依据用户指令新增 P-08 e2e。页面结构、全视口画布和线性白色清屏 `[8,8,8,1]` 与同目录 gltfPbr 扩展用例一致。透射背景使用 GLB 内置棋盘。索引已刷新，600×600 基线由真实 GPU 局部重建。 [e2e 用例](../../../../../e2e-cases/gltfPbr/ext_volume.html) · [GPU 基线](../../../../../tests/e2e/baseline/examples.spec.ts-snapshots/gltfPbr-ext-volume.png)
- `npm run ci` 全绿，258 项单测、106 项浏览器测试和 100 项 GPU e2e 通过，包含现有 IOR 和新增 Volume 基线。
