
//start : part_replace.st_gbuffer.output.fs.wgsl 
//***GBuffer数量与内容需要人工保持正确性
    output.depth = depth;//fsInput.position.z;
    output.color = materialColor;
    output.id = entityID;//fsInput.entityID;
    // output.normal = vec4f(normal, 1);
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
    // S5-4: 逐像素 lobe 派生量（采样后结果），固定槽语义见 encodeAndDecode.wgsl:packLobePixel0。
    output.lobePixel0 = packLobePixel0(
        deferSpecularA, deferSpecularColorTex,
        deferCcFactor, deferCcRoughness, deferCcNormal,
        deferSheenColor, deferSheenRoughness, deferAnisoDir,
    );

//end :part_replace.st_gbuffer.output.fs.wgsl
