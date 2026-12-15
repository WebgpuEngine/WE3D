// S5-3 · defer B+ per-material 参数表（group2）。
// per-material 常量 f32 优先；entityMaterialId 为 entityID → materialId 查表。
// 布局与 src/we/core/gbuffers/deferMaterialTable.ts 的 ST_materialParam_Size=96B 一致。

struct st_materialParams {
    featureMask        : vec2u,
    textureFlags       : u32,
    iblIntensity       : f32,
    specularColorFactor: vec3f,
    specularWeight     : f32,
    ior                : f32,
    iorF0              : f32,
    compat             : f32,
    extraFlags         : u32, // 低 8 位 clearcoat 纹理位，次 8 位 sheen 纹理位
    iridescence        : vec4f,
    anisotropy         : vec2f, // strength, rotation
    clearcoat          : vec2f, // factor, roughness
    sheenColor         : vec3f,
    sheenRoughness     : f32,
}

@group(2) @binding(0) var<storage, read> u_materialParams : array<st_materialParams>;
@group(2) @binding(1) var<storage, read> u_entityMaterialId : array<u32>;
