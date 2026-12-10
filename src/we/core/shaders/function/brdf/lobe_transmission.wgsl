// KHR_materials_transmission · glTF-Sample-Renderer punctual.glsl and ibl.glsl.
fn gltfPbrTransmissionFactor(factor : f32, textureR : f32) -> f32 {
    return clamp(factor * textureR, 0.0, 1.0);
}

fn gltfPbrTransmissionIorScale(ior : f32, compat : bool) -> f32 {
    return select(2.0 * (clamp(ior, 1.0, 1.5) - 1.0), 1.0, compat);
}

fn gltfPbrTransmissionRay(
    N : vec3f, V : vec3f, thickness : f32, modelScale : vec3f, eta : f32,
) -> vec3f {
    if (thickness <= 0.0) { return vec3f(0.0); }
    let ray = refract(-V, N, eta);
    let lengthSquared = dot(ray, ray);
    if (lengthSquared <= 1e-12) { return vec3f(0.0); }
    return ray * inverseSqrt(lengthSquared) * thickness * modelScale;
}

fn gltfPbrTransmissionLod(width : f32, mipCount : f32, roughness : f32, iorScale : f32) -> f32 {
    return clamp(log2(width) * roughness * iorScale, 0.0, mipCount - 1.0);
}

fn gltfPbrTransmissionPixel(
    fragmentPixel : vec2f, exitClip : vec4f, viewport : vec4f, hasPath : bool,
) -> vec2f {
    if (!hasPath || exitClip.w <= 1e-5) { return fragmentPixel; }
    let ndc = exitClip.xy / exitClip.w;
    let viewportUv = vec2f(0.5 + 0.5 * ndc.x, 0.5 - 0.5 * ndc.y);
    let edge = min(vec2f(0.5), viewport.zw * 0.5);
    return viewport.xy + clamp(viewportUv * viewport.zw, edge, viewport.zw - edge);
}

fn gltfPbrTransmissionGgx(NoL : f32, NoV : f32, NoH : f32, alpha : f32) -> f32 {
    if (NoL <= 0.0 || NoV <= 0.0 || NoH <= 0.0) { return 0.0; }
    // Stable near normal incidence, including zero perceptual roughness.
    let a = max(alpha, 1e-4);
    let a2 = a * a;
    let NoH2 = NoH * NoH;
    let denomD = (1.0 - NoH2) + a2 * NoH2;
    let D = a2 / (3.14159265359 * denomD * denomD);
    let lambdaV = NoL * sqrt(a2 + (1.0 - a2) * NoV * NoV);
    let lambdaL = NoV * sqrt(a2 + (1.0 - a2) * NoL * NoL);
    return D * (0.5 / max(lambdaV + lambdaL, 1e-6));
}

fn gltfPbrPunctualTransmission(
    N : vec3f, V : vec3f, L : vec3f, alpha : f32, f0 : vec3f, f90 : vec3f,
) -> vec3f {
    let mirroredL = reflect(L, N);
    let halfSum = mirroredL + V;
    let lengthSquared = dot(halfSum, halfSum);
    if (lengthSquared <= 1e-12) { return vec3f(0.0); }
    let H = halfSum * inverseSqrt(lengthSquared);
    let dv = gltfPbrTransmissionGgx(dot(N, mirroredL), dot(N, V), clamp(dot(N, H), 0.0, 1.0), alpha);
    let F = gltfPbrSpecularFresnelSchlick(f0, f90, dot(V, H));
    return (vec3f(1.0) - F) * dv;
}
