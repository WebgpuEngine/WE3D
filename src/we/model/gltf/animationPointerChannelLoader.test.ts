import { describe, it, expect } from 'vitest';
import { bindMaterialFactorWriter } from './animationPointerChannelLoader';

describe('S9-2-c · bindMaterialFactorWriter（每帧写材质 uniform）', () => {
    it('写入指定 uniform 槽位与分量', () => {
        const views = {
            baseColorFactor: new Float32Array([1, 1, 1, 1]),
            mrAlpha: new Float32Array([0, 0.5, 0, 0]),
        };
        const write = bindMaterialFactorWriter({ uniformArrayBufferViews: views });
        write('baseColorFactor', 2, 0.3);
        write('mrAlpha', 0, 0.9);
        expect(views.baseColorFactor[0]).toBe(1);
        expect(views.baseColorFactor[1]).toBe(1);
        expect(views.baseColorFactor[2]).toBeCloseTo(0.3, 6);
        expect(views.baseColorFactor[3]).toBe(1);
        expect(views.mrAlpha[0]).toBeCloseTo(0.9, 6);
    });

    it('无 uniform view / 越界下标 → 静默忽略（不崩）', () => {
        const write = bindMaterialFactorWriter(undefined);
        expect(() => write('baseColorFactor', 0, 1)).not.toThrow();
        const write2 = bindMaterialFactorWriter({ uniformArrayBufferViews: {} });
        expect(() => write2('baseColorFactor', 0, 1)).not.toThrow();
        const write3 = bindMaterialFactorWriter({
            uniformArrayBufferViews: { baseColorFactor: new Float32Array(4) },
        });
        expect(() => write3('baseColorFactor', 9, 1)).not.toThrow();
    });
});
