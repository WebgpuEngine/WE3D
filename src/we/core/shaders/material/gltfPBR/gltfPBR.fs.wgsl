// gltfPBR.fs.wgsl · S2-B2 新材质主 FS / S2-D1-D3 批 B lobe 集成 / S2-C1 纹理链
// S5-5：共享函数把 featureMask 改为函数参数，uniformity 诊断下沉到共享函数属性。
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

// S3-4：uniform 结构体、feature 位常量与 UV 变换抽至共享 include，
// 与 entity/shadowmap/mask.fs.wgsl（MASK 阴影片元裁剪）共用同一定义；展开后逐字不变。
#includeFile "material/gltfPBR/st_gltfPbr_common.wgsl"

// P-05 旧回退 TBN 与旧 gltfPbrLight 签名注释已于 S6-7 L3a 清理；
// 各向异性切线基由 gltfPbrAnisoFrame 按 O3 公式构造，新签名以 normalUv 作为 O3 getNormalInfo 的 UV。
// S5-5：gltfPbrPunctualLightAt 已移入 function/brdf/gltfPbrLight.wgsl，forward/defer 共用。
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

// S5-5：forward 侧 hook。保留 clustered 查表与真实透射背景采样，共享数学体只调用 hook。
fn gltfPbrLightPrepareLightsHook(position : vec4f, worldPosition : vec3f) -> st_gltfPbrLightRange {
    return gltfPbrPrepareLights(position, worldPosition);
}

fn gltfPbrLightSlotHook(range : st_gltfPbrLightRange, index : u32) -> u32 {
    return gltfPbrLightSlot(range, index);
}

fn gltfPbrLightTransmissionBackdropHook(
    screenPosition : vec4f,
    worldPosition : vec3f,
    ray : vec3f,
    iorScale : f32,
    rawRoughness : f32,
    transmissionT : f32,
    envBRDF : vec2f,
    f0 : vec3f,
    f90 : vec3f,
    volumeTransmission : vec3f,
    albedo : vec3f,
    ambientDiffuse : vec3f,
    dispersion : f32) -> vec3f
{
    //#ifTexture transmissionBackdrop
    if (all(u_transmissionViewport.zw > vec2f(0.0))) {
        let viewport = u_transmissionViewport;
        let size = vec2f(textureDimensions(u_transmissionBackground));
        let exitClip = VP * vec4f(worldPosition + ray, 1.0);
        let pixel = gltfPbrTransmissionPixel(screenPosition.xy, exitClip, viewport, dot(ray, ray) > 0.0);
        let splitSum = f0 * envBRDF.x + f90 * envBRDF.y;
        var background : vec3f;
        // S9-1-d · KHR_materials_dispersion：官方 halfSpread=(ior-1)*0.025*dispersion，
        // 三通道 ior=ior±halfSpread 分别采样 backdrop 取各自通道（dispersion=0 退化为单 ior）。
        if (dispersion > 0.0) {
            let halfSpread = (iorScale - 1.0) * 0.025 * dispersion;
            var dispersed : vec3f;
            let iors = array<f32, 3>(iorScale - halfSpread, iorScale, iorScale + halfSpread);
            for (var i = 0; i < 3; i = i + 1) {
                let lodI = gltfPbrTransmissionLod(size.x, f32(textureNumLevels(u_transmissionBackground)),
                    rawRoughness, iors[i]);
                let sampleI = textureSampleLevel(u_transmissionBackground, u_samplerTransmission, pixel / size, lodI).rgb;
                dispersed[i] = sampleI[i];
            }
            background = dispersed;
        } else {
            let lod = gltfPbrTransmissionLod(size.x, f32(textureNumLevels(u_transmissionBackground)),
                rawRoughness, iorScale);
            background = textureSampleLevel(u_transmissionBackground, u_samplerTransmission, pixel / size, lod).rgb;
        }
        let transmitted = (vec3f(1.0) - splitSum) * background * volumeTransmission * albedo;
        return mix(ambientDiffuse, transmitted, transmissionT);
    }
    //#endif
    return ambientDiffuse;
}

#includeFile "function/brdf/gltfPbrLight.wgsl"

// S5-5：薄包装，只装配参数源；数学与 S2 冻结公式逐行同构于共享 include。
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
    frontFacing : bool,
    hasAnisotropy : bool,
    anisoTbn : mat3x3f,
    anisoAlphas : vec2f) -> vec4f
{
    let pbr = u_gltfPbr_uniform;
    // S5-6 D8：aniso frame 由 fs 几何 pass 计算一次并写入 GBuffer，此处直接复用同一矩阵，
    // 不再二次调用含 dpdx/dpdy 的 gltfPbrAnisoFrame（两次导数计算在不同 shader 上下文会分叉，
    // 导致 forward 光照用 frame 与 defer 从 GBuffer 读回的 frame 不一致，端面放射条纹出现楔形缺失）。
    // S8-5 B3：hasAnisotropy 由 fs 入口预算并传入，避免此处重复读 uniform feature 位。
    var p : st_gltfPbrLightParams;
    p.featureMaskLow = pbr.featureMaskLow;
    p.featureMaskHigh = pbr.featureMaskHigh;
    p.specularIor = pbr.specularIor;
    p.specularColor = pbr.specularColor.rgb;
    p.clearcoat = pbr.clearcoat;
    p.sheen = pbr.sheen;
    p.iridescence = pbr.iridescence;
    p.anisotropy = pbr.anisotropy;
    // S6-3：uniform 的 y 是正规化 IBL 强度；共享 BRDF 仍以 .z 消费，打包时映射。
    p.transmission = vec4f(pbr.transmission.x, 0.0, pbr.transmission.y, 0.0);
    p.volume = pbr.volume;
    p.volumeColor = pbr.volumeColor.rgb;
    p.worldPosition = fsInput.worldPosition;
    p.cameraPosition = defaultCameraPosition;
    p.screenPosition = fsInput.position;
    p.modelScaleAndOrientation = fsInput.modelScaleAndOrientation;
    p.normal = normal;
    // S6-7 W1：未消费的 geometricNormal/normalUv/vertexTangent 字段已删。
    // S5-5：forward 用原公式现算 NdotV（-1 哨兵），零漂移；全精度值已独立写入 lobePixel1 供 defer 用。
    p.ndotvOverride = -1.0;
    p.anisotropyDir = anisotropyDir;
    p.anisotropyStrength = anisotropyStrength;
    p.hasAnisotropy = select(0u, 1u, hasAnisotropy);
    p.tbn = anisoTbn;
    p.anisoAlphas = anisoAlphas;
    p.albedo = albedo;
    p.metallic = metallic;
    p.roughness = roughness;
    p.rawRoughness = rawRoughness;
    p.ao = ao;
    p.color = color;
    p.emissiveColor = emissiveColor;
    p.emissiveIntensity = emissiveIntensity;
    p.specularA = specularA;
    p.specularColorTex = specularColorTex;
    p.transmissionT = transmissionT;
    p.volumeThickness = volumeThickness;
    p.ccFactor = ccFactor;
    p.ccRoughness = ccRoughness;
    p.ccNormal = ccNormal;
    p.sheenColor = sheenColor;
    p.sheenRoughness = sheenRoughness;
    p.iridescenceFactor = iridescenceFactor;
    p.iridescenceThickness = iridescenceThickness;
    p.hasTransmission = select(0u, 1u, hasTransmission);
    p.frontFacing = select(0u, 1u, frontFacing);
    // S9-1-d：从 uniform 保留位装配两项新 lobe 参数（仅 forward 消费）。
    // pbr.transmission.z=dispersion, .w=diffuseTransmissionFactor（GltfPBRMaterial 写入）。
    p.extraLobes = vec4f(pbr.transmission.z, pbr.transmission.w, 0.0, 0.0);
    return gltfPbrLightShared(p);
}

#replace user_shader_function_code

@fragment fn fs(fsInput : st_vertex_output, @builtin(front_facing) frontFacing : bool) -> ST_GBuffer {
#includeFile "gbuffers/commonGBufferValue.wgsl"
    init_system_fs();

    let pbr = u_gltfPbr_uniform;
    // S8-5 B2：feature mask 局部化，供本 fs 内所有 gltfPbrHasFeature 调用复用。
    let featureMaskLow = pbr.featureMaskLow;
    let featureMaskHigh = pbr.featureMaskHigh;
    // uv / uv1 / normal / metallic / roughness / ao / emissiveRGB / albedo / materialColor
    // 已由 commonGBufferValue.wgsl 声明，此处只赋值，避免重复声明。

    // S2-C1 纹理链：baseColor rgb sRGB 已由纹理格式解码；alpha 为线性；与 factor 相乘。
    materialColor = pbr.baseColorFactor;
    #ifFeature core.baseColorTexture
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_BASE_COLOR_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvBaseColorExtra.z),
            pbr.uvBaseColor, pbr.uvBaseColorExtra);
        materialColor = materialColor * textureSample(u_texture_baseColor, u_sampler_baseColor, uvT);
    }
    #endFeature
    #ifFeature core.vertexColor
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_VERTEX_COLOR)) {
        materialColor *= vec4f(fsInput.color, fsInput.colorAlpha);
    }
    #endFeature

    metallic = pbr.mrAlpha.x;
    var rawRoughness = pbr.mrAlpha.y;
    // S6-7 G4d：复用局部值，避免同一 uniform 字段重复读取。
    roughness = max(rawRoughness, 0.0001);
    #ifFeature core.metallicRoughnessTexture
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_MR_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvMetallicRoughnessExtra.z),
            pbr.uvMetallicRoughness, pbr.uvMetallicRoughnessExtra);
        let mr = textureSample(u_texture_metallicRoughness, u_sampler_metallicRoughness, uvT);
        metallic = metallic * mr.b;
        rawRoughness *= mr.g;
        roughness = max(roughness * mr.g, 0.0001);
    }
    #endFeature

    ao = pbr.mrAlpha.z;
    #ifFeature core.occlusionTexture
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_OCCLUSION_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvOcclusionExtra.z),
            pbr.uvOcclusion, pbr.uvOcclusionExtra);
        let occlusionTex = textureSample(u_texture_occlusion, u_sampler_occlusion, uvT);
        ao = 1.0 + pbr.uvOcclusionExtra.w * (occlusionTex.r - 1.0);
    }
    #endFeature

    emissiveRGB = pbr.emissiveFactor.rgb;
    #ifFeature core.emissiveTexture
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_EMISSIVE_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvEmissiveExtra.z),
            pbr.uvEmissive, pbr.uvEmissiveExtra);
        emissiveRGB = emissiveRGB * textureSample(u_texture_emissive, u_sampler_emissive, uvT).rgb;
    }
    #endFeature

    // P-01：specularTexture 取线性 A，specularColorTexture 取 sRGB 解码后的 RGB；缺席分量恒 1。
    #ifFeature ext.specular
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
    #elseFeature
    let specularA = 1.0;
    let specularColorTex = vec3f(1.0);
    #endFeature

    // S6-7 G4d：transmission factor 局部缓存（:524 判定与 :534 因数同源）。
    #ifFeature ext.transmission
    let transmissionFactor = pbr.transmission.x;
    let hasTransmission = gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_TRANSMISSION) && transmissionFactor > 0.0;
    var transmissionTex = 1.0;
    #weStart
    #renderMode forward Msaa blend transmission clusteredForward clusteredForwardPicking MsaaInfo
    //#ifTexture transmission
    if (hasTransmission) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvTransmissionExtra.z),
            pbr.uvTransmission, pbr.uvTransmissionExtra);
        transmissionTex = textureSample(u_texture_transmission, u_sampler_transmission, uvT).r;
    }
    //#endif
    #renderMode defer
    // S8-5 #2：defer 的 transmissionT 恒 0（deferRender 置零），透射纹理白采样，跳过。
    #weEnd
    let transmissionT = gltfPbrTransmissionFactor(transmissionFactor, transmissionTex);
    let hasVolumeBoundary = hasTransmission && gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_VOLUME) && pbr.volume.x > 0.0;
    // S3-4：负行列式实例已在 pipeline 层切 frontFace='cw'（见 DrawCommandGenerator.initPipeLine），
    // 硬件 front_facing 已与几何正面一致，不再需要用 orientation 异或补偿，否则双重补偿。
    let volumeFrontFacing = frontFacing;
    let materialFrontFacing = select(frontFacing, volumeFrontFacing, hasVolumeBoundary);
    var volumeThickness = select(0.0, pbr.volume.x, hasVolumeBoundary);
    #elseFeature
    let transmissionT = 0.0;
    let hasTransmission = false;
    let hasVolumeBoundary = false;
    let volumeFrontFacing = frontFacing;
    let materialFrontFacing = frontFacing;
    var volumeThickness = 0.0;
    #endFeature
    #weStart
    #renderMode forward Msaa blend transmission clusteredForward clusteredForwardPicking MsaaInfo
    //#ifTexture volumeThickness
    if (hasVolumeBoundary && pbr.specularIor.z < 0.5) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvVolumeThicknessExtra.z),
            pbr.uvVolumeThickness, pbr.uvVolumeThicknessExtra);
        volumeThickness *= textureSample(u_texture_volumeThickness, u_sampler_volumeThickness, uvT).g;
    }
    //#endif
    #renderMode defer
    // S8-5 #2：defer 的 p.volumeThickness 恒 0（deferRender 置零），厚度纹理白采样，跳过。
    #weEnd
    #ifFeature ext.transmission
    if (hasTransmission) {
        metallic = clamp(metallic, 0.0, 1.0);
        rawRoughness = clamp(rawRoughness, 0.0, 1.0);
        roughness = max(rawRoughness, 0.0001);
    }
    #endFeature

    let geometricNormal = normalize(fsInput.normal);
    normal = geometricNormal;

    // P-02：clearcoat 三张纹理逐像素调制 factor/roughness/normal；缺席分量恒 1 / 几何法线。
    #ifFeature ext.clearcoat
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
    #weStart
    #renderMode forward Msaa blend transmission clusteredForward clusteredForwardPicking MsaaInfo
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
    #renderMode defer
    // S8-5 #2：defer 的 ccNormal 用几何法线（deferRender:215 固定 normalizedN），packLobePixel0 忽略该值。
    #weEnd
    if (!hasVolumeBoundary && pbr.doubleSided == 1u && !frontFacing) {
        ccNormal = -ccNormal;
    }
    #elseFeature
    let ccFactor = 0.0;
    let ccRoughness = 0.0;
    let ccNormal = geometricNormal;
    #endFeature

    // P-03：sheen 两纹理逐像素调制 color/roughness；缺席分量恒 1。
    #ifFeature ext.sheen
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
    #elseFeature
    let sheenColor = vec3f(0.0);
    let sheenRoughness = 0.0;
    #endFeature

    // P-04：iridescence factor(R 线性) × 纹理 R；thickness 无纹理时取 maximum，有纹理时 mix(min,max,G)。
    #ifFeature ext.iridescence
    var iridescenceFactor = pbr.iridescence.x;
    // S6-7 G4d：iridescence thickness 上界局部缓存（:619 初始与 :635 mix 同源）。
    let iridescenceMax = pbr.iridescence.w;
    var iridescenceThickness = iridescenceMax;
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
    #weStart
    #renderMode forward Msaa blend transmission clusteredForward clusteredForwardPicking MsaaInfo
    //#ifTexture iridescenceThickness
    if ((iridFlags & V_IRIDESCENCE_THICKNESS_TEXTURE_FLAG) != 0u) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(uv, uv1, pbr.uvIridescenceThicknessExtra.z),
            pbr.uvIridescenceThickness, pbr.uvIridescenceThicknessExtra);
        iridescenceThickness = mix(pbr.iridescence.z, iridescenceMax,
            textureSample(u_texture_iridescenceThickness, u_sampler_iridescenceThickness, uvT).g);
    }
    //#endif
    #renderMode defer
    // S8-5 #2：defer 的 iridescenceThickness 用常量 iridescenceMax（deferRender:219 用 iridParams.w）。
    #weEnd
    // S5-6 D8 iridescence：采样后的逐像素 factor 写入 GBuffer b 通道；defer 直接消费。
    // thickness 无纹理时为 pbr.iridescence.w 常量，与 forward 同口径；有纹理场景另需通道。
    deferIridescenceFactor = iridescenceFactor;
    #elseFeature
    let iridescenceFactor = 0.0;
    let iridescenceThickness = 0.0;
    deferIridescenceFactor = 0.0;
    #endFeature

    // P-05：O3 getNormalInfo() 用 normalTexture 的 UV 构造切线基；与 anisotropyTexture 采样 UV 分开。
    var normalUv = uv;
    #ifFeature ext.anisotropy
    var uvA = uv;
    var anisotropyDir = vec2f(1.0, 0.0);
    var anisotropyStrength = pbr.anisotropy.x;
    // S6-7 L4：anisotropy 位在纹理门控（:653）与 frame 构造（:725）各判一次，缓存位本身。
    // 注意两处条件不同：纹理门控还含 anisotropy.z>0.5，不可合并为同一布尔。
    let hasAnisotropyFeature = gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_ANISOTROPY);
    let hasAnisotropyTexture =
        hasAnisotropyFeature && pbr.anisotropy.z > 0.5;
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
    #elseFeature
    let anisotropyDir = vec2f(1.0, 0.0);
    let anisotropyStrength = pbr.anisotropy.x;
    let hasAnisotropyFeature = false;
    #endFeature

    #ifFeature core.normalTexture
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_NORMAL_TEXTURE)) {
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
    #endFeature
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
    // S5-5：全精度 NdotV，与 forward gltfPbrLightShared 入口同款公式（normal 已是扰动后最终值）。
    // defer 全屏 pass 从 GBuffer 读回此值做 DFG LUT 采样，避免 f16 法线量化带来的 ~0.0005 坐标偏差。
    deferNdotV = max(dot(normal, normalize(defaultCameraPosition - worldPosition)), 0.0);
    // S5-6 D8：aniso frame 在此计算一次，写 GBuffer 与 forward 光照共用同一矩阵（单一真源）。
    var anisoTbn = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
    var anisoAlphas = vec2f(0.0);
    #ifFeature ext.anisotropy
    if (hasAnisotropyFeature) {
        anisoTbn = gltfPbrAnisoFrame(
            normal, geometricNormal, fsInput.worldPosition, normalUv, fsInput.tangent,
            anisotropyDir, pbr.anisotropy.y, materialFrontFacing);
        anisoAlphas = gltfPbrAnisoAlphas(roughness, anisotropyStrength);
        deferAnisoTa = anisoTbn[0];
        deferAnisoTb = anisoTbn[1];
        deferAnisoStrength = anisotropyStrength;
    }
    #endFeature
    // S6-7 L4：feature 位 19–24 连续映射到 bit0–5，一次移位掩码等价替代 6 次 select。
    // 用 gltfPbrHasFeature 同源的 u_gltfPbr_uniform.featureMaskLow（互斥清位已在 CPU 端完成）。
    lobeFlags = (featureMaskLow >> 19u) & 0x3fu;

#replace user_shader_code

#weStart
    #renderMode forward Msaa blend transmission clusteredForward clusteredForwardPicking
        if (pbr.shadingModel == 0u) {
            materialColor = gltfPbrLight(
                fsInput, normal, geometricNormal, normalUv, fsInput.tangent, anisotropyDir, anisotropyStrength,
                albedo, metallic, roughness, rawRoughness, ao, materialColor, emissiveRGB, emissiveIntensity,
                specularA, specularColorTex, select(0.0, transmissionT, hasTransmission), volumeThickness,
                ccFactor, ccRoughness, ccNormal,
                sheenColor, sheenRoughness, iridescenceFactor, iridescenceThickness, hasTransmission, materialFrontFacing,
                hasAnisotropyFeature, anisoTbn, anisoAlphas);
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
