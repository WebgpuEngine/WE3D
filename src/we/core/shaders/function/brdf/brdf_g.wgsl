// brdf_g.wgsl · Smith 遮蔽-阴影 G（两个版本并存，纯函数）
// 出处：RFC-02 §3.2 表第 3 项；Q5 拍板「两个 G 并存、legacy 逐字节等价」。
// legacy/defer 选 GeometrySmith（Schlick-GGX 非相关版，有意偏离 Appendix B.2）；
// 新 gltfPbr 前向路径选 geometrySmithHeightCorrelated（Appendix B.2 高度相关版）。

fn GeometrySchlickGGX(NdotV : f32, roughness : f32) -> f32
{
    let r = (roughness + 1.0);
    let k = (r * r) / 8.0;

    let nom = NdotV;
    let denom = NdotV * (1.0 - k) + k;
    return nom / denom;
}

fn GeometrySmith(normal : vec3f, wo : vec3f, wi : vec3f, roughness : f32) -> f32
{
    let NdotV = max(dot(normal, wo), 0.0);
    let NdotL = max(dot(normal, wi), 0.0);
    let ggx2 = GeometrySchlickGGX(NdotV, roughness);
    let ggx1 = GeometrySchlickGGX(NdotL, roughness);

    return ggx1 * ggx2;
}

// Appendix B.2 height-correlated Smith G（新材质 oracle）。
// 刻意不复用 legacy 函数，避免把 legacy 的 k=(r+1)^2/8 带进官方路径。
fn geometrySmithHeightCorrelated(normal : vec3f, wo : vec3f, wi : vec3f, roughness : f32) -> f32
{
    let NdotV = max(dot(normal, wo), 0.0);
    let NdotL = max(dot(normal, wi), 0.0);
    return geometrySmithHeightCorrelatedNdot(NdotV, NdotL, roughness);
}

// S8-5 P1：调用方已预算 NdotV/NdotL 时免重复 dot+max。
// 数学形态与上方原函数逐字节一致（a/a2/gv/gl/除数均不动），仅把两次 dot+max 上提。
// 注意 NdotV 必须基于 normal=wo 点积（非 defer 的 ndotvOverride），调用方负责口径一致。
fn geometrySmithHeightCorrelatedNdot(NdotV : f32, NdotL : f32, roughness : f32) -> f32
{
    let a = roughness * roughness;
    let a2 = a * a;
    let gv = NdotL * sqrt(NdotV * NdotV * (1.0 - a2) + a2);
    let gl = NdotV * sqrt(NdotL * NdotL * (1.0 - a2) + a2);
    return 2.0 * NdotV * NdotL / max(gv + gl, 0.00001);
}
