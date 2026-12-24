// st_gltfPbr_common.wgsl · S3-4：gltfPbr uniform 结构体、feature 位常量与 UV 变换的共享定义。
// 由 gltfPBR.fs.wgsl 主片元与 entity/shadowmap/mask.fs.wgsl（MASK 阴影片元裁剪）共用，
// 保证两处对 u_gltfPbr_uniform 的布局与语义完全一致（等价重构，展开后逐字不变）。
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
    transmission : vec4f,      // x=transmissionFactor, y=IBL 强度, z 保留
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
// S5-5：feature 位 19–24 由 function/brdf/gltfPbrLight.wgsl 统一定义（共享函数只读同一位表）。
const V_BIT_TRANSMISSION : u32 = 25u;
const V_BIT_VOLUME : u32 = 26u;

fn gltfPbrHasFeature(featureMaskLow : u32, featureMaskHigh : u32, bit : u32) -> bool {
    if (bit < 32u) {
        return (featureMaskLow & (1u << bit)) != 0u;
    }
    return (featureMaskHigh & (1u << (bit - 32u))) != 0u;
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
    // S6-7 W2a：单语句 if 改为 select，等价且无分支。
    return select(uv0, uv1, texCoord >= 0.5);
}
