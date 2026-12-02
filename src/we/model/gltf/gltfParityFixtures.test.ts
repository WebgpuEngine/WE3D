import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GLTF } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { E_GltfDiagnosticCode } from './extensionValidator';
import { parseGltfMaterial } from './gltfMaterialParser';

type T_FixtureGolden = {
    shadingModel: string;
    featureIds: string[];
    featureMask?: string;
    baseColorTexture?: { index: number; texCoord: number; channels: string; sourceStatus: string };
    extensionKeys: string[];
    diagnostics?: string[];
    conflictDiagnostics?: string[];
};

function loadJson(relative: string): unknown {
    return JSON.parse(
        readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8'),
    ) as unknown;
}

function loadCase(name: string): { gltf: GLTF.IGLTF; golden: T_FixtureGolden } {
    return {
        gltf: loadJson(
            `../../../../tests/fixtures/gltf-parity/gltf-inputs/${name}.json`,
        ) as GLTF.IGLTF,
        golden: loadJson(
            `../../../../tests/fixtures/gltf-parity/golden/${name}.json`,
        ) as T_FixtureGolden,
    };
}

function parseFixture(gltf: GLTF.IGLTF) {
    return parseGltfMaterial({
        gltf,
        materialIndex: 0,
        primitive: { attributes: {} },
    });
}

describe('A4 · 0-C 样本 / golden 数据契约（tests/fixtures/gltf-parity）', () => {
    it('core-mr-transform：解析输出与 golden 逐字段一致', () => {
        const { gltf, golden } = loadCase('core-mr-transform');
        const result = parseFixture(gltf);
        expect(result.description.shadingModel).toBe(golden.shadingModel);
        expect(result.features.featureIds).toEqual(golden.featureIds);
        expect(result.features.featureMask).toBe(golden.featureMask);
        const texture = result.description.pbrMetallicRoughness.baseColorTexture;
        expect(texture).toMatchObject(golden.baseColorTexture ?? {});
        expect(Object.keys(result.description.extensions).sort()).toEqual(golden.extensionKeys);
        expect(result.diagnostics.map((item) => item.code)).toEqual(golden.diagnostics ?? []);
    });

    it('unlit-conflict：互斥 lobe 被忽略且 diagnostics 可追溯', () => {
        const { gltf, golden } = loadCase('unlit-conflict');
        const result = parseFixture(gltf);
        expect(result.description.shadingModel).toBe(golden.shadingModel);
        expect(result.features.featureIds).toEqual(golden.featureIds);
        expect(Object.keys(result.description.extensions).sort()).toEqual(golden.extensionKeys);
        for (const code of golden.conflictDiagnostics ?? []) {
            expect(result.diagnostics.map((item) => item.code)).toContain(
                E_GltfDiagnosticCode[code as keyof typeof E_GltfDiagnosticCode],
            );
        }
    });

    it('batch-b-all：批 B 8 项 feature 位与规范化块与 golden 一致', () => {
        const { gltf, golden } = loadCase('batch-b-all');
        const result = parseFixture(gltf);
        expect(result.description.shadingModel).toBe(golden.shadingModel);
        expect(result.features.featureIds).toEqual(golden.featureIds);
        expect(result.features.featureMask).toBe(golden.featureMask);
        expect(Object.keys(result.description.extensions).sort()).toEqual(golden.extensionKeys);
        expect(result.diagnostics.map((item) => item.code)).toEqual(golden.diagnostics ?? []);
        const ext = result.description.extensions;
        expect(ext['KHR_materials_specular']).toMatchObject({
            specularFactor: 0.75,
            specularColorFactor: [0.9, 0.8, 0.7],
        });
        expect(ext['KHR_materials_ior']).toMatchObject({ ior: 1.7, compatibilityMode: false });
        expect(ext['KHR_materials_clearcoat']).toMatchObject({
            clearcoatFactor: 0.6,
            clearcoatRoughnessFactor: 0.15,
        });
        expect(ext['KHR_materials_sheen']).toMatchObject({
            sheenColorFactor: [0.2, 0.3, 0.4],
            sheenRoughnessFactor: 0.35,
        });
        expect(ext['KHR_materials_iridescence']).toMatchObject({
            iridescenceFactor: 0.5,
            iridescenceIor: 1.4,
            iridescenceThicknessMinimum: 120,
            iridescenceThicknessMaximum: 480,
        });
        expect(ext['KHR_materials_anisotropy']).toMatchObject({
            anisotropyStrength: 0.8,
            anisotropyRotation: 0.3,
        });
        expect(ext['KHR_materials_transmission']).toMatchObject({ transmissionFactor: 0.65 });
        expect(ext['KHR_materials_volume']).toMatchObject({
            thicknessFactor: 1.2,
            attenuationDistance: 2.5,
            attenuationColor: [0.5, 0.6, 0.7],
        });
    });
});
