// lobe_iridescence.wgsl · P-04 · KHR_materials_iridescence
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：glTF-Sample-Renderer 1.1.0 iridescence.glsl:10-100（Belcour 薄膜 BRDF + evalSensitivity）。
// 移植口径见 design/.../s2/plans/P-04-iridescence.md §2/§3（已逐条确认）。

// XYZ→sRGB（列主序，与官方 mat3 构造逐值一致）。
const GLTFPBR_XYZ_TO_REC709 = mat3x3f(
     3.2404542, -0.9692660,  0.0556434,
    -1.5371385,  1.8760108, -0.2040259,
    -0.4985314,  0.0415560,  1.0572252);
const GLTFPBR_IRIDESCENCE_PI = 3.14159265;

fn gltfPbrIridescenceFresnel0ToIor(f0 : vec3f) -> vec3f {
    let s = sqrt(f0);
    return (vec3f(1.0) + s) / (vec3f(1.0) - s);
}

fn gltfPbrIridescenceIorToFresnel0Scalar(tIor : f32, iIor : f32) -> f32 {
    let q = (tIor - iIor) / (tIor + iIor);
    return q * q;
}

fn gltfPbrIridescenceIorToFresnel0Vec(tIor : vec3f, iIor : f32) -> vec3f {
    let q = (tIor - vec3f(iIor)) / (tIor + vec3f(iIor));
    return q * q;
}

fn gltfPbrIridescenceFresnelSchlickScalar(f0 : f32, cosTheta : f32) -> f32 {
    return f0 + (1.0 - f0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// evalSensitivity：XYZ 色匹配函数傅里叶域 3 高斯近似 + X 通道修正高斯 → sRGB。
fn gltfPbrIridescenceSensitivity(opdNm : f32, shift : vec3f) -> vec3f {
    let phase = 6.2831853 * opdNm * 1.0e-9;
    let val = vec3f(5.4856e-13, 4.4201e-13, 5.2481e-13);
    let pos = vec3f(1.6810e+06, 1.7953e+06, 2.2084e+06);
    let variance = vec3f(4.3278e+09, 9.3046e+09, 6.6121e+09);
    var xyz = val * sqrt(6.2831853 * variance) * cos(pos * phase + shift)
        * exp(-(phase * phase) * variance);
    xyz.x += 9.7470e-14 * sqrt(6.2831853 * 4.5282e+09)
        * cos(2.2399e+06 * phase + shift.x) * exp(-4.5282e+09 * phase * phase);
    xyz = xyz / 1.0685e-7;
    return GLTFPBR_XYZ_TO_REC709 * xyz;
}

// evalIridescence：返回光谱反射率 I（作矢量 Fresnel 整体替换 BRDF 的 F）。
fn gltfPbrEvalIridescence(
    outsideIor : f32,
    eta2 : f32,
    cosTheta1 : f32,
    thicknessNm : f32,
    baseF0 : vec3f) -> vec3f
{
    // 厚度→0 时 iridescenceIor→outsideIOR（退化保护）。
    let iridescenceIor = mix(outsideIor, eta2, smoothstep(0.0, 0.03, thicknessNm));
    let sinTheta2Sq = (outsideIor / iridescenceIor) * (outsideIor / iridescenceIor)
        * (1.0 - cosTheta1 * cosTheta1);
    // 全内反射：返回白。
    if (1.0 - sinTheta2Sq < 0.0) { return vec3f(1.0); }
    let cosTheta2 = sqrt(1.0 - sinTheta2Sq);

    // 第一界面（外→膜）。
    let R0 = gltfPbrIridescenceIorToFresnel0Scalar(iridescenceIor, outsideIor);
    let R12 = gltfPbrIridescenceFresnelSchlickScalar(R0, cosTheta1);
    let T121 = 1.0 - R12;
    let phi12 = select(0.0, GLTFPBR_IRIDESCENCE_PI, iridescenceIor < outsideIor);
    let phi21 = GLTFPBR_IRIDESCENCE_PI - phi12;

    // 第二界面（膜→基底）；baseF0 clamp 防 Fresnel0ToIor 除 0。
    let baseIOR = gltfPbrIridescenceFresnel0ToIor(clamp(baseF0, vec3f(0.0), vec3f(0.9999)));
    let R23 = fresnelSchlick(cosTheta2, gltfPbrIridescenceIorToFresnel0Vec(baseIOR, iridescenceIor));
    let phi23 = select(vec3f(0.0), vec3f(GLTFPBR_IRIDESCENCE_PI), baseIOR < vec3f(iridescenceIor));

    // 相位与多重反射合成项。
    let OPD = 2.0 * iridescenceIor * thicknessNm * cosTheta2;
    let phi = vec3f(phi21) + phi23;
    let R123 = clamp(R12 * R23, vec3f(1.0e-5), vec3f(0.9999));
    let r123 = sqrt(R123);
    let Rs = (T121 * T121) * R23 / (vec3f(1.0) - R123);

    // m=0 直流项 + m=1,2 两对谐波。
    var I = vec3f(R12) + Rs;
    var Cm = Rs - vec3f(T121);
    for (var m = 1; m <= 2; m++) {
        Cm = Cm * r123;
        let Sm = 2.0 * gltfPbrIridescenceSensitivity(f32(m) * OPD, f32(m) * phi);
        I = I + Cm * Sm;
    }
    return max(I, vec3f(0.0));
}
