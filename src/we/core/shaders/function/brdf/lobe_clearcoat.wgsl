// lobe_clearcoat.wgsl · S2-D2 · KHR_materials_clearcoat
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_clearcoat — 独立 GGX 层，固定 IOR=1.5（F0=0.04），
//           叠加在 base + sheen 之上；clearcoatFactor=0 时整层关闭（调用方按 feature 位门控）。

fn gltfPbrClearcoatBRDF(
    normal : vec3f,
    wo : vec3f,
    wi : vec3f,
    clearcoatRoughness : f32) -> f32
{
    let halfVector = normalize(wi + wo);
    let NdotL = max(dot(normal, wi), 0.0);
    let NdotV = max(dot(normal, wo), 0.0);
    let VdotH = max(dot(wo, halfVector), 0.0);
    let D = DistributionGGX(normal, halfVector, clearcoatRoughness);
    let G = geometrySmithHeightCorrelated(normal, wo, wi, clearcoatRoughness);
    let F = 0.04 + 0.96 * pow(1.0 - VdotH, 5.0);
    return (D * G * F) / max(4.0 * NdotV * NdotL, 0.0001);
}
