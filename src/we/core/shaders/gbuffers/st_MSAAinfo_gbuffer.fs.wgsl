
//start : st_MSAAinfo_gbuffer.fs.wgsl   
struct ST_GBuffer{
    @builtin(frag_depth) depth : f32,
    @location(0) id : u32,
    @location(1) normal : vec4f,
    @location(2) pbr : vec4u,
    // S5-3: 与 forward/defer 同步追加 lobePixel0（此模式无 color，故为 location 3）。
    @location(3) lobePixel0 : vec4u,
    // S5-5: 与 forward/defer 同步追加 lobePixel1（全精度 NdotV）。
    @location(4) lobePixel1 : f32,
}
//end : st_MSAAinfo_gbuffer.fs.wgsl
