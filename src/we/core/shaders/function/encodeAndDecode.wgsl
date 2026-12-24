
//20260810 将vec3f和u8编码为u32
fn encode_vec3f_and_u8_to_u32(rgb: vec3f, u8a: u32) -> u32 {
    // 步骤1：将 [0.0, 1.0] 转换为 [0, 255] 的 8 位整数（四舍五入并 clamp 防止溢出）
    let r = clamp(u32(rgb.r * 255.0 + 0.5), 0u, 255u);
    let g = clamp(u32(rgb.g * 255.0 + 0.5), 0u, 255u);
    let b = clamp(u32(rgb.b * 255.0 + 0.5), 0u, 255u);
    let a = clamp(u8a, 0u, 255u);
    // 步骤2：将四个 8 位整数打包为 u32（r 占高8位，a 占低8位）
    let packedU32 = (r << 24u) | (g << 16u) | (b << 8u) | a;
    return packedU32;
}
struct st_Vec3fAndU8 {
    rgb: vec3f,
    a: u32}
fn decode_u32_to_vec3f_and_u8(packedU32: u32) -> st_Vec3fAndU8 {
    // 步骤1：从 u32 中拆分出四个 8 位通道（通过位运算）
    let r = (packedU32 >> 24u) & 0xFFu;  // 取高8位（r通道）
    let g = (packedU32 >> 16u) & 0xFFu;  // 取次高8位（g通道）
    let b = (packedU32 >> 8u) & 0xFFu;   // 取次低8位（b通道）
    let alpha_val = packedU32 & 0xFFu;   // 取低8位（a通道）

    return st_Vec3fAndU8(
        vec3f(f32(r), f32(g), f32(b)) / 255.0,
        alpha_val
    );
}
fn decode_u32_to_u8x4(packedU32: u32) -> vec4u {
    // 步骤1：从 u32 中拆分出四个 8 位通道（通过位运算）
    let r = (packedU32 >> 24u) & 0xFFu;  // 取高8位（r通道）
    let g = (packedU32 >> 16u) & 0xFFu;  // 取次高8位（g通道）
    let b = (packedU32 >> 8u) & 0xFFu;   // 取次低8位（b通道）
    let alpha_val = packedU32 & 0xFFu;   // 取低8位（a通道）
    return vec4u(r, g, b, alpha_val);
}
fn decode_u8_to_f32(u8: u32) -> f32 {
    return f32(u8) / 255.0;
}

// S5-5：现有 rgba32uint 通道内的 16-bit unorm，不新增 GBuffer 纹理。
fn encode_unorm16(v: f32) -> u32 {
    return clamp(u32(clamp(v, 0.0, 1.0) * 65535.0 + 0.5), 0u, 65535u);
}
fn decode_unorm16(v: u32) -> f32 {
    return f32(v & 0xffffu) / 65535.0;
}
fn encode_u16x2_to_u32(lo: u32, hi: u32) -> u32 {
    return ((hi & 0xffffu) << 16u) | (lo & 0xffffu);
}
fn decode_u32_to_u16x2(packed: u32) -> vec2u {
    return vec2u(packed & 0xffffu, (packed >> 16u) & 0xffffu);
}
fn packPbrRoughMetal(roughness: f32, metallic: f32) -> u32 {
    return encode_u16x2_to_u32(encode_unorm16(roughness), encode_unorm16(metallic));
}
fn packPbrAlbedoRG(albedo: vec3f) -> u32 {
    return encode_u16x2_to_u32(encode_unorm16(albedo.r), encode_unorm16(albedo.g));
}
fn packPbrAlbedoBAo(albedo: vec3f, ao: f32) -> u32 {
    return encode_u16x2_to_u32(encode_unorm16(albedo.b), encode_unorm16(ao));
}

//////////////////////////////////////////////////////////////////////////////
//rgbafloat32中的一个f32， 为存储格式的编解码
//////////////////////////////////////////////////////////////////////////////
// 将 rgba8unorm 采样的 vec4f（每个通道 [0.0, 1.0]）编码为 f32
// 输入：从 rgba8unorm 采样的 vec4f（每个通道 [0.0, 1.0]）
// 输出：编码到 rgba8unorm 的 f32（范围[0,1]，实际上是 [0,255]）
fn encodeRGBAu8ToF32(rgba: vec4f) -> f32 {
    // 步骤1：将 [0.0, 1.0] 转换为 [0, 255] 的 8 位整数（四舍五入并 clamp 防止溢出）
    let r = clamp(u32(rgba.r * 255.0 + 0.5), 0u, 255u);
    let g = clamp(u32(rgba.g * 255.0 + 0.5), 0u, 255u);
    let b = clamp(u32(rgba.b * 255.0 + 0.5), 0u, 255u);
    let a = clamp(u32(rgba.a * 255.0 + 0.5), 0u, 255u);

    // 步骤2：将四个 8 位整数打包为 u32（r 占高8位，a 占低8位）
    let packedU32 = (r << 24u) | (g << 16u) | (b << 8u) | a;

    // 步骤3：通过 bitcast 将 u32 转换为 f32（位模式不变，仅改变类型）
    return bitcast<f32>(packedU32);
}

// 将编码后的 f32 解码回 rgba8unorm 格式的 vec4f（每个通道 [0.0, 1.0]）
// 输入：从 rgba8unorm 采样的 f32（范围[0,1]，实际上是 [0,255]）
// 输出：解码回 rgba8unorm 格式的 vec4f（每个通道 [0.0, 1.0]）
fn decodeF32ToRGBAu8(encoded: f32) -> vec4f {
    // 步骤1：通过 bitcast 将 f32 转回 u32（恢复原始位模式）
    let packedU32 = bitcast<u32>(encoded);

    // 步骤2：从 u32 中拆分出四个 8 位通道（通过位运算）
    let r = (packedU32 >> 24u) & 0xFFu;  // 取高8位（r通道）
    let g = (packedU32 >> 16u) & 0xFFu;  // 取次高8位（g通道）
    let b = (packedU32 >> 8u) & 0xFFu;   // 取次低8位（b通道）
    let a = packedU32 & 0xFFu;           // 取低8位（a通道）

    // 步骤3：将 [0, 255] 转换回 [0.0, 1.0] 的浮点数
    return vec4f(f32(r), f32(g), f32(b), f32(a)) / 255.0;
}

// 编码为 f32
// let encodedF32: f32 = encodeRGBA8ToF32(originalRGBA);
// 解码回 RGBA
// let decodedRGBA: vec4f = decodeF32ToRGBA8(encodedF32);

//////////////////////////////////////////////////////////////////////////////
//rgba16float的f16中转格式的编解码   
//////////////////////////////////////////////////////////////////////////////
//f32x2->f16
// 输入：从 RGB8unorm 采样的 vec3f（r/g 范围 [0.0,1.0]）(red,green只是表述形式，可任意u8,但一定是0~255)
// 输出：编码到 rgba16float 的 f16
fn encodeU8inF32x2ToF16(red: f32, green: f32) -> f32 {
    // 步骤1：将 R/G 从 [0.0,1.0] 转换为 [0,255] 的 u8
    let r_u8 = clamp(u32(red * 255.0 + 0.5), 0u, 255u);
    let g_u8 = clamp(u32(green * 255.0 + 0.5), 0u, 255u);
    return encodeU8x2ToF16(r_u8, g_u8);
}
//u8x2->f16
// 输入：从 U32(必须是u8,一定是0~255)
// 输出：编码到 rgba16float 的 f16
fn encodeU8x2ToF16(red: u32, green: u32) -> f32 {
    // 步骤1：组合为16位整数（r 占高8位，g 占低8位）
    let combined = (red << 8u) | green;  // 范围 [0, 65535]
    // 步骤2：直接存储为 float16 的 Alpha 通道（用 f32 传递，最终以 float16 存储）
    // float16 对 [0,65535] 整数的精度足够还原 R/G（离散值）
    let alpha = f32(combined);
    return alpha;
}
//f16->u8x2
// 输入：从 rgba16float 采样的 f16（范围[0,1]，实际上是 [0,65535]）
// 输出：解码为 vec2u（每个通道 [0.0, 1.0]，对应 RGB8unorm 格式）
fn decodeF16ToU8x2(data: f32) -> vec2u {
    // 步骤1:提取浮点数，转换回16位整数（四舍五入抵消精度误差）
    let combined = clamp(u32(round(data)), 0u, 65535u);

    // 步骤2：拆分出 R（高8位）和 G（低8位）
    let r_u8 = (combined >> 8u) & 0xFFu;  // 提取高8位
    let g_u8 = combined & 0xFFu;          // 提取低8位

    // 步骤3：转换回 [0.0,1.0] 范围（匹配 RGB8unorm 原始格式）
    return vec2u(r_u8, g_u8);
}
//f16->u8x2->f32x2
// 输入：从 rgba16float 采样的 f16（范围[0,1]，实际上是 [0,65535]）
// 输出：解码为 vec2u（每个通道 [0.0, 1.0]，对应 RGB8unorm 格式）
fn decodeF16ToF32x2(data: f32) -> vec2f {
    // 步骤1:提取浮点数，转换回16位整数（四舍五入抵消精度误差）
    let combined = clamp(u32(round(data)), 0u, 65535u);

    // 步骤2：拆分出 R（高8位）和 G（低8位）
    let r_u8 = (combined >> 8u) & 0xFFu;  // 提取高8位
    let g_u8 = combined & 0xFFu;          // 提取低8位

    // 步骤3：转换回 [0.0,1.0] 范围（匹配 RGB8unorm 原始格式）
    return vec2f(f32(r_u8) / 255.0, f32(g_u8) / 255.0);
}
//////////////////////////////////////////////////////////////////////////////
//u32 8bit <-> f32
//////////////////////////////////////////////////////////////////////////////
// 输入：从 U32(必须是u8,一定是0~255)
// 输出：转换为 [0.0,1.0] 范围的 f32
fn U8ToF32(u8: u32) -> f32 {
    return f32(u8) / 255.0;
}
// 输入：从 [0.0,1.0] 范围的 f32
// 输出：转换为 U32(范围0~255)
fn F32ToU8(f32Value: f32) -> u32 {
    return clamp(u32(f32Value * 255.0 + 0.5), 0u, 255u);
}

//////////////////////////////////////////////////////////////////////////////
//rgba16float的f16中转格式的编解码   emissive.b + 光影参数  ->f16
//////////////////////////////////////////////////////////////////////////////

// 输入：f32 emissiveB(必须是0~1),u32(必须是u8,一定是0~255)
// 输出：编码到 rgba16float 的 f16
fn encodeFromF32AndU8ToF16(emissiveB: f32, lightAndShadow: u32) -> f32 {
    // 步骤1：将 R/G 从 [0.0,1.0] 转换为 [0,255] 的 u8
    let height_8 = F32ToU8(emissiveB);
    let low_8 = lightAndShadow;
    return encodeU8x2ToF16(height_8, low_8);
}

//////////////////////////////////////////////////////////////////////////////
//light and shadow 参数编码
//////////////////////////////////////////////////////////////////////////////
//light and shadow 参数编码: 4xU8 到 f16
// 输入：4个u8(每个u8必须是0~255)
// 输出：编码到 rgba16float 的 f16
fn encodeLightAndShadowFromU8x4ToF16(
    acceptShadow: u32,
    shadowKind: u32,
    acceptlight: u32,
    materialKind: u32,
) -> f32 {  // 返回u32类型，但数值在u8范围内（0~255）
    // 1. 限制每个变量的范围，避免位溢出
    let a = clamp(acceptShadow, 0u, 1u);    // 1位：[0,1]
    let s = clamp(shadowKind, 0u, 7u);          // 3位：[0,7]
    let l = clamp(acceptlight, 0u, 1u);           // 1位：[0,1]
    let m = clamp(materialKind, 0u, 7u);    // 3位：[0,7]

    // 2. 按位打包（总8位，符合u8范围）
    let packedU8 = (a << 7u) | (s << 4u) | (l << 3u) | m;
    // 3. 确保打包值在u8范围（[0,255]）
    let clamped = clamp(packedU8, 0u, 255u);
    // 4. 转换为float16可精确表示的浮点数（关键：直接用f32存储整数，避免小数误差）
    // 因为255 < 2048，float16可精确存储该范围的整数
    let result_f16 = f32(clamped);  // 注意：此处不除以255.0，直接存储整数
    return result_f16;
}

// light and shadow 参数解码为:f16 到 4xU8
// 输入：从 rgba16float 采样的 f16（Alpha 通道存储编码值）
// 输出：恢复的 4 个 u8 变量（acceptShadow, shadow, materialKind, acceptlight）
fn decodeLightAndShadowFromF16ToU8x4(oneF16: f32) -> vec4u {
    let packed = clamp(u32(oneF16 * 255.0 + 0.5), 0u, 255u);
    // 1. 提取每个变量（先掩码再移位）
    let acceptShadow = (packed >> 7u) & 1u;    // 取第7位（1位）
    let shadowKind = (packed >> 4u) & 7u;          // 取第4~6位（3位，掩码0b111=7）
    let acceptlight = (packed >> 3u) & 1u;           // 取第3位（1位）
    let materialKind = packed & 7u;            // 取第0~2位（3位，掩码0b111=7）

    return vec4u(acceptShadow, shadowKind, acceptlight, materialKind);
}
//////////////////////////////////////////////////////////////////////////////
//rgba8unorm中u8中转格式的编解码
//////////////////////////////////////////////////////////////////////////////

// light and shadow 参数编码为 f32（范围[0,1]，实际上是 [0,255]）
// u8x4 -> f32(8bit )
// 输入：4个u8(每个u8必须是0~255)
// 输出：编码到 rgba8unorm 的 f32（范围[0,1]，实际上是 [0,255]）
fn encodeLightAndShadowFromU8x4ToF32(
    acceptShadow: u32,
    shadowKind: u32,
    acceptlight: u32,
    materialKind: u32,
) -> f32 {  // 返回u32类型，但数值在u8范围内（0~255）
    // 1. 限制每个变量的范围，避免位溢出
    let a = clamp(acceptShadow, 0u, 1u);    // 1位：[0,1]
    let s = clamp(shadowKind, 0u, 7u);          // 3位：[0,7]
    let l = clamp(acceptlight, 0u, 1u);           // 1位：[0,1]
    let m = clamp(materialKind, 0u, 7u);    // 3位：[0,7]
    // 2. 按位打包（总8位，符合u8范围）
    let packedU8 = (a << 7u) | (s << 4u) | (l << 3u) | m;
    return f32(packedU8) / 255.0;
}
// S5 步骤 1：光/影合并字节（shadow）编解码
// 位布局：bit7 = acceptShadow，bit6..4 = shadowKind，bit3..0 = 保留（默认 0）
// 默认 acceptShadow=1, shadowKind=0 → shadow = 0x80 = 128
// 该字节占用 pbr.b 低 8 位；pbr.a 低 8 位改作 lobeFlags。
struct st_ShadowBits {
    acceptShadow: u32,
    shadowKind: u32,
}
fn encodeShadowToU8bit(acceptShadow: u32, shadowKind: u32) -> u32 {
    let a = clamp(acceptShadow, 0u, 1u);
    let s = clamp(shadowKind, 0u, 7u);
    return ((a << 7u) | (s << 4u)) & 0xFFu;
}
fn decodeShadowFromU8bit(packed: u32) -> st_ShadowBits {
    let p = packed & 0xFFu;
    return st_ShadowBits((p >> 7u) & 1u, (p >> 4u) & 7u);
}
// light and shadow 参数编码为 u32（范围[0,255]）,按照位操作
// 4*u8 -> u32(8bit )
// 输入：4个u8(每个u8必须是0~255)
// 输出：编码到 rgba8unorm 的 u32（范围[0,255]）
fn encodeLightAndShadowFromU8x4ToU8bit(
    acceptShadow: u32,
    shadowKind: u32,
    acceptlight: u32,
    materialKind: u32,
) -> u32 {  // 返回u32类型，但数值在u8范围内（0~255）
    // 1. 限制每个变量的范围，避免位溢出
    let a = clamp(acceptShadow, 0u, 1u);    // 1位：[0,1]
    let s = clamp(shadowKind, 0u, 7u);          // 3位：[0,7]
    let l = clamp(acceptlight, 0u, 1u);           // 1位：[0,1]
    let m = clamp(materialKind, 0u, 7u);    // 3位：[0,7]
    // 2. 按位打包（总8位，符合u8范围）
    let packedU8 = (a << 7u) | (s << 4u) | (l << 3u) | m;
    return packedU8;
}

// light and shadow 参数从 f32 （范围[0,1]，实际上是 [0,255]）解码为 4 个 u8
// f32->vec4u( 4xU8)
// 输入：从 rgba8unorm 采样的 f32（范围[0,1]，实际上是 [0,255]）
// 输出：恢复的 4 个 u8 变量（acceptShadow, shadowKind,acceptlight, materialKind ）
fn decodeLightAndShadowFromF32ToU8x4(packed: f32) -> vec4u {
    let packedU8 = clamp(u32(packed * 255.0 + 0.5), 0u, 255u);
    // 1. 提取每个变量（先掩码再移位）
    let acceptShadow = (packedU8 >> 7u) & 1u;    // 取第7位（1位）
    let shadowKind = (packedU8 >> 4u) & 7u;          // 取第4~6位（3位，掩码0b111=7）
    let acceptlight = (packedU8 >> 3u) & 1u;           // 取第3位（1位）
    let materialKind = packedU8 & 7u;            // 取第0~2位（3位，掩码0b111=7）
    return vec4u(acceptShadow, shadowKind, acceptlight, materialKind);
}

// light and shadow 参数从 u32 （范围是 [0,255]）解码为 4 个 u8,按照位操作
//  u32(8bit )->vec4u( 4xU8)
// 输入：从 rgba8unorm 采样的 u32（范围[0,255]）
// 输出：恢复的 4 个 u8 变量（acceptShadow, shadowKind,acceptlight, materialKind ）
fn decodeLightAndShadowFromU8bitToU8x4(packedU8: u32) -> vec4u {
    // 1. 提取每个变量（先掩码再移位）
    let acceptShadow = (packedU8 >> 7u) & 1u;    // 取第7位（1位）
    let shadowKind = (packedU8 >> 4u) & 7u;          // 取第4~6位（3位，掩码0b111=7）
    let acceptlight = (packedU8 >> 3u) & 1u;           // 取第3位（1位）
    let materialKind = packedU8 & 7u;            // 取第0~2位（3位，掩码0b111=7）
    return vec4u(acceptShadow, shadowKind, acceptlight, materialKind);
}

//简版encode
fn encodeLightAndShadowToF32(acceptShadow: u32, shadowKind: u32, materialKind: u32, acceptlight: u32) -> f32 {
    let packedU32 = (acceptShadow << 7u) | (shadowKind << 4) | (acceptlight << 3) | materialKind;
    return f32(packedU32) / 255.0;
}

//////////////////////////////////////////////////////////////////////////////
// S5-4 · lobePixel0 的 octahedral 方向编码与 16 槽打包（D3 固定槽语义）
//////////////////////////////////////////////////////////////////////////////

fn encodeOctahedralToU8x2(dir : vec3f) -> vec2u {
    let n = normalize(dir);
    let l = abs(n.x) + abs(n.y) + abs(n.z);
    var p = vec2f(n.x / l, n.y / l);
    if (n.z < 0.0) {
        p = vec2f(1.0 - abs(p.y), 1.0 - abs(p.x)) * sign(p);
    }
    let q = clamp(p * 0.5 + 0.5, vec2f(0.0), vec2f(1.0));
    return vec2u(u32(q.x * 255.0 + 0.5), u32(q.y * 255.0 + 0.5));
}

fn decodeU8x2ToOctahedral(a : u32, b : u32) -> vec3f {
    let p = vec2f(f32(a & 0xFFu), f32(b & 0xFFu)) / 255.0 * 2.0 - 1.0;
    var n = vec3f(p.x, p.y, 1.0 - abs(p.x) - abs(p.y));
    // S5-6 D8：Cigol octahedral 逆折叠为 n.xy -= sign(n.xy)*t；
    // 旧写法 += sign*t 会把 z<0 的切线解到错误方向（端面楔形根因）。
    let t = max(-n.z, 0.0);
    n.x = n.x + select(t, -t, n.x >= 0.0);
    n.y = n.y + select(t, -t, n.y >= 0.0);
    return normalize(n);
}

fn encodeOctahedralToU16x2(dir : vec3f) -> vec2u {
    let n = normalize(dir);
    let l = abs(n.x) + abs(n.y) + abs(n.z);
    var p = vec2f(n.x / l, n.y / l);
    if (n.z < 0.0) {
        p = vec2f(1.0 - abs(p.y), 1.0 - abs(p.x)) * sign(p);
    }
    let q = clamp(p * 0.5 + 0.5, vec2f(0.0), vec2f(1.0));
    return vec2u(encode_unorm16(q.x), encode_unorm16(q.y));
}

fn decodeU16x2ToOctahedral(a : u32, b : u32) -> vec3f {
    let p = vec2f(f32(a & 0xffffu), f32(b & 0xffffu)) / 65535.0 * 2.0 - 1.0;
    var n = vec3f(p.x, p.y, 1.0 - abs(p.x) - abs(p.y));
    // S5-6 D8：Cigol octahedral 逆折叠为 n.xy -= sign(n.xy)*t；
    // 旧写法 += sign*t 会把 z<0 的切线解到错误方向（端面楔形根因）。
    let t = max(-n.z, 0.0);
    n.x = n.x + select(t, -t, n.x >= 0.0);
    n.y = n.y + select(t, -t, n.y >= 0.0);
    return normalize(n);
}

struct st_anisoLobe1Fields {
    ndotV : f32,
    strength : f32,
    ta : vec3f,
    tb : vec3f,
    iridescenceFactor : f32,
}

// S5-6 D8：rgba32uint = r(NdotV f32 位模式),
// g(低16=anisoStrength u16 unorm, 高16=iridescenceFactor u16 unorm),
// b(ta octahedral u16×2), a(tb octahedral u16×2)。
// ta 从 u8×2 提升到 u16×2：端面切线绕圈旋转时 8bit oct 折叠边界会形成楔形接缝、
// 单方向高光缺失（forward 用 f32 切线无此问题），16bit 与 tb 对齐后消除。
// strength/iridescenceFactor 均为 [0,1]，压成 u16 unorm 腾出的 16bit 供 ta 使用；总预算不变。
fn packAnisoLobe1(ndotV : f32, strength : f32, ta : vec3f, tb : vec3f, iridescenceFactor : f32) -> vec4u {
    let taOct = encodeOctahedralToU16x2(ta);
    let tbOct = encodeOctahedralToU16x2(tb);
    let strengthBits = encode_unorm16(clamp(strength, 0.0, 1.0));
    let iridBits = encode_unorm16(clamp(iridescenceFactor, 0.0, 1.0));
    return vec4u(
        bitcast<u32>(ndotV),
        (iridBits << 16u) | strengthBits,
        encode_u16x2_to_u32(taOct.x, taOct.y),
        encode_u16x2_to_u32(tbOct.x, tbOct.y),
    );
}

fn unpackAnisoLobe1(v : vec4u) -> st_anisoLobe1Fields {
    let taOct = decode_u32_to_u16x2(v.b);
    let tbOct = decode_u32_to_u16x2(v.a);
    return st_anisoLobe1Fields(
        bitcast<f32>(v.r),
        decode_unorm16(v.g & 0xffffu),
        decodeU16x2ToOctahedral(taOct.x, taOct.y),
        decodeU16x2ToOctahedral(tbOct.x, tbOct.y),
        decode_unorm16((v.g >> 16u) & 0xffffu),
    );
}

struct st_lobePixelFields {
    specularA : f32,
    specularColor : vec3f,
    ccFactor : f32,
    ccRoughness : f32,
    ccNormal : vec3f,
    sheenColor : vec3f,
    sheenRoughness : f32,
    anisoDir : vec2f,
}

fn packLobePixel0(
    specularA : f32,
    specularColorTex : vec3f,
    ccFactor : f32,
    ccRoughness : f32,
    _ccNormal : vec3f,
    sheenColor : vec3f,
    sheenRoughness : f32,
    _anisoDir : vec2f,
) -> vec4u {
    let r = encode_vec3f_and_u8_to_u32(
        vec3f(specularA, specularColorTex.r, specularColorTex.g),
        clamp(u32(specularColorTex.b * 255.0 + 0.5), 0u, 255u),
    );
    // S5-5：clearcoat / sheen 改 16-bit unorm；ccNormal 取 GBuffer 16float 法线，
    // anisoDir 用 per-material 近似（§3.5 裁决），不再占 lobePixel0 槽。
    let g = encode_u16x2_to_u32(encode_unorm16(ccFactor), encode_unorm16(ccRoughness));
    let b = encode_u16x2_to_u32(encode_unorm16(sheenColor.r), encode_unorm16(sheenColor.g));
    let a = encode_u16x2_to_u32(encode_unorm16(sheenColor.b), encode_unorm16(sheenRoughness));
    return vec4u(r, g, b, a);
}

fn unpackLobePixel0(v : vec4u) -> st_lobePixelFields {
    let r = decode_u32_to_u8x4(v.r);
    let g = decode_u32_to_u16x2(v.g);
    let b = decode_u32_to_u16x2(v.b);
    let a = decode_u32_to_u16x2(v.a);
    return st_lobePixelFields(
        f32(r.x) / 255.0,
        vec3f(f32(r.y), f32(r.z), f32(r.w)) / 255.0,
        decode_unorm16(g.x),
        decode_unorm16(g.y),
        vec3f(0.0, 0.0, 1.0),
        vec3f(decode_unorm16(b.x), decode_unorm16(b.y), decode_unorm16(a.x)),
        decode_unorm16(a.y),
        vec2f(0.0),
    );
}