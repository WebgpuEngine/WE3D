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

// 由几何法线与采样 UV 构造切线基，再按 anisotropyTexture 的 RG 方向旋转。
fn gltfPbrAnisotropyFrame(
    geometricNormal : vec3f,
    worldPosition : vec3f,
    uv : vec2f,
    vertexTangent : vec4f,
    direction : vec2f,
    rotation : f32) -> mat3x3f
{
    var tbn = getTBN_ForNormalMap(geometricNormal, worldPosition, uv);
    let rawT = vertexTangent.xyz;
    if (dot(rawT, rawT) > 0.25) {
        let t0 = normalize(rawT - geometricNormal * dot(geometricNormal, rawT));
        let handedness = select(1.0, -1.0, vertexTangent.w < 0.0);
        tbn = mat3x3f(t0, normalize(cross(geometricNormal, t0)) * handedness, geometricNormal);
    }
    let dir = gltfPbrRotateAnisotropyDirection(direction, rotation);
    var t = tbn[0] * dir.x + tbn[1] * dir.y;
    if (dot(t, t) < 0.0001) {
        t = tbn[0];
    }
    // 切线基固定在几何法线切平面，避免法线贴图的环纹扰动把各向异性方向卷成同心纹。
    t = normalize(t - geometricNormal * dot(geometricNormal, t));
    return mat3x3f(t, normalize(cross(geometricNormal, t)), geometricNormal);
}
