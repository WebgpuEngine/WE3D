
//start : st_MSAAinfo_gbuffer.fs.wgsl   
struct ST_GBuffer{
    @builtin(frag_depth) depth : f32,
    @location(0) id : u32,
    @location(1) normal : vec4f,
    @location(2) pbr : vec4u,
    // S5-3: 与 forward/defer 同步追加 lobePixel0（此模式无 color，故为 location 3）。
    @location(3) lobePixel0 : vec4u,
    // S5-5/D8: 与 forward/defer 同步追加 lobePixel1（NdotV/anisotropy/iridescenceFactor 同通道语义）。
    @location(4) lobePixel1 : vec4u,
}
//end : st_MSAAinfo_gbuffer.fs.wgsl
