//start : cubeSkytexture.fs.wgsl
#includeFile "system/structOfCamera.wgsl" 
#includeFile "system/system.wgsl"
#tag gbuffers
#includeFile "function/encodeAndDecode.wgsl"
#includeFile "entity/st_vertex_output.wgsl"

@fragment 
fn fs(fsInput: st_vertex_output) -> ST_GBuffer {    
#includeFile "gbuffers/commonGBufferValue.wgsl"  //初始化GBuffer的通用值
    init_system_fs();

#weStart
    #renderMode  Msaa
     #includeFile "material/MSAA/msaa.wgsl"
#weEnd
    var cubemapVec =  normalize(fsInput.worldPosition - defaultCameraPosition);


#weStart 
  #renderMode  MsaaInfo  
  #renderMode forward defer Msaa clusteredForward clusteredForwardPicking
    materialColor= textureSample(u_cubeTexture, u_Sampler, cubemapVec); 
#weEnd

    var output: ST_GBuffer;
#tag gbuffers_output 
#replace user_shader_code
    // output.color=vec4f(1,0,0,1);
    return output;
}
//end : cubeSkytexture.fs.wgsl
