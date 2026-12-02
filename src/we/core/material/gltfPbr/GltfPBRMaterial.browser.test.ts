import { describe, expect, it } from 'vitest';
import { E_materialTypeForBindGroup } from '../base';
import { createDefaultGltfMaterialDescription } from '../../../model/gltf/gltfMaterialParser';
import type { I_NormalizedMaterialDescription } from '../../../model/gltf/gltfMaterialTypes';
import { GltfPBRMaterial } from './GltfPBRMaterial';

function makeMaterial(description: I_NormalizedMaterialDescription) {
    const material = Object.create(GltfPBRMaterial.prototype) as GltfPBRMaterial;
    const buffer = new ArrayBuffer(80);
    material.inputValues = { description };
    material.bindGroupNumber = 2;
    material.uniformPointer = {} as GltfPBRMaterial['uniformPointer'];
    material.scene = {
        pointers: { updatePointerWriteTime: () => undefined },
    } as unknown as GltfPBRMaterial['scene'];
    material.uniformArrayBufferViews = {
        baseColorFactor: new Float32Array(buffer, 0, 4),
        emissiveFactor: new Float32Array(buffer, 16, 4),
        mrAlpha: new Float32Array(buffer, 32, 4),
        featureMaskLow: new Uint32Array(buffer, 48, 1),
        featureMaskHigh: new Uint32Array(buffer, 52, 1),
        alphaMode: new Uint32Array(buffer, 56, 1),
        shadingModel: new Uint32Array(buffer, 60, 1),
        doubleSided: new Uint32Array(buffer, 64, 1),
    };
    return { material, buffer };
}

describe('S2-B3 · GltfPBRMaterial 规范化描述 → group(2) uniform', () => {
    it('core MR 因子与 featureMask 按 st_gltfPbr_Uniform 布局写入', () => {
        const description = createDefaultGltfMaterialDescription();
        description.pbrMetallicRoughness.baseColorFactor = [0.8, 0.6, 0.4, 0.9];
        description.pbrMetallicRoughness.metallicFactor = 0.2;
        description.pbrMetallicRoughness.roughnessFactor = 0.7;
        description.emissiveFactor = [0.1, 0.2, 0.3];
        description.featureMask = '0x0000000100130241';
        description.alphaMode = 'MASK';
        description.alphaCutoff = 0.25;
        description.extensions['KHR_materials_emissive_strength'] = { emissiveStrength: 2 };
        const { material, buffer } = makeMaterial(description);

        material.writeUniformBuffer();

        const floats = new Float32Array(buffer);
        const u32 = new Uint32Array(buffer);
        for (const [index, expected] of [0.8, 0.6, 0.4, 0.9].entries()) {
            expect(floats[index]).toBeCloseTo(expected, 6);
        }
        for (const [index, expected] of [0.1, 0.2, 0.3, 2].entries()) {
            expect(floats[4 + index]).toBeCloseTo(expected, 6);
        }
        for (const [index, expected] of [0.2, 0.7, 1, 0.25].entries()) {
            expect(floats[8 + index]).toBeCloseTo(expected, 6);
        }
        expect(u32[12]).toBe(0x00130241);
        expect(u32[13]).toBe(1);
        expect(u32[14]).toBe(1); // MASK
        expect(u32[15]).toBe(0); // pbr
    });

    it('group(2) 只声明 common + gltfPbr uniform，不写 @group 以外的纹理槽', () => {
        const { material } = makeMaterial(createDefaultGltfMaterialDescription());
        const code = material.getGroupAndBindingString(E_materialTypeForBindGroup.opacityForward);
        expect(code).toContain('@group(2) @binding(0) var<uniform> u_common_base');
        expect(code).toContain('@group(2) @binding(1) var<uniform> u_gltfPbr_uniform');
        expect(code).not.toContain('texture_2d');
    });
});
