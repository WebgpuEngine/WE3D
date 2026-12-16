
//start : replace_infor_gbuffer.output.fs.wgsl 
    output.depth = depth;//fsInput.position.z;
    output.id = entityID;//fsInput.entityID;
    output.normal = vec4f(normal,1);
    // output.RMAO = vec4f(RMAO,emissiveRGB.b);
    // output.worldPosition = vec4f(worldPosition,bitcast<f32>(defer_4xU8InF16));
    // output.albedo = vec4f(albedo,emissiveRGB.r);
    // output.emissiveIntensity = vec4f(emissiveIntensity,emissiveRGB.g);
    // S5-5：与 forward/defer 共用 16-bit 基础 BRDF 输入编码。
    let pbrRoughMetal = packPbrRoughMetal(RMAO.x, RMAO.y);
    let pbrAlbedoRG = packPbrAlbedoRG(albedo);
    let pbrAlbedoBAo = packPbrAlbedoBAo(albedo, ao);
    let pbrEmissiveKind = encode_vec3f_and_u8_to_u32(emissiveRGB, (lobeFlags << 2u) | materialKind);
    output.pbr = vec4u(pbrRoughMetal, pbrAlbedoRG, pbrAlbedoBAo, pbrEmissiveKind);
    // S5-4: 与 forward/defer 共用同一派生量打包，三模式 lobePixel0 内容一致。
    output.lobePixel0 = packLobePixel0(
        deferSpecularA, deferSpecularColorTex,
        deferCcFactor, deferCcRoughness, deferCcNormal,
        deferSheenColor, deferSheenRoughness, deferAnisoDir,
    );
    // S5-5/D8：与 forward/defer 同步写 rgba32uint（NdotV + anisotropy + iridescenceFactor）。
    output.lobePixel1 = packAnisoLobe1(deferNdotV, deferAnisoStrength, deferAnisoTa, deferAnisoTb, deferIridescenceFactor);

//end :replace_infor_gbuffer.output.fs.wgsl 
