struct ST_GBuffer {
    @builtin(frag_depth) depth: f32,
    @location(0) color: vec4f,
    @location(1) id: u32,
}
