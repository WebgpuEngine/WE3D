// S5-5 · gltfPbrLight 共享数学体（纯函数 include，无 @group 声明）。
// forward / defer 共用同一份 lobe + IBL + punctual 公式；参数由 st_gltfPbrLightParams 注入。
// 宿主 shader 必须在 include 本文件之前定义以下 hook（本文件只调用、不声明）：
//   gltfPbrLightPrepareLightsHook(screenPosition, worldPosition) -> st_gltfPbrLightRange
//   gltfPbrLightSlotHook(range, index) -> u32
//   gltfPbrLightTransmissionBackdropHook(...) -> vec3f
// 这样 forward 保留 clustered 查表与真实透射背景，defer 使用全灯范围与固定退避值。

const V_BIT_ANISOTROPY : u32 = 19u;
const V_BIT_CLEARCOAT : u32 = 20u;
const V_BIT_SHEEN : u32 = 21u;
const V_BIT_IRIDESCENCE : u32 = 22u;
const V_BIT_SPECULAR : u32 = 23u;
const V_BIT_IOR : u32 = 24u;
// S9-1-d：仅 forward 消费的两项 lobe（defer 侧 feature 位被清、extraLobes=0）。
const V_BIT_DISPERSION : u32 = 28u;
const V_BIT_DIFFUSE_TRANSMISSION : u32 = 29u;

struct st_gltfPbrLightParams {
    featureMaskLow : u32,
    featureMaskHigh : u32,
    specularIor : vec4f,       // x=factor, y=ior, z=compat, w=texture flags
    specularColor : vec3f,
    clearcoat : vec4f,         // x=factor, y=roughness
    sheen : vec4f,             // rgb=color, a=roughness
    iridescence : vec4f,       // x=factor, y=ior, z=thicknessMin, w=thicknessMax
    anisotropy : vec4f,        // x=strength, y=rotation
    transmission : vec4f,      // z=ibl intensity
    volume : vec4f,
    volumeColor : vec3f,

    worldPosition : vec3f,
    cameraPosition : vec3f,
    screenPosition : vec4f,
    modelScaleAndOrientation : vec4f,

    normal : vec3f,
    /** S5-5: 全精度 NdotV 覆盖值；>=0 时使用（defer 从 GBuffer 读回），<0 时由 normal/wo 现算（forward 传 -1 保持零漂移）。 */
    ndotvOverride : f32,
    // S6-7 W1：geometricNormal / normalUv / vertexTangent 三字段共享函数从未消费，已删除。
    anisotropyDir : vec2f,
    anisotropyStrength : f32,
    hasAnisotropy : u32,
    tbn : mat3x3f,
    anisoAlphas : vec2f,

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

    hasTransmission : u32,
    frontFacing : u32,
    // S9-1-d：x=dispersion, y=diffuseTransmissionFactor, z/w 保留。defer 侧填 0（保守跳过）。
    extraLobes : vec4f,
};

fn gltfPbrLightHasFeature(low : u32, high : u32, bit : u32) -> bool {
    if (bit < 32u) {
        return (low & (1u << bit)) != 0u;
    }
    return (high & (1u << (bit - 32u))) != 0u;
}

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

fn gltfPbrLightShared(p : st_gltfPbrLightParams) -> vec4f {
    let worldPosition = p.worldPosition;
    let wo = normalize(p.cameraPosition - worldPosition);
    let hasTransmission = p.hasTransmission != 0u;
    let frontFacing = p.frontFacing != 0u;
    // S6-7 G4c：IBL 强度逐像素常量，5 处乘数复用同一局部值（S6-3 正规槽 p.transmission.z）。
    let iblIntensity = p.transmission.z;
    // S5-5：defer 用几何 pass 写入的全精度 NdotV（forward 同款公式），消除 GBuffer f16 法线量化偏差；
    // forward 传 -1 走原公式，保持逐像素零漂移。
    let NdotV = select(max(dot(p.normal, wo), 0.0), p.ndotvOverride, p.ndotvOverride >= 0.0);
    let hasSpecular = gltfPbrLightHasFeature(p.featureMaskLow, p.featureMaskHigh, V_BIT_SPECULAR);
    let hasIor = gltfPbrLightHasFeature(p.featureMaskLow, p.featureMaskHigh, V_BIT_IOR);
    let iorCompatibility = hasIor && p.specularIor.z > 0.5;
    let hasOpticalTransmission = hasTransmission && !iorCompatibility;
    let usesDielectricLayers = hasSpecular || hasIor || hasOpticalTransmission;
    let fullIorFresnel = iorCompatibility && !hasSpecular;
    let hasClearcoat =
        gltfPbrLightHasFeature(p.featureMaskLow, p.featureMaskHigh, V_BIT_CLEARCOAT) && p.ccFactor > 0.0;
    // S8-5 B1：iorF0 / ccFresnel / sheenMax 仅在对应 lobe 启用时计算。
    var iorF0 = 0.0;
    if (hasIor || hasSpecular || hasClearcoat) {
        iorF0 = gltfPbrIorToF0(p.specularIor.y, p.specularIor.z);
    }
    var ccWeight = 0.0;
    #ifFeature ext.clearcoat
    if (hasClearcoat) {
        let ccFresnel = gltfPbrClearcoatFresnel(iorF0, 1.0, max(dot(p.ccNormal, wo), 0.0));
        ccWeight = p.ccFactor * ccFresnel;
    }
    #endFeature
    let hasSheen = gltfPbrLightHasFeature(p.featureMaskLow, p.featureMaskHigh, V_BIT_SHEEN);
    // S6-7 G1+G2：sheen LUT 同 UV/LOD 的 .r(E(x)) 与 .b(IBL brdf) 合并为一次 .rb 采样；
    // 以 hasSheen 的 if 早退代替 select（select 两操作数均求值，非 sheen 像素原会白采一次）。
    var sheenLutRb = vec2f(0.0);
    var sheenE_V = 0.0;
    var sheenMax = 0.0;
    var sheenEnergyScale = 1.0;
    #ifFeature ext.sheen
    if (hasSheen) {
        sheenMax = max(max(p.sheenColor.r, p.sheenColor.g), p.sheenColor.b);
        sheenLutRb = textureSampleLevel(
            u_ibl_sheen_lut, u_sampler_ibl_sheen_lut,
            clamp(vec2f(NdotV, p.sheenRoughness), vec2f(0.0), vec2f(1.0)), 0.0).rb;
        sheenE_V = sheenLutRb.x;
        // S6-7 G4b：能量削减因子复用（原 :240 与 :341 各算一次）。
        sheenEnergyScale = 1.0 - sheenMax * sheenE_V;
    }
    #endFeature

    var F0 = gltfPbrF0(p.albedo, p.metallic);
    var f0Base = vec3f(select(0.04, iorF0, hasIor));
    var specularWeight = 1.0;
    #ifFeature ext.specular
    if (hasSpecular) {
        f0Base = gltfPbrSpecularF0Base(iorF0, p.specularColor, p.specularColorTex);
        specularWeight = p.specularIor.x * p.specularA;
    }
    #endFeature
    let f0 = f0Base * specularWeight;
    let f90 = vec3f(specularWeight);
    let transmissionActive = hasOpticalTransmission && p.transmissionT > 0.0 && p.metallic < 1.0;
    let iorScale = gltfPbrTransmissionIorScale(p.specularIor.y, iorCompatibility);
    var ray = vec3f(0.0);
    if (transmissionActive && p.volumeThickness > 0.0) {
        let eta = 1.0 / max(p.specularIor.y, 1.0);
        ray = gltfPbrTransmissionRay(p.normal, wo, p.volumeThickness, p.modelScaleAndOrientation.xyz, eta);
    }
    // S8-5 B1：ray=0 时衰减恒为 vec3f(1.0)，且仅 transmissionActive 分支消费，提前到门控内。
    var volumeTransmission = vec3f(1.0);
    if (transmissionActive) {
        volumeTransmission = gltfPbrVolumeAttenuation(length(ray), p.volume.y, p.volumeColor);
    }

    var iridFactor = 0.0;
    var iridDielectric = vec3f(0.0);
    var iridMetallic = vec3f(0.0);
    #ifFeature ext.iridescence
    if (gltfPbrLightHasFeature(p.featureMaskLow, p.featureMaskHigh, V_BIT_IRIDESCENCE)) {
        if (!iorCompatibility) {
            iridDielectric = gltfPbrEvalIridescence(
                1.0, p.iridescence.y, NdotV, p.iridescenceThickness, f0Base);
        }
        iridMetallic = gltfPbrEvalIridescence(
            1.0, p.iridescence.y, NdotV, p.iridescenceThickness, p.albedo);
        iridFactor = select(p.iridescenceFactor, 0.0, p.iridescenceThickness <= 0.0);
    }
    #endFeature

    // S6-7 G3：wo / p.tbn 为逐像素不变量；各向异性下每灯重算两次 dot，提前算一次。
    // 以 hasAnisotropy 门控，非各向异性像素不引入额外点积。
    var anisoTbn0Wo = 0.0;
    var anisoTbn1Wo = 0.0;
    if (p.hasAnisotropy != 0u) {
        anisoTbn0Wo = dot(p.tbn[0], wo);
        anisoTbn1Wo = dot(p.tbn[1], wo);
    }

    var Lo = vec3f(0.0);
    #ifFeature scene.punctualLighting
    let lightRange = gltfPbrLightPrepareLightsHook(p.screenPosition, worldPosition);

    if (lightRange.total > 0u) {
        // S8-5 P1：G 函数内部 NdotV 基于 p.normal（非 :104 的 override，defer 模式两者不同），
        // 逐像素不变量，循环外算一次；仅 punctual 灯存在时计算，0 灯场景零开销。
        let geomNdotV = max(dot(p.normal, wo), 0.0);
        for (var i : u32 = 0u; i < lightRange.total; i = i + 1u) {
            let slot = gltfPbrLightSlotHook(lightRange, i);
            if (slot >= u_lights.lightNumber) {
                continue;
            }
            let light = u_lights.lights[slot];
            let incidentLight = gltfPbrPunctualLightAt(light, worldPosition);
            let wi = incidentLight.xyz;
            let attenuation = incidentLight.w;

            let NdotL = max(dot(p.normal, wi), 0.0);
            // S6-7 G4a：light.color * attenuation 是本灯不变量，radiance 与 clearcoat 共用。
            let intensity = light.color * attenuation;
            let radiance = intensity * NdotL;
            // S8-5 P1：wi+wo 复用——normalize 与退化检查原各算一次，缓存后省 1 次向量加。
            let hVec = wi + wo;
            var halfVector = normalize(hVec);
            if ((hasOpticalTransmission || iorCompatibility) && dot(hVec, hVec) <= 1e-12) {
                halfVector = p.normal;
            }
            let VdotH = dot(halfVector, wo);
            var specNoF : f32;
            if (p.hasAnisotropy != 0u) {
                let anisoD = gltfPbrAnisoD(
                    clamp(dot(p.normal, halfVector), 0.001, 1.0),
                    dot(p.tbn[0], halfVector), dot(p.tbn[1], halfVector),
                    p.anisoAlphas.x, p.anisoAlphas.y);
                let anisoV = gltfPbrAnisoV(
                    NdotL, NdotV,
                    anisoTbn1Wo, anisoTbn0Wo,
                    dot(p.tbn[0], wi), dot(p.tbn[1], wi),
                    p.anisoAlphas.x, p.anisoAlphas.y);
                specNoF = anisoV * anisoD;
            } else if (hasOpticalTransmission) {
                specNoF = gltfPbrTransmissionGgx(NdotL, NdotV,
                    clamp(dot(p.normal, halfVector), 0.0, 1.0), p.roughness * p.roughness);
            } else {
                let NDF = DistributionGGX(p.normal, halfVector, p.roughness);
                // S8-5 P1：复用预算量（geomNdotV/NdotL 均基于 p.normal），等价原函数内的两次 dot+max。
                let G = geometrySmithHeightCorrelatedNdot(geomNdotV, NdotL, p.roughness);
                specNoF = (NDF * G) / max(4.0 * NdotV * NdotL, 0.0001);
            }
            var diffuse : vec3f;
            var specular : vec3f;
            var metalLayer : vec3f;
            var dielectricFresnel = vec3f(0.0);
            if (usesDielectricLayers) {
                let Fd = gltfPbrSpecularFresnelSchlick(f0, f90, VdotH);
                dielectricFresnel = Fd;
                let Fm = gltfPbrSpecularFresnelSchlick(p.albedo, vec3f(1.0), VdotH);
                diffuse = gltfPbrDiffuse(Fd, p.albedo, 0.0);
                specular = specNoF * Fd;
                metalLayer = specNoF * Fm;
            } else {
                let F = gltfPbrFresnelSchlickFast(max(VdotH, 0.0), F0);
                diffuse = gltfPbrDiffuse(F, p.albedo, p.metallic);
                specular = specNoF * F;
                metalLayer = vec3f(0.0);
            }

            #ifFeature scene.shadowSampling
            let visibility = getVisibilityOflight(light, worldPosition, p.normal);
            #elseFeature
            let visibility = 1.0;
            #endFeature
            var dielectricLayer = diffuse + specular;
            var metalLayerIrid = metalLayer;
            if (iridFactor > 0.0) {
                if (!iorCompatibility) {
                    let filmDiffuse = gltfPbrDiffuse(iridDielectric, p.albedo, 0.0);
                    dielectricLayer = mix(
                        dielectricLayer, filmDiffuse + specNoF * iridDielectric, iridFactor);
                    dielectricFresnel = mix(dielectricFresnel, iridDielectric, iridFactor);
                }
                metalLayerIrid = mix(metalLayer, specNoF * iridMetallic, iridFactor);
            }
            let baseLayer = mix(dielectricLayer, metalLayerIrid, p.metallic);
            var layerContribution = baseLayer * radiance * visibility;

            // S9-1-d · KHR_materials_diffuse_transmission（仅 forward）：官方
            // diffuse_btdf = clampedDot(-n,l)·BRDF_lambertian(colorFactor)，
            // l_diffuse = mix(l_diffuse, btdf, factor)。colorFactor 取默认白（最小实现，无纹理消费）。
            #ifFeature ext.diffuseTransmission
            if (gltfPbrLightHasFeature(p.featureMaskLow, p.featureMaskHigh, V_BIT_DIFFUSE_TRANSMISSION)) {
                let dtFactor = clamp(p.extraLobes.y, 0.0, 1.0);
                if (dtFactor > 0.0) {
                    let backNdotL = clamp(dot(-p.normal, wi), 0.0, 1.0);
                    let diffuseBtdf = backNdotL * radiance * visibility * vec3f(1.0) / 3.14159265359;
                    let litDiffuse = baseLayer * radiance * visibility;
                    layerContribution = mix(litDiffuse, diffuseBtdf, dtFactor)
                        + (layerContribution - litDiffuse);
                }
            }
            #endFeature

            if (transmissionActive) {
                let exitWorld = worldPosition + ray;
                let exitLight = gltfPbrPunctualLightAt(light, exitWorld);
                let btdf = gltfPbrPunctualTransmission(p.normal, wo, exitLight.xyz,
                    p.rawRoughness * p.rawRoughness * iorScale, f0, f90);
                let transmitted = btdf * light.color * exitLight.w * visibility * volumeTransmission * p.albedo;
                let diffuseRadiance = radiance * visibility * p.albedo / 3.14159265359;
                layerContribution += (transmitted - diffuseRadiance)
                    * (vec3f(1.0) - dielectricFresnel) * (1.0 - p.metallic) * p.transmissionT;
            }

            if (hasSheen) {
                let sheenLobe = gltfPbrSheenBRDF(p.normal, wo, wi, p.sheenColor, p.sheenRoughness);
                let sheenScale = min(
                    sheenEnergyScale,
                    1.0 - sheenMax * textureSampleLevel(
                        u_ibl_sheen_lut, u_sampler_ibl_sheen_lut,
                        clamp(vec2f(NdotL, p.sheenRoughness), vec2f(0.0), vec2f(1.0)), 0.0).r);
                if (hasTransmission) {
                    layerContribution = layerContribution * sheenScale + sheenLobe * radiance * visibility;
                } else {
                    layerContribution = (baseLayer * sheenScale + sheenLobe) * radiance * visibility;
                }
            }
            if (hasClearcoat) {
                let lcc = intensity * gltfPbrClearcoatPunctualBRDF(p.ccNormal, wo, wi, p.ccRoughness) * visibility;
                layerContribution = mix(layerContribution, vec3f(lcc), ccWeight);
            }

            Lo = Lo + layerContribution;
        }
    }
    #endFeature

    var ambientIbl = vec3f(0.0);
    var specularIbl = vec3f(0.0);
    var sheenIbl = vec3f(0.0);
    let localAmbient = u_lights.ambient.color * u_lights.ambient.intensity * p.albedo * p.ao;
    let iblEnabled = u_ibl_base_info.enable_ibl == 1;
    if (iblEnabled || hasOpticalTransmission || iorCompatibility) {
        if (iblEnabled) {
            let sh = f32_to_vec3f(&u_ibl_base_info.sh, u_ibl_base_info.use_ibl_index);
            if (u_ibl_base_info.filament_sh == 1) {
                ambientIbl = get_diffuse_from_ibl_filament(p.normal, p.albedo, p.ao, sh);
            } else {
                ambientIbl = get_diffuse_from_ibl(p.normal, p.albedo, p.ao, sh);
            }
        }
        var reflection = reflect(-wo, p.normal);
        if (p.hasAnisotropy != 0u) {
            let bentNormal = gltfPbrAnisoIblBentNormal(
                p.normal, wo, p.roughness, p.anisotropyStrength, p.tbn[1]);
            reflection = normalize(reflect(-wo, bentNormal));
        }
        let iblRoughness = select(p.roughness, p.rawRoughness, hasOpticalTransmission);
        var prefiltered = vec3f(0.0);
        if (iblEnabled) {
            let mipLevel = iblRoughness * f32(u_ibl_base_info.mip_level);
            prefiltered = textureSampleLevel(
                u_ibl_prefiltered, u_sampler_ibl_prefiltered, reflection, mipLevel).rgb;
        }
        let envBRDF = textureSampleLevel(
            u_ibl_dfg_lut, u_sampler_ibl_dfg_lut, vec2f(NdotV, iblRoughness), 0.0).rg;
        if (hasOpticalTransmission) {
            let ambientDiffuse = ambientIbl + localAmbient;
            var diffuseInput = ambientDiffuse;
            // S9-1-d：dispersion（仅 forward）按官方 halfSpread=(ior-1)*0.025*dispersion
            // 做三通道 ior 偏移；hook 内逐通道采样 backdrop，defer 侧 dispersion=0 时退化为单 ior。
            let dispersion = p.extraLobes.x;
            let iorForHook = iorScale;
            diffuseInput = gltfPbrLightTransmissionBackdropHook(
                p.screenPosition, worldPosition, ray, iorForHook, p.rawRoughness, p.transmissionT,
                envBRDF, f0, f90, volumeTransmission, p.albedo, ambientDiffuse, dispersion);
            let Fdi = gltfPbrIblGgxFresnel(NdotV, iblRoughness, f0Base, specularWeight, envBRDF);
            let Fme = gltfPbrIblGgxFresnel(NdotV, iblRoughness, p.albedo, 1.0, envBRDF);
            let dielectric = mix(Fdi, iridDielectric, iridFactor);
            let metal = mix(Fme, iridMetallic, iridFactor);
            ambientIbl = diffuseInput * (vec3f(1.0) - dielectric) * (1.0 - p.metallic);
            specularIbl = prefiltered * mix(dielectric, metal, p.metallic) * iblIntensity;
        } else if (usesDielectricLayers) {
            let Fdi = select(gltfPbrIblGgxFresnel(NdotV, p.roughness, f0Base, specularWeight, envBRDF),
                vec3f(1.0), fullIorFresnel);
            let Fme = gltfPbrIblGgxFresnel(NdotV, p.roughness, p.albedo, 1.0, envBRDF);
            var specIblDielectric = prefiltered * Fdi;
            var specIblMetallic = prefiltered * Fme;
            let ambientDiffuse = ambientIbl + select(vec3f(0.0), localAmbient, iorCompatibility);
            var ambIbl = gltfPbrIblDiffuse(Fdi, p.metallic, ambientDiffuse);
            if (iridFactor > 0.0) {
                if (!iorCompatibility) {
                    specIblDielectric = mix(
                        specIblDielectric, prefiltered * iridDielectric, iridFactor);
                    ambIbl = mix(ambIbl, gltfPbrIblDiffuse(iridDielectric, p.metallic, ambientDiffuse), iridFactor);
                }
                specIblMetallic = mix(specIblMetallic, prefiltered * iridMetallic, iridFactor);
            }
            specularIbl = mix(specIblDielectric, specIblMetallic, p.metallic) * iblIntensity;
            ambientIbl = ambIbl;
        } else {
            let Fibl = gltfPbrFresnelSchlickRoughnessFast(NdotV, F0, p.roughness);
            let baseSpecIbl = prefiltered * gltfPbrEnvBRDF(Fibl, envBRDF);
            var specIbl = baseSpecIbl;
            var ambIbl = gltfPbrIblDiffuse(Fibl, p.metallic, ambientIbl);
            if (iridFactor > 0.0) {
                let iridEnvDielectric = prefiltered * gltfPbrEnvBRDF(iridDielectric, envBRDF);
                let iridEnvMetallic = prefiltered * gltfPbrEnvBRDF(iridMetallic, envBRDF);
                specIbl = mix(specIbl, mix(iridEnvDielectric, iridEnvMetallic, p.metallic), iridFactor);
                ambIbl = mix(ambIbl, gltfPbrIblDiffuse(iridDielectric, p.metallic, ambientIbl), iridFactor);
            }
            specularIbl = specIbl * iblIntensity;
            ambientIbl = ambIbl;
        }
        if (hasSheen) {
            // S6-7 G1：.b 复用函数入口同 UV/LOD 的 sheenLutRb，不再二次采样 sheen LUT。
            let sheenBrdf = sheenLutRb.y;
            let sheenLod = p.sheenRoughness * f32(u_ibl_base_info.mip_level);
            // S6-7 G2：iblEnabled=false 时原 select 仍采 prefiltered 并做乘链，改 if 早退（同官方 #ifdef 语义）。
            if (iblEnabled) {
                let sheenEnv = textureSampleLevel(
                    u_ibl_prefiltered, u_sampler_ibl_prefiltered, reflection, sheenLod).rgb;
                sheenIbl = sheenEnv * p.sheenColor * sheenBrdf * iblIntensity;
            }
            let sheenScaleIBL = sheenEnergyScale;
            ambientIbl = ambientIbl * sheenScaleIBL;
            specularIbl = specularIbl * sheenScaleIBL;
        }
    }

    let ambient = select(localAmbient, vec3f(0.0), hasOpticalTransmission || iorCompatibility) + ambientIbl;
    var baseRadiance = ambient + specularIbl + sheenIbl;
    if (hasClearcoat && (iblEnabled || hasOpticalTransmission || iorCompatibility)) {
        let ccReflection = reflect(-wo, p.ccNormal);
        let ccLod = p.ccRoughness * f32(u_ibl_base_info.mip_level);
        var ccIBL = vec3f(0.0);
        if (iblEnabled) {
            ccIBL = textureSampleLevel(
                u_ibl_prefiltered, u_sampler_ibl_prefiltered, ccReflection, ccLod).rgb * iblIntensity;
        }
        baseRadiance = mix(baseRadiance, ccIBL, ccWeight);
    }
    let direct = baseRadiance + Lo;
    let emissiveFinal = p.emissiveColor * p.emissiveIntensity * (1.0 - ccWeight);
    return vec4f(direct + emissiveFinal, p.color.a);
}
