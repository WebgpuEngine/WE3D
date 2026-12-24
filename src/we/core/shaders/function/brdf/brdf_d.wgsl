// brdf_d.wgsl · GGX/Trowbridge-Reitz 分布 D（纯函数）
// 出处：RFC-02 §3.2 表第 2 项（O1 Appendix B.2）；legacy 实现逐字节搬自 PBRfunction.wgsl:11-21。
// 依赖 PI 常量，由 FS 在 include 前引入 math/baseconst.wgsl。

fn DistributionGGX(normal : vec3f, halfVector : vec3f, roughness : f32) -> f32
{
    let a = roughness * roughness;
    let a2 = a * a;
    let NdotH = max(dot(normal, halfVector), 0.0);
    let NdotH2 = NdotH * NdotH;
    let nom = a2;
    var denom = (NdotH2 * (a2 - 1.0) + 1.0);
    denom = PI * denom * denom;
    return nom / denom;
}
