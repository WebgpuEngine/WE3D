
//commonGBufferValue.wgsl start 
    //color,无输出需求，定义，方便使用
    var color:vec3f = fsInput.color;
    //UV,无输出需求，定义，方便使用
    var uv:vec2f = fsInput.uv.xy;
    var uv1:vec2f = fsInput.uv.zw;
    //GBuffer的通用值
    var depth:f32 = fsInput.position.z;
    var materialColor:vec4f = vec4f(1);
    var entityID:u32 = fsInput.entityID;
    var normal:vec3f = fsInput.normal;
    var RMAO:vec3f = vec3f(0,0,0);
    var worldPosition=fsInput.worldPosition;
    var albedo:vec3f = vec3f(0);
    //自发光
    var emissiveRGB:vec3f = vec3f(0);
    var emissiveIntensity:vec3f = vec3f(0);
    //AMRO
    var roughness:f32 = 0;
    var metallic:f32 = 0;
    var ao:f32 = 1;
    //光影的通用初始化数据
    var acceptShadow:u32 = 1;
    var shadowKind:u32 = 0;
    //S5-1：acceptShadow/shadowKind 合并后的单字节（bit7=acceptShadow, bit6..4=shadowKind）
    var shadow:u32 = 128u;
    var lobeFlags:u32 = 0u;
    // S5-4：逐像素 lobe 派生量（lobePixel0 固定槽），几何 pass 采样后赋值。
    // 默认值即各 lobe 缺席时的 C5 退化值；specular 为乘性量，默认 1.0（u8=255，D7 裁决）。
    var deferSpecularA : f32 = 1.0;
    var deferSpecularColorTex : vec3f = vec3f(1.0);
    var deferCcFactor : f32 = 0.0;
    var deferCcRoughness : f32 = 0.0;
    var deferCcNormal : vec3f = vec3f(0.0, 0.0, 1.0);
    var deferSheenColor : vec3f = vec3f(0.0);
    var deferSheenRoughness : f32 = 0.0;
    var deferAnisoDir : vec2f = vec2f(0.0);
    // S5-5：全精度 NdotV（forward 同款：max(dot(normal, normalize(camPos - worldPos)), 0)）。
    // 默认 0；gltfPbr 几何 pass 在法线扰动后写真实值。legacy 材质不参与 gltfPbr 分派，此值不被读。
    var deferNdotV : f32 = 0.0;
    // S5-6 D8：forward 同款各向异性切线基与逐像素强度，写入 lobePixel1(rgba32uint) 供 defer 读回。
    var deferAnisoTa : vec3f = vec3f(1.0, 0.0, 0.0);
    var deferAnisoTb : vec3f = vec3f(0.0, 1.0, 0.0);
    var deferAnisoStrength : f32 = 0.0;
    // S5-6 D8 iridescence：逐像素 factor（iridescenceTexture.r 已乘材质 factor），写入 b 通道高 16bit。
    var deferIridescenceFactor : f32 = 0.0;
    var acceptlight:u32 = 1;
    var materialKind:u32 = 0;
    var defer_4xU8InF16:u32 = 0;
    //displace map
    var depthmap:f32 = 0;
    //alpha ,20260114:未使用。用途：透明度测试
    var alphamap:f32 = 1;
    //envmap
    var envmap_enable:bool = false;
//commonGBufferValue.wgsl end
