import { describe, it, expect } from 'vitest';
import type { GLTF } from '@gltf-transform/core';
import {
    listMaterialVariants,
    buildVariantMapping,
    resolveVariantMaterialIndex,
} from './variantResolver';

function makeGltf(): GLTF.IGLTF {
    return {
        asset: { version: '2.0' },
        extensions: {
            KHR_materials_variants: { variants: [{ name: 'red' }, { name: 'blue' }] },
        },
        materials: [{ name: 'default' }, { name: 'red-mat' }, { name: 'blue-mat' }],
        meshes: [
            {
                primitives: [
                    {
                        material: 0,
                        extensions: {
                            KHR_materials_variants: {
                                mappings: [
                                    { variants: [0], material: 1 },
                                    { variants: [1], material: 2 },
                                ],
                            },
                        },
                    },
                ],
            },
        ],
    } as unknown as GLTF.IGLTF;
}

describe('S9-2-b · variantResolver（KHR_materials_variants 数据契约）', () => {
    it('listMaterialVariants 返回声明的 variant 名（缺省名回退 variant_i）', () => {
        expect(listMaterialVariants(makeGltf())).toEqual(['red', 'blue']);
        const noName = makeGltf();
        (noName.extensions!.KHR_materials_variants as { variants: { name?: string }[] }).variants =
            [{}];
        expect(listMaterialVariants(noName)).toEqual(['variant_0']);
    });

    it('buildVariantMapping 建立 (初始 material → variant → 目标 material)', () => {
        const mapping = buildVariantMapping(makeGltf());
        expect(mapping.get(0)?.get('red')).toBe(1);
        expect(mapping.get(0)?.get('blue')).toBe(2);
    });

    it('resolveVariantMaterialIndex：命中返回目标，未命中/无 variant 回退初始', () => {
        const mapping = buildVariantMapping(makeGltf());
        expect(resolveVariantMaterialIndex(0, 'red', mapping)).toBe(1);
        expect(resolveVariantMaterialIndex(0, 'blue', mapping)).toBe(2);
        expect(resolveVariantMaterialIndex(0, 'green', mapping)).toBe(0);
        expect(resolveVariantMaterialIndex(0, undefined, mapping)).toBe(0);
    });

    it('首个命中规则：同一 variant 多条 mapping 取第一条', () => {
        const gltf = makeGltf();
        const mappings = (
            gltf.meshes![0].primitives[0].extensions!.KHR_materials_variants as {
                mappings: { variants: number[]; material: number }[];
            }
        ).mappings;
        mappings.push({ variants: [0], material: 2 }); // red 再映射一次到 2
        const mapping = buildVariantMapping(gltf);
        expect(mapping.get(0)?.get('red')).toBe(1); // 仍为第一条
    });

    it('无 variants 扩展时返回空映射与初始材质', () => {
        const gltf = {
            asset: { version: '2.0' },
            meshes: [{ primitives: [{ material: 3 }] }],
        } as unknown as GLTF.IGLTF;
        expect(listMaterialVariants(gltf)).toEqual([]);
        expect(buildVariantMapping(gltf).size).toBe(0);
        expect(resolveVariantMaterialIndex(3, 'red', new Map())).toBe(3);
    });
});
