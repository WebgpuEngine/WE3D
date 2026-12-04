// lobe_clearcoat.wgsl · S2-D2 · KHR_materials_clearcoat / P-02 ior 联动
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_clearcoat — 独立 GGX 层，叠加在 base + sheen 之上；
//           O3/O4 material_info.glsl:378/332 clearcoatF0 由 info.ior 推导（非固定 0.04），
//           compat(ior=0) → F0=1；clearcoatFactor=0 时整层关闭（调用方按 feature 位门控）。

fn gltfPbrClearcoatBRDF(
    normal : vec3f,
    wo : vec3f,
    wi : vec3f,
    clearcoatRoughness : f32,
    clearcoatF0 : f32) -> f32
{
    let halfVector = normalize(wi + wo);
    let NdotL = max(dot(normal, wi), 0.0);
    let NdotV = max(dot(normal, wo), 0.0);
    let VdotH = max(dot(wo, halfVector), 0.0);
    let D = DistributionGGX(normal, halfVector, clearcoatRoughness);
    let G = geometrySmithHeightCorrelated(normal, wo, wi, clearcoatRoughness);
    let F = clearcoatF0 + (1.0 - clearcoatF0) * pow(1.0 - VdotH, 5.0);
    return (D * G * F) / max(4.0 * NdotV * NdotL, 0.0001);
}
