import { describe, it, expect } from 'vitest';
import {
    V_GltfExtensionMatrix,
    getExtensionMatrixEntry,
    getExtensionDecision,
    getExtensionDeviation,
    getExtensionsWithDeviation,
} from './extensionSupportMatrix';
import { createS2ExtensionSupportSet } from './extensionValidator';

describe('S9-0 · 扩展支持矩阵（代码可查 / 双字段 / 四要素）', () => {
    it('矩阵条目名称唯一、四要素非空、双字段齐备', () => {
        const names = V_GltfExtensionMatrix.map((item) => item.name);
        expect(new Set(names).size).toBe(names.length);
        for (const item of V_GltfExtensionMatrix) {
            expect(item.feature.length, `${item.name} feature`).toBeGreaterThan(0);
            expect(item.consumer.length, `${item.name} consumer`).toBeGreaterThan(0);
            expect(item.referenceModel.length, `${item.name} referenceModel`).toBeGreaterThan(0);
            expect(item.acceptance.length, `${item.name} acceptance`).toBeGreaterThan(0);
            expect(['支持', '推迟', 'Unsupported']).toContain(item.decision);
            expect(['supported', 'deferred', 'unknown']).toContain(item.status);
        }
    });

    it('矩阵 status 与 validator support 集合一致（supported/deferred 项）', () => {
        const support = createS2ExtensionSupportSet();
        for (const item of V_GltfExtensionMatrix) {
            if (item.status === 'unknown') continue; // unknown 未登记 validator，符合预期
            expect(support[item.name], `${item.name} status 与 validator 一致`).toBe(item.status);
        }
    });

    it('S9-P / S9-1 / S9-2 全部偏差登记项齐全', () => {
        const deviations = getExtensionsWithDeviation();
        const expected = V_GltfExtensionMatrix.filter((item) => item.deviation !== undefined);
        expect(deviations).toHaveLength(expected.length);
        for (const item of expected) {
            expect(deviations, `${item.name} deviation`).toContain(item.name);
            expect(getExtensionDeviation(item.name)?.length).toBeGreaterThan(0);
        }
        for (const name of [
            'KHR_mesh_quantization',
            'KHR_gaussian_splatting',
            'KHR_xmp_json_ld',
            'EXT_mesh_gpu_instancing',
            'KHR_animation_pointer',
            'KHR_materials_variants',
        ]) {
            expect(deviations, `${name} 必须登记偏差`).toContain(name);
        }
    });

    it('双字段：retroreflection 判定 Unsupported 但 validator 状态 deferred', () => {
        const entry = getExtensionMatrixEntry('KHR_materials_retroreflection');
        expect(entry?.decision).toBe('Unsupported');
        expect(entry?.status).toBe('deferred');
        expect(getExtensionDecision('KHR_materials_retroreflection')).toBe('Unsupported');
    });

    it('未登记扩展返回 undefined', () => {
        expect(getExtensionMatrixEntry('EXT_brand_new')).toBeUndefined();
        expect(getExtensionDecision('EXT_brand_new')).toBeUndefined();
        expect(getExtensionDeviation('EXT_brand_new')).toBeUndefined();
    });
});
