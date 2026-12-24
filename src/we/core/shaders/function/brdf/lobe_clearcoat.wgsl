// lobe_clearcoat.wgsl · S2-D2 / P-02 · KHR_materials_clearcoat
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_clearcoat；O3 glTF-Sample-Renderer 1.1.0
//   material_info.glsl:374-394 / pbr.frag:158-161,210-221,323-337,356 /
//   punctual.glsl:96-102 / brdf.glsl:11-14,74-98,159-165。
// 数据流：ccFresnel 只在片元级算一次（dot(ccNormal,V)，非半角）；
//         punctual lobe 不含 F，F 由调用方以 mix(weight) 施加一次；
//         alpha=ccRoughness² 由 WE3D DistributionGGX/geometrySmithHeightCorrelated 内部平方实现。

fn gltfPbrClearcoatFresnel(f0 : f32, f90 : f32, NdotV : f32) -> f32 {
    let x = clamp(1.0 - NdotV, 0.0, 1.0);
    let x2 = x * x;
    return f0 + (f90 - f0) * x2 * x2 * x;
}

fn gltfPbrClearcoatPunctualBRDF(
    clearcoatNormal : vec3f,
    wo : vec3f,
    wi : vec3f,
    clearcoatRoughness : f32) -> f32
{
    // D9：ccRoughness=0 时 D_GGX 分子为 0、NdotH=1 处 0/0；
    // 官方资产默认 roughness=0，清漆高光由 IBL 提供，punctual 显式短路避免 NaN 像素。
    if (clearcoatRoughness < 0.000001) {
        return 0.0;
    }
    let halfVector = normalize(wi + wo);
    let NdotL = max(dot(clearcoatNormal, wi), 0.0);
    let NdotV = max(dot(clearcoatNormal, wo), 0.0);
    // WE3D 的两个 GGX 函数内部做 a=roughness²、a2=a²，等价于 O3 传入 alphaRoughness=ccRoughness²。
    let D = DistributionGGX(clearcoatNormal, halfVector, clearcoatRoughness);
    let G = geometrySmithHeightCorrelated(clearcoatNormal, wo, wi, clearcoatRoughness);
    return NdotL * D * G / max(4.0 * NdotV * NdotL, 0.0001);
}
