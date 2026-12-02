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
});
