// brdf_metal_dielectric.wgsl · metal/dielectric 混合纯函数
// 出处：RFC-02 §3.2 表第 4/6 项（O1 Appendix B.2）；从 PBRfunction.wgsl:56,83,92-98 抽出。

fn gltfPbrF0(albedo : vec3f, metallic : f32) -> vec3f
{
    let dielectricF0 = vec3f(0.04);
    return mix(dielectricF0, albedo, metallic);
}

fn gltfPbrDiffuse(kS : vec3f, albedo : vec3f, metallic : f32) -> vec3f
{
    let kD = (vec3f(1.0) - kS) * (1.0 - metallic);
    return kD * albedo / PI;
}
