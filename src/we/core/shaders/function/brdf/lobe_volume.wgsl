// lobe_volume.wgsl · S2-D3 · KHR_materials_volume
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_volume — Beer-Lambert：衰减 = attenuationColor^(thickness / attenuationDistance)；
//           attenuationDistance = null/+∞ 表示无衰减；thickness=0 时体积层关闭。
// 非零 thickness 时 doubleSided 对体积边界无效（调用方按 feature 位与厚度决策）。

fn gltfPbrVolumeAttenuation(
    thickness : f32,
    attenuationDistance : f32,
    attenuationColor : vec3f) -> vec3f
{
    if (thickness <= 0.0 || attenuationDistance <= 0.0) {
        return vec3f(1.0);
    }
    let t = clamp(thickness / attenuationDistance, 0.0, 1.0);
    return pow(clamp(attenuationColor, vec3f(0.0), vec3f(1.0)), vec3f(t));
}
