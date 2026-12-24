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

// P-01：O3 ibl.glsl:26-43 getIBLGGXFresnel（split-sum + Fdez-Aguera 多次散射）。
// ab = DFG LUT 在 (NdotV, perceptualRoughness) 处的一次采样；纹理采样由 FS 负责。
fn gltfPbrIblGgxFresnel(
    NdotV : f32,
    roughness : f32,
    F0 : vec3f,
    specularWeight : f32,
    ab : vec2f) -> vec3f
{
    let Fr = max(vec3f(1.0 - roughness), F0) - F0;
    // S8-5 C：官方 ibl.glsl 的 x2*x2*x，替代 pow(...,5.0)。
    let x = 1.0 - NdotV;
    let x2 = x * x;
    let kS = F0 + Fr * x2 * x2 * x;
    let FssEss = specularWeight * (kS * ab.x + vec3f(ab.y));

    let Ems = 1.0 - (ab.x + ab.y);
    let F_avg = specularWeight * (F0 + (vec3f(1.0) - F0) / 21.0);
    let FmsEms = Ems * FssEss * F_avg / max(vec3f(1.0) - F_avg * Ems, vec3f(1e-5));
    return FssEss + FmsEms;
}
