// lobe_transmission.wgsl · S2-D3 · KHR_materials_transmission
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_transmission — 光学透射百分比，baseColor 作 tint；
//           alphaMode 仅表达 alpha coverage，不得用于光学透明。
// S2 口径：透射比例按 Fresnel 调制，独立 pass 的屏幕折射采样由 material FS 负责（本函数只出标量）。

fn gltfPbrTransmissionFactor(
    transmissionFactor : f32,
    nDotV : f32) -> f32
{
    // 掠射角 Fresnel 上升 → 反射增强、透射减弱；正入射透射最强。
    let fresnel = pow(1.0 - max(nDotV, 0.0), 5.0);
    return clamp(transmissionFactor * (1.0 - fresnel), 0.0, 1.0);
}
