// lobe_specular.wgsl · S2-D1 / P-01 · KHR_materials_specular + KHR_materials_ior
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_specular §Implementation（non-normative）、O2 KHR_materials_ior；
//           O3 glTF-Sample-Renderer 1.1.0 material_info.glsl:278-293/398-404、brdf.glsl:11-14、pbr.frag:261、ibl.glsl:26-43。
// 数据流：iorF0 → f0Base = min(iorF0 × specularColor, 1) → punctual/IBL Fresnel 乘 specularWeight；f90 = specularWeight。

fn gltfPbrIorToF0(ior : f32, compatibilityMode : f32) -> f32 {
    // ior=0（spec-gloss 兼容）：IOR 导出的法向反射项恒 1，F0 完全由 specularColor 控制。
    if (compatibilityMode > 0.5) {
        return 1.0;
    }
    let f = (ior - 1.0) / (ior + 1.0);
    return clamp(f * f, 0.0, 1.0);
}

fn gltfPbrSpecularF0Base(
    iorF0 : f32,
    specularColorFactor : vec3f,
    specularColorTexture : vec3f) -> vec3f
{
    // 能量守恒：IOR × specularColor 先 clamp 到 1，再由 Fresnel 乘 specularWeight。
    return min(vec3f(iorF0) * specularColorFactor * specularColorTexture, vec3f(1.0));
}

fn gltfPbrSpecularFresnelSchlick(f0 : vec3f, f90 : vec3f, VdotH : f32) -> vec3f
{
    // O3 brdf.glsl:11-14 F_Schlick(vec3 f0, vec3 f90, VdotH)，VdotH 取绝对值。
    let x = clamp(1.0 - abs(VdotH), 0.0, 1.0);
    let x2 = x * x;
    return f0 + (f90 - f0) * x2 * x2 * x;
}
