# S2 · Khronos 参考模型资产登记（0-B）

> 按需下载纪律：仅登记 E3 官方视觉核对实际使用的模型；禁止预先整库 clone `glTF-Sample-Assets`。
> 下载时间：2026-12-02。来源：KhronosGroup/glTF-Sample-Assets `main` 分支。
> 目录约定：`public/models/gltf/base/extensions/<Model>/`，每模型含 `<Model>.glb`、`README.md`、`LICENSE.md`、`screenshot/screenshot_Large.jpg`。

## 许可证

全部 8 个模型 README/Legal 段标注：模型内容 **CC0 1.0 Universal**（`https://creativecommons.org/publicdomain/zero/1.0/legalcode`）；Khronos 商标/Logo 为 LegalMark（不可再分发商标权，本项目不内嵌 logo）。逐模型 `LICENSE.md` 已随资产入库。

## 8 项批 B 扩展参考模型

| 扩展 | 模型（O5） | GLB 大小 | 来源 URL | 相机 / 光照配置来源 |
| --- | --- | --- | --- | --- |
| `KHR_materials_specular` | `CompareSpecular` | 1375 KB | `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CompareSpecular/glTF-Binary/CompareSpecular.glb` | 模型内嵌 glTF camera；截图由 Babylon.js Sandbox 生成（见 README Screenshot 段）。WE3D 侧 E3 采用固定相机/光照（`ext_helper.ts`），差异归因见 `official-reference-check.md` |
| `KHR_materials_ior` | `CompareIor` | 208 KB | `.../Models/CompareIor/glTF-Binary/CompareIor.glb` | 同上 |
| `KHR_materials_clearcoat` | `CompareClearcoat` | 189 KB | `.../Models/CompareClearcoat/glTF-Binary/CompareClearcoat.glb` | 同上 |
| `KHR_materials_sheen` | `CompareSheen` | 863 KB | `.../Models/CompareSheen/glTF-Binary/CompareSheen.glb` | 同上 |
| `KHR_materials_iridescence` | `CompareIridescence` | 210 KB | `.../Models/CompareIridescence/glTF-Binary/CompareIridescence.glb` | 同上 |
| `KHR_materials_anisotropy` | `CompareAnisotropy` | 1060 KB | `.../Models/CompareAnisotropy/glTF-Binary/CompareAnisotropy.glb` | 同上 |
| `KHR_materials_transmission` | `CompareTransmission` | 349 KB | `.../Models/CompareTransmission/glTF-Binary/CompareTransmission.glb` | 同上 |
| `KHR_materials_volume` | `CompareVolume` | 390 KB | `.../Models/CompareVolume/glTF-Binary/CompareVolume.glb` | 同上 |

> 所有模型均 < 2 MB，符合 Q3 拍板约束。大体积替代模型（`AnisotropyBarnLamp`、`SheenChair`、`IridescenceLamp`、`TransmissionTest`、`AttenuationTest` 等）本次未下载，按 0-B 大体积本地 only 规则处理。
> 官方截图 `screenshot/screenshot_Large.jpg` 随模型下载，供 E3 人工视觉比对；不作为严格 GPU 基线（严格基线由 WE3D 自产 GPU 硬件版生成，见 `tests/e2e/baseline/`）。
