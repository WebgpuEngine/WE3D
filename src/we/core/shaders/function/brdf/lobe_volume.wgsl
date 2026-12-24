// lobe_volume.wgsl · S2-D3 · KHR_materials_volume
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// Beer–Lambert attenuation uses the world-space path length (O2 KHR_materials_volume).

fn gltfPbrVolumeAttenuation(
    pathLength : f32,
    attenuationDistance : f32,
    attenuationColor : vec3f) -> vec3f
{
    if (pathLength <= 0.0 || attenuationDistance <= 0.0) {
        return vec3f(1.0);
    }
    // At 2^31 even the largest f32 color below 1 underflows to zero.
    let ratio = pathLength / max(attenuationDistance, pathLength / 2147483648.0);
    let color = clamp(attenuationColor, vec3f(0.0), vec3f(1.0));
    let zero = color == vec3f(0.0);
    let positive = select(color, vec3f(1.0), zero);
    return select(pow(positive, vec3f(ratio)), vec3f(0.0), zero);
}
