//deferRender.fs.wgsl   ,start
// S5-5：gltfPbr 分支按逐像素材质标记分派，uniformity 诊断下沉到共享函数属性。

#includeFile "entity/quad/quad.vs.wgsl"
#includeFile "graphic/bindgroup3/bindgroup.wgsl"
// #includeFile "graphic/ibl/struct_ibl.wgsl"
#includeFile "graphic/ibl/ibl_fn.wgsl"
// S5-3：B+ per-material 参数表声明（group2）；本步只声明不消费，像素零变化。
#includeFile "defer/deferMaterialParams.wgsl"

struct st_camera_invertvp_position {
    position:vec3f,
    invertvp:mat4x4f,
    resolution:vec2u,
}

@group(1) @binding(0) var u_colorTexture: texture_2d<f32>;
// @group(1) @binding(1) var u_idTexture: texture_2d<f32>;
@group(1) @binding(1) var u_normalTexture: texture_2d<f32>;
// S5-3：恢复 id 读取，供 entityID → materialId 查表（本步只取数不参与光照）。
@group(1) @binding(2) var u_idTexture: texture_2d<u32>;
// @group(1) @binding(3) var u_RMAOTexture: texture_2d<f32>;
// @group(1) @binding(3) var u_worldPositionTexture: texture_2d<f32>;
// @group(1) @binding(4) var u_albedoTexture: texture_2d<f32>;
// @group(1) @binding(5) var u_emissiveIntensityTexture: texture_2d<f32>;
// @group(1) @binding(6) var u_Sampler : sampler; 
@group(1) @binding(6) var u_depth_texture: texture_depth_2d;
@group(1) @binding(7) var u_pbr_texture: texture_2d<u32>;
@group(1) @binding(8) var<uniform> u_camera_VP_position: st_camera_invertvp_position;
// S5-5：S5-4 写入的逐像素 lobe 派生量（rgba32uint，group1 binding9）。
@group(1) @binding(9) var u_lobePixel0: texture_2d<u32>;
// S5-5/D8：rgba32uint（group1 binding10），r=NdotV f32 位模式，g 低16=strength u16 + 高16=iridescenceFactor u16，b/a=ta/ba oct u16×2。
@group(1) @binding(10) var u_lobePixel1: texture_2d<u32>;


#includeFile "system/structOfCamera.wgsl"
#includeFile "system/system.wgsl"
#includeFile "function/encodeAndDecode.wgsl"
#includeFile "shadowmap/fn_pcss.wgsl"
// S2-B1/Q6：PBRfunction 注册值已含同一份 function/brdf/*.wgsl 纯函数，消除内联二义；
// 全屏光照继续调用 GeometrySmith（legacy Schlick-GGX G），保证 90 张基线零漂移。
#includeFile "material/PBR/PBRfunction.wgsl"
#includeFile "material/phong/phongfunction.wgsl"
#includeFile "math/baseconst.wgsl"
// #includeFile "math/TBN.wgsl"
#includeFile "math/random.wgsl"
// S5-5：共享 gltfPbr 光照体依赖的 lobe 纯函数；brdf_f/d/g/metal_dielectric/ibl 已由 PBRfunction 提供。
#includeFile "function/brdf/lobe_specular.wgsl"
#includeFile "function/brdf/lobe_clearcoat.wgsl"
#includeFile "function/brdf/lobe_sheen.wgsl"
#includeFile "function/brdf/lobe_iridescence.wgsl"
#includeFile "function/brdf/lobe_anisotropy.wgsl"
#includeFile "function/brdf/lobe_transmission.wgsl"
#includeFile "function/brdf/lobe_volume.wgsl"

// S5-5：defer 侧 hook —— 无 clustered / 无透射背景，固定用全灯范围与退避值。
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

fn gltfPbrLightPrepareLightsHook(_position : vec4f, _worldPosition : vec3f) -> st_gltfPbrLightRange {
    return gltfPbrFullLightRange();
}

fn gltfPbrLightSlotHook(_range : st_gltfPbrLightRange, index : u32) -> u32 {
    return index;
}

fn gltfPbrLightTransmissionBackdropHook(
    _screenPosition : vec4f,
    _worldPosition : vec3f,
    _ray : vec3f,
    _iorScale : f32,
    _rawRoughness : f32,
    _transmissionT : f32,
    _envBRDF : vec2f,
    _f0 : vec3f,
    _f90 : vec3f,
    _volumeTransmission : vec3f,
    _albedo : vec3f,
    ambientDiffuse : vec3f) -> vec3f
{
    // D2：defer 不聚合透射；共享函数以 hasTransmission=false 门控，此处仅为编译期退避。
    return ambientDiffuse;
}

#includeFile "function/brdf/gltfPbrLight.wgsl"


fn uv_and_depth_to_world_pos(uv: vec2<f32>, depth: f32, inv_vp: mat4x4<f32>) -> vec3<f32> {
    // UV[0,1] → NDC[-1,1]
    let ndc_x = 2.0 * uv.x - 1.0;
    let ndc_y = 1.0 - 2.0 * uv.y;
    let ndc = vec4<f32>(ndc_x, ndc_y, depth, 1.0);
    
    let world_hom = inv_vp * ndc;
    // 齐次除法，还原笛卡尔坐标
    return world_hom.xyz / world_hom.w;
}

@fragment fn fs( @builtin(position) pos : vec4f) ->  @location(0) vec4f {
    init_system_fs();   
    let uv =vec2i(floor(pos.xy));
    // S5-5：GBuffer id 为 (stage<<30)|(node<<14)|instance；材质表按 node 索引。
    let packedEntityID = textureLoad(u_idTexture, uv, 0).r;
    let nodeID = (packedEntityID & 0x3fffffffu) >> 14u;
    let materialId = u_entityMaterialId[nodeID];
    let mp = u_materialParams[materialId];
    let lobe = unpackLobePixel0(textureLoad(u_lobePixel0, uv, 0));
    // S5-5/D8：rgba32uint 一次读回，解出全精度 NdotV 与 anisotropy frame/strength。
    let lobe1 = unpackAnisoLobe1(textureLoad(u_lobePixel1, uv, 0));
    let ndotvFull = lobe1.ndotV;
    let pbr_data=textureLoad(u_pbr_texture,uv,0);
    let pbr_r:vec2u = decode_u32_to_u16x2(pbr_data.r);
    let pbr_g:vec2u = decode_u32_to_u16x2(pbr_data.g);
    let pbr_b:vec2u = decode_u32_to_u16x2(pbr_data.b);
    let pbr_a:vec4u = decode_u32_to_u8x4(pbr_data.a);

    var  color =textureLoad(u_colorTexture,uv,0);
    let  normal =textureLoad(u_normalTexture,uv,0);
    // let  RMAO =textureLoad(u_RMAOTexture,uv,0);
    // let  worldPosition =textureLoad(u_worldPositionTexture,uv,0);
    let depth = textureLoad(u_depth_texture,uv,0);
    let uvCenter = (vec2f(uv) + vec2f(0.5)) / vec2f(u_camera_VP_position.resolution);
    let  worldPosition =uv_and_depth_to_world_pos(uvCenter,depth,u_camera_VP_position.invertvp);

    let roughness:f32 = decode_unorm16(pbr_r.x);
    let metallic:f32 = decode_unorm16(pbr_r.y);
    let ao:f32 = decode_unorm16(pbr_b.y);
    let materialKind:u32 = pbr_a.a & 3u;
    let lobeFlags:u32 = pbr_a.a >> 2u;
    let albedo_pbr:vec3f = vec3f(decode_unorm16(pbr_g.x), decode_unorm16(pbr_g.y), decode_unorm16(pbr_b.x));
    let emissiveRGB:vec3f = vec3f(decode_u8_to_f32(pbr_a.r), decode_u8_to_f32(pbr_a.g), decode_u8_to_f32(pbr_a.b));

    // S5-5：材质开关从 st_materialParams.extraFlags 高 16 位读取。
    let flagHigh = (mp.extraFlags >> 16u) & 0xffffu;
    let acceptlight:u32 = flagHigh & 1u;
    let acceptShadow:u32 = (flagHigh >> 1u) & 1u;
    let shadowKind:u32 = (flagHigh >> 2u) & 7u;
    let emissiveIntensity:vec3f = vec3f(decode_u8_to_f32(((flagHigh >> 11u) & 0x1fu) * 8u));

    // let defer_u32=bitcast<u32>(worldPosition.a);
    // let defer_4xU8InF16 = decodeLightAndShadowFromU8bitToU8x4(defer_u32);
    // let acceptShadow=defer_4xU8InF16.r;
    // let shadowKind=defer_4xU8InF16.g;
    // let acceptlight=defer_4xU8InF16.b;


    var materialColor = vec4f(.0);
    // materialColor = calcLightAndShadowOfPBR(
    //         worldPosition.rgb,
    //         normal.rgb,
    //         albedo.rgb,
    //         metallic,
    //         roughness,
    //         ao,
    //         color,//vec3f(1),albedo的颜色已经在color中，不需要再乘以albedo
    //         emissiveRGB,
    //         emissiveIntensity.rgb);


    // materialColor = calcLightAndShadowOfPhong(
    //         worldPosition.rgb,
    //         normal.rgb,
    //         albedo.rgb,
    //         metallic,
    //         roughness,
    //         ao,
    //         color,//vec3f(1),albedo的颜色已经在color中，不需要再乘以albedo
    //         emissiveRGB,
    //         emissiveIntensity,
    //         );

    // S5-5：materialKind=0 先早退；gltfPbr（textureFlags 高位标记）走共享 lobe 光照；
    // 其余 legacy PBR/Phong 保持原 calcLightAndShadow 路径，像素零漂移。
    let isGltfPbr = materialKind == 1u && (mp.textureFlags & 0x80000000u) != 0u;
    if (materialKind == 0u) {
        materialColor = color;
    } else if (isGltfPbr) {
        var p : st_gltfPbrLightParams;
        p.featureMaskLow = mp.featureMask.x;
        p.featureMaskHigh = mp.featureMask.y;
        p.specularIor = vec4f(mp.specularWeight, mp.ior, mp.compat, 0.0);
        p.specularColor = mp.specularColorFactor;
        p.clearcoat = vec4f(mp.clearcoat.x, mp.clearcoat.y, 0.0, 0.0);
        p.sheen = vec4f(mp.sheenColor, mp.sheenRoughness);
        p.iridescence = mp.iridescence;
        p.anisotropy = vec4f(mp.anisotropy.x, mp.anisotropy.y, 0.0, 0.0);
        p.transmission = vec4f(0.0, 0.0, mp.iblIntensity, 0.0);
        p.volume = vec4f(0.0);
        p.volumeColor = vec3f(0.0);
        p.worldPosition = worldPosition;
        p.cameraPosition = u_camera_VP_position.position;
        p.screenPosition = vec4f(pos.xy, 0.0, 1.0);
        p.modelScaleAndOrientation = vec4f(1.0, 1.0, 1.0, 1.0);
        p.normal = normal.rgb;
        p.geometricNormal = normalize(normal.rgb);
        p.normalUv = uvCenter;
        p.ndotvOverride = ndotvFull;
        p.vertexTangent = vec4f(0.0);
        p.anisotropyDir = mp.anisotropy;
        p.anisotropyStrength = lobe1.strength;
        let hasAniso = (mp.featureMask.x & (1u << 19u)) != 0u;
        p.hasAnisotropy = select(0u, 1u, hasAniso);
        p.tbn = mat3x3f(lobe1.ta, lobe1.tb, normalize(normal.rgb));
        p.anisoAlphas = select(vec2f(0.0), gltfPbrAnisoAlphas(roughness, lobe1.strength), hasAniso);
        p.albedo = albedo_pbr;
        p.metallic = metallic;
        p.roughness = roughness;
        p.rawRoughness = roughness; // 用户裁决：GBuffer 存 clamp 后粗糙度，近似 rawRoughness
        p.ao = ao;
        p.color = color;
        p.emissiveColor = emissiveRGB;
        p.emissiveIntensity = emissiveIntensity.rgb;
        p.specularA = lobe.specularA;
        p.specularColorTex = lobe.specularColor;
        p.transmissionT = 0.0;
        p.volumeThickness = 0.0;
        // GBuffer.normal 为 rgba16float：无 clearcoat normal 纹理时直接用它替代 lobePixel0 的
        // 8-bit octahedral ccNormal；无 sheen 纹理时用材质表 f32 常量，消除 8-bit 量化。
        let ccTextureFlags = mp.extraFlags & 0xffu;
        let sheenTextureFlags = (mp.extraFlags >> 8u) & 0xffu;
        p.ccFactor = select(lobe.ccFactor, mp.clearcoat.x, (ccTextureFlags & 1u) == 0u);
        p.ccRoughness = select(lobe.ccRoughness, mp.clearcoat.y, (ccTextureFlags & 2u) == 0u);
        p.ccNormal = normalize(normal.rgb);
        p.sheenColor = select(lobe.sheenColor, mp.sheenColor, (sheenTextureFlags & 1u) == 0u);
        p.sheenRoughness = select(lobe.sheenRoughness, mp.sheenRoughness, (sheenTextureFlags & 2u) == 0u);
        p.iridescenceFactor = lobe1.iridescenceFactor; // GBuffer b 通道：forward 同款逐像素 factor
        p.iridescenceThickness = mp.iridescence.w; // 无厚度纹理模型与 forward 同口径
        p.hasTransmission = 0u;
        p.frontFacing = 1u;
        materialColor = gltfPbrLightShared(p);
    } else {
        materialColor = calcLightAndShadow(
            u_camera_VP_position.position,
            worldPosition.rgb,
            normal.rgb,
            albedo_pbr,
            metallic,
            roughness,
            ao,
            color,
            emissiveRGB,
            emissiveIntensity.rgb,
            materialKind
        );
    }

    //测试阴影贴图
    // let depthTest=textureLoad(u_shadowmap_depth_texture, vec2i(i32(pos.x),i32(pos.y)),1,0) ;//第一个方向光的阴影
    // let depthTest=textureLoad(u_shadowmap_depth_texture, vec2i(i32(pos.x),i32(pos.y)),2,0) ;//第二个方向光的阴影
    // materialColor = vec4f( depthTest,depthTest,depthTest,1);

    // //测试可见性
    //  var visibility = getVisibilityOflight(u_lights.lights[1],worldPosition.rgb,normal.rgb); 
    //  materialColor =vec4f(visibility,visibility,visibility,1);

    // let abc=f32(u_lights.lights[1].shadow_map_array_index);
    // materialColor =vec4f(abc,abc,abc,1);
    return materialColor;
}

fn calcLightAndShadow(
    default_camera_position: vec3f,
    worldPosition : vec3f,
    normal : vec3f,
    albedo : vec3f,
    metallic : f32,
    roughness : f32,
    ao : f32,
    color : vec4f,
    emissiveColor : vec3f,
    emissiveIntensity : vec3f,
    materialKind : u32
    ) -> vec4f
{
    //phong 光照模型
    var colorOfPhoneOfLights : array<vec3f, 2>;             //漫反射，高光反射
    colorOfPhoneOfLights[0]= vec3f(0.0);                    //漫反射：所有光源在pixel上的总和
    colorOfPhoneOfLights[1]= vec3f(0.0);                    //高光反射：所有光源在pixel上的总和

    //PBR 光照模型
    let F0 = vec3(0.04);
    let wo = normalize(default_camera_position - worldPosition);
    var Lo = vec3(0.0);
    //计算光照模型
    if(u_lights.lightNumber >0)
    {
        for (var i : u32 = 0; i < u_lights.lightNumber; i = i + 1)
        {
            // if(i==0) {
            //     continue;
            // }

            //计算当前光源的可见性
            let onelight = u_lights.lights[i ];  
            var visibility = getVisibilityOflight(onelight,worldPosition,normal); 
            //分别计算PBR和Phong光照模型
            if(materialKind==1){
                // let onelight = u_lights.lights[i ];  
                let lightColor = u_lights.lights[i].color;
                let lightPosition = u_lights.lights[i].position;
                let lightIntensity = u_lights.lights[i].intensity;
                var distance = 0.0;                         //方向光没有距离
                var attenuation = lightIntensity;           //方向光没有衰减
                var wi = u_lights.lights[i].direction;      //方向光
                if(u_lights.lights[i].kind!=0)
                {
                    wi = normalize(lightPosition - worldPosition);
                    distance = length(lightPosition - worldPosition);
                    attenuation = lightIntensity / (distance * distance);       //光衰减,这里光是平方,todo:需要考虑gamma校正
                }
                //计算光照强度
                let cosTheta = max(dot(normal, wi), 0.0);
                let radiance = lightColor * attenuation * cosTheta;         //光强
                //计算 DFG
                let halfVector = normalize(wi + wo);
                let f0 = mix(F0, albedo, metallic);
                let F = fresnelSchlick(max(dot(halfVector, wo), 0.0), f0);
                let NDF = DistributionGGX(normal, halfVector, roughness);
                let G = GeometrySmith(normal, wo, wi, roughness);
                //计算Cook-Torrance BRDF:
                let numerator = NDF * G * F;
                let denominator = 4.0 * max(dot(normal, wo), 0.0) * max(dot(normal, wi), 0.0) + 0.0001;
                let specular = numerator / denominator;
                //kS is equal to Fresnel
                let kS = F;
                var kD = vec3(1.0) - kS;
                kD *= 1.0 - metallic;
                //scale light by NdotL   L=wi
                let NdotL = max(dot(normal, wi), 0.0);
                //add to outgoing radiance Lo
                let diffuse = (kD * albedo / PI) * radiance * NdotL;//only diffuse light is currently implemented
                // var visibility = getVisibilityOflight(onelight,worldPosition,normal); 
                Lo += (diffuse + specular) * radiance* visibility;
            }
            else if(materialKind==2){
                let inSpecularColor = albedo;
                let shininess = ao;
                var onelightPhongColor : array<vec3f, 2>;       //当前光源的漫反射，高光反射
                var computeShadow = false;                      //是否计算阴影
                var shadow_map_index = onelight.shadow_map_array_index;         //当前光源的阴影贴图索引
                var inPointShadow = false;                      //是否为点光源的阴影
                if (onelight.kind ==0)
                {
                    onelightPhongColor = phongColorOfDirectionalLight(worldPosition, normal, onelight, default_camera_position,inSpecularColor,roughness,shininess,metallic);
                }
                else if (onelight.kind ==1)
                {
                    onelightPhongColor = phongColorOfPointLight(worldPosition, normal, onelight, default_camera_position,inSpecularColor,roughness,shininess,metallic);
                }
                else if (onelight.kind ==2)
                {
                    onelightPhongColor = phongColorOfSpotLight(worldPosition, normal, onelight, default_camera_position,inSpecularColor,roughness,shininess,metallic);
                }    
                colorOfPhoneOfLights[0] = colorOfPhoneOfLights[0] +visibility * onelightPhongColor[0];
                colorOfPhoneOfLights[1] = colorOfPhoneOfLights[1] +visibility * onelightPhongColor[1];
                }
        }
    }
    var finialColor:vec4f=vec4f(0);
    if(materialKind==1){
        let ambient = get_ambient_color(albedo, ao);
        let emissive = emissiveColor * emissiveIntensity;
        finialColor =vec4f(  color.rgb*(ambient + Lo) + emissive,color.a);
    }
    else if(materialKind==2){
        let colorOfAmbient = PhongAmbientColor();
        colorOfPhoneOfLights[0] = colorOfPhoneOfLights[0] /f32(u_lights.lightNumber);
        colorOfPhoneOfLights[1] = colorOfPhoneOfLights[1] /f32(u_lights.lightNumber);
        finialColor = vec4f((colorOfAmbient + colorOfPhoneOfLights[0]) * color.rgb + colorOfPhoneOfLights[1], color.a);
        finialColor = vec4f(finialColor.rgb, 1.0);
        // finialColor = vec4f(1,0,0,1);
    }
    return finialColor;
}
//deferRender.fs.wgsl   ,end
