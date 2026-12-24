import { describe, expect, it } from 'vitest';
import {
    computeDeferLobePixelSlots,
    ST_materialParam_Size,
    V_lobePixel0SlotCapacity,
    V_lobePixelBudgetCombos,
} from './deferMaterialTable';

const V_BIT_ANISOTROPY = 19;
const V_BIT_CLEARCOAT = 20;
const V_BIT_SHEEN = 21;
const V_BIT_IRIDESCENCE = 22;
const V_BIT_SPECULAR = 23;
const V_BIT_IOR = 24;

function maskOf(bits: number[]): number {
    return bits.reduce((acc, bit) => acc | (1 << bit), 0);
}

describe('S5-3 · lobePixel slot budget', () => {
    it('struct stride 为 96B，lobePixel0 容量为 16 槽', () => {
        expect(ST_materialParam_Size).toBe(96);
        expect(V_lobePixel0SlotCapacity).toBe(16);
    });

    it('冻结组合的槽位数与预算门禁一致', () => {
        const cases: Record<string, number> = {
            base: 0,
            clearcoat: 4,
            sheen: 4,
            'specular+ior': 4,
            'cc+sheen': 8,
            'spec+cc+sheen': 12,
            'aniso+cc+sheen': 13,
            full: 19,
        };
        for (const [combo, expected] of Object.entries(cases)) {
            const bits = V_lobePixelBudgetCombos[combo];
            const result = computeDeferLobePixelSlots(maskOf(bits));
            expect(result.slots, combo).toBe(expected);
            expect(result.overBudget, combo).toBe(expected > V_lobePixel0SlotCapacity);
            expect(result.needLobePixel1, combo).toBe(expected > V_lobePixel0SlotCapacity);
        }
    });

    it('未启用任何 lobe 的像素不占槽，高位 mask 亦可达', () => {
        expect(computeDeferLobePixelSlots(0).slots).toBe(0);
        const high = computeDeferLobePixelSlots(0, maskOf([V_BIT_SPECULAR - 32]));
        expect(high.slots).toBe(0);
    });

    it('常见组合 ≤16 通过，满配 19 槽触发超预算', () => {
        const common = computeDeferLobePixelSlots(
            maskOf([V_BIT_SPECULAR, V_BIT_CLEARCOAT, V_BIT_SHEEN]),
        );
        expect(common.overBudget).toBe(false);
        const full = computeDeferLobePixelSlots(
            maskOf([
                V_BIT_SPECULAR,
                V_BIT_IOR,
                V_BIT_IRIDESCENCE,
                V_BIT_ANISOTROPY,
                V_BIT_CLEARCOAT,
                V_BIT_SHEEN,
            ]),
        );
        expect(full.slots).toBe(19);
        expect(full.overBudget).toBe(true);
    });
});
