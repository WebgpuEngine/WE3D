// lobe_sheen.wgsl · S2-D2 · KHR_materials_sheen
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_sheen — Charlie 分布（Estevez & Kulla），
//           sheenColor 为 tint，sheenRoughness 控制角度宽度；clearcoat 覆盖 sheen。

fn gltfPbrSheenBRDF(
    normal : vec3f,
    wo : vec3f,
    wi : vec3f,
    sheenColor : vec3f,
    sheenRoughness : f32) -> vec3f
{
    let NdotL = max(dot(normal, wi), 0.0);
    let NdotV = max(dot(normal, wo), 0.0);
    let halfVector = normalize(wi + wo);
    let NdotH = max(dot(normal, halfVector), 0.0);
    let alpha = max(sheenRoughness, 0.0001);
    let invAlpha = 1.0 / alpha;
    let sinThetaH = sqrt(max(1.0 - NdotH * NdotH, 0.0));
    // Charlie D：(2 + 1/α) · sin(θh)^(1/α) / (2π)
    let D = (2.0 + invAlpha) * pow(sinThetaH, invAlpha) / (2.0 * 3.14159265);
    // Charlie V：1 / (4 · (NdotL + NdotV − NdotL·NdotV))
    let V = 1.0 / max(4.0 * (NdotL + NdotV - NdotL * NdotV), 0.0001);
    let F = pow(1.0 - NdotV, 5.0);
    return sheenColor * D * V * F * NdotL;
}
