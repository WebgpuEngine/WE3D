// lobe_anisotropy.wgsl · S2-D2 · KHR_materials_anisotropy
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_anisotropy — α_t = mix(α, 1, strength²)，α_b = α；
//           方向按 RG×2−1 后 rotation 旋转；需要 NORMAL/TANGENT 或 base normal texture。

fn gltfPbrAnisotropicD(
    normal : vec3f,
    tangent : vec3f,
    bitangent : vec3f,
    halfVector : vec3f,
    alphaT : f32,
    alphaB : f32) -> f32
{
    let tDotH = dot(tangent, halfVector) / max(alphaT, 0.0001);
    let bDotH = dot(bitangent, halfVector) / max(alphaB, 0.0001);
    let nDotH = max(dot(normal, halfVector), 0.0);
    let denom = tDotH * tDotH + bDotH * bDotH + nDotH * nDotH;
    return 1.0 / max(3.14159265 * alphaT * alphaB * denom * denom, 0.0001);
}

fn gltfPbrAnisotropicAlphas(roughness : f32, strength : f32) -> vec2f {
    let alpha = max(roughness * roughness, 0.0001);
    let alphaT = mix(alpha, 1.0, strength * strength);
    return vec2f(alphaT, alpha);
}

fn gltfPbrRotateAnisotropyDirection(direction : vec2f, rotation : f32) -> vec2f {
    let c = cos(rotation);
    let s = sin(rotation);
    return vec2f(c * direction.x - s * direction.y, s * direction.x + c * direction.y);
}
