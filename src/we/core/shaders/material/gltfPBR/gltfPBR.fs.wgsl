// gltfPBR.fs.wgsl · S2-B2 新材质主 FS
// 只做「取参数 → 调 BRDF → 输出」；无 if(kind) 逐像素链、无材质 group 声明（由材质类动态注入）。
// BRDF 数学来自 function/brdf/*.wgsl；G 选 Appendix B.2 高度相关版（新材质 oracle）。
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

// 与 GltfPBRMaterial.writeUniformBuffer() 一一对应，共 80 B。
// group(2) binding0 = u_common_base（注入），binding1 = u_gltfPbr_uniform（注入）。
struct st_gltfPbr_Uniform {
    baseColorFactor : vec4f,   // rgb=线性 baseColor，a=alpha
    emissiveFactor : vec4f,    // rgb=emissiveFactor，a=emissiveStrength
    mrAlpha : vec4f,           // x=metallic, y=roughness, z=ao, w=alphaCutoff
    featureMaskLow : u32,
    featureMaskHigh : u32,
    alphaMode : u32,           // 0=OPAQUE, 1=MASK, 2=BLEND
    shadingModel : u32,        // 0=pbr, 1=unlit
    doubleSided : u32,         // 双面时背面法线在光照前取反
};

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
    let wo = normalize(defaultCameraPosition - worldPosition);
    let F0 = gltfPbrF0(albedo, metallic);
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
            let NdotV = max(dot(normal, wo), 0.0);
            let radiance = light.color * attenuation * NdotL;
            let halfVector = normalize(wi + wo);
            let F = fresnelSchlick(max(dot(halfVector, wo), 0.0), F0);
            let NDF = DistributionGGX(normal, halfVector, roughness);
            let G = geometrySmithHeightCorrelated(normal, wo, wi, roughness);
            let specular = (NDF * G * F) / max(4.0 * NdotV * NdotL, 0.0001);
            let diffuse = gltfPbrDiffuse(F, albedo, metallic);
            let visibility = getVisibilityOflight(light, worldPosition, normal);
            Lo = Lo + (diffuse + specular) * radiance * visibility;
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
        let ndotv = max(dot(normal, wo), 0.0);
        let Fibl = fresnelSchlickRoughness(ndotv, F0, roughness);
        let R = reflect(-wo, normal);
        let prefiltered = textureSampleLevel(
            u_ibl_prefiltered, u_sampler_ibl_prefiltered, R,
            roughness * f32(u_ibl_base_info.mip_level)).rgb;
        let envBRDF = textureSample(
            u_ibl_dfg_lut, u_sampler_ibl_dfg_lut, vec2f(max(ndotv, 0.0), roughness)).rg;
        specularIbl = prefiltered * gltfPbrEnvBRDF(Fibl, envBRDF);
        ambientIbl = gltfPbrIblDiffuse(Fibl, metallic, ambientIbl);
    }

    let ambient = u_lights.ambient.color * u_lights.ambient.intensity * albedo * ao + ambientIbl;
    return vec4f(color.rgb * (ambient + Lo + specularIbl) + emissiveColor * emissiveIntensity, 1.0);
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
