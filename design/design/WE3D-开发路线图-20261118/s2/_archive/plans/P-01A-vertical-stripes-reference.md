# P-01A · 竖条纹实验代码（暂存参考）

> 该版本曾让两个球体非截面区域满布**竖向**条纹，但方向不符合需求。
> 代码已从生产源码回退，本文仅作为参考，不作为当前实现。

## 1. 材质描述开关

`src/we/model/gltf/gltfMaterialTypes.ts`：

```ts
normalTexture: I_GltfTextureRef | null;
/** P-01A：Babylon 对照资产法线纹理为转置 UV，开启后采样前交换 U/V。 */
normalUvSwizzle?: boolean;
occlusionTexture: I_GltfTextureRef | null;
```

## 2. uniform 承载开关

`src/we/core/material/gltfPbr/GltfPBRMaterial.ts`：

```ts
views.anisotropy[2] = anisotropyBlock?.anisotropyTexture ? 1 : 0;
// w=1 表示法线纹理采样前交换 U/V（Babylon 对照资产的转置法线纹理）。
views.anisotropy[3] = description.normalUvSwizzle ? 1 : 0;
```

`gltfPBR.fs.wgsl` 结构体注释：

```wgsl
anisotropy : vec4f, // x=strength, y=rotation(弧度), z=anisotropyTexture 启用, w=normalUvSwizzle
```

## 3. shader 采样 + TBN 同步转置

`gltfPBR.fs.wgsl` 法线贴图分支：

```wgsl
let uvT0 = gltfPbrTransformUv(
    gltfPbrSelectUv(uv, uv1, pbr.uvNormalExtra.z),
    pbr.uvNormal, pbr.uvNormalExtra);
let uvT = select(uvT0, vec2f(1.0 - uvT0.y, uvT0.x), pbr.anisotropy.w > 0.5);
let mapNormal = textureSample(u_texture_normal, u_sampler_normal, uvT).rgb * 2.0 - vec3f(1.0);
let scale = pbr.uvNormalExtra.w;
let tbnFallback = getTBN_ForNormalMapSafe(normal, fsInput.worldPosition, uvT, fsInput.tangent.xyz);
let tbn = getTBN_FromVertexTangent(normal, fsInput.tangent, tbnFallback[0]);
normal = normalize(tbn * normalize(vec3f(mapNormal.xy * scale, mapNormal.z)));
```

关键点：采样 UV 与 TBN 导数 UV 必须**同时**转置，否则条纹不会覆盖整个球面。

## 4. 示例 / e2e 开启开关

`examples/gltfPbr/extensions/ext_anisotropy.ts` 与 `e2e-cases/gltfPbr/ext_anisotropy.ts` 在模型加载后：

```ts
for (const material of window.gltf.modelRes.material.values()) {
    const description = material.inputValues?.description;
    if (!description?.normalTexture) continue;
    description.normalUvSwizzle = true;
    material.writeUniformBuffer();
}
```

## 5. 实验结论

- 两球非截面区域确实满布条纹。
- 条纹方向为竖向，不符合「横向条纹」要求。
- 仅覆盖部分球体的现象消失，但方向错误。
- 该方案已回退；若后续需要「整面纹理」而非「横向纹理」，可参考此版本。
