
//start : replace_infor_gbuffer.output.fs.wgsl 
    output.depth = depth;//fsInput.position.z;
    output.id = entityID;//fsInput.entityID;
    output.normal = vec4f(normal,1);
    // output.RMAO = vec4f(RMAO,emissiveRGB.b);
    // output.worldPosition = vec4f(worldPosition,bitcast<f32>(defer_4xU8InF16));
    // output.albedo = vec4f(albedo,emissiveRGB.r);
    // output.emissiveIntensity = vec4f(emissiveIntensity,emissiveRGB.g);
    let r_m_ao_materialkind=encode_vec3f_and_u8_to_u32(vec3f(roughness, metallic, ao), materialKind);
    let albedo_acceptlight=encode_vec3f_and_u8_to_u32(albedo, acceptlight);
    let emissive_shadow=encode_vec3f_and_u8_to_u32(emissiveRGB, shadow);
    let emissiveintensity_lobeflags=encode_vec3f_and_u8_to_u32(emissiveIntensity, lobeFlags);
    output.pbr = vec4u(r_m_ao_materialkind,albedo_acceptlight,emissive_shadow,emissiveintensity_lobeflags);
    // S5-4: 与 forward/defer 共用同一派生量打包，三模式 lobePixel0 内容一致。
    output.lobePixel0 = packLobePixel0(
        deferSpecularA, deferSpecularColorTex,
        deferCcFactor, deferCcRoughness, deferCcNormal,
        deferSheenColor, deferSheenRoughness, deferAnisoDir,
    );

//end :replace_infor_gbuffer.output.fs.wgsl 
