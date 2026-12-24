import { describe, it, expect } from 'vitest';
import type { GLTF } from '@gltf-transform/core';
import { GltfMaterialParser, createDefaultGltfMaterialDescription } from './gltfMaterialParser';
import { validateGltfExtensions, createS2ExtensionSupportSet } from './extensionValidator';
import {
    computeGltfVariantSeedFromFeatures,
    computeGltfVariantHash,
    parseGltfVariantSeed,
} from '../../core/material/gltfPbr/variantKey';

/**
 * 批次 1 · 数据契约（Gate 0）浏览器侧验证。
 *
 * 与 `gltfMaterialParser.test.ts`（node 环境）共用同一套断言口径，但在真实浏览器运行时验证：
 * ① TS 数据形状可 JSON 序列化（S7 Inspector 反射来源，RFC-01 §1.1.1）；
 * ② TextEncoder / BigInt 路径在浏览器中与 node 一致（variantKey FNV-1a）；
 * ③ 解析 + 校验 + 变体 key 三段数据流端到端自洽。
 * 本测试不依赖 GPU 基线、不改像素（A 组边界）。
 */

function makeGltf(patch: Record<string, unknown> = {}): GLTF.IGLTF {
    return {
        asset: { version: '2.0' },
        textures: [{ source: 0 }],
        images: [{ uri: 'x.png' }],
        extensionsUsed: ['KHR_materials_clearcoat', 'KHR_texture_transform'],
        ...patch,
    } as GLTF.IGLTF;
}

describe('A4 browser · 规范化描述可 JSON 序列化（RFC-01 §1.1.1 / P1）', () => {
    it('Default Material 描述 JSON round-trip 后字段不变', () => {
        const desc = createDefaultGltfMaterialDescription();
        const json = JSON.parse(JSON.stringify(desc)) as typeof desc;
        expect(json).toEqual(desc);
        expect(Object.keys(json.pbrMetallicRoughness)).toEqual(
            expect.arrayContaining([
                'baseColorFactor',
                'baseColorTexture',
                'metallicFactor',
                'metallicRoughnessTexture',
                'roughnessFactor',
            ]),
        );
    });

    it('核心 MR + 扩展描述 round-trip 后 diagnostics/featureMask 保留', () => {
        const gltf = makeGltf({
            materials: [
                {
                    name: 'varnish',
                    pbrMetallicRoughness: {
                        baseColorTexture: {
                            index: 0,
                            texCoord: 1,
                            extensions: { KHR_texture_transform: { scale: [0.5, 0.5] } },
                        },
                        metallicFactor: 0,
                        roughnessFactor: 0.4,
                    },
                    alphaMode: 'MASK',
                    alphaCutoff: 0.25,
                    extensions: {
                        KHR_materials_clearcoat: {
                            clearcoatFactor: 1,
                            clearcoatRoughnessFactor: 0.1,
                        },
                        KHR_materials_emissive_strength: { emissiveStrength: 2 },
                    },
                },
            ],
        });
        const result = new GltfMaterialParser().parse({
            gltf,
            materialIndex: 0,
            primitive: { attributes: {} },
        });
        const json = JSON.parse(JSON.stringify(result.description)) as typeof result.description;
        expect(json).toEqual(result.description);
        expect(json.featureIds).toEqual(
            expect.arrayContaining([
                'core.baseColorTexture',
                'core.texCoord1Plus',
                'core.alphaMask',
                'ext.textureTransform',
                'ext.clearcoat',
                'ext.emissiveStrength',
            ]),
        );
        expect(json.featureMask).toMatch(/^0x[0-9A-F]{16}$/);
        expect(json.diagnostics).toEqual([]);
    });
});

describe('A4 browser · 解析 + 校验 + 变体 key 端到端自洽', () => {
    it('校验通过的资产 → 解析产出 featureIds → seed/hash 可回查', () => {
        const gltf = makeGltf({
            materials: [
                {
                    pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
                    extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1 } },
                },
            ],
        });
        const validation = validateGltfExtensions(gltf, createS2ExtensionSupportSet());
        expect(validation.accepted).toBe(true);

        const parseResult = new GltfMaterialParser().parse({
            gltf,
            materialIndex: 0,
            primitive: { attributes: {} },
        });
        expect(parseResult.features.featureIds).toContain('core.baseColorTexture');
        expect(parseResult.features.featureIds).toContain('ext.clearcoat');

        const seed = computeGltfVariantSeedFromFeatures(parseResult.features.featureIds, 'forward');
        const triplet = parseGltfVariantSeed(seed);
        expect(triplet).toEqual({
            renderMode: 'forward',
            maskHex: parseResult.features.featureMask,
            lightingMode: 'forward',
        });
        expect(computeGltfVariantHash(seed)).toMatch(/^[0-9A-F]{16}$/);
    });

    it('TextEncoder 路径：含非 ASCII 名称的材质描述仍可序列化与 hash', () => {
        const gltf = makeGltf({ materials: [{ name: '中文材质' }] });
        const result = new GltfMaterialParser().parse({
            gltf,
            materialIndex: 0,
            primitive: { attributes: {} },
        });
        expect(result.description.source.name).toBe('中文材质');
        const hash = computeGltfVariantHash(`seed|中文材质`);
        expect(hash).toMatch(/^[0-9A-F]{16}$/);
        expect(hash.length).toBe(16);
    });
});
