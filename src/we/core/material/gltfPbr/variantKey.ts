/**
 * glTF PBR v2 变体编码工具（S2-A3）。
 *
 * 依据：RFC-01 §3.2（64-bit feature 位表 + 互斥清位规则）、§3.3（mask 编码 + FNV-1a 64 + seed）；
 * RFC-02 §B1（seed/hash 分离、权威 key = seed 字符串、hash 仅作短 id）；F2 拍板（lightingMode ∈ {forward, defer}）。
 *
 * S2 范围边界（工作方案 A3）：只落地编码 / seed / hash 工具；key 在 S2 仅作材质实例的稳定标识与日志短 id，
 * 不驱动 WGSL 特化（`#ifFeature` 归 S4-a）。`VariantResolver` 的完整实现与 key 消费归 S4-a。
 */

/** 64-bit feature 位表：featureId → bit。预留位（core 10–15 / openpbr 48–55 / 58–63）不注册；56–57 为运行时场景光照位。 */
export const V_GltfFeatureBits: Readonly<Record<string, number>> = Object.freeze({
    'core.baseColorTexture': 0,
    'core.metallicRoughnessTexture': 1,
    'core.normalTexture': 2,
    'core.occlusionTexture': 3,
    'core.emissiveTexture': 4,
    'core.vertexColor': 5,
    'core.alphaMask': 6,
    'core.alphaBlend': 7,
    'core.doubleSided': 8,
    'core.texCoord1Plus': 9,
    'ext.textureTransform': 16,
    'ext.emissiveStrength': 17,
    'ext.unlit': 18,
    'ext.anisotropy': 19,
    'ext.clearcoat': 20,
    'ext.sheen': 21,
    'ext.iridescence': 22,
    'ext.specular': 23,
    'ext.ior': 24,
    'ext.transmission': 25,
    'ext.volume': 26,
    'ext.pbrSpecularGlossiness': 27,
    'ext.dispersion': 28,
    'ext.diffuseTransmission': 29,
    'ext.retroreflection': 30,
    'ext.variants': 31,
    'geo.morphPosition': 32,
    'geo.morphNormal': 33,
    'geo.morphTangent': 34,
    'geo.skinJoints0': 35,
    'geo.skinJoints1Plus': 36,
    'scene.camera': 37,
    'ext.lightsPunctual': 38,
    'scene.shadowReceiver': 39,
    'light.directional': 40,
    'light.point': 41,
    'light.spot': 42,
    'shadow.pcss': 43,
    'ibl.enabled': 44,
    'blend.overOperator': 45,
    'blend.alphaToCoverage': 46,
    'ext.scatter': 47,
    'scene.punctualLighting': 56,
    'scene.shadowSampling': 57,
});

/** glTF PBR v2 seed 固定前缀（RFC-01 §3.3.3，版本由 familyVersion=v2 表达）。 */
export const V_GltfVariantSchema = 'we3d.gltfPbr.v2';

/** renderMode 轴：与 `T_SHR_RenderMode` 5 值一致（RFC-02 §1.2）。 */
export type T_GltfVariantRenderMode = 'forward' | 'defer' | 'Msaa' | 'MsaaInfo' | 'blend';

/** lightingMode 轴：F2 冻结为 {forward, defer}。 */
export type T_GltfLightingMode = 'forward' | 'defer';

export type T_GltfVariantSeed = {
    renderMode: T_GltfVariantRenderMode;
    maskHex: string;
    lightingMode: T_GltfLightingMode;
};

const MASK_64 = 0xffffffffffffffffn;

/** 除运行时光照位外全部置位：defer 全屏 pass 无材质静态 mask，需保守保留所有 lobe 块。 */
export const V_ALL_STATIC_FEATURE_MASK =
    MASK_64 &
    ~(
        (1n << BigInt(V_GltfFeatureBits['scene.punctualLighting'])) |
        (1n << BigInt(V_GltfFeatureBits['scene.shadowSampling']))
    );
const FNV_OFFSET_BASIS_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;

/** 互斥清位：ext.unlit = 1 时必清的位（RFC-01 §3.2 第 1 条）。 */
const V_UNLIT_CLEAR_BITS: ReadonlySet<number> = new Set([
    1, 2, 3, 4, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 47,
]);

/** 互斥清位：ext.pbrSpecularGlossiness = 1 时必清的位（RFC-01 §3.2 第 2 条）。 */
const V_SPEC_GLOSS_CLEAR_BITS: ReadonlySet<number> = new Set([
    19, 20, 21, 22, 23, 24, 25, 26, 28, 29, 30, 47,
]);

function toHex64(value: bigint, withPrefix: boolean): string {
    const hex = (value & MASK_64).toString(16).toUpperCase().padStart(16, '0');
    return withPrefix ? `0x${hex}` : hex;
}

/**
 * featureIds 按字典序排序、去重，返回稳定顺序（RFC-01 §3.3.1）。
 * 未注册的 id 直接抛错，避免静默产生无位对应的 mask（不静默错渲染）。
 */
export function normalizeGltfFeatureIds(featureIds: readonly string[]): string[] {
    for (const id of featureIds) {
        if (!(id in V_GltfFeatureBits)) {
            throw new Error(`variantKey: 未注册的 featureId "${id}"（RFC-01 §3.2 位表无此位）`);
        }
    }
    return [...new Set(featureIds)].sort();
}

/**
 * 互斥清位（RFC-01 §3.2）：unlit 与 pbrSpecularGlossiness 互斥，按位表清掉被覆盖的 lobe；
 * openpbr.* 预留位从未注册、恒不可置位。ext.volume 无透射时只置位并告警，告警由解析器负责（A2），此处不推断。
 */
export function applyGltfFeatureExclusions(featureIds: readonly string[]): string[] {
    const ids = normalizeGltfFeatureIds(featureIds);
    const hasUnlit = ids.includes('ext.unlit');
    const hasSpecGloss = ids.includes('ext.pbrSpecularGlossiness');
    if (!hasUnlit && !hasSpecGloss) return ids;

    const clear = new Set<number>();
    if (hasUnlit) {
        for (const bit of V_UNLIT_CLEAR_BITS) clear.add(bit);
    }
    // unlit 与 spec-gloss 互斥：unlit 已在位表里清掉 bit27，二者不会同现；此处按各自规则叠加。
    if (hasSpecGloss) {
        for (const bit of V_SPEC_GLOSS_CLEAR_BITS) clear.add(bit);
    }
    return ids.filter((id) => !clear.has(V_GltfFeatureBits[id]));
}

/** featureIds → 64-bit mask（OR 各位），返回 bigint；JSON 规范形式用 `formatGltfMaskHex`。 */
export function gltfFeatureIdsToMask(featureIds: readonly string[]): bigint {
    let mask = 0n;
    for (const id of applyGltfFeatureExclusions(featureIds)) {
        mask |= 1n << BigInt(V_GltfFeatureBits[id]);
    }
    return mask & MASK_64;
}

/** 场景级光照位：0 灯返回 0；有灯无阴影只置 punctual，有投影灯再置 shadow。 */
export function computeSceneLightingFeatureMask(
    hasPunctualLights: boolean,
    hasShadowCastingLights: boolean,
): bigint {
    if (!hasPunctualLights) return 0n;
    let mask = 1n << BigInt(V_GltfFeatureBits['scene.punctualLighting']);
    if (hasShadowCastingLights) {
        mask |= 1n << BigInt(V_GltfFeatureBits['scene.shadowSampling']);
    }
    return mask & MASK_64;
}

/** mask → `0x` + 16 位大写 hex（RFC-01 §3.3.2 的 JSON 规范形式）。 */
export function formatGltfMaskHex(mask: bigint): string {
    return toHex64(mask, true);
}

/** lightingMode 由 renderMode 派生：defer/MsaaInfo → defer，其余 → forward（RFC-02 §2.1）。 */
export function deriveGltfLightingMode(renderMode: T_GltfVariantRenderMode): T_GltfLightingMode {
    return renderMode === 'defer' || renderMode === 'MsaaInfo' ? 'defer' : 'forward';
}

/** 变体 seed：`we3d.gltfPbr.v2|renderMode|maskHex|lightingMode`（RFC-01 §3.3.3）。 */
export function computeGltfVariantSeed(
    renderMode: T_GltfVariantRenderMode,
    maskHex: string,
    lightingMode: T_GltfLightingMode,
): string {
    return `${V_GltfVariantSchema}|${renderMode}|${maskHex}|${lightingMode}`;
}

/** 由 featureIds + renderMode 直接构造 seed（派生 lightingMode）。 */
export function computeGltfVariantSeedFromFeatures(
    featureIds: readonly string[],
    renderMode: T_GltfVariantRenderMode,
): string {
    const maskHex = formatGltfMaskHex(gltfFeatureIdsToMask(featureIds));
    return computeGltfVariantSeed(renderMode, maskHex, deriveGltfLightingMode(renderMode));
}

/** FNV-1a 64-bit（UTF-8 字节），返回 16 位大写 hex（RFC-01 §3.3.4）。 */
export function fnv1a64(input: string): string {
    let hash = FNV_OFFSET_BASIS_64;
    const bytes = new TextEncoder().encode(input);
    for (const byte of bytes) {
        hash = ((hash ^ BigInt(byte)) * FNV_PRIME_64) & MASK_64;
    }
    return toHex64(hash, false);
}

/** 变体 hash = FNV-1a64(seed)，仅作统计 / 日志短 id；碰撞不合并变体（RFC-02 §1.2）。 */
export function computeGltfVariantHash(seed: string): string {
    return fnv1a64(seed);
}

/** 从 seed 回查三元组，供 hash 碰撞时核对身份（RFC-01 §3.3.5）。 */
export function parseGltfVariantSeed(seed: string): T_GltfVariantSeed | null {
    const parts = seed.split('|');
    if (parts.length !== 4 || parts[0] !== V_GltfVariantSchema) return null;
    const renderMode = parts[1];
    const maskHex = parts[2];
    const lightingMode = parts[3];
    if (!/^0x[0-9A-F]{16}$/.test(maskHex)) return null;
    if (
        renderMode !== 'forward' &&
        renderMode !== 'defer' &&
        renderMode !== 'Msaa' &&
        renderMode !== 'MsaaInfo' &&
        renderMode !== 'blend'
    )
        return null;
    if (lightingMode !== 'forward' && lightingMode !== 'defer') return null;
    return { renderMode, maskHex, lightingMode };
}
