// mask.fs.wgsl · S3-4：MASK 阴影片元裁剪（带 FS 的 shadow caster）。
// 阴影 pass 的 RPD 仅深度附件（colorAttachments=[]），本 FS 不写任何 @location 颜色，
// 仅按 glTF Alpha Coverage（O1 Appendix B / O3 pbr.frag：线性 alpha < alphaCutoff 丢弃）执行 discard，
// 通过阈值的片元提交深度，从而让 MASK 投影轮廓与 alpha 纹理一致。
// group(2) 材质绑定由 GltfPBRMaterial.getGroupAndBindingString() 动态注入；
// 按拍板 P4 使用 textureSampleLevel 显式 LOD 0，规避动态分支下的 derivative_uniformity。
#includeFile "entity/st_vertex_output.wgsl"
#includeFile "system/structOfCamera.wgsl"
#includeFile "material/gltfPBR/st_gltfPbr_common.wgsl"

@fragment fn fs(fsInput : st_vertex_output) {
    let pbr = u_gltfPbr_uniform;
    let featureMaskLow = pbr.featureMaskLow;
    let featureMaskHigh = pbr.featureMaskHigh;
    var materialColor = pbr.baseColorFactor;
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_BASE_COLOR_TEXTURE)) {
        let uvT = gltfPbrTransformUv(
            gltfPbrSelectUv(fsInput.uv.xy, fsInput.uv.zw, pbr.uvBaseColorExtra.z),
            pbr.uvBaseColor, pbr.uvBaseColorExtra);
        materialColor = materialColor * textureSampleLevel(u_texture_baseColor, u_sampler_baseColor, uvT, 0.0);
    }
    if (gltfPbrHasFeature(featureMaskLow, featureMaskHigh, V_BIT_VERTEX_COLOR)) {
        materialColor *= vec4f(fsInput.color, fsInput.colorAlpha);
    }
    // RFC-04 D5：alpha >= cutoff 保留（严格小于丢弃），与主通道 gltfPBR.fs.wgsl 同口径。
    if (pbr.alphaMode == 1u && materialColor.a < pbr.mrAlpha.w) {
        discard;
    }
}
