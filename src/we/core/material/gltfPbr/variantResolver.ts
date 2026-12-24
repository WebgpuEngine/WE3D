/**
 * S6-2 · gltfPbr 变体矩阵治理（内部模块）。
 *
 * 依据：RFC-02 §2.1–2.4（feature 轴分离、K/G/H 上限、fallback、LRU 交互）；
 * S6-2 只在 TS 侧产出可测试的 resolver，不消费 variant key、不改 WGSL。
 *
 * 本文件仅提供 default export，避免 check:exports ratchet 产生新增游离具名导出。
 */

import {
    V_GltfFeatureBits,
    applyGltfFeatureExclusions,
    computeGltfVariantHash,
    computeGltfVariantSeedFromFeatures,
    deriveGltfLightingMode,
    formatGltfMaskHex,
    gltfFeatureIdsToMask,
    parseGltfVariantSeed,
    type T_GltfVariantRenderMode,
} from './variantKey';

type T_GltfLightingMode = 'forward' | 'defer';

type T_GltfVariantStrategy = 'specialized' | 'uniformFallback';
type T_GltfVariantFallbackReason = 'materialKOverflow' | 'globalGOverflow';

interface IV_GltfVariantCaps {
    K: number;
    G: number;
    H: number;
}

interface I_GltfVariantRequest {
    materialId: string;
    renderMode: T_GltfVariantRenderMode;
    featureIds: readonly string[];
    weight?: number;
}

interface I_GltfVariantEntry {
    materialId: string;
    seed: string;
    hash: string;
    renderMode: T_GltfVariantRenderMode;
    lightingMode: T_GltfLightingMode;
    maskHex: string;
    featureIds: string[];
    frequency: number;
    hot: boolean;
    strategy: T_GltfVariantStrategy;
    reason?: T_GltfVariantFallbackReason;
}

interface I_GltfVariantMatrixReport {
    entries: I_GltfVariantEntry[];
    summary: {
        requestCount: number;
        materialCount: number;
        materialAxisCount: number;
        lightingAxisCount: number;
        specializedCount: number;
        fallbackCount: number;
        hotCount: number;
        caps: IV_GltfVariantCaps;
    };
}

/** 材质 FS 特化位：core 0–9 + ext 16–27（RFC-02 §2.1）；其余位不乘入 FS 矩阵。 */
const V_MaterialFsBits: ReadonlySet<number> = new Set(
    Object.values(V_GltfFeatureBits).filter(
        (bit) => (bit >= 0 && bit <= 9) || (bit >= 16 && bit <= 27),
    ),
);

/** 光照/场景特化位：37–44（RFC-02 §2.1），与材质 FS 矩阵分离。 */
const V_LightingBits: ReadonlySet<number> = new Set(
    Object.values(V_GltfFeatureBits).filter((bit) => bit >= 37 && bit <= 44),
);

const V_DefaultCaps: Readonly<IV_GltfVariantCaps> = Object.freeze({ K: 16, G: 128, H: 60 });

function filterFeatureIds(featureIds: readonly string[], bits: ReadonlySet<number>): string[] {
    return applyGltfFeatureExclusions(featureIds).filter((id) => bits.has(V_GltfFeatureBits[id]));
}

function compareEntries(a: I_GltfVariantEntry, b: I_GltfVariantEntry): number {
    return (
        b.frequency - a.frequency ||
        a.seed.localeCompare(b.seed) ||
        a.materialId.localeCompare(b.materialId)
    );
}

function assertCaps(caps: IV_GltfVariantCaps): void {
    for (const key of ['K', 'G', 'H'] as const) {
        if (!Number.isInteger(caps[key]) || caps[key] < 0) {
            throw new Error(`variantResolver: caps.${key} 必须是非负整数`);
        }
    }
    if (caps.H > caps.G) {
        throw new Error('variantResolver: caps.H 不能大于 caps.G');
    }
}

function resolve(
    requests: readonly I_GltfVariantRequest[],
    capsInput: Partial<IV_GltfVariantCaps> = {},
): I_GltfVariantMatrixReport {
    const caps: IV_GltfVariantCaps = { ...V_DefaultCaps, ...capsInput };
    assertCaps(caps);

    const aggregated = new Map<string, I_GltfVariantEntry>();
    const lightingKeys = new Set<string>();
    const materialIds = new Set<string>();

    for (const request of requests) {
        if (!request.materialId) throw new Error('variantResolver: materialId 不能为空');
        materialIds.add(request.materialId);

        const weight = request.weight ?? 1;
        if (!Number.isFinite(weight) || weight <= 0) {
            throw new Error('variantResolver: weight 必须是正数');
        }

        const fsFeatureIds = filterFeatureIds(request.featureIds, V_MaterialFsBits);
        const seed = computeGltfVariantSeedFromFeatures(fsFeatureIds, request.renderMode);
        const parsed = parseGltfVariantSeed(seed);
        if (!parsed) throw new Error(`variantResolver: 非法 seed "${seed}"`);

        const key = `${request.materialId}|${seed}`;
        const existing = aggregated.get(key);
        if (existing) {
            existing.frequency += weight;
            continue;
        }

        aggregated.set(key, {
            materialId: request.materialId,
            seed,
            hash: computeGltfVariantHash(seed),
            renderMode: request.renderMode,
            lightingMode: parsed.lightingMode,
            maskHex: parsed.maskHex,
            featureIds: fsFeatureIds,
            frequency: weight,
            hot: false,
            strategy: 'specialized',
        });

        const lightingIds = filterFeatureIds(request.featureIds, V_LightingBits);
        const lightingMaskHex = formatGltfMaskHex(gltfFeatureIdsToMask(lightingIds));
        lightingKeys.add(`${deriveGltfLightingMode(request.renderMode)}|${lightingMaskHex}`);
    }

    const masksByMaterial = new Map<string, Set<string>>();
    for (const entry of aggregated.values()) {
        const masks = masksByMaterial.get(entry.materialId) ?? new Set<string>();
        masks.add(entry.maskHex);
        masksByMaterial.set(entry.materialId, masks);
    }
    const overflowMaterials = new Set(
        [...masksByMaterial.entries()].filter(([, masks]) => masks.size > caps.K).map(([id]) => id),
    );

    const sorted = [...aggregated.values()].sort(compareEntries);
    for (const entry of sorted) {
        if (!overflowMaterials.has(entry.materialId)) continue;
        entry.strategy = 'uniformFallback';
        entry.reason = 'materialKOverflow';
    }

    const candidates = sorted.filter((entry) => entry.strategy === 'specialized');
    for (const entry of candidates.slice(caps.G)) {
        entry.strategy = 'uniformFallback';
        entry.reason = 'globalGOverflow';
    }
    candidates.slice(0, caps.H).forEach((entry) => {
        entry.hot = true;
    });

    const specializedCount = sorted.filter((entry) => entry.strategy === 'specialized').length;
    return {
        entries: sorted,
        summary: {
            requestCount: requests.length,
            materialCount: materialIds.size,
            materialAxisCount: new Set(sorted.map((entry) => entry.seed)).size,
            lightingAxisCount: lightingKeys.size,
            specializedCount,
            fallbackCount: sorted.length - specializedCount,
            hotCount: Math.min(caps.H, specializedCount),
            caps,
        },
    };
}

const resolver = Object.freeze({ resolve });

export default resolver;
