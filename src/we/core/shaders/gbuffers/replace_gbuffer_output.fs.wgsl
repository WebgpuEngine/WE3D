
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

    // S5-5：基础 BRDF 输入改 16-bit unorm；材质开关/阴影/自发光强度移到材质表 extraFlags。
    let pbrRoughMetal = packPbrRoughMetal(RMAO.x, RMAO.y);
    let pbrAlbedoRG = packPbrAlbedoRG(albedo);
    let pbrAlbedoBAo = packPbrAlbedoBAo(albedo, ao);
    let pbrEmissiveKind = encode_vec3f_and_u8_to_u32(emissiveRGB, (lobeFlags << 2u) | materialKind);
    output.pbr = vec4u(pbrRoughMetal, pbrAlbedoRG, pbrAlbedoBAo, pbrEmissiveKind);
    // S5-4: 逐像素 lobe 派生量（采样后结果），固定槽语义见 encodeAndDecode.wgsl:packLobePixel0。
    output.lobePixel0 = packLobePixel0(
        deferSpecularA, deferSpecularColorTex,
        deferCcFactor, deferCcRoughness, deferCcNormal,
        deferSheenColor, deferSheenRoughness, deferAnisoDir,
    );
    // S5-5/D8：rgba32uint = r(NdotV f32) + g(strength u16 低/iridescenceFactor u16 高) + b/a(ta/ba oct u16×2)。
    output.lobePixel1 = packAnisoLobe1(deferNdotV, deferAnisoStrength, deferAnisoTa, deferAnisoTb, deferIridescenceFactor);

//end :part_replace.st_gbuffer.output.fs.wgsl
