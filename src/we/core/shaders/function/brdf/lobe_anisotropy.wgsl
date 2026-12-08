// lobe_anisotropy.wgsl · S2-D2 · KHR_materials_anisotropy
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_anisotropy — α_t = mix(α, 1, strength²)，α_b = α；
//           方向按 RG×2−1 后 rotation 旋转；需要 NORMAL/TANGENT 或 base normal texture。
//
// 以下为 P-05 旧实现，已注释保留供溯源（不可作为执行代码）：
// fn gltfPbrAnisotropicD(
//     normal : vec3f,
//     tangent : vec3f,
//     bitangent : vec3f,
//     halfVector : vec3f,
//     alphaT : f32,
//     alphaB : f32) -> f32
// {
//     let tDotH = dot(tangent, halfVector) / max(alphaT, 0.0001);
//     let bDotH = dot(bitangent, halfVector) / max(alphaB, 0.0001);
//     let nDotH = max(dot(normal, halfVector), 0.0);
//     let denom = tDotH * tDotH + bDotH * bDotH + nDotH * nDotH;
//     return 1.0 / max(3.14159265 * alphaT * alphaB * denom * denom, 0.0001);
// }
//
// fn gltfPbrAnisotropicAlphas(roughness : f32, strength : f32) -> vec2f {
//     let alpha = max(roughness * roughness, 0.0001);
//     let alphaT = mix(alpha, 1.0, strength * strength);
//     return vec2f(alphaT, alpha);
// }
//
// fn gltfPbrRotateAnisotropyDirection(direction : vec2f, rotation : f32) -> vec2f {
//     let c = cos(rotation);
//     let s = sin(rotation);
//     return vec2f(c * direction.x - s * direction.y, s * direction.x + c * direction.y);
// }
//
// // 由几何法线与同频 UV 导数构造切线基，再按 anisotropyTexture 的 RG 方向旋转。
// // 对齐 O3 glTF-Sample-Renderer 1.1.0 material_info.glsl:getNormalInfo() 的 t_ 公式；
// // 退化时与 TBN.wgsl:getTBN_ForNormalMapSafe 同构地连续混合世界轴，
// // 避免旧实现 X→Z 硬阈值在球面极点与端面（N≈±X）形成扭曲与 X 形交叉纹。
// fn gltfPbrAnisotropyFrame(
//     geometricNormal : vec3f,
//     worldPosition : vec3f,
//     uv : vec2f,
//     vertexTangent : vec4f,
//     direction : vec2f,
//     rotation : f32) -> mat3x3f
// {
//     let N = normalize(geometricNormal);
//
//     // dpdx/dpdy 必须在 uniform control flow 内先算完（调用点受 uniform feature 位门控）。
//     let Q1 = dpdx(worldPosition);
//     let Q2 = dpdy(worldPosition);
//     let st1 = dpdx(uv);
//     let st2 = dpdy(uv);
//     let f = st1.x * st2.y - st2.x * st1.y;
//
//     // O3: t_ = (uv_dy.t·dFdx(P) − uv_dx.t·dFdy(P)) / det；
//     // 乘 f 而非除 f 只差符号，由 handedness 吸收（与 TBN.wgsl 一致）。
//     var baseTangent = f * (Q1 * st2.y - Q2 * st1.y);
//
//     // WebGPU V 轴与 WebGL 相反：无顶点 TANGENT 时由 UV 行列式定手性；
//     // 有顶点 TANGENT 时用 glTF 规范 w 分量。
//     var handedness = select(1.0, -1.0, f < 0.0);
//     if (dot(vertexTangent.xyz, vertexTangent.xyz) > 1e-8) {
//         handedness = select(1.0, -1.0, vertexTangent.w < 0.0);
//     }
//
//     if (abs(f) < 1e-8 || dot(baseTangent, baseTangent) < 1e-8) {
//         // 顶点 TANGENT 投影优先；缺席时 Y/X 世界轴按投影长度 smoothstep 连续混合，
//         // 消除固定轴硬切换在极点 / 端面形成的圆斑与交叉纹。
//         let vertexProj = vertexTangent.xyz - N * dot(N, vertexTangent.xyz);
//         let yProj = vec3f(0.0, 1.0, 0.0) - N * N.y;
//         let xProj = vec3f(1.0, 0.0, 0.0) - N * N.x;
//         let wY = dot(yProj, yProj);
//         let wX = dot(xProj, xProj);
//         let mixY = smoothstep(0.0, 1.0, wY / max(wX + wY, 1e-6));
//         baseTangent = select(mix(xProj, yProj, mixY), vertexProj,
//             dot(vertexProj, vertexProj) > 1e-8);
//     }
//     baseTangent = normalize(baseTangent - N * dot(N, baseTangent));
//
//     let dir = gltfPbrRotateAnisotropyDirection(direction, rotation);
//     var tangent = baseTangent * dir.x + cross(N, baseTangent) * dir.y * handedness;
//     if (dot(tangent, tangent) < 1e-8) {
//         tangent = baseTangent;
//     }
//     // 切线基固定在几何法线切平面，避免法线贴图的环纹扰动把各向异性方向卷成同心纹。
//     tangent = normalize(tangent - N * dot(N, tangent));
//     return mat3x3f(tangent, normalize(cross(N, tangent)) * handedness, N);
// }

// ============================================================
// P-05 全新实现（2026-12-08）：逐行对齐 O3 glTF-Sample-Renderer 1.1.0
// material_info.glsl:getAnisotropyInfo / getNormalInfo、brdf.glsl、ibl.glsl。
// 不做 D-4（O2 非规范性建议的 IBL 末尾 mix）。
// ============================================================

// O3 brdf.glsl:171-177 D_GGX_anisotropic
fn gltfPbrAnisoD(
    nDotH : f32,
    tDotH : f32,
    bDotH : f32,
    alphaT : f32,
    alphaB : f32) -> f32
{
    let a2 = alphaT * alphaB;
    let f = vec3f(alphaB * tDotH, alphaT * bDotH, a2 * nDotH);
    let w2 = a2 / max(dot(f, f), 1e-8);
    return a2 * w2 * w2 / 3.14159265;
}

// O3 brdf.glsl:181-187 V_GGX_anisotropic（D-3）
fn gltfPbrAnisoV(
    nDotL : f32,
    nDotV : f32,
    bDotV : f32,
    tDotV : f32,
    tDotL : f32,
    bDotL : f32,
    alphaT : f32,
    alphaB : f32) -> f32
{
    let ggxV = nDotL * length(vec3f(alphaT * tDotV, alphaB * bDotV, nDotV));
    let ggxL = nDotV * length(vec3f(alphaT * tDotL, alphaB * bDotL, nDotL));
    return clamp(0.5 / max(ggxV + ggxL, 1e-8), 0.0, 1.0);
}

// O3 brdf.glsl:189-203：α = roughness²，α_t = mix(α,1,S²)，α_b = clamp(α,0.001,1)
fn gltfPbrAnisoAlphas(perceptualRoughness : f32, strength : f32) -> vec2f {
    let alphaRoughness = perceptualRoughness * perceptualRoughness;
    let alphaT = mix(alphaRoughness, 1.0, strength * strength);
    let alphaB = clamp(alphaRoughness, 0.001, 1.0);
    return vec2f(alphaT, alphaB);
}

// O3 material_info.glsl:410-419：方向解码后的逆时针旋转
fn gltfPbrAnisoDirection(direction : vec2f, rotation : f32) -> vec2f {
    let c = cos(rotation);
    let s = sin(rotation);
    return vec2f(c * direction.x - s * direction.y, s * direction.x + c * direction.y);
}

// 基于 O3 glTF-Sample-Renderer 1.1.0，保留官方主体：顶点 TANGENT 优先、
// 背面翻转切平面基、mat3(t,b,n)*dir 得 Ta、Ba = cross(ng,Ta)。
// 有意偏离：去掉 O3 的 length(st)<=1e-2 绝对阈值分量替换——该阈值在本项目
// scale=[6,2] UV 与常用视距内触发，导致近距离方向翻转（竖↔横）与离散跳变。
// 改用 sign(det)*rawT 定向（等价 O3 的 rawT/det 归一化方向，无距离相关跳变）。
// n 为法线贴图扰动后的着色法线（由调用方传入），ng 为几何法线。
fn gltfPbrAnisoFrame(
    shadingNormal : vec3f,
    geometricNormal : vec3f,
    worldPosition : vec3f,
    normalUv : vec2f,
    vertexTangent : vec4f,
    direction : vec2f,
    rotation : f32,
    frontFacing : bool) -> mat3x3f
{
    let n = normalize(shadingNormal);
    var ng = normalize(geometricNormal);

    let st1 = dpdx(normalUv);
    let st2 = dpdy(normalUv);
    let q1 = dpdx(worldPosition);
    let q2 = dpdy(worldPosition);
    let det = st1.x * st2.y - st2.x * st1.y;
    let rawT = st2.y * q1 - st1.y * q2;

    var t : vec3f;
    var b : vec3f;
    if (dot(vertexTangent.xyz, vertexTangent.xyz) > 1e-8) {
        // O3 HAS_TANGENT_VEC4：直接用顶点 TBN；bitangent 手性由 w 决定
        t = normalize(vertexTangent.xyz);
        b = normalize(cross(ng, t) * select(1.0, -1.0, vertexTangent.w < 0.0));
    } else {
        // 无 TANGENT：sign(det)*rawT 等价 O3 的 rawT/det 归一化方向，幅值不塌缩
        t = select(rawT, -rawT, det < 0.0);
        t = normalize(t - ng * dot(ng, t));
        b = cross(ng, t);
    }

    // O3 背面翻转整个切平面基
    if (!frontFacing) {
        t = -t;
        b = -b;
        ng = -ng;
    }

    let dir = gltfPbrAnisoDirection(direction, rotation);
    let ta = mat3x3f(t, b, n) * normalize(vec3f(dir, 0.0));
    let ba = cross(ng, ta);
    return mat3x3f(ta, ba, n);
}

// O3 ibl.glsl:125-144：bentNormal 单次 PMREM 采样准备（不含 D-4 的末尾 mix）
fn gltfPbrAnisoIblBentNormal(
    shadingNormal : vec3f,
    viewDir : vec3f,
    roughness : f32,
    strength : f32,
    anisotropicB : vec3f) -> vec3f
{
    let anisotropicTangent = cross(anisotropicB, viewDir);
    let anisotropicNormal = cross(anisotropicTangent, anisotropicB);
    let bendFactor = 1.0 - strength * (1.0 - roughness);
    let bendFactor2 = bendFactor * bendFactor;
    return normalize(mix(anisotropicNormal, shadingNormal, bendFactor2 * bendFactor2));
}
