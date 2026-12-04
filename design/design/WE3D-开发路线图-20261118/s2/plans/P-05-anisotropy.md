# P-05 · KHR_materials_anisotropy 实现方案

> 状态：**待从头实现**（2026-12-04 起）。历史实验与视觉复核记录已归档至 `../_archive/`，不作为实现依据。
> 依赖顺序：见 `../S2-工作方案.md` §S2-D「8 项扩展实现顺序」。

## 1. 扩展定义与官方依据

- 规范：`https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_anisotropy/README.md`
- 官方参考实现：`d:\tools\tom\gltf\glTF-Sample-Renderer\glTF-Sample-Renderer-1.1.0\source\Renderer\shaders\`（对应 GLSL 文件与函数）
- 官方对照资产：`public/models/gltf/base/extensions/CompareAnisotropy/` + 官方截图 `screenshot_Large.jpg`

## 2. 原理与数据流（编码前必填）

各向异性切线方向与强度，沿切线拉伸高光

| 项 | 内容 |
| --- | --- |
| 输入字段 | |
| 数学公式 | |
| 坐标系 / 单位 | |
| 采样点与权重 | |
| 退化保护 | |
| 输出如何进入后续链路 | |

## 3. GLSL → WGSL 逐行对照（编码前必填）

官方入口：materials/shaders: getAnisotropyInfo / getIBLRadianceAnisotropy

| 官方 GLSL | 拟写 WGSL | 偏离说明 |
| --- | --- | --- |
| | | |

## 4. 数据契约

- handler：`gltfExtensionHandlers.ts` 注册，feature id / dependencies
- description 字段 / uniform 槽位：
- feature 位与门控：

## 5. 实现步骤

1. 原理与对照表经用户确认
2. handler + parser 数据契约
3. lobe WGSL + uniform 写入
4. examples 人工验证 → e2e 同步 → 局部基线

## 6. 验收标准

- 官方对照模型与截图一致（用户人工确认）
- `test:browser` 通过；`npm run ci` 全绿（提交时）
- 不影响其他扩展用例

## 7. 依赖 / 风险

- 依赖：硬依赖 C-01 IBL + 核心几何（NORMAL/TANGENT 或 normalTexture）；与 specular/ior 独立（feature 位独立）
- 被依赖：被无；渲染层序在 base 之上
