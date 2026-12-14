// gltfPBR.fs.wgsl · S2-B2 新材质主 FS / S2-D1-D3 批 B lobe 集成 / S2-C1 纹理链
// 只做「取参数 → 调 BRDF → 输出」；无 if(kind) 逐像素链、无材质 group 声明（由材质类动态注入）。
// BRDF 数学来自 function/brdf/*.wgsl；G 选 Appendix B.2 高度相关版（新材质 oracle）。
// 批 B 扩展按 feature 位门控；纹理按 core.*Texture 位与 uv*.w(enabled) 门控，未启用时数值路径与核心 MR 一致。
#includeFile "graphic/bindgroup3/bindgroup.wgsl"
#includeFile "graphic/ibl/ibl_fn.wgsl"
#includeFile "system/structOfCamera.wgsl"
#includeFile "system/system.wgsl"
#tag gbuffers
#includeFile "function/encodeAndDecode.wgsl"
#includeFile "entity/st_vertex_output.wgsl"
#includeFile "math/baseconst.wgsl"
#includeFile "math/TBN.wgsl"
#includeFile "math/random.wgsl"
#includeFile "shadowmap/fn_pcss.wgsl"
#includeFile "function/brdf/brdf_f.wgsl"
#includeFile "function/brdf/brdf_d.wgsl"
#includeFile "function/brdf/brdf_g.wgsl"
#includeFile "function/brdf/brdf_metal_dielectric.wgsl"
#includeFile "function/brdf/brdf_ibl.wgsl"
#includeFile "function/brdf/lobe_specular.wgsl"
#includeFile "function/brdf/lobe_clearcoat.wgsl"
#includeFile "function/brdf/lobe_sheen.wgsl"
#includeFile "function/brdf/lobe_iridescence.wgsl"
#includeFile "function/brdf/lobe_anisotropy.wgsl"
#includeFile "function/brdf/lobe_transmission.wgsl"
#includeFile "function/brdf/lobe_volume.wgsl"

// 与 GltfPBRMaterial.writeUniformBuffer() 一一对应，共 768 B。
// core 80 B（批次 2/3 冻结）+ 批 B 9×vec4f（批次 4）+ 纹理链 10×vec4f（S2-C1）
// + anisotropy UV 2×vec4f + specular UV 4×vec4f（P-01）+ transmission UV 2×vec4f（P-06）
// + clearcoat UV 6×vec4f（P-02）+ sheen UV 4×vec4f + sheenFlags u32（P-03，16 B 对齐）
// + iridescence UV 4×vec4f + iridescenceFlags u32（P-04，16 B 对齐）。
// group(2) binding0 = u_common_base（注入），binding1 = u_gltfPbr_uniform（注入），
// binding2..11 = 5 组 texture/sampler（baseColor / metallicRoughness / normal / occlusion / emissive）。
struct st_gltfPbr_Uniform {
    // === core MR（80 B，批次 2/3 布局冻结） ===
    baseColorFactor : vec4f,   // rgb=线性 baseColor，a=alpha
    emissiveFactor : vec4f,    // rgb=emissiveFactor，a=emissiveStrength
    mrAlpha : vec4f,           // x=metallic, y=roughness, z=ao, w=alphaCutoff
    featureMaskLow : u32,
    featureMaskHigh : u32,
    alphaMode : u32,           // 0=OPAQUE, 1=MASK, 2=BLEND
    shadingModel : u32,        // 0=pbr, 1=unlit
    doubleSided : u32,         // 双面时背面法线在光照前取反
    _corePad0 : u32,
    _corePad1 : vec2f,

    // === 批 B 扩展（144 B） ===
    specularIor : vec4f,       // x=specularFactor, y=ior, z=compatibilityMode, w=纹理 flags
    specularColor : vec4f,     // rgb=specularColorFactor
    clearcoat : vec4f,         // x=factor, y=roughness, z=normalScale, w=纹理 flag(bit0/1/2)
    sheen : vec4f,             // rgb=sheenColorFactor, a=roughness
    iridescence : vec4f,       // x=factor, y=ior, z=thicknessMin, w=thicknessMax
    anisotropy : vec4f,        // x=strength, y=rotation(弧度), z=anisotropyTexture 启用, w=保留
    transmission : vec4f,      // x=transmissionFactor, z=IBL 强度
    volume : vec4f,            // x=thicknessFactor, y=attenuationDistance(0=+∞)
    volumeColor : vec4f,       // rgb=attenuationColor

    // === 纹理链（160 B）：每纹理 2×vec4f ===
    // uvX = [offset.x, offset.y, scale.x, scale.y]
    // uvXExtra = [cos(rotation), sin(rotation), texCoord, scale/strength(保留)]
    uvBaseColor : vec4f,
    uvBaseColorExtra : vec4f,
    uvMetallicRoughness : vec4f,
    uvMetallicRoughnessExtra : vec4f,
    uvNormal : vec4f,
    uvNormalExtra : vec4f,
    uvOcclusion : vec4f,
    uvOcclusionExtra : vec4f,
    uvEmissive : vec4f,
    uvEmissiveExtra : vec4f,
    uvAnisotropy : vec4f,
    uvAnisotropyExtra : vec4f,

    // === P-01：KHR_materials_specular 两纹理的 T·R·S（64 B） ===
    uvSpecular : vec4f,
    uvSpecularExtra : vec4f,
    uvSpecularColor : vec4f,
    uvSpecularColorExtra : vec4f,

    // === P-06：KHR_materials_transmission 纹理的 T·R·S（32 B） ===
    uvTransmission : vec4f,
    uvTransmissionExtra : vec4f,

    // === P-02：KHR_materials_clearcoat 三纹理的 T·R·S（96 B） ===
    uvClearcoat : vec4f,
    uvClearcoatExtra : vec4f,
    uvClearcoatRoughness : vec4f,
    uvClearcoatRoughnessExtra : vec4f,
    uvClearcoatNormal : vec4f,
    uvClearcoatNormalExtra : vec4f,

    // === P-03：KHR_materials_sheen 两纹理的 T·R·S（64 B）+ flag（16 B 对齐） ===
    uvSheenColor : vec4f,
    uvSheenColorExtra : vec4f,
    uvSheenRoughness : vec4f,
    uvSheenRoughnessExtra : vec4f,
    sheenFlags : u32,
    _sheenPad0 : u32,
    _sheenPad1 : vec2f,

    // === P-04：KHR_materials_iridescence 两纹理的 T·R·S（64 B）+ flag（16 B 对齐） ===
    uvIridescence : vec4f,
    uvIridescenceExtra : vec4f,
    uvIridescenceThickness : vec4f,
    uvIridescenceThicknessExtra : vec4f,
    iridescenceFlags : u32,
    _iridescencePad0 : u32,
    _iridescencePad1 : vec2f,

    uvVolumeThickness : vec4f,
    uvVolumeThicknessExtra : vec4f,
};

// 扩展纹理声明由 GltfPBRMaterial.getGroupAndBindingString() 按本材质实际纹理按需注入。
// 透射快照占 12/13，扩展纹理从 14 起按需分配，快照 viewport uniform 紧随扩展绑定。

const V_SPECULAR_TEXTURE_FLAG : u32 = 1u;
const V_SPECULAR_COLOR_TEXTURE_FLAG : u32 = 2u;
const V_CLEARCOAT_TEXTURE_FLAG : u32 = 1u;
const V_CLEARCOAT_ROUGHNESS_TEXTURE_FLAG : u32 = 2u;
const V_CLEARCOAT_NORMAL_TEXTURE_FLAG : u32 = 4u;
const V_SHEEN_COLOR_TEXTURE_FLAG : u32 = 1u;
const V_SHEEN_ROUGHNESS_TEXTURE_FLAG : u32 = 2u;
const V_IRIDESCENCE_TEXTURE_FLAG : u32 = 1u;
const V_IRIDESCENCE_THICKNESS_TEXTURE_FLAG : u32 = 2u;

// RFC-01 §3.2 冻结位表：core 0–4 纹理 + 批 B 8 项在 low 32 位。
const V_BIT_BASE_COLOR_TEXTURE : u32 = 0u;
const V_BIT_MR_TEXTURE : u32 = 1u;
const V_BIT_NORMAL_TEXTURE : u32 = 2u;
const V_BIT_OCCLUSION_TEXTURE : u32 = 3u;
const V_BIT_EMISSIVE_TEXTURE : u32 = 4u;
const V_BIT_VERTEX_COLOR : u32 = 5u;
const V_BIT_ANISOTROPY : u32 = 19u;
const V_BIT_CLEARCOAT : u32 = 20u;
const V_BIT_SHEEN : u32 = 21u;
const V_BIT_IRIDESCENCE : u32 = 22u;
const V_BIT_SPECULAR : u32 = 23u;
const V_BIT_IOR : u32 = 24u;
const V_BIT_TRANSMISSION : u32 = 25u;
const V_BIT_VOLUME : u32 = 26u;

fn gltfPbrHasFeature(bit : u32) -> bool {
    if (bit < 32u) {
        return (u_gltfPbr_uniform.featureMaskLow & (1u << bit)) != 0u;
    }
    return (u_gltfPbr_uniform.featureMaskHigh & (1u << (bit - 32u))) != 0u;
}

// KHR_texture_transform T·R·S：u'=sx·cos·u−sy·sin·v+tx，v'=sx·sin·u+sy·cos·v+ty。
fn gltfPbrTransformUv(uvIn : vec2f, uvParams : vec4f, uvExtra : vec4f) -> vec2f {
    let c = uvExtra.x;
    let s = uvExtra.y;
    let sx = uvParams.z;
    let sy = uvParams.w;
    return vec2f(
        sx * c * uvIn.x - sy * s * uvIn.y + uvParams.x,
        sx * s * uvIn.x + sy * c * uvIn.y + uvParams.y);
}

fn gltfPbrSelectUv(uv0 : vec2f, uv1 : vec2f, texCoord : f32) -> vec2f {
    if (texCoord >= 0.5) { return uv1; }
    return uv0;
}

// P-05 旧回退 TBN（固定世界轴硬切换），已注释；各向异性切线基改由 gltfPbrAnisoFrame 按 O3 公式构造。
// fn gltfPbrFallbackTBN(normal : vec3f) -> mat3x3f {
//     let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(normal.y) > 0.9);
//     let tangent = normalize(cross(up, normal));
//     let bitangent = normalize(cross(normal, tangent));
//     return mat3x3f(tangent, bitangent, normal);
// }

// P-05 旧签名（anisotropy 切线基用各向异性采样 UV），已注释；新签名改用 normalUv 作为 O3 getNormalInfo 的 UV。
// fn gltfPbrLight(
//     worldPosition : vec3f,
//     normal : vec3f,
//     geometricNormal : vec3f,
//     uv : vec2f,
//     vertexTangent : vec4f,
//     anisotropyDir : vec2f,
//     anisotropyStrength : f32,
//     albedo : vec3f,
//     metallic : f32,
//     roughness : f32,
//     ao : f32,
//     color : vec4f,
//     emissiveColor : vec3f,
//     emissiveIntensity : vec3f,
//     specularA : f32,
//     specularColorTex : vec3f,
//     transmissionTex : f32,
//     ccFactor : f32,
//     ccRoughness : f32,
//     ccNormal : vec3f,
//     sheenColor : vec3f,
//     sheenRoughness : f32,
//     iridescenceFactor : f32,
//     iridescenceThickness : f32,
//     applyTransmission : bool) -> vec4f
// Same range and cone attenuation for reflected and transmitted punctual light.
fn gltfPbrPunctualLightAt(light : st_light, position : vec3f) -> vec4f {
    if (light.kind == 0) { return vec4f(light.direction, light.intensity); }
    let delta = light.position - position;
    let d2 = max(dot(delta, delta), 0.000001);
    let direction = normalize(delta);
    var attenuation = light.intensity / d2;
    if (light.distance > 0.0) {
        let rangeFade = clamp(1.0 - sqrt(d2) / light.distance, 0.0, 1.0);
        attenuation = attenuation * pow(rangeFade, 4.0);
    }
    if (light.kind == 2) {
        let cone = smoothstep(cos(light.angle.y), cos(light.angle.x),
            dot(direction, normalize(-light.direction)));
        attenuation = attenuation * cone;
    }
    return vec4f(direction, attenuation);
}

struct st_gltfPbrLightRange {
    total : u32,
    fullRange : u32,
    globalOffset : u32,
    globalCount : u32,
    localOffset : u32,
    localCount : u32,
};

fn gltfPbrFullLightRange() -> st_gltfPbrLightRange {
    var range : st_gltfPbrLightRange;
    range.total = u_lights.lightNumber;
    range.fullRange = 1u;
    range.globalOffset = 0u;
    range.globalCount = 0u;
    range.localOffset = 0u;
    range.localCount = 0u;
    return range;
}

#weStart
    #renderMode forward defer Msaa MsaaInfo blend transmission
fn gltfPbrPrepareLights(_position : vec4f, _worldPosition : vec3f) -> st_gltfPbrLightRange {
    return gltfPbrFullLightRange();
}

fn gltfPbrLightSlot(_range : st_gltfPbrLightRange, index : u32) -> u32 {
    return index;
}
    #renderMode clusteredForward clusteredForwardPicking
@group(0) @binding(5) var<storage, read> u_clusterTable : array<u32>;

fn gltfPbrClusterDepthSlice(edgeOffset : u32, slices : u32, depth : f32) -> u32 {
    var upper = slices;
    for (var slice : u32 = 0u; slice < slices; slice = slice + 1u) {
        if (depth < bitcast<f32>(u_clusterTable[edgeOffset + slice])) {
            upper = slice;
            break;
        }
    }
    return upper;
}

fn gltfPbrPrepareLights(position : vec4f, worldPosition : vec3f) -> st_gltfPbrLightRange {
    let tableLength = arrayLength(&u_clusterTable);
    if (tableLength < 16u || (u_clusterTable[10] & 1u) != 0u) {
        return gltfPbrFullLightRange();
    }
    let viewport = vec4f(
        bitcast<f32>(u_clusterTable[0]), bitcast<f32>(u_clusterTable[1]),
        bitcast<f32>(u_clusterTable[2]), bitcast<f32>(u_clusterTable[3]));
    let xy = position.xy - viewport.xy;
    if (xy.x < 0.0 || xy.y < 0.0 || xy.x >= viewport.z || xy.y >= viewport.w) {
        return gltfPbrFullLightRange();
    }
    let tileWidth = f32(u_clusterTable[4]);
    let tileHeight = f32(u_clusterTable[5]);
    let columns = u_clusterTable[6];
    let rows = u_clusterTable[7];
    let slices = u_clusterTable[8];
    let clusterCount = u_clusterTable[9];
    if (tileWidth <= 0.0 || tileHeight <= 0.0 || columns == 0u || rows == 0u || slices == 0u ||
        clusterCount != columns * rows * slices) {
        return gltfPbrFullLightRange();
    }
    let depth = -(u_mvp.view * vec4f(worldPosition, 1.0)).z;
    if (!(depth >= 0.0)) {
        return gltfPbrFullLightRange();
    }
    let edgeOffset = u_clusterTable[12];
    let globalOffset = u_clusterTable[13];
    let globalCount = u_clusterTable[14];
    let clusterOffset = u_clusterTable[15];
    if (edgeOffset > tableLength || slices + 1u > tableLength - edgeOffset ||
        globalOffset > tableLength || globalCount > tableLength - globalOffset ||
        clusterOffset > tableLength || clusterCount > (tableLength - clusterOffset) / 2u) {
        return gltfPbrFullLightRange();
    }
    let upper = gltfPbrClusterDepthSlice(edgeOffset, slices, depth);
    if (upper == 0u) {
        return gltfPbrFullLightRange();
    }
    let tz = min(upper - 1u, slices - 1u);
    let tx = min(u32(xy.x / tileWidth), columns - 1u);
    let ty = min(u32(xy.y / tileHeight), rows - 1u);
    let clusterIndex = tx + columns * (ty + rows * tz);
    if (clusterIndex >= clusterCount) {
        return gltfPbrFullLightRange();
    }
    let record = clusterOffset + clusterIndex * 2u;
    let localOffset = u_clusterTable[record];
    let localCount = u_clusterTable[record + 1u];
    if (localCount > 0u && (localOffset > tableLength || localCount > tableLength - localOffset)) {
        return gltfPbrFullLightRange();
    }
    if (globalCount > u_lights.lightNumber || localCount > u_lights.lightNumber - globalCount) {
        return gltfPbrFullLightRange();
    }
    var range : st_gltfPbrLightRange;
    range.total = globalCount + localCount;
    range.fullRange = 0u;
    range.globalOffset = globalOffset;
    range.globalCount = globalCount;
    range.localOffset = localOffset;
    range.localCount = localCount;
    return range;
}

fn gltfPbrLightSlot(range : st_gltfPbrLightRange, index : u32) -> u32 {
    if (range.fullRange != 0u) {
        return index;
    }
    if (index < range.globalCount) {
        return u_clusterTable[range.globalOffset + index];
    }
    return u_clusterTable[range.localOffset + index - range.globalCount];
}
#weEnd

fn gltfPbrLight(
    fsInput : st_vertex_output,
    normal : vec3f,
    geometricNormal : vec3f,
    normalUv : vec2f,
    vertexTangent : vec4f,
    anisotropyDir : vec2f,
    anisotropyStrength : f32,
    albedo : vec3f,
    metallic : f32,
    roughness : f32,
    rawRoughness : f32,
    ao : f32,
    color : vec4f,
    emissiveColor : vec3f,
    emissiveIntensity : vec3f,
    specularA : f32,
    specularColorTex : vec3f,
    transmissionT : f32,
    volumeThickness : f32,
    ccFactor : f32,
    ccRoughness : f32,
    ccNormal : vec3f,
    sheenColor : vec3f,
    sheenRoughness : f32,
    iridescenceFactor : f32,
    iridescenceThickness : f32,
    hasTransmission : bool,
    frontFacing : bool) -> vec4f
{
    let pbr = u_gltfPbr_uniform;
    let worldPosition = fsInput.worldPosition;
    let wo = normalize(defaultCameraPosition - worldPosition);
    let NdotV = max(dot(normal, wo), 0.0);
    let hasSpecular = gltfPbrHasFeature(V_BIT_SPECULAR);
    let hasIor = gltfPbrHasFeature(V_BIT_IOR);
    let iorCompatibility = hasIor && pbr.specularIor.z > 0.5;
    let hasOpticalTransmission = hasTransmission && !iorCompatibility;
    let usesDielectricLayers = hasSpecular || hasIor || hasOpticalTransmission;
    let fullIorFresnel = iorCompatibility && !hasSpecular;
    // P-02：F0 由原始 ior 推导（O3）；Fresnel 在片元级只算一次，点乘 ccNormal 与 V（非半角）。
    let hasClearcoat = gltfPbrHasFeature(V_BIT_CLEARCOAT) && ccFactor > 0.0;
    let iorF0 = gltfPbrIorToF0(pbr.specularIor.y, pbr.specularIor.z);
    let ccFresnel = gltfPbrClearcoatFresnel(iorF0, 1.0, max(dot(ccNormal, wo), 0.0));
    let ccWeight = select(0.0, ccFactor * ccFresnel, hasClearcoat);
    // P-03：albedo scaling 的 max3(sheenColor)；E(x) 从 Charlie LUT 的 R 通道取（Q3=跟随Q1）。
    let hasSheen = gltfPbrHasFeature(V_BIT_SHEEN);
    let sheenMax = max(max(sheenColor.r, sheenColor.g), sheenColor.b);
    let sheenE_V = select(0.0, textureSampleLevel(
        u_ibl_sheen_lut, u_sampler_ibl_sheen_lut,
        clamp(vec2f(NdotV, sheenRoughness), vec2f(0.0), vec2f(1.0)), 0.0).r, hasSheen);

    // P-01：F0 拆成 f0Base（IOR×specularColor，先 clamp）与 specularWeight（factor×纹理 A）。
    // 未启用扩展时 F0 仍按核心 MR 混合 metallic，数值路径逐字节不变。
    var F0 = gltfPbrF0(albedo, metallic);
    var f0Base = vec3f(select(0.04, iorF0, hasIor));
    var specularWeight = 1.0;
    if (hasSpecular) {
        f0Base = gltfPbrSpecularF0Base(iorF0, pbr.specularColor.rgb, specularColorTex);
        specularWeight = pbr.specularIor.x * specularA;
    }
    let f0 = f0Base * specularWeight;
    let f90 = vec3f(specularWeight);
    let transmissionActive = hasOpticalTransmission && transmissionT > 0.0 && metallic < 1.0;
    let iorScale = gltfPbrTransmissionIorScale(pbr.specularIor.y, iorCompatibility);
    var ray = vec3f(0.0);
    if (transmissionActive && volumeThickness > 0.0) {
        let eta = 1.0 / max(pbr.specularIor.y, 1.0);
        ray = gltfPbrTransmissionRay(normal, wo, volumeThickness, fsInput.modelScaleAndOrientation.xyz, eta);
    }
    let volumeTransmission = gltfPbrVolumeAttenuation(length(ray), pbr.volume.y, pbr.volumeColor.rgb);
    // P-04：官方 pbr.frag:142-149 —— 薄膜光谱反射率 I 一次性算好（NdotV 后），
    // 介电基底取 f0Base（specular 扩展）或 0.04（核心 MR），金属基底取 albedo。
    var iridFactor = 0.0;
    var iridDielectric = vec3f(0.0);
    var iridMetallic = vec3f(0.0);
    if (gltfPbrHasFeature(V_BIT_IRIDESCENCE)) {
        if (!iorCompatibility) {
            iridDielectric = gltfPbrEvalIridescence(
                1.0, pbr.iridescence.y, NdotV, iridescenceThickness, f0Base);
        }
        iridMetallic = gltfPbrEvalIridescence(
            1.0, pbr.iridescence.y, NdotV, iridescenceThickness, albedo);
        // thickness=0 时干涉退化，关闭薄膜。
        iridFactor = select(iridescenceFactor, 0.0, iridescenceThickness <= 0.0);
    }

    // P-05 旧各向异性初始化，已注释；新实现按 O3：切线基参与着色法线，UV 用法线贴图同频 UV。
    // var tbn = gltfPbrFallbackTBN(normal);
    // var anisoAlphas = vec2f(0.0, 0.0);
    // if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
    //     tbn = gltfPbrAnisotropyFrame(
    //         geometricNormal, worldPosition, uv, vertexTangent,
    //         anisotropyDir, pbr.anisotropy.y);
    //     anisoAlphas = gltfPbrAnisotropicAlphas(roughness, anisotropyStrength);
    // }
    var tbn : mat3x3f;
    var anisoAlphas : vec2f;
    if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
        tbn = gltfPbrAnisoFrame(
            normal, geometricNormal, worldPosition, normalUv, vertexTangent,
            anisotropyDir, pbr.anisotropy.y, frontFacing);
        anisoAlphas = gltfPbrAnisoAlphas(roughness, anisotropyStrength);
    }

    var Lo = vec3f(0.0);
    let lightRange = gltfPbrPrepareLights(fsInput.position, worldPosition);

    if (lightRange.total > 0u) {
        for (var i : u32 = 0u; i < lightRange.total; i = i + 1u) {
            let slot = gltfPbrLightSlot(lightRange, i);
            if (slot >= u_lights.lightNumber) {
                continue;
            }
            let light = u_lights.lights[slot];
            let incidentLight = gltfPbrPunctualLightAt(light, worldPosition);
            let wi = incidentLight.xyz;
            let attenuation = incidentLight.w;

            let NdotL = max(dot(normal, wi), 0.0);
            let radiance = light.color * attenuation * NdotL;
            var halfVector = normalize(wi + wo);
            if ((hasOpticalTransmission || iorCompatibility) && dot(wi + wo, wi + wo) <= 1e-12) {
                halfVector = normal;
            }
            let VdotH = dot(halfVector, wo);
            // P-05 旧 NDF（各向异性 D）+ 各向同性 V，已注释；新实现按 O3 brdf.glsl:189-203 用 V·D 整体替换。
            // var NDF = DistributionGGX(normal, halfVector, roughness);
            // if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
            //     NDF = gltfPbrAnisotropicD(normal, tbn[0], tbn[1], halfVector, anisoAlphas.x, anisoAlphas.y);
            // }
            // let G = geometrySmithHeightCorrelated(normal, wo, wi, roughness);
            // let specNoF = (NDF * G) / max(4.0 * NdotV * NdotL, 0.0001);
            var specNoF : f32;
            if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
                let anisoD = gltfPbrAnisoD(
                    clamp(dot(normal, halfVector), 0.001, 1.0),
                    dot(tbn[0], halfVector), dot(tbn[1], halfVector),
                    anisoAlphas.x, anisoAlphas.y);
                let anisoV = gltfPbrAnisoV(
                    NdotL, NdotV,
                    dot(tbn[1], wo), dot(tbn[0], wo),
                    dot(tbn[0], wi), dot(tbn[1], wi),
                    anisoAlphas.x, anisoAlphas.y);
                specNoF = anisoV * anisoD;
            } else if (hasOpticalTransmission) {
                specNoF = gltfPbrTransmissionGgx(NdotL, NdotV,
                    clamp(dot(normal, halfVector), 0.0, 1.0), roughness * roughness);
            } else {
                let NDF = DistributionGGX(normal, halfVector, roughness);
                let G = geometrySmithHeightCorrelated(normal, wo, wi, roughness);
                specNoF = (NDF * G) / max(4.0 * NdotV * NdotL, 0.0001);
            }
            var diffuse : vec3f;
            var specular : vec3f;
            var metalLayer : vec3f;
            var dielectricFresnel = vec3f(0.0);
            if (usesDielectricLayers) {
                // O3 pbr.frag:261/266/315-334：介电与金属分别算 Fresnel，按 metallic 混贡献。
                let Fd = gltfPbrSpecularFresnelSchlick(f0, f90, VdotH);
                dielectricFresnel = Fd;
                let Fm = gltfPbrSpecularFresnelSchlick(albedo, vec3f(1.0), VdotH);
                diffuse = gltfPbrDiffuse(Fd, albedo, 0.0);
                specular = specNoF * Fd;
                metalLayer = specNoF * Fm;
            } else {
                let F = fresnelSchlick(max(VdotH, 0.0), F0);
                diffuse = gltfPbrDiffuse(F, albedo, metallic);
                specular = specNoF * F;
                metalLayer = vec3f(0.0);
            }

            let visibility = getVisibilityOflight(light, worldPosition, normal);
            // P-04：官方 pbr.frag:315-321 —— 薄膜 I 整体替换 Fresnel 后按 factor mix。
            var dielectricLayer = diffuse + specular;
            var metalLayerIrid = metalLayer;
            if (iridFactor > 0.0) {
                if (!iorCompatibility) {
                    let filmDiffuse = gltfPbrDiffuse(iridDielectric, albedo, 0.0);
                    dielectricLayer = mix(
                        dielectricLayer, filmDiffuse + specNoF * iridDielectric, iridFactor);
                    dielectricFresnel = mix(dielectricFresnel, iridDielectric, iridFactor);
                }
                metalLayerIrid = mix(metalLayer, specNoF * iridMetallic, iridFactor);
            }
            let baseLayer = mix(dielectricLayer, metalLayerIrid, metallic);
            var layerContribution = baseLayer * radiance * visibility;
            if (transmissionActive) {
                let exitWorld = worldPosition + ray;
                let exitLight = gltfPbrPunctualLightAt(light, exitWorld);
                let btdf = gltfPbrPunctualTransmission(normal, wo, exitLight.xyz,
                    rawRoughness * rawRoughness * iorScale, f0, f90);
                let transmitted = btdf * light.color * exitLight.w * visibility * volumeTransmission * albedo;
                let diffuseRadiance = radiance * visibility * albedo / 3.14159265359;
                layerContribution += (transmitted - diffuseRadiance)
                    * (vec3f(1.0) - dielectricFresnel) * (1.0 - metallic) * transmissionT;
            }

            // sheen：Charlie 分布覆盖在 base 之上。
            // P-03：O3 pbr.frag:328-341 —— sheen = NdotL·BRDF(color,D,ν)，base 先按
            // min(1−max3·E(VdotN), 1−max3·E(LdotN)) 削减（能量守恒），clearcoat 再 mix 覆盖。
            if (hasSheen) {
                let sheenLobe = gltfPbrSheenBRDF(normal, wo, wi, sheenColor, sheenRoughness);
                let sheenScale = min(
                    1.0 - sheenMax * sheenE_V,
                    1.0 - sheenMax * textureSampleLevel(
                        u_ibl_sheen_lut, u_sampler_ibl_sheen_lut,
                        clamp(vec2f(NdotL, sheenRoughness), vec2f(0.0), vec2f(1.0)), 0.0).r);
                if (hasTransmission) {
                    layerContribution = layerContribution * sheenScale + sheenLobe * radiance * visibility;
                } else {
                    layerContribution = (baseLayer * sheenScale + sheenLobe) * radiance * visibility;
                }
            }
            // P-02：O3 pbr.frag:323-337 —— 清漆按 mix(weight) 覆盖在 base+sheen 之上，
            // 而不是相加；lobe 内部不含 Fresnel，F 已计入 ccWeight。
            if (hasClearcoat) {
                let intensityCC = light.color * attenuation;
                let lcc = intensityCC * gltfPbrClearcoatPunctualBRDF(ccNormal, wo, wi, ccRoughness) * visibility;
                layerContribution = mix(layerContribution, vec3f(lcc), ccWeight);
            }

            Lo = Lo + layerContribution;
        }
    }

    var ambientIbl = vec3f(0.0);
    var specularIbl = vec3f(0.0);
    var sheenIbl = vec3f(0.0);
    let localAmbient = u_lights.ambient.color * u_lights.ambient.intensity * albedo * ao;
    let iblEnabled = u_ibl_base_info.enable_ibl == 1;
    if (iblEnabled || hasOpticalTransmission || iorCompatibility) {
        if (iblEnabled) {
            let sh = f32_to_vec3f(&u_ibl_base_info.sh, u_ibl_base_info.use_ibl_index);
            if (u_ibl_base_info.filament_sh == 1) {
                ambientIbl = get_diffuse_from_ibl_filament(normal, albedo, ao, sh);
            } else {
                ambientIbl = get_diffuse_from_ibl(normal, albedo, ao, sh);
            }
        }
        // P-05 旧内联 bentNormal，已注释；新实现按 O3 ibl.glsl:125-144（不含 D-4 非规范 mix）。
        // var reflection = reflect(-wo, normal);
        // if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
        //     let anisotropy = anisotropyStrength;
        //     let anisotropicB = tbn[1];
        //     let anisotropicTangent = cross(anisotropicB, wo);
        //     let anisotropicNormal = cross(anisotropicTangent, anisotropicB);
        //     let bendFactor = 1.0 - anisotropy * (1.0 - roughness);
        //     let bendFactor2 = bendFactor * bendFactor;
        //     let bendFactor4 = bendFactor2 * bendFactor2;
        //     let bentNormal = normalize(mix(anisotropicNormal, normal, bendFactor4));
        //     reflection = normalize(reflect(-wo, bentNormal));
        // }
        var reflection = reflect(-wo, normal);
        if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
            // 官方调用处传 anisotropicB（= tbn[1]），不是 tangent。
            let bentNormal = gltfPbrAnisoIblBentNormal(
                normal, wo, roughness, anisotropyStrength, tbn[1]);
            reflection = normalize(reflect(-wo, bentNormal));
        }
        let iblRoughness = select(roughness, rawRoughness, hasOpticalTransmission);
        var prefiltered = vec3f(0.0);
        if (iblEnabled) {
            let mipLevel = iblRoughness * f32(u_ibl_base_info.mip_level);
            prefiltered = textureSampleLevel(
                u_ibl_prefiltered, u_sampler_ibl_prefiltered, reflection, mipLevel).rgb;
        }
        let envBRDF = textureSampleLevel(
            u_ibl_dfg_lut, u_sampler_ibl_dfg_lut, vec2f(NdotV, iblRoughness), 0.0).rg;
        // transmission.z = IBL 强度（场景可配置，默认 1×，对齐官方 u_EnvIntensity 口径）。
        if (hasOpticalTransmission) {
            let ambientDiffuse = ambientIbl + localAmbient;
            var diffuseInput = ambientDiffuse;
            //#ifTexture transmissionBackdrop
            if (transmissionActive && all(u_transmissionViewport.zw > vec2f(0.0))) {
                let viewport = u_transmissionViewport;
                let size = vec2f(textureDimensions(u_transmissionBackground));
                let exitClip = VP * vec4f(worldPosition + ray, 1.0);
                let pixel = gltfPbrTransmissionPixel(fsInput.position.xy, exitClip, viewport, dot(ray, ray) > 0.0);
                let lod = gltfPbrTransmissionLod(size.x, f32(textureNumLevels(u_transmissionBackground)),
                    rawRoughness, iorScale);
                let background = textureSampleLevel(u_transmissionBackground, u_samplerTransmission, pixel / size, lod).rgb;
                let splitSum = f0 * envBRDF.x + f90 * envBRDF.y;
                let transmitted = (vec3f(1.0) - splitSum) * background * volumeTransmission * albedo;
                diffuseInput = mix(ambientDiffuse, transmitted, transmissionT);
            }
            //#endif
            let Fdi = gltfPbrIblGgxFresnel(NdotV, iblRoughness, f0Base, specularWeight, envBRDF);
            let Fme = gltfPbrIblGgxFresnel(NdotV, iblRoughness, albedo, 1.0, envBRDF);
            let dielectric = mix(Fdi, iridDielectric, iridFactor);
            let metal = mix(Fme, iridMetallic, iridFactor);
            ambientIbl = diffuseInput * (vec3f(1.0) - dielectric) * (1.0 - metallic);
            specularIbl = prefiltered * mix(dielectric, metal, metallic) * pbr.transmission.z;
        } else if (usesDielectricLayers) {
            // O3 pbr.frag:198-202/219：split-sum 多次散射 Fresnel 直接作 mix 权重（LUT 不再二次应用）。
            let Fdi = select(gltfPbrIblGgxFresnel(NdotV, roughness, f0Base, specularWeight, envBRDF),
                vec3f(1.0), fullIorFresnel);
            let Fme = gltfPbrIblGgxFresnel(NdotV, roughness, albedo, 1.0, envBRDF);
            var specIblDielectric = prefiltered * Fdi;
            var specIblMetallic = prefiltered * Fme;
            let ambientDiffuse = ambientIbl + select(vec3f(0.0), localAmbient, iorCompatibility);
            var ambIbl = gltfPbrIblDiffuse(Fdi, metallic, ambientDiffuse);
            if (iridFactor > 0.0) {
                // 官方 pbr.frag:204-207：薄膜 I 整体替换 Fresnel，再按 factor mix。
                if (!iorCompatibility) {
                    specIblDielectric = mix(
                        specIblDielectric, prefiltered * iridDielectric, iridFactor);
                    ambIbl = mix(ambIbl, gltfPbrIblDiffuse(iridDielectric, metallic, ambientDiffuse), iridFactor);
                }
                specIblMetallic = mix(specIblMetallic, prefiltered * iridMetallic, iridFactor);
            }
            specularIbl = mix(specIblDielectric, specIblMetallic, metallic) * pbr.transmission.z;
            ambientIbl = ambIbl;
        } else {
            let Fibl = fresnelSchlickRoughness(NdotV, F0, roughness);
            let baseSpecIbl = prefiltered * gltfPbrEnvBRDF(Fibl, envBRDF);
            var specIbl = baseSpecIbl;
            var ambIbl = gltfPbrIblDiffuse(Fibl, metallic, ambientIbl);
            if (iridFactor > 0.0) {
                // 核心 MR：薄膜 I 同时替换介电与金属 Fresnel（官方 pbr.frag:204-207）。
                let iridEnvDielectric = prefiltered * gltfPbrEnvBRDF(iridDielectric, envBRDF);
                let iridEnvMetallic = prefiltered * gltfPbrEnvBRDF(iridMetallic, envBRDF);
                specIbl = mix(specIbl, mix(iridEnvDielectric, iridEnvMetallic, metallic), iridFactor);
                ambIbl = mix(ambIbl, gltfPbrIblDiffuse(iridDielectric, metallic, ambientIbl), iridFactor);
            }
            specularIbl = specIbl * pbr.transmission.z;
            ambientIbl = ambIbl;
        }
        // P-03：O3 ibl.glsl:148-160 getIBLRadianceCharlie + pbr.frag:214-232。
        // Charlie 环境资源无 cmgen 可用；复用 u_ibl_prefiltered（GGX 预滤波），登记为偏离 D10。
        // lod 用 sheenRoughness（感知粗糙度，非 αg）；brdf 取 Charlie LUT 的 B 通道；
        // base IBL 以 1−max3·E(NdotV)（R 通道）削减，避免能量增益。
        if (hasSheen) {
            let sheenBrdf = textureSampleLevel(
                u_ibl_sheen_lut, u_sampler_ibl_sheen_lut,
                clamp(vec2f(NdotV, sheenRoughness), vec2f(0.0), vec2f(1.0)), 0.0).b;
            let sheenLod = sheenRoughness * f32(u_ibl_base_info.mip_level);
            let sheenEnv = textureSampleLevel(
                u_ibl_prefiltered, u_sampler_ibl_prefiltered, reflection, sheenLod).rgb;
            sheenIbl = select(vec3f(0.0), sheenEnv * sheenColor * sheenBrdf * pbr.transmission.z, iblEnabled);
            let sheenScaleIBL = 1.0 - sheenMax * sheenE_V;
            ambientIbl = ambientIbl * sheenScaleIBL;
            specularIbl = specularIbl * sheenScaleIBL;
        }
    }

    let ambient = select(localAmbient, vec3f(0.0), hasOpticalTransmission || iorCompatibility) + ambientIbl;
    var baseRadiance = ambient + specularIbl + sheenIbl;
    if (hasClearcoat && (iblEnabled || hasOpticalTransmission || iorCompatibility)) {
        // P-02：O3 pbr.frag:210-221 —— 清漆用独立法线取 mip0 锐利环境反射，
        // 再以同一 weight 覆盖 base+punctual 之外的环境项；lod 用感知粗糙度而非 α。
        let ccReflection = reflect(-wo, ccNormal);
        let ccLod = ccRoughness * f32(u_ibl_base_info.mip_level);
        var ccIBL = vec3f(0.0);
        if (iblEnabled) {
            ccIBL = textureSampleLevel(
                u_ibl_prefiltered, u_sampler_ibl_prefiltered, ccReflection, ccLod).rgb * pbr.transmission.z;
        }
        baseRadiance = mix(baseRadiance, ccIBL, ccWeight);
    }
    let direct = baseRadiance + Lo;
    // O3 pbr.frag:356：清漆层在 emission 之上，emission 随 weight 衰减。
    let emissiveFinal = emissiveColor * emissiveIntensity * (1.0 - ccWeight);
    // color.rgb 已在 gltfPbrDiffuse/gltfPbrF0/ambient 中消费，此处不得再次相乘
    // （暗金属 baseColor≈0.01 时会二次衰减到全黑；unlit 分支同理不再乘）。
    return vec4f(direct + emissiveFinal, color.a);
}

#replace user_shader_function_code

@fragment fn fs(fsInput : st_vertex_output, @builtin(front_facing) frontFacing : bool) -> ST_GBuffer {
#includeFile "gbuffers/commonGBufferValue.wgsl"
    init_system_fs();

    let pbr = u_gltfPbr_uniform;
    // uv / uv1 / normal / metallic / roughness / ao / emissiveRGB / albedo / materialColor
    // 已由 commonGBufferValue.wgsl 声明，此处只赋值，避免重复声明。

    // S2-C1 纹理链：baseColor rgb sRGB 已由纹理格式解码；alpha 为线性；与 factor 相乘。
    materialColor = pbr.baseColorFactor;
    if (gltfPbrHasFeature(V_BIT_BASE_COLOR_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvBaseColorExtra.z),
            pbr.uvBaseColor, pbr.uvBaseColorExtra);
        materialColor = materialColor * textureSample(u_texture_baseColor, u_sampler_baseColor, uvT);
    }
    if (gltfPbrHasFeature(V_BIT_VERTEX_COLOR)) {
        materialColor *= vec4f(fsInput.color, fsInput.colorAlpha);
    }

    metallic = pbr.mrAlpha.x;
    var rawRoughness = pbr.mrAlpha.y;
    roughness = max(pbr.mrAlpha.y, 0.0001);
    if (gltfPbrHasFeature(V_BIT_MR_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvMetallicRoughnessExtra.z),
            pbr.uvMetallicRoughness, pbr.uvMetallicRoughnessExtra);
        let mr = textureSample(u_texture_metallicRoughness, u_sampler_metallicRoughness, uvT);
        metallic = metallic * mr.b;
        rawRoughness *= mr.g;
        roughness = max(roughness * mr.g, 0.0001);
    }

    ao = pbr.mrAlpha.z;
    if (gltfPbrHasFeature(V_BIT_OCCLUSION_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvOcclusionExtra.z),
            pbr.uvOcclusion, pbr.uvOcclusionExtra);
        let occlusionTex = textureSample(u_texture_occlusion, u_sampler_occlusion, uvT);
        ao = 1.0 + pbr.uvOcclusionExtra.w * (occlusionTex.r - 1.0);
    }

    emissiveRGB = pbr.emissiveFactor.rgb;
    if (gltfPbrHasFeature(V_BIT_EMISSIVE_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvEmissiveExtra.z),
            pbr.uvEmissive, pbr.uvEmissiveExtra);
        emissiveRGB = emissiveRGB * textureSample(u_texture_emissive, u_sampler_emissive, uvT).rgb;
    }

    // P-01：specularTexture 取线性 A，specularColorTexture 取 sRGB 解码后的 RGB；缺席分量恒 1。
    let specularFlags = u32(pbr.specularIor.w + 0.5);
    var specularA = 1.0;
    //#ifTexture specular
    if ((specularFlags & V_SPECULAR_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvSpecularExtra.z),
            pbr.uvSpecular, pbr.uvSpecularExtra);
        specularA = textureSample(u_texture_specular, u_sampler_specular, uvT).a;
    }
    //#endif
    var specularColorTex = vec3f(1.0);
    //#ifTexture specularColor
    if ((specularFlags & V_SPECULAR_COLOR_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvSpecularColorExtra.z),
            pbr.uvSpecularColor, pbr.uvSpecularColorExtra);
        specularColorTex = textureSample(u_texture_specularColor, u_sampler_specularColor, uvT).rgb;
    }
    //#endif

    let hasTransmission = gltfPbrHasFeature(V_BIT_TRANSMISSION) && pbr.transmission.x > 0.0;
    var transmissionTex = 1.0;
    //#ifTexture transmission
    if (hasTransmission) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvTransmissionExtra.z),
            pbr.uvTransmission, pbr.uvTransmissionExtra);
        transmissionTex = textureSample(u_texture_transmission, u_sampler_transmission, uvT).r;
    }
    //#endif
    let transmissionT = gltfPbrTransmissionFactor(pbr.transmission.x, transmissionTex);
    let hasVolumeBoundary = hasTransmission && gltfPbrHasFeature(V_BIT_VOLUME) && pbr.volume.x > 0.0;
    let volumeFrontFacing = frontFacing != (fsInput.modelScaleAndOrientation.w < 0.0);
    let materialFrontFacing = select(frontFacing, volumeFrontFacing, hasVolumeBoundary);
    var volumeThickness = select(0.0, pbr.volume.x, hasVolumeBoundary);
    //#ifTexture volumeThickness
    if (hasVolumeBoundary && pbr.specularIor.z < 0.5) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvVolumeThicknessExtra.z),
            pbr.uvVolumeThickness, pbr.uvVolumeThicknessExtra);
        volumeThickness *= textureSample(u_texture_volumeThickness, u_sampler_volumeThickness, uvT).g;
    }
    //#endif
    if (hasTransmission) {
        metallic = clamp(metallic, 0.0, 1.0);
        rawRoughness = clamp(rawRoughness, 0.0, 1.0);
        roughness = max(rawRoughness, 0.0001);
    }

    let geometricNormal = normalize(fsInput.normal);
    normal = geometricNormal;

    // P-02：clearcoat 三张纹理逐像素调制 factor/roughness/normal；缺席分量恒 1 / 几何法线。
    let ccFlags = u32(pbr.clearcoat.w + 0.5);
    var ccFactor = pbr.clearcoat.x;
    //#ifTexture clearcoat
    if ((ccFlags & V_CLEARCOAT_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvClearcoatExtra.z),
            pbr.uvClearcoat, pbr.uvClearcoatExtra);
        ccFactor = ccFactor * textureSample(u_texture_clearcoat, u_sampler_clearcoat, uvT).r;
    }
    //#endif
    var ccRough = pbr.clearcoat.y;
    //#ifTexture clearcoatRoughness
    if ((ccFlags & V_CLEARCOAT_ROUGHNESS_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvClearcoatRoughnessExtra.z),
            pbr.uvClearcoatRoughness, pbr.uvClearcoatRoughnessExtra);
        ccRough = ccRough * textureSample(
            u_texture_clearcoatRoughness, u_sampler_clearcoatRoughness, uvT).g;
    }
    //#endif
    // D5：清漆粗糙度独立 clamp[0,1]，不套基础层 max(...,1e-4)。
    let ccRoughness = clamp(ccRough, 0.0, 1.0);
    var ccNormal = geometricNormal;
    //#ifTexture clearcoatNormal
    if ((ccFlags & V_CLEARCOAT_NORMAL_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvClearcoatNormalExtra.z),
            pbr.uvClearcoatNormal, pbr.uvClearcoatNormalExtra);
        let mapNormal = textureSample(u_texture_clearcoatNormal, u_sampler_clearcoatNormal, uvT).rgb * 2.0 - vec3f(1.0);
        let tbn = getTBN_ForNormalMapSafe(geometricNormal, fsInput.worldPosition, uvT, fsInput.tangent.xyz);
        ccNormal = normalize(tbn * normalize(vec3f(mapNormal.xy * pbr.clearcoat.z, mapNormal.z)));
    }
    //#endif
    if (!hasVolumeBoundary && pbr.doubleSided == 1u && !frontFacing) {
        ccNormal = -ccNormal;
    }

    // P-03：sheen 两纹理逐像素调制 color/roughness；缺席分量恒 1。
    let sheenFlags = pbr.sheenFlags;
    var sheenColor = pbr.sheen.rgb;
    //#ifTexture sheenColor
    if ((sheenFlags & V_SHEEN_COLOR_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvSheenColorExtra.z),
            pbr.uvSheenColor, pbr.uvSheenColorExtra);
        sheenColor = sheenColor * textureSample(u_texture_sheenColor, u_sampler_sheenColor, uvT).rgb;
    }
    //#endif
    var sheenRough = pbr.sheen.a;
    //#ifTexture sheenRoughness
    if ((sheenFlags & V_SHEEN_ROUGHNESS_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvSheenRoughnessExtra.z),
            pbr.uvSheenRoughness, pbr.uvSheenRoughnessExtra);
        sheenRough = sheenRough * textureSample(
            u_texture_sheenRoughness, u_sampler_sheenRoughness, uvT).a;
    }
    //#endif
    let sheenRoughness = clamp(sheenRough, 0.0, 1.0);

    // P-04：iridescence factor(R 线性) × 纹理 R；thickness 无纹理时取 maximum，有纹理时 mix(min,max,G)。
    var iridescenceFactor = pbr.iridescence.x;
    var iridescenceThickness = pbr.iridescence.w;
    let iridFlags = pbr.iridescenceFlags;
    //#ifTexture iridescence
    if ((iridFlags & V_IRIDESCENCE_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvIridescenceExtra.z),
            pbr.uvIridescence, pbr.uvIridescenceExtra);
        iridescenceFactor = iridescenceFactor
            * textureSample(u_texture_iridescence, u_sampler_iridescence, uvT).r;
    }
    //#endif
    //#ifTexture iridescenceThickness
    if ((iridFlags & V_IRIDESCENCE_THICKNESS_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvIridescenceThicknessExtra.z),
            pbr.uvIridescenceThickness, pbr.uvIridescenceThicknessExtra);
        iridescenceThickness = mix(pbr.iridescence.z, pbr.iridescence.w,
            textureSample(u_texture_iridescenceThickness, u_sampler_iridescenceThickness, uvT).g);
    }
    //#endif

    // P-05：O3 getNormalInfo() 用 normalTexture 的 UV 构造切线基；与 anisotropyTexture 采样 UV 分开。
    var normalUv = uv;
    var uvA = uv;
    var anisotropyDir = vec2f(1.0, 0.0);
    var anisotropyStrength = pbr.anisotropy.x;
    let hasAnisotropyTexture =
        gltfPbrHasFeature(V_BIT_ANISOTROPY) && pbr.anisotropy.z > 0.5;
    //#ifTexture anisotropy
    if (hasAnisotropyTexture) {
        uvA = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvAnisotropyExtra.z),
            pbr.uvAnisotropy, pbr.uvAnisotropyExtra);
        let anisotropySample = textureSample(u_texture_anisotropy, u_sampler_anisotropy, uvA);
        anisotropyDir = anisotropySample.rg * 2.0 - vec2f(1.0);
        // O2 KHR_materials_anisotropy：B 通道是 [0,1] 强度因子，逐像素乘材质 anisotropyStrength。
        anisotropyStrength = clamp(anisotropyStrength * anisotropySample.b, 0.0, 1.0);
    }
    //#endif

    if (gltfPbrHasFeature(V_BIT_NORMAL_TEXTURE)) {
        // RFC-01/O2：法线纹理 UV = texCoord 选择 + 该 textureInfo 自身的 KHR_texture_transform。
        // 每个材质按自己的 transform 走，无需按资产/几何做任何分支。
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvNormalExtra.z),
            pbr.uvNormal, pbr.uvNormalExtra);
        normalUv = uvT;
        let mapNormal = textureSample(u_texture_normal, u_sampler_normal, uvT).rgb * 2.0 - vec3f(1.0);
        let scale = pbr.uvNormalExtra.w;
        // WebGPU 的 UV V 轴方向与 WebGL 相反，方向修正与退化保护统一在安全 TBN 内处理。
        let tbn = getTBN_ForNormalMapSafe(
            normal, fsInput.worldPosition, uvT, fsInput.tangent.xyz);
        normal = normalize(tbn * normalize(vec3f(mapNormal.xy * scale, mapNormal.z)));
    }
    // RFC-04 D5：双面材质背面法线必须在光照前取反；单面材质不受影响。
    if (!hasVolumeBoundary && pbr.doubleSided == 1u && !frontFacing) {
        normal = -normal;
    }

    albedo = materialColor.rgb;
    emissiveIntensity = vec3f(pbr.emissiveFactor.a);
    acceptShadow = 1;
    shadowKind = 0;
    acceptlight = 1;
    // RFC-03 C4：unlit 在 defer 路径写 materialKind=0，全屏光照阶段直接输出颜色。
    materialKind = select(1u, 0u, pbr.shadingModel == 1u);
    //S5-1：合并为 shadow 单字节写入 pbr.b 低 8 位
    shadow = encodeShadowToU8bit(acceptShadow, shadowKind);
    RMAO = vec3f(roughness, metallic, ao);

    // The material's positive thickness factor defines the boundary, including zero-thickness texels.
    if (hasVolumeBoundary && !materialFrontFacing) {
        discard;
    }

    // RFC-04 D5：alpha >= cutoff 保留（legacy 的 <= 属冻结边界，不在新材质复用）。
    if (pbr.alphaMode == 1u && materialColor.a < pbr.mrAlpha.w) {
        discard;
    }

    materialColor.a = select(1.0, clamp(materialColor.a, 0.0, 1.0), pbr.alphaMode == 2u);

    // S5-4：纹理采样后的逐像素派生量 → lobePixel0 固定槽（三 renderMode 共用）。
    // 不重采样材质纹理；per-material 常量已在 st_materialParams（S5-3）。
    deferSpecularA = specularA;
    deferSpecularColorTex = specularColorTex;
    deferCcFactor = ccFactor;
    deferCcRoughness = ccRoughness;
    deferCcNormal = ccNormal;
    deferSheenColor = sheenColor;
    deferSheenRoughness = sheenRoughness;
    deferAnisoDir = anisotropyDir;
    // lobeFlags：feature 位 19–24 → bit0–5（快速开关，与 featureMask 同源，不新造位表）。
    lobeFlags =
        (select(0u, 1u, gltfPbrHasFeature(19u)) << 0u) |
        (select(0u, 1u, gltfPbrHasFeature(20u)) << 1u) |
        (select(0u, 1u, gltfPbrHasFeature(21u)) << 2u) |
        (select(0u, 1u, gltfPbrHasFeature(22u)) << 3u) |
        (select(0u, 1u, gltfPbrHasFeature(23u)) << 4u) |
        (select(0u, 1u, gltfPbrHasFeature(24u)) << 5u);

#replace user_shader_code

#weStart
    #renderMode forward Msaa blend transmission clusteredForward clusteredForwardPicking
        if (pbr.shadingModel == 0u) {
            materialColor = gltfPbrLight(
                fsInput, normal, geometricNormal, normalUv, fsInput.tangent, anisotropyDir, anisotropyStrength,
                albedo, metallic, roughness, rawRoughness, ao, materialColor, emissiveRGB, emissiveIntensity,
                specularA, specularColorTex, select(0.0, transmissionT, hasTransmission), volumeThickness,
                ccFactor, ccRoughness, ccNormal,
                sheenColor, sheenRoughness, iridescenceFactor, iridescenceThickness, hasTransmission, materialFrontFacing);
        } else {
            materialColor = vec4f(albedo + emissiveRGB * emissiveIntensity, materialColor.a);
        }
    #renderMode defer
        // GBuffer 阶段不做光照；unlit 直接写最终颜色，deferRender 按 materialKind=0 早退。
        if (pbr.shadingModel == 1u) {
            materialColor = vec4f(albedo + emissiveRGB * emissiveIntensity, materialColor.a);
        }
    #renderMode MsaaInfo
        // 无 color 输出。
#weEnd

    var output : ST_GBuffer;
#tag gbuffers_output
    return output;
}
