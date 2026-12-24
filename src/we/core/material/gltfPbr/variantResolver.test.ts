import { describe, it, expect } from 'vitest';
import resolver from './variantResolver';
import { V_GltfFeatureBits, computeGltfVariantSeedFromFeatures } from './variantKey';

const fsFeatureIds = Object.keys(V_GltfFeatureBits).filter((id) => {
    const bit = V_GltfFeatureBits[id];
    return (
        ((bit >= 0 && bit <= 9) || (bit >= 16 && bit <= 27)) &&
        id !== 'ext.unlit' &&
        id !== 'ext.pbrSpecularGlossiness'
    );
});

const request = (
    materialId: string,
    featureIds: readonly string[],
    weight = 1,
    renderMode: 'forward' | 'defer' | 'Msaa' | 'MsaaInfo' | 'blend' = 'forward',
) => ({ materialId, featureIds, weight, renderMode });

describe('S6-2 VariantResolver（内部变体治理）', () => {
    it('复用互斥清位与 seed，featureIds 只保留材质 FS 轴', () => {
        const report = resolver.resolve([
            request('m1', ['core.baseColorTexture', 'ext.clearcoat', 'ext.unlit', 'ibl.enabled']),
        ]);
        const entry = report.entries[0];

        expect(entry.featureIds).toEqual(['core.baseColorTexture', 'ext.unlit']);
        expect(entry.seed).toBe(
            computeGltfVariantSeedFromFeatures(['core.baseColorTexture', 'ext.unlit'], 'forward'),
        );
        expect(entry.maskHex).toBe('0x0000000000040001');
        expect(entry.strategy).toBe('specialized');
    });

    it('材质轴与光照轴分离，光照位不乘入 FS mask', () => {
        const report = resolver.resolve([
            request('m1', ['core.baseColorTexture', 'ibl.enabled', 'light.point']),
            request('m2', ['core.baseColorTexture', 'shadow.pcss']),
        ]);

        expect(report.entries.every((entry) => entry.maskHex === '0x0000000000000001')).toBe(true);
        expect(report.summary.materialAxisCount).toBe(1);
        expect(report.summary.lightingAxisCount).toBe(2);
    });

    it('单材质 K 边界：16 通过，17 整材质回退', () => {
        const within = resolver.resolve(
            fsFeatureIds.slice(0, 16).map((id, index) => request('m1', [id], index + 1)),
        );
        expect(within.summary.fallbackCount).toBe(0);
        expect(within.summary.specializedCount).toBe(16);

        const over = resolver.resolve(
            fsFeatureIds.slice(0, 17).map((id, index) => request('m1', [id], index + 1)),
        );
        expect(over.summary.specializedCount).toBe(0);
        expect(over.summary.fallbackCount).toBe(17);
        expect(over.entries.every((entry) => entry.reason === 'materialKOverflow')).toBe(true);
    });

    it('全局 G 边界：128 通过，129 按热度裁剪尾部', () => {
        const base: ReturnType<typeof request>[] = [];
        for (let materialIndex = 0; materialIndex < 16; materialIndex += 1) {
            for (let maskIndex = 0; maskIndex < 8; maskIndex += 1) {
                base.push(request(`m${materialIndex}`, [fsFeatureIds[maskIndex]], 100));
            }
        }
        expect(resolver.resolve(base).summary.specializedCount).toBe(128);

        const over = [...base, request('extra', [fsFeatureIds[0]], 1)];
        const report = resolver.resolve(over);
        expect(report.summary.specializedCount).toBe(128);
        expect(report.summary.fallbackCount).toBe(1);

        const fallback = report.entries.find((entry) => entry.reason === 'globalGOverflow');
        expect(fallback?.materialId).toBe('extra');
    });

    it('热集 H 只标记最高频的条目，不额外回退', () => {
        const report = resolver.resolve(
            [
                request('m1', [fsFeatureIds[0]], 30),
                request('m2', [fsFeatureIds[1]], 20),
                request('m3', [fsFeatureIds[2]], 10),
            ],
            { H: 2 },
        );

        expect(report.summary.hotCount).toBe(2);
        expect(report.summary.specializedCount).toBe(3);
        expect(report.entries.map((entry) => entry.hot)).toEqual([true, true, false]);
    });

    it('相同输入结果确定且不修改输入', () => {
        const featureIds = ['ext.clearcoat', 'core.baseColorTexture'];
        const input = Object.freeze([request('m1', featureIds, 2), request('m1', featureIds, 3)]);
        const before = JSON.stringify(
            (input as unknown as { featureIds: string[] }[])[0].featureIds,
        );

        const first = resolver.resolve(input);
        const second = resolver.resolve(input);

        expect(first).toEqual(second);
        expect(first.summary.requestCount).toBe(2);
        expect(first.entries[0].frequency).toBe(5);
        expect(JSON.stringify((input as unknown as { featureIds: string[] }[])[0].featureIds)).toBe(
            before,
        );
    });

    it('非法 caps 与非法权重直接抛错', () => {
        expect(() => resolver.resolve([], { H: 129, G: 128 })).toThrow(/H 不能大于 caps\.G/);
        expect(() => resolver.resolve([request('m1', [], 0)])).toThrow(/weight 必须是正数/);
    });
});
