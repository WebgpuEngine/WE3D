// brdf_f.wgsl · Schlick Fresnel（纯函数，无 bindgroup/uniform/纹理访问）
// 出处：RFC-02 §3.2 表第 5 项（O1 Appendix B.2）；legacy 实现逐字节搬自 PBRfunction.wgsl:2-10。

fn fresnelSchlick(cosTheta : f32, F0 : vec3f) -> vec3f
{
    return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// ibl 使用的 fresnelSchlickRoughness，考虑粗糙度影响。
// 有意保留 legacy 形态（pow 前未 clamp），不得顺手修正，否则 legacy 基线漂移。
fn fresnelSchlickRoughness( cosTheta:f32, F0:vec3f, roughness:f32) -> vec3f
{
    return F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(1.0 - cosTheta, 5.0);
}
