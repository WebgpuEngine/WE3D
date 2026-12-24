import { describe, it, expect } from 'vitest';
import { parseMaterialFactorPointer } from './animationPointerResolver';

describe('S9-2-c · parseMaterialFactorPointer（材质 factor 子集）', () => {
    it('解析 pbrMetallicRoughness.baseColorFactor 向量分量', () => {
        const t = parseMaterialFactorPointer('/materials/0/pbrMetallicRoughness/baseColorFactor/2');
        expect(t).toMatchObject({
            materialIndex: 0,
            factor: 'baseColorFactor',
            uniformSlot: 'baseColorFactor',
            slotOffset: 0,
            component: 2,
        });
    });

    it('解析无分量下标的整向量目标（官方 AnimatedColorsCube）→ component=-2', () => {
        const t = parseMaterialFactorPointer('/materials/0/pbrMetallicRoughness/baseColorFactor');
        expect(t).toMatchObject({
            materialIndex: 0,
            factor: 'baseColorFactor',
            uniformSlot: 'baseColorFactor',
            slotOffset: 0,
            component: -2,
        });
    });

    it('解析 metallicFactor / roughnessFactor 标量 → mrAlpha 槽位', () => {
        expect(
            parseMaterialFactorPointer('/materials/1/pbrMetallicRoughness/metallicFactor'),
        ).toMatchObject({ materialIndex: 1, uniformSlot: 'mrAlpha', slotOffset: 0, component: -1 });
        expect(
            parseMaterialFactorPointer('/materials/1/pbrMetallicRoughness/roughnessFactor'),
        ).toMatchObject({ materialIndex: 1, uniformSlot: 'mrAlpha', slotOffset: 1, component: -1 });
    });

    it('解析 dispersion / transmissionFactor → transmission 槽位', () => {
        expect(parseMaterialFactorPointer('/materials/2/dispersion')).toMatchObject({
            materialIndex: 2,
            uniformSlot: 'transmission',
            slotOffset: 2,
            component: -1,
        });
        expect(
            parseMaterialFactorPointer('/materials/2/pbrMetallicRoughness/transmissionFactor'),
        ).toMatchObject({ uniformSlot: 'transmission', slotOffset: 0 });
    });

    it('非支持目标返回 undefined（节点/相机/非法路径/越界分量）', () => {
        expect(parseMaterialFactorPointer('/nodes/0/translation')).toBeUndefined();
        expect(parseMaterialFactorPointer('/materials/0/normalTexture')).toBeUndefined();
        expect(parseMaterialFactorPointer('materials/0/baseColorFactor')).toBeUndefined();
        expect(
            parseMaterialFactorPointer('/materials/x/pbrMetallicRoughness/metallicFactor'),
        ).toBeUndefined();
        expect(
            parseMaterialFactorPointer('/materials/0/pbrMetallicRoughness/baseColorFactor/5'),
        ).toBeUndefined();
    });
});
