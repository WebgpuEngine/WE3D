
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
    // S5-5/D8: rgba32uint —— r=NdotV f32 位模式，g 低16=anisoStrength u16 + 高16=iridescenceFactor u16，b/a=ta/ba oct u16×2。
    @location(5) lobePixel1 : vec4u,
}
//end : st_gbuffer.fs.wgsl
