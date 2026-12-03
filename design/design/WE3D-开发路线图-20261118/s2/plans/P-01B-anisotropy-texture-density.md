# P-01B · 各向异性横纹细致度 / UV 缩放立项

> 来源：`P-01A-anisotropy-stripes.md` 方向修正后的遗留问题：当前横向条纹方向正确，但明显比官方 / Babylon 截图粗。
> 状态：**待立项实施**；本文件只定问题边界、实验矩阵与验收口径，不改当前 `normalUvMode=15` 横向方案。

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

结论：

- **球面 grooved 法线确有 UV 缩放系数 `[6,2]`**；当前为得到正确方向而绕过它，所以纹理环向只铺一次，条纹偏粗。
- **截面（端面圆面）不存在单独的缩放系数**：端面与球面共用同一材质与纹理引用。
  - grooved 端面随材质带 `[6,2]`；
  - spiral 端面法线 image0 无 transform，anisotropyTexture image4 也无 transform。
- 因此端面放射纹的密度不应靠新增截面专用 scale 解决；若要调端面，只能改共享材质 / 纹理采样路径，且必须单独回归。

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
- S2 全部收口前不跑完整 CI；收口 / 提交时按新约定跑完整门禁。

## 6. 验收标准

- 侧面横纹密度接近官方 / Babylon 截图，不再呈粗波浪带；
- 端面 grooved 同心环、spiral 放射纹保持可辨，且与球面新增细节互不破坏；
- 球顶圆形区域不复现；
- 高光圈、硬分界线不复现；
- 不通过整体提亮 / 降暗或改 IBL 强度掩盖纹理问题。
