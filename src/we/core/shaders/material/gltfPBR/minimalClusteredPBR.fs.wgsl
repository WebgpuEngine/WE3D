// minimalClusteredPBR.fs.wgsl · Sponza 对照专用精简 PBR 变体。
// 与 GltfPBRMaterial 的 group(2) uniform/binding 兼容，只读取 core MR 80B。
// 特性在编译期固定：baseColor / metallicRoughness / normal(几何法线) / AO / emissive，
// 无 IBL、阴影、透射、sheen、clearcoat、iridescence、anisotropy、volume、运行时 featureMask 分支。

#includeFile "system/structOfCamera.wgsl"
#includeFile "system/system.wgsl"
#tag gbuffers
#includeFile "function/encodeAndDecode.wgsl"
#includeFile "entity/st_vertex_output.wgsl"
#includeFile "math/baseconst.wgsl"

struct st_gltfPbr_Uniform {
    baseColorFactor : vec4f,
    emissiveFactor : vec4f,
    mrAlpha : vec4f,
    featureMaskLow : u32,
    featureMaskHigh : u32,
    alphaMode : u32,
    shadingModel : u32,
    doubleSided : u32,
    _corePad0 : u32,
    _corePad1 : vec2f,
};

const V_BIT_BASE_COLOR_TEXTURE : u32 = 0u;
const V_BIT_MR_TEXTURE : u32 = 1u;
const V_BIT_OCCLUSION_TEXTURE : u32 = 3u;
const V_BIT_EMISSIVE_TEXTURE : u32 = 4u;

fn hasFeature(bit : u32) -> bool {
    return (u_gltfPbr_uniform.featureMaskLow & (1u << bit)) != 0u;
}

struct st_lightRange {
    total : u32,
    fullRange : u32,
    globalOffset : u32,
    globalCount : u32,
    localOffset : u32,
    localCount : u32,
};

fn fullLightRange() -> st_lightRange {
    var range : st_lightRange;
    range.total = u_lights.lightNumber;
    range.fullRange = 1u;
    range.globalOffset = 0u;
    range.globalCount = 0u;
    range.localOffset = 0u;
    range.localCount = 0u;
    return range;
}

@group(0) @binding(5) var<storage, read> u_clusterTable : array<u32>;

fn clusterDepthSlice(edgeOffset : u32, slices : u32, depth : f32) -> u32 {
    var upper = slices;
    for (var slice : u32 = 0u; slice < slices; slice = slice + 1u) {
        if (depth < bitcast<f32>(u_clusterTable[edgeOffset + slice])) {
            upper = slice;
            break;
        }
    }
    return upper;
}

fn prepareLights(position : vec4f, worldPosition : vec3f) -> st_lightRange {
    let tableLength = arrayLength(&u_clusterTable);
    if (tableLength < 16u || (u_clusterTable[10] & 1u) != 0u) {
        return fullLightRange();
    }
    let viewport = vec4f(
        bitcast<f32>(u_clusterTable[0]), bitcast<f32>(u_clusterTable[1]),
        bitcast<f32>(u_clusterTable[2]), bitcast<f32>(u_clusterTable[3]));
    let xy = position.xy - viewport.xy;
    if (xy.x < 0.0 || xy.y < 0.0 || xy.x >= viewport.z || xy.y >= viewport.w) {
        return fullLightRange();
    }
    let tileWidth = f32(u_clusterTable[4]);
    let tileHeight = f32(u_clusterTable[5]);
    let columns = u_clusterTable[6];
    let rows = u_clusterTable[7];
    let slices = u_clusterTable[8];
    let clusterCount = u_clusterTable[9];
    if (tileWidth <= 0.0 || tileHeight <= 0.0 || columns == 0u || rows == 0u || slices == 0u ||
        clusterCount != columns * rows * slices) {
        return fullLightRange();
    }
    let depth = -(u_mvp.view * vec4f(worldPosition, 1.0)).z;
    if (!(depth >= 0.0)) {
        return fullLightRange();
    }
    let edgeOffset = u_clusterTable[12];
    let globalOffset = u_clusterTable[13];
    let globalCount = u_clusterTable[14];
    let clusterOffset = u_clusterTable[15];
    if (edgeOffset > tableLength || slices + 1u > tableLength - edgeOffset ||
        globalOffset > tableLength || globalCount > tableLength - globalOffset ||
        clusterOffset > tableLength || clusterCount > (tableLength - clusterOffset) / 2u) {
        return fullLightRange();
    }
    let upper = clusterDepthSlice(edgeOffset, slices, depth);
    if (upper == 0u) {
        return fullLightRange();
    }
    let tz = min(upper - 1u, slices - 1u);
    let tx = min(u32(xy.x / tileWidth), columns - 1u);
    let ty = min(u32(xy.y / tileHeight), rows - 1u);
    let clusterIndex = tx + columns * (ty + rows * tz);
    if (clusterIndex >= clusterCount) {
        return fullLightRange();
    }
    let record = clusterOffset + clusterIndex * 2u;
    let localOffset = u_clusterTable[record];
    let localCount = u_clusterTable[record + 1u];
    if (localCount > 0u && (localOffset > tableLength || localCount > tableLength - localOffset)) {
        return fullLightRange();
    }
    if (globalCount > u_lights.lightNumber || localCount > u_lights.lightNumber - globalCount) {
        return fullLightRange();
    }
    var range : st_lightRange;
    range.total = globalCount + localCount;
    range.fullRange = 0u;
    range.globalOffset = globalOffset;
    range.globalCount = globalCount;
    range.localOffset = localOffset;
    range.localCount = localCount;
    return range;
}

fn lightSlot(range : st_lightRange, index : u32) -> u32 {
    if (range.fullRange != 0u) {
        return index;
    }
    if (index < range.globalCount) {
        return u_clusterTable[range.globalOffset + index];
    }
    return u_clusterTable[range.localOffset + index - range.globalCount];
}

fn punctualLightAt(light : st_light, position : vec3f) -> vec4f {
    if (light.kind == 0) {
        return vec4f(light.direction, light.intensity);
    }
    let delta = light.position - position;
    let d2 = max(dot(delta, delta), 0.000001);
    let direction = normalize(delta);
    var attenuation = light.intensity / d2;
    if (light.distance > 0.0) {
        let rangeFade = clamp(1.0 - sqrt(d2) / light.distance, 0.0, 1.0);
        attenuation = attenuation * pow(rangeFade, 4.0);
    }
    if (light.kind == 2) {
        let cone = smoothstep(cos(light.angle.y), cos(light.angle.x),
            dot(direction, normalize(-light.direction)));
        attenuation = attenuation * cone;
    }
    return vec4f(direction, attenuation);
}

fn fresnelSchlick(cosTheta : f32, f0 : vec3f) -> vec3f {
    return f0 + (vec3f(1.0) - f0) * pow(1.0 - cosTheta, 5.0);
}

fn distributionGGX(N : vec3f, H : vec3f, roughness : f32) -> f32 {
    let a = roughness * roughness;
    let a2 = a * a;
    let NdotH = max(dot(N, H), 0.0);
    let NdotH2 = NdotH * NdotH;
    let denom = NdotH2 * (a2 - 1.0) + 1.0;
    return a2 / max(PI * denom * denom, 0.000001);
}

fn geometrySchlickGGX(NdotV : f32, roughness : f32) -> f32 {
    let r = roughness + 1.0;
    let k = (r * r) / 8.0;
    return NdotV / max(NdotV * (1.0 - k) + k, 0.000001);
}

fn geometrySmith(N : vec3f, V : vec3f, L : vec3f, roughness : f32) -> f32 {
    return geometrySchlickGGX(max(dot(N, V), 0.0), roughness) *
        geometrySchlickGGX(max(dot(N, L), 0.0), roughness);
}

fn shadeLight(L : vec3f, radiance : vec3f, N : vec3f, V : vec3f,
              albedo : vec3f, metallic : f32, roughness : f32, f0 : vec3f) -> vec3f {
    let H = normalize(V + L);
    let NDF = distributionGGX(N, H, roughness);
    let G = geometrySmith(N, V, L, roughness);
    let F = fresnelSchlick(max(dot(H, V), 0.0), f0);
    let kD = (vec3f(1.0) - F) * (1.0 - metallic);
    let NdotL = max(dot(N, L), 0.0);
    let denominator = max(4.0 * max(dot(N, V), 0.0) * NdotL, 0.001);
    let specular = (NDF * G) * F / vec3f(denominator);
    return (kD * albedo / vec3f(PI) + specular) * radiance * NdotL;
}

@fragment fn fs(fsInput : st_vertex_output, @builtin(front_facing) frontFacing : bool) -> ST_GBuffer {
#includeFile "gbuffers/commonGBufferValue.wgsl"
    init_system_fs();

    let pbr = u_gltfPbr_uniform;
    materialColor = pbr.baseColorFactor;
    if (hasFeature(V_BIT_BASE_COLOR_TEXTURE)) {
        materialColor = materialColor * textureSample(u_texture_baseColor, u_sampler_baseColor, fsInput.uv.xy);
    }

    metallic = pbr.mrAlpha.x;
    roughness = max(pbr.mrAlpha.y, 0.0001);
    if (hasFeature(V_BIT_MR_TEXTURE)) {
        let mr = textureSample(u_texture_metallicRoughness, u_sampler_metallicRoughness, fsInput.uv.xy);
        metallic = metallic * mr.b;
        roughness = max(roughness * mr.g, 0.0001);
    }

    ao = pbr.mrAlpha.z;
    if (hasFeature(V_BIT_OCCLUSION_TEXTURE)) {
        let occlusionTex = textureSample(u_texture_occlusion, u_sampler_occlusion, fsInput.uv.xy);
        ao = ao * occlusionTex.r;
    }

    emissiveRGB = pbr.emissiveFactor.rgb;
    if (hasFeature(V_BIT_EMISSIVE_TEXTURE)) {
        emissiveRGB = emissiveRGB * textureSample(u_texture_emissive, u_sampler_emissive, fsInput.uv.xy).rgb;
    }

    if (pbr.alphaMode == 1u && materialColor.a < pbr.mrAlpha.w) {
        discard;
    }
    materialColor.a = select(1.0, clamp(materialColor.a, 0.0, 1.0), pbr.alphaMode == 2u);

    normal = normalize(fsInput.normal);
    if (pbr.doubleSided == 1u && !frontFacing) {
        normal = -normal;
    }
    albedo = materialColor.rgb;
    RMAO = vec3f(roughness, metallic, ao);
    acceptShadow = 0;
    shadowKind = 0;
    acceptlight = 1;
    materialKind = select(1u, 0u, pbr.shadingModel == 1u);
    defer_4xU8InF16 = encodeLightAndShadowFromU8x4ToU8bit(acceptShadow, shadowKind, acceptlight, materialKind);

    if (pbr.shadingModel == 1u) {
        materialColor = vec4f(albedo + emissiveRGB * pbr.emissiveFactor.a, materialColor.a);
    } else {
        let V = normalize(u_mvp.cameraPosition.xyz - fsInput.worldPosition);
        let f0 = mix(vec3f(0.04), albedo, vec3f(metallic));
        let lightRange = prepareLights(fsInput.position, fsInput.worldPosition);
        var Lo = vec3f(0.0);
        for (var i : u32 = 0u; i < lightRange.total; i = i + 1u) {
            let slot = lightSlot(lightRange, i);
            if (slot >= u_lights.lightNumber) {
                continue;
            }
            let light = u_lights.lights[slot];
            let incident = punctualLightAt(light, fsInput.worldPosition);
            let L = incident.xyz;
            let radiance = light.color * incident.w;
            Lo = Lo + shadeLight(L, radiance, normal, V, albedo, metallic, roughness, f0);
        }
        let ambient = u_lights.ambient.color * u_lights.ambient.intensity * albedo * ao;
        materialColor = vec4f(Lo + ambient + emissiveRGB * pbr.emissiveFactor.a, materialColor.a);
    }

    var output : ST_GBuffer;
#tag gbuffers_output
    return output;
}
