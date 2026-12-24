// lobe_sheen.wgsl · P-03 · KHR_materials_sheen
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 数值 oracle：O3 glTF-Sample-Renderer 1.1.0 brdf.glsl:101-164、punctual.glsl:105-108；
//              O2 KHR_materials_sheen Implementation 段（non-normative）；O4 Viewer 1.0.10 逐式一致。
// 公式：Charlie 分布 D_S + Charlie visibility ν_S（lambdaSheen 数值近似），无独立 Fresnel。
// 入口 gltfPbrSheenBRDF 返回 sheenColor·D·ν；NdotL 由调用方乘（O3 getPunctualRadianceSheen 口径）。

const V_SHEEN_MIN_ROUGHNESS : f32 = 0.000001;
const V_SHEEN_PI : f32 = 3.141592653589793;

/** O3 brdf.glsl:101-110 lambdaSheenNumericHelper：五系数按 (1−αg)² 混合。 */
fn gltfPbrLambdaSheenNumeric(x : f32, alphaG : f32) -> f32 {
    let oneMinusAlphaSq = (1.0 - alphaG) * (1.0 - alphaG);
    let a = mix(21.5473, 25.3245, oneMinusAlphaSq);
    let b = mix(3.82987, 3.32435, oneMinusAlphaSq);
    let c = mix(0.19823, 0.16801, oneMinusAlphaSq);
    let d = mix(-1.97760, -1.27393, oneMinusAlphaSq);
    let e = mix(-4.32054, -4.85967, oneMinusAlphaSq);
    return a / (1.0 + b * pow(max(x, 0.0), c)) + d * x + e;
}

/** O3 brdf.glsl:114-124 lambdaSheen：|cosθ|<0.5 用对称支，否则用反射支。 */
fn gltfPbrLambdaSheen(cosTheta : f32, alphaG : f32) -> f32 {
    if (abs(cosTheta) < 0.5) {
        return exp(gltfPbrLambdaSheenNumeric(cosTheta, alphaG));
    }
    return exp(
        2.0 * gltfPbrLambdaSheenNumeric(0.5, alphaG)
        - gltfPbrLambdaSheenNumeric(1.0 - cosTheta, alphaG));
}

/** O3 brdf.glsl:126-136 V_Sheen：clamp 到 [0,1]，αg = roughness²。 */
fn gltfPbrSheenVisibility(NdotL : f32, NdotV : f32, sheenRoughness : f32) -> f32 {
    let r = max(sheenRoughness, V_SHEEN_MIN_ROUGHNESS);
    let alphaG = r * r;
    let denom = (1.0 + gltfPbrLambdaSheen(NdotV, alphaG) + gltfPbrLambdaSheen(NdotL, alphaG))
        * max(4.0 * NdotV * NdotL, 1e-6);
    return clamp(1.0 / denom, 0.0, 1.0);
}

/** O3 brdf.glsl:145-153 D_Charlie：αg = roughness²，指数 = invR·0.5 施加于 sin²θh。 */
fn gltfPbrSheenDistribution(sheenRoughness : f32, NdotH : f32) -> f32 {
    let r = max(sheenRoughness, V_SHEEN_MIN_ROUGHNESS);
    let alphaG = r * r;
    let invR = 1.0 / alphaG;
    let sin2h = max(1.0 - NdotH * NdotH, 1e-12); // 防 pow(0,∞) NaN；正常输入不改变数值
    return (2.0 + invR) * pow(sin2h, invR * 0.5) / (2.0 * V_SHEEN_PI);
}

/** O3 brdf.glsl:159-164 BRDF_specularSheen（无 Fresnel、无 NdotL）。 */
fn gltfPbrSheenBRDF(
    normal : vec3f,
    wo : vec3f,
    wi : vec3f,
    sheenColor : vec3f,
    sheenRoughness : f32) -> vec3f
{
    let NdotL = max(dot(normal, wi), 0.0);
    let NdotV = max(dot(normal, wo), 0.0);
    let halfVector = normalize(wi + wo);
    let NdotH = max(dot(normal, halfVector), 0.0);
    let D = gltfPbrSheenDistribution(sheenRoughness, NdotH);
    let V = gltfPbrSheenVisibility(NdotL, NdotV, sheenRoughness);
    return sheenColor * D * V;
}
