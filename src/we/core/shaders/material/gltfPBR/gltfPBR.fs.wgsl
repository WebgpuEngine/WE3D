// gltfPBR.fs.wgsl · S2-B2 新材质主 FS / S2-D1-D3 批 B lobe 集成
// 只做「取参数 → 调 BRDF → 输出」；无 if(kind) 逐像素链、无材质 group 声明（由材质类动态注入）。
// BRDF 数学来自 function/brdf/*.wgsl；G 选 Appendix B.2 高度相关版（新材质 oracle）。
// 批 B 扩展按 feature 位门控：未启用时数值路径与核心 MR 完全一致，既有基线零漂移。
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

// 与 GltfPBRMaterial.writeUniformBuffer() 一一对应，共 224 B。
// core 80 B 保持不变；批 B 扩展从 80 B 起，9×vec4f。
// group(2) binding0 = u_common_base（注入），binding1 = u_gltfPbr_uniform（注入）。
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
    specularIor : vec4f,       // x=specularFactor, y=ior, z=compatibilityMode, w=保留
    specularColor : vec4f,     // rgb=specularColorFactor
    clearcoat : vec4f,         // x=factor, y=roughness, z=normalScale, w=保留
    sheen : vec4f,             // rgb=sheenColorFactor, a=roughness
    iridescence : vec4f,       // x=factor, y=ior, z=thicknessMin, w=thicknessMax
    anisotropy : vec4f,        // x=strength, y=rotation(弧度), z/w=保留
    transmission : vec4f,      // x=factor
    volume : vec4f,            // x=thicknessFactor, y=attenuationDistance(0=+∞)
    volumeColor : vec4f,       // rgb=attenuationColor
};

// RFC-01 §3.2 冻结位表：全部 8 项在 low 32 位。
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

// 无顶点 tangent 属性时，用几何法线构造稳定的正交基（anisotropy 的 S2 近似）。
fn gltfPbrFallbackTBN(normal : vec3f) -> mat3x3f {
    let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(normal.y) > 0.9);
    let tangent = normalize(cross(up, normal));
    let bitangent = normalize(cross(normal, tangent));
    return mat3x3f(tangent, bitangent, normal);
}

fn gltfPbrLight(
    worldPosition : vec3f,
    normal : vec3f,
    albedo : vec3f,
    metallic : f32,
    roughness : f32,
    ao : f32,
    color : vec4f,
    emissiveColor : vec3f,
    emissiveIntensity : vec3f) -> vec4f
{
    let pbr = u_gltfPbr_uniform;
    let wo = normalize(defaultCameraPosition - worldPosition);
    let NdotV = max(dot(normal, wo), 0.0);

    // 核心 MR 默认 F0；specular/ior 启用时改用 KHR 组合公式并 clamp 到 1。
    var F0 = gltfPbrF0(albedo, metallic);
    if (gltfPbrHasFeature(V_BIT_SPECULAR) || gltfPbrHasFeature(V_BIT_IOR)) {
        F0 = gltfPbrSpecularF0(
            albedo, metallic, pbr.specularIor.x, pbr.specularColor.rgb,
            pbr.specularIor.y, pbr.specularIor.z);
    }
    // 薄膜干涉在 F0 之上叠加；thickness 无纹理时取 maximum。
    if (gltfPbrHasFeature(V_BIT_IRIDESCENCE)) {
        let thickness = mix(pbr.iridescence.z, pbr.iridescence.w, 0.5);
        F0 = gltfPbrApplyIridescence(F0, NdotV, thickness, pbr.iridescence.y, pbr.iridescence.x);
    }

    // anisotropy 启用时构造 TBN 与 α_t/α_b；未启用走核心 isotropic D。
    var tbn = gltfPbrFallbackTBN(normal);
    var anisoAlphas = vec2f(0.0, 0.0);
    if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
        let dir = gltfPbrRotateAnisotropyDirection(vec2f(1.0, 0.0), pbr.anisotropy.y);
        let t = normalize(tbn[0] * dir.x + tbn[1] * dir.y);
        tbn = mat3x3f(t, normalize(cross(normal, t)), normal);
        anisoAlphas = gltfPbrAnisotropicAlphas(roughness, pbr.anisotropy.x);
    }

    var Lo = vec3f(0.0);

    if (u_lights.lightNumber > 0u) {
        for (var i : u32 = 0u; i < u_lights.lightNumber; i = i + 1u) {
            let light = u_lights.lights[i];
            var wi = light.direction;
            var attenuation = light.intensity;

            if (light.kind != 0) {
                let delta = light.position - worldPosition;
                let d2 = max(dot(delta, delta), 0.000001);
                wi = normalize(delta);
                attenuation = light.intensity / d2;                    // 平方反比（RFC-03 §1.3）
                if (light.distance > 0.0) {
                    let rangeFade = clamp(1.0 - sqrt(d2) / light.distance, 0.0, 1.0);
                    attenuation = attenuation * pow(rangeFade, 4.0);   // range 四次平滑截断
                }
                if (light.kind == 2) {
                    let cosOuter = cos(light.angle.y);
                    let cosInner = cos(light.angle.x);
                    let cone = smoothstep(cosOuter, cosInner, dot(wi, normalize(-light.direction)));
                    attenuation = attenuation * cone;                  // spot cos 域锥角
                }
            }

            let NdotL = max(dot(normal, wi), 0.0);
            let radiance = light.color * attenuation * NdotL;
            let halfVector = normalize(wi + wo);
            let F = fresnelSchlick(max(dot(halfVector, wo), 0.0), F0);
            var NDF = DistributionGGX(normal, halfVector, roughness);
            if (gltfPbrHasFeature(V_BIT_ANISOTROPY)) {
                NDF = gltfPbrAnisotropicD(normal, tbn[0], tbn[1], halfVector, anisoAlphas.x, anisoAlphas.y);
            }
            let G = geometrySmithHeightCorrelated(normal, wo, wi, roughness);
            let specular = (NDF * G * F) / max(4.0 * NdotV * NdotL, 0.0001);
            var diffuse = gltfPbrDiffuse(F, albedo, metallic);

            // transmission：光学透射削减漫反射，baseColor 作 tint（不复用 alphaMode）。
            if (gltfPbrHasFeature(V_BIT_TRANSMISSION)) {
                let trans = gltfPbrTransmissionFactor(pbr.transmission.x, NdotV);
                diffuse = diffuse * (1.0 - trans);
            }

            let visibility = getVisibilityOflight(light, worldPosition, normal);
            var layerContribution = (diffuse + specular) * radiance * visibility;

            // sheen：Charlie 分布覆盖在 base 之上。
            if (gltfPbrHasFeature(V_BIT_SHEEN)) {
                let sheenLobe = gltfPbrSheenBRDF(normal, wo, wi, pbr.sheen.rgb, pbr.sheen.a);
                layerContribution = layerContribution + sheenLobe * radiance * visibility;
            }
            // clearcoat：独立 GGX 层叠加在最上（clearcoat > sheen > base）。
            if (gltfPbrHasFeature(V_BIT_CLEARCOAT)) {
                let cc = gltfPbrClearcoatBRDF(normal, wo, wi, pbr.clearcoat.y);
                layerContribution = layerContribution + vec3f(cc * pbr.clearcoat.x) * radiance * visibility;
            }

            Lo = Lo + layerContribution;
        }
    }

    var ambientIbl = vec3f(0.0);
    var specularIbl = vec3f(0.0);
    if (u_ibl_base_info.enable_ibl == 1) {
        let sh = f32_to_vec3f(&u_ibl_base_info.sh, u_ibl_base_info.use_ibl_index);
        if (u_ibl_base_info.filament_sh == 1) {
            ambientIbl = get_diffuse_from_ibl_filament(normal, albedo, ao, sh);
        } else {
            ambientIbl = get_diffuse_from_ibl(normal, albedo, ao, sh);
        }
        let Fibl = fresnelSchlickRoughness(NdotV, F0, roughness);
        let R = reflect(-wo, normal);
        let prefiltered = textureSampleLevel(
            u_ibl_prefiltered, u_sampler_ibl_prefiltered, R,
            roughness * f32(u_ibl_base_info.mip_level)).rgb;
        let envBRDF = textureSample(
            u_ibl_dfg_lut, u_sampler_ibl_dfg_lut, vec2f(max(NdotV, 0.0), roughness)).rg;
        specularIbl = prefiltered * gltfPbrEnvBRDF(Fibl, envBRDF);
        ambientIbl = gltfPbrIblDiffuse(Fibl, metallic, ambientIbl);
    }

    // volume：Beer-Lambert 衰减透射/环境项；thickness=0 或 attenuationDistance=0（+∞）时无衰减。
    var volumeAtten = vec3f(1.0);
    if (gltfPbrHasFeature(V_BIT_VOLUME)) {
        volumeAtten = gltfPbrVolumeAttenuation(pbr.volume.x, pbr.volume.y, pbr.volumeColor.rgb);
    }

    let ambient = u_lights.ambient.color * u_lights.ambient.intensity * albedo * ao + ambientIbl;
    let direct = (ambient + Lo + specularIbl) * volumeAtten;
    return vec4f(color.rgb * direct + emissiveColor * emissiveIntensity, 1.0);
}

#replace user_shader_function_code

@fragment fn fs(fsInput : st_vertex_output, @builtin(front_facing) frontFacing : bool) -> ST_GBuffer {
#includeFile "gbuffers/commonGBufferValue.wgsl"
    init_system_fs();

    let pbr = u_gltfPbr_uniform;
    albedo = pbr.baseColorFactor.rgb;
    emissiveRGB = pbr.emissiveFactor.rgb;
    emissiveIntensity = vec3f(pbr.emissiveFactor.a);
    metallic = pbr.mrAlpha.x;
    roughness = max(pbr.mrAlpha.y, 0.0001);
    ao = pbr.mrAlpha.z;
    materialColor = pbr.baseColorFactor;
    normal = normalize(normal);
    // RFC-04 D5：双面材质背面法线必须在光照前取反；单面材质不受影响。
    if (pbr.doubleSided == 1u && !frontFacing) {
        normal = -normal;
    }

    acceptShadow = 1;
    shadowKind = 0;
    acceptlight = 1;
    // RFC-03 C4：unlit 在 defer 路径写 materialKind=0，全屏光照阶段直接输出颜色。
    materialKind = select(1u, 0u, pbr.shadingModel == 1u);
    defer_4xU8InF16 = encodeLightAndShadowFromU8x4ToU8bit(acceptShadow, shadowKind, acceptlight, materialKind);
    RMAO = vec3f(roughness, metallic, ao);

    // RFC-04 D5：alpha >= cutoff 保留（legacy 的 <= 属冻结边界，不在新材质复用）。
    if (pbr.alphaMode == 1u && materialColor.a < pbr.mrAlpha.w) {
        discard;
    }

#weStart
    #renderMode blend
        if (materialColor.a >= 1.0) { discard; }
    #renderMode forward Msaa
        if (materialColor.a < 1.0) { discard; }
#weEnd

#replace user_shader_code

#weStart
    #renderMode forward Msaa blend
        if (pbr.shadingModel == 0u) {
            materialColor = gltfPbrLight(
                worldPosition, normal, albedo, metallic, roughness, ao,
                materialColor, emissiveRGB, emissiveIntensity);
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
