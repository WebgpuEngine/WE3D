
//start:part.st_vertexOutput.vs.wgsl    //定义了vertex shader 输出的结构体，
struct st_vertex_output {
    @builtin(position) position : vec4f,
    @location(0) normal : vec3f,
    // @location(1) uv : vec2f,
    @location(1) uv : vec4f,//如果适用2组uv，则通过这组uv进行传递
    @location(2) color : vec3f,
    @location(3) worldPosition : vec3f,
            //这个是GBuffer的ID buffer
            //这个是entity id,通过uniform 得到(part_add.st_entity.vs.wgsl),
            //然后在(part_replace.VertexShaderOutput.vs.wgsl)进行格式化内容,
            //并输出fragment shader中。
    @location(4) @interpolate(flat) entityID : u32,
    @location(5) cubeVecUV : vec3f,
    // S2-C5 · glTF TANGENT（VEC4，w=bitangent 符号）；缺席资产为 vec4f(0)，FS 回退几何 TBN。
    @location(6) tangent : vec4f,
    @location(7) @interpolate(flat) modelScaleAndOrientation : vec4f,
    @location(8) colorAlpha : f32,
};
//end :part.st_vertexOutput.vs.wgsl
