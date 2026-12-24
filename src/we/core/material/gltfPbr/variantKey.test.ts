import { describe, it, expect } from 'vitest';
import {
    V_ALL_STATIC_FEATURE_MASK,
    V_GltfFeatureBits,
    V_GltfVariantSchema,
    normalizeGltfFeatureIds,
    applyGltfFeatureExclusions,
    gltfFeatureIdsToMask,
    computeSceneLightingFeatureMask,
    formatGltfMaskHex,
    deriveGltfLightingMode,
    computeGltfVariantSeed,
    computeGltfVariantSeedFromFeatures,
    fnv1a64,
    computeGltfVariantHash,
    parseGltfVariantSeed,
} from './variantKey';

/** 独立 FNV-1a 64 参考实现（与被测实现不同路径：逐字符 charCode 而非 TextEncoder），用于交叉验证。 */
function fnv1a64Reference(input: string): string {
    const bytes: number[] = [];
    for (const char of input) {
        const code = char.codePointAt(0)!;
        if (code < 0x80) bytes.push(code);
        else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
    let hash = 0xcbf29ce484222325n;
    for (const byte of bytes) {
        hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return hash.toString(16).toUpperCase().padStart(16, '0');
}

describe('A3 · V_GltfFeatureBits 位表（RFC-01 §3.2）', () => {
    it('关键位与位表一致', () => {
        expect(V_GltfFeatureBits['core.baseColorTexture']).toBe(0);
        expect(V_GltfFeatureBits['core.texCoord1Plus']).toBe(9);
        expect(V_GltfFeatureBits['ext.textureTransform']).toBe(16);
        expect(V_GltfFeatureBits['ext.clearcoat']).toBe(20);
        expect(V_GltfFeatureBits['geo.morphTangent']).toBe(34);
        expect(V_GltfFeatureBits['ext.lightsPunctual']).toBe(38);
        expect(V_GltfFeatureBits['ext.scatter']).toBe(47);
        expect(V_GltfFeatureBits['scene.punctualLighting']).toBe(56);
        expect(V_GltfFeatureBits['scene.shadowSampling']).toBe(57);
    });

    it('预留位（core 10-15 / openpbr 48-55 / 58-63）不注册', () => {
        expect(Object.values(V_GltfFeatureBits).some((bit) => bit >= 10 && bit <= 15)).toBe(false);
        expect(Object.values(V_GltfFeatureBits).some((bit) => bit >= 48 && bit <= 55)).toBe(false);
        expect(Object.values(V_GltfFeatureBits).some((bit) => bit >= 58)).toBe(false);
    });
});

describe('运行时场景光照位', () => {
    it('全静态 mask 清除 56/57，保留其余位', () => {
        expect(V_ALL_STATIC_FEATURE_MASK & (1n << 56n)).toBe(0n);
        expect(V_ALL_STATIC_FEATURE_MASK & (1n << 57n)).toBe(0n);
        expect(V_ALL_STATIC_FEATURE_MASK & 0xffffffffffffffn).toBe(0xffffffffffffffn);
    });

    it('0 灯返回 0，有灯无阴影只置 punctual，有投影灯再置 shadow', () => {
        expect(computeSceneLightingFeatureMask(false, false)).toBe(0n);
        expect(computeSceneLightingFeatureMask(false, true)).toBe(0n);
        expect(computeSceneLightingFeatureMask(true, false)).toBe(1n << 56n);
        expect(computeSceneLightingFeatureMask(true, true)).toBe((1n << 56n) | (1n << 57n));
    });
});

describe('A3 · normalizeGltfFeatureIds（RFC-01 §3.3.1）', () => {
    it('字典序排序 + 去重', () => {
        expect(
            normalizeGltfFeatureIds(['ext.clearcoat', 'core.baseColorTexture', 'ext.clearcoat']),
        ).toEqual(['core.baseColorTexture', 'ext.clearcoat']);
    });

    it('未注册 id 抛错（不静默产生无位 mask）', () => {
        expect(() => normalizeGltfFeatureIds(['ext.notRegistered'])).toThrow(/未注册的 featureId/);
    });
});

describe('A3 · applyGltfFeatureExclusions（RFC-01 §3.2 互斥清位）', () => {
    it('unlit 清掉 bit1-4/17/19-27/29-30/47，保留 bit0/5/6/7/8', () => {
        const result = applyGltfFeatureExclusions([
            'core.baseColorTexture',
            'core.vertexColor',
            'core.alphaMask',
            'core.doubleSided',
            'core.metallicRoughnessTexture',
            'core.normalTexture',
            'core.occlusionTexture',
            'core.emissiveTexture',
            'ext.emissiveStrength',
            'ext.anisotropy',
            'ext.clearcoat',
            'ext.sheen',
            'ext.iridescence',
            'ext.specular',
            'ext.ior',
            'ext.transmission',
            'ext.volume',
            'ext.pbrSpecularGlossiness',
            'ext.diffuseTransmission',
            'ext.retroreflection',
            'ext.scatter',
            'ext.unlit',
        ]);
        expect(result).toEqual(
            expect.arrayContaining([
                'core.baseColorTexture',
                'core.vertexColor',
                'core.alphaMask',
                'core.doubleSided',
                'ext.unlit',
            ]),
        );
        expect(result).not.toContain('ext.clearcoat');
        expect(result).not.toContain('ext.emissiveStrength');
        expect(result).not.toContain('core.normalTexture');
        expect(result).not.toContain('ext.pbrSpecularGlossiness');
    });

    it('unlit 保留 alphaBlend 与 texCoord1Plus', () => {
        const result = applyGltfFeatureExclusions([
            'ext.unlit',
            'core.alphaBlend',
            'core.texCoord1Plus',
        ]);
        expect(result).toContain('core.alphaBlend');
        expect(result).toContain('core.texCoord1Plus');
    });

    it('spec-gloss 清掉 bit19-26/28-30/47，保留 spec-gloss 自身', () => {
        const result = applyGltfFeatureExclusions([
            'ext.pbrSpecularGlossiness',
            'ext.clearcoat',
            'ext.ior',
            'ext.dispersion',
            'ext.scatter',
        ]);
        expect(result).toEqual(['ext.pbrSpecularGlossiness']);
    });

    it('volume 不在互斥清位范围（无透射时由解析器告警，不在此推断）', () => {
        expect(applyGltfFeatureExclusions(['ext.volume'])).toEqual(['ext.volume']);
    });
});

describe('A3 · mask 编码（RFC-01 §3.3.2）', () => {
    it('RFC-01 §1.5.2 示例（6 feature）：按冻结位表 OR 得 0x0000000000130241', () => {
        // 文档勘误：RFC-01 §1.5.2 示例把该 featureIds 集的 mask 手算为 0x...130041，
        // 漏计了 core.texCoord1Plus 的 bit9（0x200）。位表（§3.2）与 OR 规则（§3.3 第 2 条）是冻结契约，
        // 示例的手算数值非技术决策；冻结后文本变更须走 RFC 修订并登记（F2 评审记录 §4 第 3/4 条），
        // 本测试按冻结规则断言正确值，差异同步记录于 S2 工作方案批次 1 实施记录。
        const mask = gltfFeatureIdsToMask([
            'core.baseColorTexture',
            'core.texCoord1Plus',
            'core.alphaMask',
            'ext.textureTransform',
            'ext.clearcoat',
            'ext.emissiveStrength',
        ]);
        expect(formatGltfMaskHex(mask)).toBe('0x0000000000130241');
    });

    it('空 feature → 0x0000000000000000；bit47 → 0x0000800000000000', () => {
        expect(formatGltfMaskHex(gltfFeatureIdsToMask([]))).toBe('0x0000000000000000');
        expect(formatGltfMaskHex(gltfFeatureIdsToMask(['ext.scatter']))).toBe('0x0000800000000000');
    });
});

describe('A3 · lightingMode 派生（RFC-02 §2.1 / F2）', () => {
    it('defer / MsaaInfo → defer，其余 → forward', () => {
        expect(deriveGltfLightingMode('defer')).toBe('defer');
        expect(deriveGltfLightingMode('MsaaInfo')).toBe('defer');
        expect(deriveGltfLightingMode('forward')).toBe('forward');
        expect(deriveGltfLightingMode('Msaa')).toBe('forward');
        expect(deriveGltfLightingMode('blend')).toBe('forward');
    });
});

describe('A3 · seed / hash（RFC-01 §3.3 / RFC-02 §1.2）', () => {
    it('seed 格式与 RFC-02 §1.2 勘误示例一致', () => {
        expect(V_GltfVariantSchema).toBe('we3d.gltfPbr.v2');
        expect(computeGltfVariantSeed('defer', '0x0000000000100001', 'defer')).toBe(
            'we3d.gltfPbr.v2|defer|0x0000000000100001|defer',
        );
    });

    it('从 featureIds 构造 seed 时自动派生 lightingMode', () => {
        expect(
            computeGltfVariantSeedFromFeatures(['core.baseColorTexture', 'ext.clearcoat'], 'defer'),
        ).toBe('we3d.gltfPbr.v2|defer|0x0000000000100001|defer');
    });

    it('FNV-1a 64 标准向量：empty / a / foobar', () => {
        expect(fnv1a64('')).toBe('CBF29CE484222325');
        expect(fnv1a64('a')).toBe('AF63DC4C8601EC8C');
        expect(fnv1a64('foobar')).toBe('85944171F73967E8');
    });

    it('FNV-1a 64 与独立参考实现一致（含 UTF-8 多字节）', () => {
        for (const input of [
            'we3d.gltfPbr.v2|forward|0x0000000000000000|forward',
            '中文种子',
            'a|b|c',
        ]) {
            expect(fnv1a64(input)).toBe(fnv1a64Reference(input));
        }
    });

    it('computeGltfVariantHash 与 fnv1a64 同源；parseGltfVariantSeed 可回查三元组', () => {
        const seed = computeGltfVariantSeed('Msaa', '0x0000000000000041', 'forward');
        expect(computeGltfVariantHash(seed)).toBe(fnv1a64(seed));
        expect(parseGltfVariantSeed(seed)).toEqual({
            renderMode: 'Msaa',
            maskHex: '0x0000000000000041',
            lightingMode: 'forward',
        });
    });

    it('非法 seed 返回 null', () => {
        expect(parseGltfVariantSeed('')).toBeNull();
        expect(
            parseGltfVariantSeed('we3d.gltfPbr.v1|forward|0x0000000000000000|forward'),
        ).toBeNull();
        expect(parseGltfVariantSeed('we3d.gltfPbr.v2|bad|0x0000000000000000|forward')).toBeNull();
    });
});
