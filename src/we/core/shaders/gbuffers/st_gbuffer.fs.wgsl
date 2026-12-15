
//start : st_gbuffer.fs.wgsl   
struct ST_GBuffer {
    @builtin(frag_depth) depth: f32,
    @location(0) color: vec4f,
    @location(1) id: u32,
    @location(2) normal: vec4f,
    // @location(3) RMAO: vec4f,
    // @location(4) worldPosition: vec4f,
    // @location(5) albedo: vec4f,
    // @location(6) emissiveIntensity: vec4f,
    @location(3) pbr : vec4u,
    // S5-3: lobePixel0 逐像素派生量，本步写默认值 vec4u(0)，S5-4 起写真实派生量。
    @location(4) lobePixel0 : vec4u,
    // S5-5: 全精度 NdotV（forward 几何 pass 写入，defer 全屏 pass 读回做 DFG 采样）。
    @location(5) lobePixel1 : f32,
}
//end : st_gbuffer.fs.wgsl
