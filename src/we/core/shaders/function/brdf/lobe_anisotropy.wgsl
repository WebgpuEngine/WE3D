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
    let N = normalize(geometricNormal);
    let rawT = vertexTangent.xyz;
    var baseTangent = rawT - N * dot(N, rawT);
    var handedness = select(1.0, -1.0, vertexTangent.w < 0.0);
    if (dot(baseTangent, baseTangent) < 1e-6) {
        // 无顶点 TANGENT 时不用屏幕空间 UV 导数：球顶处 dpdx/dpdy 退化会 normalize(0)。
        // 也不能用 cross(Y,N)：那是球面经度方向，各向异性高光沿它拉伸会绕球形成弧/环。
        // 用固定世界轴投影，高光被拉成直带，且在该轴退化时切到另一轴。
        baseTangent = vec3f(1.0, 0.0, 0.0) - N * N.x;
        if (dot(baseTangent, baseTangent) < 1e-6) {
            baseTangent = vec3f(0.0, 0.0, 1.0) - N * N.z;
        }
        handedness = 1.0;
    }
    baseTangent = normalize(baseTangent);
    let dir = gltfPbrRotateAnisotropyDirection(direction, rotation);
    var tangent = baseTangent * dir.x + cross(N, baseTangent) * dir.y * handedness;
    if (dot(tangent, tangent) < 1e-6) {
        tangent = baseTangent;
    }
    // 切线基固定在几何法线切平面，避免法线贴图的环纹扰动把各向异性方向卷成同心纹。
    tangent = normalize(tangent - N * dot(N, tangent));
    return mat3x3f(tangent, normalize(cross(N, tangent)) * handedness, N);
}
