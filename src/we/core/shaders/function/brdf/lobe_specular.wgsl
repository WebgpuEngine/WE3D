// lobe_specular.wgsl · S2-D1 · KHR_materials_specular + KHR_materials_ior
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_specular（specularFactor × specularColor）、
//          KHR_materials_ior（ior=0 spec-gloss 兼容模式，Fresnel=1）。
// dielectricF0 由 IOR 推导，再乘 specularFactor × specularColorFactor，最后与 baseColor 按 metallic 混合并 clamp 到 1。

fn gltfPbrIorToF0(ior : f32) -> f32 {
    let f = (ior - 1.0) / (ior + 1.0);
    return clamp(f * f, 0.0, 1.0);
}

fn gltfPbrSpecularF0(
    baseColor : vec3f,
    metallic : f32,
    specularFactor : f32,
    specularColorFactor : vec3f,
    ior : f32,
    compatibilityMode : f32) -> vec3f
{
    var dielectricF0 : vec3f;
    if (compatibilityMode > 0.5) {
        // spec-gloss 兼容：ior=0，法向入射 Fresnel = specularColorFactor，不可动态切换。
        dielectricF0 = specularColorFactor * specularFactor;
    } else {
        dielectricF0 = vec3f(gltfPbrIorToF0(ior)) * specularFactor * specularColorFactor;
    }
    return clamp(mix(dielectricF0, baseColor, metallic), vec3f(0.0), vec3f(1.0));
}
