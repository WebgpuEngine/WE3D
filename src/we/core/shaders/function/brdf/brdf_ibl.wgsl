// brdf_ibl.wgsl · split-sum IBL 数学组合（纯函数，采样由 FS 负责）
// 出处：RFC-02 §3.2 表第 10 项（B.3 允许的 split-sum，有意扩展）；从 PBRfunction.wgsl:118-126 抽出。

fn gltfPbrEnvBRDF(F : vec3f, envBRDF : vec2f) -> vec3f
{
    return F * envBRDF.x + vec3f(envBRDF.y);
}

fn gltfPbrIblDiffuse(kS : vec3f, metallic : f32, ambientIbl : vec3f) -> vec3f
{
    let kD = (vec3f(1.0) - kS) * (1.0 - metallic);
    return ambientIbl * kD;
}
