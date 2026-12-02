// lobe_iridescence.wgsl · S2-D2 · KHR_materials_iridescence
// 纯函数：无 bindgroup / 纹理采样 / uniform 访问。
// 官方依据：O2 KHR_materials_iridescence — 薄膜干涉调制 F0/F90；
//           thickness 单位 nm，ior 默认 1.3，无厚度纹理时取 maximum。
// 近似：RGB 三波长（680/550/440 nm）单程薄膜干涉，返回 [0,1]^3 干涉权重。

fn gltfPbrIridescenceWeight(
    cosTheta : f32,
    thicknessNm : f32,
    iridescenceIor : f32) -> vec3f
{
    let wavelength = vec3f(680.0, 550.0, 440.0);
    let sinThetaT = sqrt(max(1.0 - cosTheta * cosTheta, 0.0)) / iridescenceIor;
    let cosThetaT = sqrt(max(1.0 - sinThetaT * sinThetaT, 0.0));
    let opticalPath = 2.0 * iridescenceIor * thicknessNm * cosThetaT;
    let phase = 6.2831853 * opticalPath / wavelength;
    return clamp(0.5 + 0.5 * cos(phase), vec3f(0.0), vec3f(1.0));
}

fn gltfPbrApplyIridescence(
    f0 : vec3f,
    cosTheta : f32,
    thicknessNm : f32,
    iridescenceIor : f32,
    iridescenceFactor : f32) -> vec3f
{
    let interference = gltfPbrIridescenceWeight(cosTheta, thicknessNm, iridescenceIor);
    let iridescentF0 = mix(f0, interference, 0.5);
    return mix(f0, iridescentF0, iridescenceFactor);
}
